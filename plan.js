// Планировщик ТО вагонов: симуляция шагами по 6 часов на весь горизонт.
// Парк работает заходами: не больше `places` вагонов одновременно, среди них обязательно генераторный WG,
// который приходит на своё ТО и остаётся источником питания, пока в парке есть другие вагоны.
// Чтобы парк был заполнен (минимум `minFill`), ТО можно сделать раньше срока, но не больше чем на `pullDays` дней.
// `marginDays` — вагон встаёт в очередь заранее, чтобы занятый парк не сорвал правило «не больше N дней между ТО».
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
  function buildPlan({ wagons, strategy, start, years, fixed = [], places = 10, needWG = true, minFill = 0, pullDays = 0, marginDays = 0 }) {
    const slots = Math.round(years * 365.25) * PER_DAY;
    const pull = Math.round(pullDays * PER_DAY);
    const margin = Math.round(marginDays * PER_DAY);
    const types = strategy.filter(s => +s.intervalDays > 0).map((s, level) => ({
      code: s.code,
      level,
      interval: Math.round(+s.intervalDays * PER_DAY),
      dur: Math.max(1, Math.ceil(+s.hours / SLOT_H)),
    }));
    const events = [], standby = [], groups = [];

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

    // Какое ТО делать, если вагон заходит в парк в слот x.
    // Заходит, если ближайший срок наступил (mustBeDue) или наступит в пределах window.
    // Делаем самый старший вид, чей срок наступает в пределах window — иначе после раннего S2 через пару дней пришлось бы делать S3.
    const blockedOf = s => s.fixed.length ? s.fixed[0].level : -1; // до ручной даты этот вид и младшие не планируем
    const firstDue = s => {
      let first = Infinity;
      for (let l = blockedOf(s) + 1; l < types.length; l++) first = Math.min(first, s.last[l] + types[l].interval);
      return first;
    };
    const pick = (s, x, window, mustBeDue) => {
      const blocked = blockedOf(s), first = firstDue(s);
      if (first === Infinity || first > (mustBeDue ? x + margin : x + window)) return null;
      const limit = Math.max(x, first) + window;
      for (let l = types.length - 1; l > blocked; l--) {
        const due = s.last[l] + types[l].interval;
        if (due <= limit) return { s, t: types[l], due, first };
      }
      return null;
    };

    const inside = new Set(); // вагоны в парке
    let power = null;         // WG, который даёт питание
    let maxInDepot = 0, noWGSlots = 0, busySlots = 0, filledSum = 0, fullSlots = 0;

    for (let x = 0; x < slots; x++) {
      for (const s of inside) if (s !== power && s.free <= x) inside.delete(s);
      // питание может дать другой WG, который ещё на ТО: тогда свободный WG уходит и освобождает место
      if (power && power.free <= x) {
        const other = [...inside].find(s => s.wg && s !== power && s.free > x);
        if (other) {
          if (power.free < x) standby.push({ wagon: power.id, from: power.free, to: x });
          inside.delete(power);
          power = other;
        }
      }

      const startJob = (s, t, due, isFixed) => {
        if (s === power && s.free < x) standby.push({ wagon: s.id, from: s.free, to: x });
        events.push({
          idx: events.length, wagon: s.id, wtype: s.type, code: t.code, level: t.level,
          slot: x, dur: t.dur, due, delay: Math.max(0, x - due), early: Math.max(0, due - x), gap: x - s.prev, fixed: isFixed,
        });
        for (let i = 0; i <= t.level; i++) s.last[i] = x;
        s.prev = x;
        s.free = x + t.dur;
        inside.add(s);
        if (s.wg && !power && needWG) power = s;
      };
      const room = () => places - inside.size;
      const available = s => !inside.has(s) && s.free <= x && x >= s.acc && !s.fixed.length;

      // 1. ручные даты важнее ограничений
      for (const s of st) {
        if (s.fixed.length && s.fixed[0].slot === x) {
          const f = s.fixed.shift(), t = types[f.level];
          startJob(s, t, s.last[f.level] + t.interval, true);
        }
      }

      // 2. кому ТО уже пора
      const due = [];
      for (const s of st) {
        if ((inside.has(s) && s !== power) || s.free > x || x < s.acc) continue;
        const q = pick(s, x, pull, true);
        if (q) due.push(q);
      }
      due.sort((a, b) => a.first - b.first || b.t.level - a.t.level);
      const opening = inside.size === 0 && due.length > 0;

      // 3. сначала WG — без него заход не начинаем
      if ((due.length || inside.size) && needWG && hasWG && !power) {
        // нет WG со сроком — берём WG с ближайшим сроком и делаем его ТО раньше
        const wg = st.filter(s => s.wg && available(s) && firstDue(s) < Infinity).sort((a, b) => firstDue(a) - firstDue(b))[0];
        const q = due.find(q => q.s.wg) || (wg && pick(wg, Math.max(x, firstDue(wg)), pull, true));
        if (q && (room() > 0 || inside.has(q.s))) startJob(q.s, q.t, q.due, false);
      }
      const canWork = !needWG || !hasWG || power;
      let waiting = 0;
      if (canWork) {
        for (const q of due) {
          if (q.s.free > x) continue; // уже начал ТО в этом слоте
          if (q.s === power || room() > 0) startJob(q.s, q.t, q.due, false);
          else waiting++;
        }
        // 4. парк недозаполнен — подтягиваем ближайшие ТО раньше срока
        // и при открытии захода, и пока парк работает (вагон на 48 ч ТО не должен стоять почти один)
        if ((due.length || inside.size) && inside.size < minFill) {
          const pool = st.filter(available).map(s => pick(s, x, pull, false)).filter(Boolean).sort((a, b) => a.first - b.first);
          for (const q of pool) { if (inside.size >= Math.min(minFill, places)) break; startJob(q.s, q.t, q.due, false); }
        }
      } else waiting = due.length;
      if (opening && inside.size) groups.push(inside.size);

      if (inside.size) {
        busySlots++;
        filledSum += inside.size;
        if (inside.size >= minFill) fullSlots++;
        if (needWG && !power) noWGSlots++;
      }
      maxInDepot = Math.max(maxInDepot, inside.size);

      // 5. WG уходит, когда все остальные закончили и никто не ждёт
      if (power && !waiting && [...inside].every(s => s.free <= x + 1)) {
        if (power.free < x + 1) standby.push({ wagon: power.id, from: power.free, to: x + 1 });
        inside.delete(power);
        power = null;
      }
    }

    return {
      events, standby, groups, slots, types, start, perDay: PER_DAY, slotHours: SLOT_H,
      maxGap: types.length ? types[0].interval : 0, maxInDepot, noWGSlots, hasWG,
      avgFill: busySlots ? filledSum / busySlots : 0, fullShare: busySlots ? fullSlots / busySlots : 0,
    };
  }

  const api = { buildPlan, slotOf, slotDate, SLOT_H, PER_DAY };
  if (typeof module !== 'undefined') module.exports = api;
  else root.Planner = api;
})(this);
