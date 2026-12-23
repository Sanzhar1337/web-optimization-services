// Планировщик ТО вагонов: симуляция шагами по 1 часу на весь горизонт.
// Парк работает заходами: не больше `places` вагонов одновременно, среди них ровно один генераторный WG,
// который приходит на своё ТО и остаётся источником питания, пока в парке есть другие вагоны.
// Заходы (`batchesPerWeek` > 0): вагоны заходят партиями — не больше одного захода в день и `batchesPerWeek` в неделю;
// в заход берутся все, кому пора, и до `minFill` добираются ближайшие по сроку (не раньше чем за `pullDays` дней).
// Без заходов (0) парк дозаполняется в любой момент, пока работает.
// `marginDays` — вагон встаёт в очередь заранее, чтобы занятый парк не сорвал правило «не больше N дней между ТО».
// `work` — режим работы бригад: ТО начинается и идёт только в рабочие часы, длительность ТО — в рабочих часах.
// Работает и в браузере (window.Planner), и в Node (require) — для тестов.
(function (root) {
  const SLOT_H = 1; // ТО на 5,5 ч занимает 6 ч

  const PER_DAY = 24 / SLOT_H;
  const SLOT_MS = SLOT_H * 36e5;
  const slotOf = (date, start) => Math.floor((date - start) / SLOT_MS);
  const slotDate = (x, start) => new Date(start.getTime() + x * SLOT_MS);

  // wagons:   [{ id, type: 'WG'|'WL'|'WS'|'WSb', accepted: Date, last?: { [code]: Date } }]
  // strategy: [{ code, intervalDays, hours }] — от младшего вида к старшему; intervalDays <= 0 — вид не планируется.
  //           Старший вид заменяет младшие и обнуляет их отсчёт. Интервал младшего вида = макс. дней между любыми ТО.
  // fixed:    [{ wagon, code, date: Date }] — ручные корректировки: ТО начинается именно тогда
  // work:     { onDays, offDays, crews, shifts, startHour, hours } — бригада работает onDays и отдыхает offDays, бригады идут
  //           друг за другом со сдвигом на onDays (2/2 и 2 бригады = каждый день); shifts смен подряд по hours часов
  //           начиная с startHour (2 смены по 12 ч = круглосуточно), на каждую смену свой набор из crews бригад.
  //           Цикл отсчитывается от понедельника недели начала плана (5/2 = пн–пт). Не задан — круглосуточно.
  function buildPlan({ wagons, strategy, start, years, fixed = [], places = 10, needWG = true, minFill = 0, pullDays = 0, marginDays = 0, weekLimit = 0, batchesPerWeek = 0, work = null }) {
    const slots = Math.round(years * 365.25) * PER_DAY;
    const cal = calendar(work, start, slots);
    const pull = Math.round(pullDays * PER_DAY);
    const margin = Math.round(marginDays * PER_DAY);
    const types = strategy.filter(s => +s.intervalDays > 0).map((s, level) => ({
      code: s.code,
      level,
      interval: Math.round(+s.intervalDays * PER_DAY),
      dur: Math.max(1, Math.ceil(+s.hours / SLOT_H)),
      ramp: Math.max(0, Math.round(+s.ramp || 0)),
    }));
    const events = [], standby = [], groups = [];
    // Лимит вагонов в календарную неделю (пн–вс). Ранние ТО (для заполнения парка) расходуют лимит
    // равномерно по неделе, чтобы к концу недели осталось место тем, кому ТО действительно пора.
    const WEEK = 7 * PER_DAY;
    const weekOff = cal.weekOff;
    const weekUsed = new Uint16Array(Math.ceil((slots + weekOff) / WEEK) + 1);
    const weekBatches = new Uint16Array(weekUsed.length), dayBatches = new Uint8Array(weekUsed.length * 7);
    const batchesPerDay = Math.ceil(batchesPerWeek / 7);
    // Плавный рост (ramp > 0): за неделю вида ТО не больше, чем на прошлой неделе + ramp.
    // Давно не делали (0 на прошлой неделе) — начинаем с ramp и наращиваем, чтобы бригада привыкла к нагрузке.
    const weekType = types.map(() => new Uint16Array(weekUsed.length));
    const capped = (l, x) => {
      if (!types[l].ramp) return false;
      const wk = Math.floor((x + weekOff) / WEEK);
      return weekType[l][wk] >= (wk > 0 ? weekType[l][wk - 1] : 0) + types[l].ramp;
    };
    const batchOk = x => !batchesPerWeek || (dayBatches[Math.floor((x + weekOff) / PER_DAY)] < batchesPerDay
      && weekBatches[Math.floor((x + weekOff) / WEEK)] < batchesPerWeek);
    const weekOk = (x, early) => {
      if (!weekLimit) return true;
      const used = weekUsed[Math.floor((x + weekOff) / WEEK)];
      return early ? used < weekLimit * (((x + weekOff) % WEEK) + 1) / WEEK : used < weekLimit;
    };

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
    const fixedSlots = new Set(st.flatMap(s => s.fixed.map(f => f.slot)));
    const hasWG = st.some(s => s.wg);

    // Какое ТО делать, если вагон заходит в парк в слот x.
    // Заходит, если ближайший срок наступил (mustBeDue) или наступит в пределах window.
    // Делаем самый старший вид, чей срок наступает в пределах window — иначе после раннего S2 через пару дней пришлось бы делать S3.
    const maxDur = Math.max(0, ...types.map(t => t.dur));
    const blockedOf = s => s.fixed.length ? s.fixed[0].level : -1; // до ручной даты этот вид и младшие не планируем
    const firstDue = s => {
      let first = Infinity;
      for (let l = blockedOf(s) + 1; l < types.length; l++) first = Math.min(first, s.last[l] + types[l].interval);
      return first;
    };
    const pick = (s, x, window, mustBeDue) => {
      const blocked = blockedOf(s), first = firstDue(s);
      // WG может ждать смены, пока текущий WG на самом долгом ТО, — поэтому у него запас больше
      const m = margin + (needWG && s.wg ? maxDur : 0);
      if (first === Infinity || first > (mustBeDue ? x + m : x + window)) return null;
      const limit = Math.max(x, first) + window;
      let deferred = false;
      for (let l = types.length - 1; l > blocked; l--) {
        const due = s.last[l] + types[l].interval;
        if (due > limit) continue;
        if (capped(l, x)) { deferred = true; continue; }
        return { s, t: types[l], due, first, deferred };
      }
      // все подходящие виды упёрлись в плавный рост: если пора младшему ТО — делаем его, иначе вагон ждёт
      if (mustBeDue && blocked < 0 && s.last[0] + types[0].interval <= x + m && !capped(0, x)) return { s, t: types[0], due: s.last[0] + types[0].interval, first, deferred: true };
      return null;
    };

    const inside = new Set(); // вагоны в парке
    let power = null;         // WG, который даёт питание
    let maxInDepot = 0, maxWG = 0, noWGSlots = 0, busySlots = 0, filledSum = 0;

    for (let x = 0; x < slots; x++) {
      for (const s of inside) if (s !== power && s.free <= x) inside.delete(s);
      const open = cal.work[x] === 1 && batchOk(x); // можно начинать ТО: рабочий час и заход разрешён
      if (!open && !fixedSlots.has(x)) { // ничего не начинается — только учёт и уход WG
        tally(x, 0);
        continue;
      }
      // в парке ровно один WG: если другому WG пора на ТО, а текущий своё закончил — они меняются
      if (power && power.free <= x && open && st.some(s => s.wg && s !== power && !inside.has(s) && s.free <= x && x >= s.acc && pick(s, x, pull, true))) {
        if (power.free < x) standby.push({ wagon: power.id, from: power.free, to: x });
        inside.delete(power);
        power = null;
      }

      const startJob = (s, t, due, isFixed, deferred = false) => {
        if (s === power && s.free < x) standby.push({ wagon: s.id, from: s.free, to: x });
        events.push({
          idx: events.length, wagon: s.id, wtype: s.type, code: t.code, level: t.level,
          slot: x, dur: cal.endOf(x, t.dur) - x, work: t.dur, due, delay: Math.max(0, x - due), early: Math.max(0, due - x), gap: x - s.prev, fixed: isFixed, deferred,
        });
        for (let i = 0; i <= t.level; i++) s.last[i] = x;
        s.prev = x;
        s.free = cal.endOf(x, t.dur);
        weekUsed[Math.floor((x + weekOff) / WEEK)]++;
        weekType[t.level][Math.floor((x + weekOff) / WEEK)]++;
        inside.add(s);
        if (s.wg && !power && needWG) power = s;
      };
      const room = () => places - inside.size;
      // выбор делали до того, как в этом слоте начали другие ТО, — лимит плавного роста мог уже кончиться
      const recheck = (q, at, mustBeDue) => q && (capped(q.t.level, x) ? pick(q.s, at, pull, mustBeDue) : q);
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
      // WG, попавший в очередь только благодаря своему увеличенному запасу, один заход не открывает
      if (!inside.size && due.every(q => q.s.wg && q.first > x + margin)) due.length = 0;
      const opening = inside.size === 0 && due.length > 0;

      const before = events.length;
      // 3. сначала WG — без него заход не начинаем
      if ((due.length || inside.size) && needWG && hasWG && !power && open) {
        // нет WG со сроком — берём WG с ближайшим сроком и делаем его ТО раньше
        const wg = st.filter(s => s.wg && available(s) && firstDue(s) < Infinity).sort((a, b) => firstDue(a) - firstDue(b))[0];
        const dueWG = due.find(q => q.s.wg);
        const q = dueWG ? recheck(dueWG, x, true) : wg && recheck(pick(wg, Math.max(x, firstDue(wg)), pull, true), Math.max(x, firstDue(wg)), true);
        if (q && (room() > 0 || inside.has(q.s)) && weekOk(x, false)) startJob(q.s, q.t, q.due, false, q.deferred);
      }
      const canWork = (!needWG || !hasWG || power) && open;
      let waiting = 0;
      if (canWork) {
        for (const q of due) {
          if (q.s.free > x) continue; // уже начал ТО в этом слоте
          if (needWG && q.s.wg && q.s !== power) { waiting++; continue; } // второй WG ждёт смены
          const r = recheck(q, x, true);
          if (r && (q.s === power || room() > 0) && weekOk(x, false)) startJob(r.s, r.t, r.due, false, r.deferred);
          else waiting++;
        }
        // 4. парк недозаполнен — подтягиваем ближайшие ТО раньше срока: в режиме заходов только в момент захода,
        // иначе и пока парк работает (вагон на 48 ч ТО не должен стоять почти один)
        if ((due.length || (inside.size && !batchesPerWeek)) && inside.size < minFill) {
          const pool = st.filter(s => available(s) && !(needWG && s.wg)).map(s => pick(s, x, pull, false)).filter(Boolean).sort((a, b) => a.first - b.first);
          for (const q of pool) {
            if (inside.size >= Math.min(minFill, places) || !weekOk(x, true)) break;
            const r = recheck(q, x, false);
            if (r) startJob(r.s, r.t, r.due, false, r.deferred);
          }
        }
      } else waiting = due.length;
      const started = events.length - before;
      if (batchesPerWeek ? started > 0 : opening && inside.size) groups.push({ slot: x, size: batchesPerWeek ? started : inside.size });
      if (batchesPerWeek && started) { dayBatches[Math.floor((x + weekOff) / PER_DAY)]++; weekBatches[Math.floor((x + weekOff) / WEEK)]++; }

      tally(x, waiting);
    }

    function tally(x, waiting) {
      if (inside.size) {
        busySlots++;
        filledSum += inside.size;
        if (needWG && !power) noWGSlots++;
      }
      maxInDepot = Math.max(maxInDepot, inside.size);
      let wgIn = 0;
      for (const s of inside) if (s.wg) wgIn++;
      maxWG = Math.max(maxWG, wgIn);
      // 5. WG уходит, когда все остальные закончили и никто не ждёт
      if (power && !waiting && [...inside].every(s => s.free <= x + 1)) {
        if (power.free < x + 1) standby.push({ wagon: power.id, from: power.free, to: x + 1 });
        inside.delete(power);
        power = null;
      }
    }

    return {
      events, standby, groups, slots, types, start, perDay: PER_DAY, slotHours: SLOT_H,
      maxGap: types.length ? types[0].interval : 0, maxInDepot, maxWG, noWGSlots, hasWG,
      maxWeek: Math.max(0, ...weekUsed), maxWeekBatches: Math.max(0, ...weekBatches), avgFill: busySlots ? filledSum / busySlots : 0,
      crewOf: cal.crewOf, shiftOf: cal.shiftOf, shifts: cal.shifts, workHoursWeek: cal.workHoursWeek, crewHoursWeek: cal.crewHoursWeek,
    };
  }

  // Рабочий календарь: work[x] = 1 в рабочий час, endOf(x, n) — когда закончится работа на n рабочих часов, начатая в x
  function calendar(work, start, slots) {
    const weekOff = ((start.getUTCDay() + 6) % 7) * PER_DAY + Math.floor(start.getUTCHours() / SLOT_H);
    const on = Math.max(1, +(work && work.onDays) || 1), cycle = on + Math.max(0, +(work && work.offDays) || 0);
    const crews = work ? Math.max(1, Math.round(+work.crews || 1)) : 1;
    const shifts = work ? Math.max(1, Math.round(+work.shifts || 1)) : 1;
    const shiftLen = work ? Math.min(PER_DAY, Math.max(1, Math.round(+work.hours / SLOT_H))) : PER_DAY;
    const len = Math.min(PER_DAY, shifts * shiftLen);
    const from = work ? Math.round((+work.startHour || 0) / SLOT_H) % PER_DAY : 0;
    const crewOn = (d, b) => (((d - b * on) % cycle) + cycle) % cycle < on;
    // смена (0..shifts-1) и бригада, работающие в слот x; -1 — нерабочее время
    const shiftOf = x => {
      if (!work) return 0;
      const t = x + weekOff - from, d = Math.floor(t / PER_DAY), off = t - d * PER_DAY;
      if (off >= len) return -1;
      for (let b = 0; b < crews; b++) if (crewOn(d, b)) return Math.floor(off / shiftLen);
      return -1;
    };
    const crewOf = x => {
      const sh = shiftOf(x);
      if (sh < 0 || !work) return sh;
      const d = Math.floor((x + weekOff - from) / PER_DAY);
      for (let b = 0; b < crews; b++) if (crewOn(d, b)) return sh * crews + b;
      return -1;
    };
    const workArr = new Uint8Array(slots), cum = new Int32Array(slots + 1);
    for (let x = 0; x < slots; x++) { workArr[x] = crewOf(x) >= 0 ? 1 : 0; cum[x + 1] = cum[x] + workArr[x]; }
    const endOf = (x, n) => {
      if (cum[slots] - cum[x] < n) return slots + (n - (cum[slots] - cum[x]));
      let lo = x + 1, hi = slots; // минимальный e: cum[e] - cum[x] >= n
      while (lo < hi) { const mid = (lo + hi) >> 1; if (cum[mid] - cum[x] >= n) hi = mid; else lo = mid + 1; }
      return lo;
    };
    // часы работы парка и бригадо-часы в неделю (в среднем за цикл режима, считая с понедельника)
    const days = cycle * 7;
    let open = 0, crewH = 0;
    for (let d = 0; d < days; d++) {
      let n = 0;
      for (let b = 0; b < crews; b++) if (crewOn(d, b)) n++;
      if (n) open += len; crewH += n * len;
    }
    return { work: workArr, endOf, crewOf, shiftOf, shifts, weekOff, workHoursWeek: open * SLOT_H / cycle, crewHoursWeek: crewH * SLOT_H / cycle };
  }

  const api = { buildPlan, slotOf, slotDate, SLOT_H, PER_DAY };
  if (typeof module !== 'undefined') module.exports = api;
  else root.Planner = api;
})(this);
