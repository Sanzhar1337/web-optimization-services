// Планировщик ТО вагонов: симуляция шагами по 6 часов на весь горизонт.
// Ограничения: в парке не больше `places` вагонов одновременно, и пока там есть вагоны,
// среди них должен быть генераторный WG (он либо на ТО, либо дежурит как источник питания).
// Работает и в браузере (window.Planner), и в Node (require) — для тестов.
(function (root) {
  // shortcut: шаг 6 ч — ТО на 5,5 ч занимает место на весь слот; уменьшить шаг, если нужна точность до часа
  const SLOT_H = 6;
  const PER_DAY = 24 / SLOT_H;
  const SLOT_MS = SLOT_H * 36e5;
  const slotOf = (date, start) => Math.floor((date - start) / SLOT_MS);
  const slotDate = (x, start) => new Date(start.getTime() + x * SLOT_MS);

  // wagons:   [{ id, type: 'WG'|'WL'|'WS'|'WSb', accepted: Date, last?: { [code]: Date } }]
  // strategy: [{ code, intervalDays, hours }] — от младшего вида к старшему; intervalDays <= 0 — вид не планируется.
  //           Старший вид заменяет младшие и обнуляет их отсчёт. Интервал младшего вида = макс. дней между любыми ТО.
  // fixed:    [{ wagon, code, date: Date }] — ручные корректировки: ТО начинается именно тогда
  function buildPlan({ wagons, strategy, start, years, fixed = [], places = 10, needWG = true }) {
    const slots = Math.round(years * 365.25) * PER_DAY;
    const types = strategy.filter(s => +s.intervalDays > 0).map((s, level) => ({
      code: s.code,
      level,
      interval: Math.round(+s.intervalDays * PER_DAY),
      dur: Math.max(1, Math.ceil(+s.hours / SLOT_H)),
    }));
    const jobs = new Uint16Array(slots);   // вагонов на ТО в слоте
    const wgJobs = new Uint16Array(slots); // из них WG
    const events = [];

    const st = wagons.map(w => {
      const acc = slotOf(w.accepted, start);
      const last = types.map(t => {
        const h = w.last && w.last[t.code];
        if (h) return slotOf(h, start);
        // истории нет: считаем, что цикл шёл по графику от даты приёмки
        return acc >= 0 ? acc : acc + Math.floor(-acc / t.interval) * t.interval;
      });
      const own = fixed
        .filter(f => f.wagon === w.id)
        .map(f => ({ level: types.findIndex(t => t.code === f.code), slot: slotOf(f.date, start) }))
        .filter(f => f.level >= 0)
        .sort((a, b) => a.slot - b.slot);
      while (own.length && own[0].slot < 0) { // корректировки до начала плана — это история
        const f = own.shift();
        for (let i = 0; i <= f.level; i++) last[i] = Math.max(last[i], f.slot);
      }
      for (let i = last.length - 2; i >= 0; i--) last[i] = Math.max(last[i], last[i + 1]);
      return { id: w.id, type: w.type, wg: w.type === 'WG', acc, last, prev: last[0], free: 0, fixed: own };
    });

    const hasWG = st.some(s => s.wg);
    const reserve = needWG && hasWG; // одно место всегда держим под WG

    function begin(s, t, x, due, isFixed) {
      for (let i = x; i < Math.min(slots, x + t.dur); i++) { jobs[i]++; if (s.wg) wgJobs[i]++; }
      events.push({
        idx: events.length, wagon: s.id, wtype: s.type, code: t.code, level: t.level,
        slot: x, dur: t.dur, due, delay: Math.max(0, x - due), gap: x - s.prev, fixed: isFixed,
      });
      for (let i = 0; i <= t.level; i++) s.last[i] = x;
      s.prev = x;
      s.free = x + t.dur;
    }
    const fits = (s, t, x) => {
      for (let i = x; i < Math.min(slots, x + t.dur); i++) {
        // если WG на ТО нет, одно место занимает дежурный WG
        const standby = reserve && !s.wg && wgJobs[i] === 0 ? 1 : 0;
        if (jobs[i] + 1 + standby > places) return false;
      }
      return true;
    };

    for (let x = 0; x < slots; x++) {
      const queue = [];
      for (const s of st) {
        if (s.fixed.length && s.fixed[0].slot === x) {
          const f = s.fixed.shift(), t = types[f.level];
          begin(s, t, x, s.last[f.level] + t.interval, true); // ручная дата важнее ограничений
          continue;
        }
        if (s.free > x || x < s.acc) continue;
        // пока впереди ручная дата, этот вид и младшие автоматически не планируем
        const blocked = s.fixed.length ? s.fixed[0].level : -1;
        for (let l = types.length - 1; l > blocked; l--) {
          const due = s.last[l] + types[l].interval;
          if (due <= x) { queue.push({ s, t: types[l], due }); break; }
        }
      }
      // сначала самые просроченные, при равенстве — старший вид
      if (queue.length > 1) queue.sort((a, b) => a.due - b.due || b.t.level - a.t.level);
      for (const q of queue) if (fits(q.s, q.t, x)) begin(q.s, q.t, x, q.due, false);
    }

    // Дежурный WG: когда в парке есть вагоны, но ни один WG не на ТО, остаётся последний WG, прошедший ТО
    const standby = [];
    let maxInDepot = 0, noWGSlots = 0;
    const wgEvents = events.filter(e => e.wtype === 'WG').sort((a, b) => a.slot + a.dur - (b.slot + b.dur));
    let cur = hasWG ? st.find(s => s.wg).id : null, k = 0;
    for (let x = 0; x < slots; x++) {
      while (k < wgEvents.length && wgEvents[k].slot + wgEvents[k].dur <= x) cur = wgEvents[k++].wagon;
      const need = jobs[x] > 0 && wgJobs[x] === 0;
      if (need && needWG) {
        if (!cur) noWGSlots++;
        else {
          const p = standby[standby.length - 1];
          if (p && p.wagon === cur && p.to === x) p.to++;
          else standby.push({ wagon: cur, from: x, to: x + 1 });
        }
      }
      maxInDepot = Math.max(maxInDepot, jobs[x] + (need && reserve ? 1 : 0));
    }

    return { events, standby, slots, types, start, perDay: PER_DAY, slotHours: SLOT_H, maxGap: types.length ? types[0].interval : 0, maxInDepot, noWGSlots, hasWG };
  }

  const api = { buildPlan, slotOf, slotDate, SLOT_H, PER_DAY };
  if (typeof module !== 'undefined') module.exports = api;
  else root.Planner = api;
})(this);
