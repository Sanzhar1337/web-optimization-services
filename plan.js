// Планировщик ТО вагонов: симуляция шагами по 1 часу на весь горизонт.
// Правила:
//  1. Между любыми двумя ТО вагона от N до N + tolDays дней (N — период младшего вида): «окно» 15–17 дней.
//  2. Порядок ТО — строгая цепочка: S2, S3, S2, S3, S2, S4, S2, S3, S2, S3, S2, S6, … Старшее ТО включает работы младших, поэтому
//     на своём шаге идёт вместо них. Периоды видов — из файла «ТО.xlsx»: S3 30, S4 90, S6 180, S7 360 дней, S8 два года.
//  3. Круг: у каждого вагона свой постоянный день в цикле из 15–17 дней (сколько дней — выбирается по числу вагонов и мест),
//     поэтому заходов каждый день поровну. На старте длинные ТО вагонов, принятых в одни недели, разводятся по разным дням.
//     Нет подачи каждый день (5/2) — круга нет, очередь по крайнему сроку.
//  4. В цехе не больше `places` вагонов и в каждой смене не меньше `minWG` генераторных WG. Если сменить их некем,
//     WG, закончившие ТО, остаются до прихода следующих. exactWG — WG ровно minWG: генераторные идут своей очередью, один
//     сменяет другого, а длинное ТО WG получает, только если остальные WG после этого успевают в срок (иначе S4 или S3).
//     Капитальные ТО (R1, R2, R3 — период больше 1000 дней) в цепочку не входят: их срок — годовщины приёмки (4, 8, 12 лет),
//     делаются вместо очередного длинного ТО за полгода-год до срока, чтобы вагоны одной поставки разошлись по времени.
//     R включает S6–S8. WG на R питание не даёт: рядом в это время работает второй WG.
//  5. Если впереди «волна» (вагонов со сроком больше, чем парк успеет принять), часть берётся раньше окна,
//     но не раньше чем за `pullDays` дней.
//  6. Ручной перенос важнее плана: место под него бронируется заранее, остальные вагоны расставляются вокруг.
//  7. Вагон вне эксплуатации (`off`) на ТО не ставим. Пока он стоит, срок не идёт; вернулся — сразу на ТО, если срок уже вышел.
//  8. Если передан прежний план (`keep`), остальные вагоны держатся своих прежних заходов и сдвигаются, только если мешают.
// Работает и в браузере (window.Planner), и в Node (require) — для тестов.
(function (root) {
  const SLOT_H = 1; // шаг расчёта, ч

  const PER_DAY = 24 / SLOT_H;
  const MAJOR_EARLY = 360, MAJOR_EARLY_WG = 120; // за сколько дней до срока можно начать R: вагоны одной поставки иначе пришли бы разом
  const SLOT_MS = SLOT_H * 36e5;
  const slotOf = (date, start) => Math.floor((date - start) / SLOT_MS);
  const slotDate = (x, start) => new Date(start.getTime() + x * SLOT_MS);

  // Дата последнего ТО вида t к началу плана, если фактической нет: цикл шёл точно по графику от приёмки
  // ref — к какому часу (0 — начало плана)
  const idealSlot = (acc, interval, ref = 0) => acc >= ref ? acc : acc + Math.floor((ref - acc) / interval) * interval;

  // wagons:   [{ id, type: 'WG'|'WL'|'WS'|'WSb', accepted: Date, last?: { [code]: Date }, off?: [{ from: Date, to?: Date }] }]
  //           off — периоды вне эксплуатации; to — день возвращения, не задан — пока не вернулся
  // strategy: [{ code, intervalDays, shifts, ramp }] — от младшего вида к старшему; intervalDays <= 0 — вид не планируется.
  //           shifts — за сколько смен делается ТО. По часам внутри смены не считаем: вагон, поданный до начала смены,
  //           готов к последней уборке этой смены (подан в 05:00, смена 07–19 — забирают в 16:00), двухсменный — на смену позже.
  //           ramp > 0 — плавный рост: за неделю этого вида не больше, чем на прошлой неделе + ramp.
  // fixed:    [{ wagon, code, date: Date, from?: Date }] — ручные переносы: ТО начинается именно тогда; from — где оно стояло
  //           в плане. Между from и date вагон считается недоступным, до from он обслуживается как обычно.
  // frozen:   [{ wagon, code, date: Date }] — уже прошедшие ТО; до frozenUntil план не пересчитывается
  // keep:     [{ wagon, code, slot }] — события плана без переносов: к ним прижимаемся, чтобы не двигать лишние вагоны
  // work:     { onDays, offDays, crews, shifts, startHour, hours } — бригада работает onDays и отдыхает offDays, бригады идут
  //           друг за другом со сдвигом на onDays (2/2 и 2 бригады = каждый день); shifts смен подряд по hours часов
  //           начиная с startHour (2 смены по 12 ч = круглосуточно), на каждую смену свой набор из crews бригад.
  //           Цикл отсчитывается от понедельника недели начала плана (5/2 = пн–пт). Не задан — круглосуточно.
  // exchangeHours: [5, 16] — заказчик подаёт и забирает вагоны только в эти часы. Подаём в последний час перед началом смены:
  //           при работе 07–19 вагоны заходят в 05:00, а 16:00 — только уборка. Пусто — подача к началу смены, уборка в любой час.
  // batchesPerWeek: 0 — вагоны заходят в любой рабочий час (или час подачи), иначе партиями с этим лимитом.
  // Интервал больше «N + tolDays» недопустим. Длинное ТО (на две смены) начинаем, только если после этого все остальные успевают
  // в срок (см. safe). Чем больше запас `margin` в этой проверке, тем надёжнее правило, но тем меньше места длинным ТО, —
  // берём наименьший запас, при котором опозданий нет. Не хватает мест — план с наименьшим числом опозданий.
  function buildPlan(args) {
    const own = new Set((args.fixed || []).map(f => f.wagon)); // ручной перенос может нарушить правило только у своего вагона
    let best = null;
    // круг подбирается перебором: пробуем несколько начал на полтора года вперёд и берём то, где меньше отложенных ТО
    let seed = args.seed;
    if (!seed) {
      const from = args.frozenUntil ? Math.max(0, (args.frozenUntil - args.start) / 864e5 / 365.25) : 0;
      let top = Infinity;
      for (const n of [7, 11, 23, 37]) {
        const p = simulate({ ...args, margin: 0, seed: n, years: Math.min(args.years, from + 1.5) }), cost = p.events.reduce((m, e) => m + (e.gap > p.maxGap && !e.past ? 1000 : 0) + (e.deferred ? 1 : 0), 0);
        if (cost < top) { top = cost; seed = n; }
        if (!p.fresh || !cost) break; // все вагоны уже на своих местах — подбирать нечего
      }
    }
    const attempt = (margin, tight) => {
      const p = simulate({ ...args, margin, seed, tight });
      Object.assign(p, { margin, seed, tight });
      p.late = p.events.filter(e => e.gap > p.maxGap && !e.past && !own.has(e.wagon));
      p.over = p.late.length;
      p.fixable = p.late.filter(e => !args.exactWG || e.wtype !== 'WG').length; // очередь WG от запаса мест не меняется
      if (!best || p.over < best.over) best = p;
      return p;
    };
    // кто-то опоздал — в дни перед опозданием строже пускаем длинные ТО и считаем заново; остальные дни не трогаем
    let tight = args.tight || {};
    for (let i = 0; i < 8; i++) {
      const p = attempt(args.margin || 0, tight);
      if (!p.fixable || p.over > p.events.length * 0.005) break;
      tight = { ...tight };
      for (const e of p.late) for (let d = 1; d <= 3; d++) { const k = Math.floor(e.slot / PER_DAY) - d; tight[k] = (tight[k] || 0) + 1; }
    }
    if (best.fixable && best.over <= best.events.length * 0.5) for (const margin of [0.5, 1, 1.5, 2]) if (margin > (args.margin || 0) && !attempt(margin, {}).fixable) break;
    return best;
  }

  function simulate({ margin = 0, seed = 7, circle = null, tight = {}, wagons, strategy, start, years, fixed = [], frozen = [], frozenUntil = null, keep = null, places = 10, needWG = true, minWG = 1, exactWG = false, pullDays = 0, tolDays = 0, weekLimit = 0, batchesPerWeek = 0, work = null, exchangeHours = [] }) {
    const slots = Math.round(years * 365.25) * PER_DAY;
    const exch = new Set(exchangeHours.map(h => Math.round(+h / SLOT_H) % PER_DAY));
    const cal = calendar(work, start, slots, exch);
    const pull = Math.round(pullDays * PER_DAY), tol = Math.round(tolDays * PER_DAY);
    const types = strategy.filter(s => +s.intervalDays > 0).map((s, level) => ({
      code: s.code,
      level,
      interval: Math.round(+s.intervalDays * PER_DAY),
      dur: Math.max(1, Math.round(+s.shifts || 1)), // смен
      ramp: Math.max(0, Math.round(+s.ramp || 0)),
    }));
    const base = types.length ? types[0].interval : 0, maxGap = base + tol;
    // капитальные ТО — от nT и старше, в цепочке только виды младше nT
    const firstMajor = types.findIndex(t => t.interval > 1000 * PER_DAY), nT = firstMajor > 0 ? firstMajor : types.length;
    const majorEvery = types.map((t, l) => l < nT ? 0 : Math.max(1, Math.round(t.interval / types[nT].interval)));
    const majorLevel = n => { let l = types.length - 1; while (l > nT && n % majorEvery[l]) l--; return l; };
    // Цепочка заходов: S2, S3, S2, S3, S2, S4, … — на месте pos стоит самый старший вид, чей период делится на этот шаг
    const every = types.map(t => Math.max(1, Math.round(t.interval / base)));
    // до начала цепочки (вагону добавили заходы в запас) — только S2 и S3
    const levelAt = pos => { let l = pos > 0 ? nT - 1 : Math.min(1, nT - 1); while (l > 0 && pos % every[l]) l--; return l; };
    const nearPos = (level, est) => { // ближайшее к est место цепочки, где стоит этот вид
      level = Math.min(level, nT - 1); // после R цепочка идёт как после самого старшего S
      for (let d = 0; d <= every[nT - 1]; d++) { if (levelAt(est + d) === level) return est + d; if (est - d > 0 && levelAt(est - d) === level) return est - d; }
      return est;
    };
    const events = [], groups = [];

    // ---------- календарь подач и недельные лимиты ----------
    const WEEK = 7 * PER_DAY, weekOff = cal.weekOff;
    const weekOf = x => Math.floor((x + weekOff) / WEEK), dayOf = x => Math.floor((x + weekOff) / PER_DAY);
    const nWeeks = Math.ceil((slots + weekOff) / WEEK) + 1;
    const weekUsed = new Uint16Array(nWeeks), weekBatches = new Uint16Array(nWeeks), dayBatches = new Uint8Array(nWeeks * 7);
    const weekBooked = new Uint16Array(nWeeks); // ручные переносы, которые на этой неделе ещё впереди
    const weekType = types.map(() => new Uint16Array(nWeeks));
    const isDoor = x => !exch.size || exch.has((x + weekOff) % PER_DAY); // можно забрать вагон
    const doorAt = new Int32Array(slots + 1); // ближайшая подача не раньше x
    doorAt[slots] = slots;
    for (let x = slots - 1; x >= 0; x--) doorAt[x] = isDoor(x) ? x : doorAt[x + 1];
    const nextDoor = x => x >= slots ? x : doorAt[x];
    const isEntry = x => isDoor(x) && cal.begin(x) < nextDoor(x + 1); // подача: до следующего часа обмена начнётся смена
    const entryAt = new Int32Array(slots + 1);
    entryAt[slots] = slots;
    for (let x = slots - 1; x >= 0; x--) entryAt[x] = isEntry(x) ? x : entryAt[x + 1];
    const nextEntry = x => x >= slots ? x : entryAt[x];
    const batchesPerDay = exch.size ? Math.min(exch.size, Math.max(1, Math.ceil(batchesPerWeek / 7))) : Math.ceil(batchesPerWeek / 7);
    const batchOk = x => !batchesPerWeek || (dayBatches[dayOf(x)] < batchesPerDay && weekBatches[weekOf(x)] < batchesPerWeek);
    // Несрочные вагоны расходуют недельный лимит равномерно по дням, чтобы к воскресенью осталось место срочным
    const weekOk = (x, urgent) => {
      if (!weekLimit) return true;
      const wk = weekOf(x), day = dayOf(x) - wk * 7 + 1;
      return weekUsed[wk] + weekBooked[wk] < (urgent ? weekLimit : weekLimit * day / 7);
    };
    const capped = (l, x) => {
      if (!types[l].ramp) return false;
      const wk = weekOf(x);
      return weekType[l][wk] >= (wk > 0 ? weekType[l][wk - 1] : 0) + types[l].ramp;
    };

    // ---------- вагоны ----------
    const kept = new Map(); // вагон -> его заходы в прежнем плане
    if (keep) for (const e of keep) { if (!kept.has(e.wagon)) kept.set(e.wagon, []); kept.get(e.wagon).push(e); }
    const cut = frozenUntil ? slotOf(frozenUntil, start) : 0; // до этого слота — только прошедшие ТО
    const doorHour = nextEntry(0) % PER_DAY; // в истории только даты: считаем, что вагон подавали в обычный час
    const pastJobs = new Map(); // вагон -> его прошедшие ТО
    for (const f of frozen) { if (!pastJobs.has(f.wagon)) pastJobs.set(f.wagon, []); pastJobs.get(f.wagon).push(f); }
    const st = wagons.map((w, n) => {
      const acc = slotOf(w.accepted, start);
      // вагон внесли на сайт, когда он уже ездил: прошедших ТО в плане нет, поэтому считаем, что до сегодня они шли по графику
      const ref = cut > 0 && !pastJobs.has(w.id) ? cut : 0;
      const last = types.map(t => {
        const h = w.last && w.last[t.code];
        // дата прошлого ТО правдоподобна, только если от приёмки до неё прошло хотя бы полцикла этого вида
        // (S8 через 12 дней после приёмки невозможен) — иначе игнорируем и считаем цикл от приёмки
        return (h && plausible(w, t, h) ? slotOf(h, start) : idealSlot(acc, t.interval, ref)) + doorHour;
      });
      const toJob = (f, past) => ({ level: types.findIndex(t => t.code === f.code), slot: slotOf(f.date, start), past,
        // вагон не трогаем от прежней даты до новой; до прежней — за полцикла, чтобы не сделать ТО дважды подряд
        hold: Math.min(slotOf(f.from || f.date, start), slotOf(f.date, start)) - Math.floor(base / 2) });
      const jobs = [...fixed.filter(f => f.wagon === w.id).map(f => toJob(f, false)), ...(pastJobs.get(w.id) || []).map(f => toJob(f, true))]
        .filter(f => f.level >= 0 && f.slot < slots).sort((a, b) => a.slot - b.slot);
      const before = [];
      while (jobs.length && jobs[0].slot < 0) { // переносы до начала плана — это история
        const f = jobs.shift();
        for (let i = 0; i <= f.level; i++) last[i] = Math.max(last[i], f.slot);
        before.push({ level: f.level, x: f.slot });
      }
      for (let i = last.length - 2; i >= 0; i--) last[i] = Math.max(last[i], last[i + 1]);
      // место в цепочке: от приёмки по 15 дней на шаг; введённые даты и ТО до начала плана его уточняют
      const known = [...types.flatMap(t => { const h = w.last && w.last[t.code]; return h && plausible(w, t, h) ? [{ level: t.level, x: slotOf(h, start) }] : []; }), ...before].sort((a, b) => a.x - b.x || a.level - b.level);
      let pos = 0, at = acc;
      for (const q of known) { if (q.x === at && pos && levelAt(pos) >= q.level) continue; pos = nearPos(q.level, Math.max(1, pos + Math.round((q.x - at) / (base + tol / 2)))); at = q.x; }
      if (base) pos += Math.max(0, Math.floor((Math.max(ref, 0) - at) / base));
      // какой по счёту R следующий и когда его срок
      let majorN = 0, majorDue = Infinity;
      if (nT < types.length) {
        const I = types[nT].interval, done = known.filter(q => q.level >= nT).pop();
        majorN = done ? Math.max(1, Math.round((done.x - acc) / I)) + 1 : Math.floor(Math.max(0, ref - acc) / I) + 1;
        majorDue = done ? done.x + I : acc + majorN * I;
      }
      const off = (w.off || []).map(p => ({ a: slotOf(p.from, start), b: p.to ? slotOf(p.to, start) : Infinity })).sort((p, q) => p.a - q.a);
      return { n, off, id: w.id, type: w.type, wg: w.type === 'WG', acc, last, pos, late: 0, majorN, majorDue, onMajor: false, ring: null, first: null, slot: 0, prev: last[0], free: 0, leave: 0, jobs, kept: kept.get(w.id) || [], k: 0 };
    });
    const hasWG = st.some(s => s.wg), wgMin = needWG && hasWG ? Math.max(1, Math.round(minWG)) : 0, exact = exactWG && wgMin > 0;
    // сверх одного WG место под них считаем занятым: чаще всего это вагоны, которые закончили ТО и ждут смены
    const workPlaces = Math.max(1, places - Math.max(0, wgMin - 1));
    const gives = s => s.wg && !(exact && s.onMajor); // WG на R питание не даёт
    const majorOpen = (s, x) => s.majorDue - (s.wg ? MAJOR_EARLY_WG : MAJOR_EARLY) * PER_DAY <= x;
    const offAt = (s, x) => s.off.find(p => x >= p.a && x < p.b);
    const returns = st.flatMap(s => s.off.filter(p => p.b < slots).map(p => ({ s, x: p.b }))).sort((p, q) => p.x - q.x);
    // с какого момента считаем срок: у стоящего вагона он выйдет не раньше дня возвращения
    const clock = (s, x) => { const p = offAt(s, x); return p ? Math.max(s.prev, p.b - base) : s.prev; };
    const pending = []; // все ещё не начатые ручные переносы: { s, f, out }
    for (const s of st) for (const f of s.jobs) {
      pending.push({ s, f, out: nextDoor(cal.endOf(f.slot, types[f.level].dur)) });
      weekBooked[weekOf(f.slot)]++;
    }
    pending.sort((a, b) => a.f.slot - b.f.slot); // по времени: дальше нужного часа список не просматриваем
    const jobSlots = new Set(pending.map(p => p.f.slot));

    const inside = new Set(); // вагоны в парке
    let maxInDepot = 0, maxWG = 0, busySlots = 0, filledSum = 0, workSlots = 0, workSum = 0, noWGShifts = 0;

    // ---------- мощность парка ----------
    // Прогоняем через одно место полный цикл старшего вида (S2, S3, S2, …, S8): сколько суток занимает заход каждого вида
    const load = (() => {
      const visits = types.map(() => 0), stay = types.map(() => 0);
      if (!types.length) return { perDay: Infinity, visits, stay, total: 1 };
      const total = Math.max(1, Math.round(types[nT - 1].interval / base));
      const from = nextEntry(0);
      let x = from, k = 0;
      for (; k < total && x < slots; k++) {
        let l = nT - 1;
        while (l > 0 && (k + 1) % Math.max(1, Math.round(types[l].interval / base))) l--;
        const out = nextEntry(nextDoor(cal.endOf(x, types[l].dur))); // когда место снова можно занять
        visits[l]++;
        stay[l] += out - x;
        x = Math.max(out, x + 1);
      }
      return { perDay: workPlaces * k * PER_DAY / (x - from), visits, stay, total: k };
    })();
    const perDayCap = weekLimit ? Math.min(load.perDay, weekLimit / 7) : load.perDay;
    const perDayNeed = base ? st.length * PER_DAY / (base + tol / 2) : 0; // заходов в сутки при интервале в середине окна
    // Тяжёлые ТО (больше одной смены) занимают не больше `heavyMax` мест, иначе волна S8 вытеснит обычные ТО
    const stayOf = l => load.visits[l] ? load.stay[l] / load.visits[l] : types[l].dur * PER_DAY;
    const heavy = types.map((t, l) => stayOf(l) > stayOf(0) * 1.5);
    const lightDays = load.stay.reduce((m, v, l) => m + (heavy[l] ? 0 : v), 0) / load.total / PER_DAY; // место-суток на заход
    const heavyShare = load.stay.reduce((m, v, l) => m + (heavy[l] ? v : 0), 0) / Math.max(1, load.stay.reduce((m, v) => m + v, 0));
    // Вид ТО на заходе в слот x: самый старший, чей срок ближе к этому заходу, чем к следующему.
    // Старший вид можно сделать и раньше (в пределах его допуска), если на этой неделе таких меньше среднего, — это гасит волны.
    // Вид упёрся в плавный рост или в места для тяжёлых ТО — делаем младший, старший ждёт следующего захода (deferred).
    // Главное правило: никто не ждёт дольше maxGap. Проверяем вперёд: если занять место с x до out, успеют ли все остальные
    // пройти хотя бы младшее ТО до своего крайнего срока. Очередь по сроку, места освобождаются в известные моменты.
    const slack = Math.round(margin * PER_DAY); // запас на смену WG и неделимость заходов
    const outMemo = new Map();
    const lightOut = x => { let v = outMemo.get(x); if (v === undefined) outMemo.set(x, v = nextDoor(cal.endOf(x, types[0].dur))); return v; };
    let memo = { x: -1, n: -1, bad: Infinity, order: null };
    const safe = (cand, x, out) => {
      if (memo.x === x) { // новые заходы в этот же час только убирают вагоны из очереди, порядок остальных прежний
        if (memo.n !== events.length) memo = { x, n: events.length, bad: Infinity, order: memo.order.filter(o => o.s.prev < x) };
      } else memo = { x, n: events.length, bad: Infinity, order: st.filter(s => s.acc <= x + maxGap && s.prev < x).map(s => ({ s, prev: clock(s, x) })).filter(o => o.prev < x + maxGap).sort((a, b) => a.prev - b.prev) };
      if (cand && out >= memo.bad) return false; // более короткое ТО уже не помещалось
      const ok = fits(cand, x, out);
      if (cand && !ok) memo.bad = out;
      return ok;
    };
    const fits = (cand, x, out) => {
      const next = nextEntry(x + 1), free = cand ? [out] : [];
      for (const s of inside) free.push(Math.max(s.leave, next));
      while (free.length < workPlaces) free.push(x);
      const week = new Map();
      for (const { s, prev } of memo.order) {
        if (s === cand) continue;
        let i = 0;
        for (let k = 1; k < free.length; k++) if (free[k] < free[i]) i = k;
        let at = nextEntry(Math.max(free[i], prev + base, s.acc));
        if (weekLimit) for (let w = weekOf(at); weekUsed[w] + weekBooked[w] + (week.get(w) || 0) >= weekLimit; w++) at = nextEntry(Math.max(at, (w + 1) * WEEK - weekOff));
        if (at > prev + maxGap - slack && prev + maxGap >= next) return false; // уже опоздавшим это место не поможет
        week.set(weekOf(at), (week.get(weekOf(at)) || 0) + 1);
        free[i] = lightOut(at);
      }
      return true;
    };
    // ---------- круговое расписание ----------
    // У каждого вагона свой день в круге из T дней (15–17): приходит всегда через T, поэтому в цехе каждый день одинаково.
    // Место вагона в цепочке при составлении круга можно сдвинуть на чётное число заходов: тогда длинные ТО вагонов, принятых
    // в одни недели, расходятся по разным дням. Делается один раз, дальше цепочка идёт строго.
    const firstLong = heavy.slice(0, nT).indexOf(true), longEvery = firstLong > 0 ? every[firstLong] : 0;
    const nextLong = pos => { let q = pos + 1; while (q <= 0 || q % longEvery) q++; return q; };
    const lightStay = stayOf(0) / PER_DAY, extraStay = firstLong > 0 ? stayOf(firstLong) / PER_DAY - lightStay : 0;
    const daily = Array.from({ length: 14 }, (_, d) => nextEntry(d * PER_DAY) < (d + 1) * PER_DAY).every(Boolean); // подача есть каждый день
    const minT = Math.ceil(base / PER_DAY), maxT = Math.floor(maxGap / PER_DAY);
    let T = 0, size = [], long = [], wgAt = [], spare = 0, fresh = 0;
    const placed = {}; // вагон -> { at, ring, pos, first }: его место в круге, чтобы при пересчёте оно не менялось
    const mod = (a, b) => ((a % b) + b) % b;
    const dayOfSlot = x => Math.floor(x / PER_DAY);
    const roundTrip = (list, x) => { // list — вагоны без места в круге
      const today = dayOfSlot(x);
      if (!T) {
        const crowd = exact ? st.filter(s => !s.wg).length : st.length; // при exactWG генераторные не в круге, под них держим wgMin мест
        const need = crowd * lightStay + (longEvery ? crowd / longEvery * extraStay : 0), // R идёт вместо длинного ТО: сверх него — лишние сутки; WG на R занимает место целиком
          major = nT < types.length ? (crowd * (types[nT].dur - (longEvery ? types[firstLong].dur : 1)) + (st.length - crowd) * types[nT].dur) * PER_DAY / types[nT].interval : 0, fit = t => need + major * t <= (exact ? places - wgMin : workPlaces) * t * 0.985 && (!weekLimit || st.length * 7 / t <= weekLimit); // хватает и мест, и недельного лимита
        for (T = minT; T < maxT && !fit(T); T++);
        if (circle && circle.T >= minT && circle.T <= maxT && (fit(circle.T) || circle.T === maxT)) T = circle.T; else circle = null; // вагонов стало больше, чем вмещает прежний круг, — составляем новый
        spare = workPlaces;
        size = new Float64Array(T); wgAt = new Float64Array(T); long = new Float64Array(T * Math.max(1, longEvery));
      }
      const L = long.length;
      const items = [];
      for (const s of list) { // у кого место уже есть
        const c = circle && circle.wagons[s.id];
        if (!c) { items.push(s); continue; }
        if (c.at > x) continue;
        s.ring = c.ring; s.pos = c.pos; s.first = c.first; placed[s.id] = c;
        s.slot = longEvery ? mod(c.first + T * (nextLong(s.pos) - s.pos - 1), L) : 0;
        size[s.ring] += lightStay; if (s.wg) wgAt[s.ring]++; if (longEvery) long[s.slot]++;
      }
      if (x < cut || !items.length) return;
      fresh += items.length;
      items.forEach((s, i) => {
        const p = dayOfSlot(s.prev), from = Math.max(today, dayOfSlot(s.acc) + 1, p + minT - (x < maxGap && pull ? 9 : 0)), to = Math.max(from, p + maxT);
        items[i] = { s, from, to, best: p + minT, d: longEvery ? nextLong(s.pos) - s.pos - 1 : 0, v: null, k: 0 };
      });
      const hold = (o, sign) => { size[mod(o.v, T)] += sign * lightStay; if (o.s.wg) wgAt[mod(o.v, T)] += sign; if (longEvery) long[mod(o.v + T * (o.d + o.k), L)] += sign; };
      // лишние вагоны в день: заходы, вторая смена вчерашних и вчерашний WG, если своего в этот день нет
      const day = (r, c) => Math.max(0, size[r] + (longEvery ? long[c] * extraStay : 0) + (wgMin && !wgAt[r] ? 1 : 0) - spare);
      const over = o => { // чем плох этот день для вагона (сам вагон уже учтён)
        const r = mod(o.v, T);
        let c = 0;
        for (let q = 0; q < Math.max(1, longEvery); q++) c += day(r, mod(r + q * T - 1, L)) ** 2;
        if (longEvery) c += 4 * day(mod(r + 1, T), mod(o.v + T * (o.d + o.k), L)) ** 2;
        return c * 20 + size[r] * 0.6 + (o.s.wg ? (wgAt[r] - 1) * 8 : 0) + Math.abs(o.v - o.best) * 0.25 + (o.k < 0 ? 0.4 * o.k * o.k : 2.5 * o.k * o.k) + (x < maxGap && o.v - today >= T ? 10 : 0);
      };
      items.sort((a, b) => a.to - b.to || a.s.n - b.s.n);
      const shifts = longEvery ? [0, -2, 2, -4, 4, -6, 6] : [0];
      const options = o => { const a = []; for (let v = o.from; v <= o.to; v++) for (const k of shifts) if (o.d + k >= 0) a.push([v, k]); return a; };
      const price = (o, v, k) => { o.v = v; o.k = k; hold(o, 1); const c = over(o); hold(o, -1); return c; };
      const settleBest = o => { let best = null; for (const [v, k] of o.all) { const c = price(o, v, k); if (!best || c < best.c - 1e-9) best = { c, v, k }; } o.v = best.v; o.k = best.k; hold(o, 1); };
      for (const o of items) { o.all = options(o); settleBest(o); }
      // отжиг: пробуем сдвиги, иногда соглашаясь на временно худший, чтобы выбраться из тупика; случайность всегда одинаковая
      let dice = seed;
      const rnd = () => (dice = (dice * 16807) % 2147483647) / 2147483647;
      const tries = items.length * 600;
      for (let i = 0; i < tries; i++) {
        const o = items[Math.floor(rnd() * items.length)], v0 = o.v, k0 = o.k, heat = 6 * (1 - i / tries) ** 2 + 0.05;
        const q = items[Math.floor(rnd() * items.length)];
        if (rnd() < 0.5 && q !== o && q.v !== v0 && v0 >= q.from && v0 <= q.to && q.v >= o.from && q.v <= o.to) { // двое меняются днями
          const v1 = q.v, k1 = q.k, pair = (a, ka, b, kb) => { const c1 = price(o, a, ka); hold(o, 1); const c2 = price(q, b, kb); hold(o, -1); return c1 + c2; };
          hold(o, -1); hold(q, -1);
          const was = pair(v0, k0, v1, k1), k2 = shifts[Math.floor(rnd() * shifts.length)], k3 = shifts[Math.floor(rnd() * shifts.length)];
          const now = o.d + k2 >= 0 && q.d + k3 >= 0 ? pair(v1, k2, v0, k3) : Infinity;
          if (now <= was || rnd() < Math.exp((was - now) / heat)) { o.v = v1; o.k = k2; q.v = v0; q.k = k3; } else { o.v = v0; o.k = k0; q.v = v1; q.k = k1; }
          hold(o, 1); hold(q, 1);
          continue;
        }
        hold(o, -1);
        const c0 = price(o, v0, k0), [v, k] = o.all[Math.floor(rnd() * o.all.length)], c = price(o, v, k);
        if (c > c0 && rnd() >= Math.exp((c0 - c) / heat)) { o.v = v0; o.k = k0; } else { o.v = v; o.k = k; }
        hold(o, 1);
      }
      for (let pass = 0; pass < 3; pass++) for (const o of items) { hold(o, -1); settleBest(o); }
      for (const o of items) { o.s.ring = mod(o.v, T); o.s.pos -= o.k; o.s.first = o.v; o.s.slot = mod(o.v + T * (o.d + o.k), L); placed[o.s.id] = { at: x, ring: o.s.ring, pos: o.s.pos, first: o.v }; }
    };
    // День, на который вагону пора: его день в круге, если до него 15–17 дней; сбился — возвращается к своему дню по одному в заход
    const dueDay = s => {
      if (s.first !== null) return s.first;
      const p = dayOfSlot(s.prev);
      let best = p + minT;
      for (let v = p + minT; v <= p + maxT; v++) { const far = q => Math.min(mod(q - s.ring, T), mod(s.ring - q, T)); if (far(v) < far(best)) best = v; }
      return best;
    };
    // Очередь генераторных (exactWG): сколько WG не успеют в срок, если место под WG освободится к часу from. Идут по давности ТО,
    // каждый на одну смену; забронированные ручные переносы WG пропускаем вперёд. s — кого сейчас ставим, в очередь не входит
    const wgEarly = x => x < maxGap && pull ? Math.max(pull, Math.round(base / 3)) : pull; // на старте сроки совпадают, берём раньше
    const wgLate = (from, s, x) => {
      const busy = [...inside].filter(q => gives(q) && q !== s && q.free > x).map(q => nextEntry(q.leave));
      const lanes = [from, ...busy].slice(0, wgMin), booked = pending.filter(p => p.s.wg);
      while (lanes.length < wgMin) lanes.push(x);
      const line = st.filter(q => q.wg && q !== s && !q.jobs.length && q.acc <= x + maxGap && !q.off.some(o => x >= o.a && o.b === Infinity)).map(q => clock(q, x)).sort((a, b) => a - b);
      let late = 0;
      for (const prev of line) {
        const i = lanes.indexOf(Math.min(...lanes));
        let at = nextEntry(Math.max(lanes[i], prev + base - wgEarly(x)));
        for (const b of booked) if (wgMin === 1 && b.f.slot < lightOut(at) && b.out > at) at = nextEntry(b.out);
        if (at > prev + maxGap) late++;
        lanes[i] = nextEntry(lightOut(at));
      }
      return late;
    };
    // Длинное ТО займёт место и завтра: поместятся ли тогда все, кто завтра обязан зайти (у кого выходят 17 дней)
    const roomAfter = (s, x, out, major = false) => {
      if (exact && s.wg && !major) return !pending.some(p => p.s.wg && p.f.slot > x && p.f.slot < out) && wgLate(nextEntry(out), s, x) <= wgLate(nextEntry(lightOut(x)), s, x);
      if (s.ring === null && !(exact && s.wg)) return safe(s, x, out);
      const own = q => exact && q.wg; // у WG своя очередь, место под неё держим отдельно
      const today = dayOfSlot(x), waits = st.filter(q => q !== s && !own(q) && available(q, x) && dueDay(q) <= today); // сегодня ещё зайдут
      const left = Math.max(0, waits.length - (places - inside.size - 1)); // кому сегодня места уже не хватит
      for (let y = nextEntry(x + 1); y < out; y = nextEntry(y + 1)) {
        const day = dayOfSlot(y);
        let n = 1, wg = s.wg && !own(s) ? 1 : 0;
        for (const q of inside) if (q !== s && q.leave > y) { n++; if (gives(q)) wg++; }
        for (const q of st) if (q !== s && !own(q) && !inside.has(q) && q.acc <= y && dayOfSlot(q.prev) + maxT <= day && !offAt(q, y) && !waits.includes(q)) { n++; if (q.wg) wg++; }
        n += left;
        if (n + Math.max(0, wgMin - wg) + (major ? 0 : Math.round(margin * 2)) + (tight[day] || 0) > places) return false; // margin и tight — места про запас, если без них кто-то опаздывает
      }
      return true;
    };
    // exactWG: свободных дней на длинные ТО всех WG не хватает, поэтому их получает тот, кто ждёт дольше всех.
    // Ответ — вид длинного ТО (самый старший, чей срок подошёл) или 0: ещё рано или не его очередь
    const wgLong = (s, x) => {
      const due = (q, l) => q.last[l] + types[l].interval <= x + base / 2, wait = q => q.last[firstLong];
      if (!due(s, firstLong) || st.some(q => q.wg && q !== s && !q.off.some(o => x >= o.a && x < o.b) && q.acc <= x && due(q, firstLong) && wait(q) < wait(s) - 4 * maxGap)) return 0; // допуск в 4 круга: строгая очередь теряет свободные дни
      let l = nT - 1;
      while (!heavy[l] || !due(s, l)) l--;
      return l;
    };
    // Что положено на этом заходе — следующее место цепочки. Длинное ТО не помещается, и ждать больше нельзя, — делаем S4
    // (потом S3), а длинное через два захода
    const chooseType = (s, x, last) => {
      const turn = exact && s.wg && longEvery ? wgLong(s, x) : -1; // у WG длинные ТО по очереди, а не по месту в цепочке
      const p = s.pos + 1, want = turn > 0 ? turn : levelAt(p), fits = l => !(turn === 0 && heavy[l]) && !capped(l, x) && (!heavy[l] || roomAfter(s, x, nextDoor(cal.endOf(x, types[l].dur))));
      const pick = (l, deferred = false) => ({ t: types[l], deferred, due: l ? s.last[l] + types[l].interval : s.prev + base });
      // подошёл R: делаем вместо очередного длинного ТО. Места нет, а следующее длинное будет уже после срока, — ждём с S4, как и длинные
      if (nT < types.length && !(exact && s.wg) && (!longEvery || (p > 0 && p % longEvery === 0)) && majorOpen(s, x)) {
        const l = majorLevel(s.majorN);
        if (roomAfter(s, x, nextDoor(cal.endOf(x, types[l].dur)), true)) return { t: types[l], deferred: false, due: s.majorDue };
        if (longEvery && x + longEvery * T * PER_DAY > s.majorDue) {
          if (!last) return null;
          let k = s.late ? Math.min(1, firstLong - 1) : firstLong - 1;
          while (k > 0 && !fits(k)) k--;
          return pick(k, true);
        }
      }
      // цепочку сдвинули, а S4 уже подошёл — делаем его, не дожидаясь своего места
      if (want > 0 && !heavy[want]) for (let l = (longEvery ? firstLong : nT) - 1; l > want; l--) if (s.last[l] + types[l].interval <= x + base / 2 && fits(l)) return pick(l);
      if (fits(want)) return pick(want);
      if (!last) return null; // ещё есть день-два: подождём места для положенного вида
      let l = s.late ? Math.min(want, 1) : want;
      while (l > 0 && !fits(l)) l--;
      return pick(l, true);
    };
    // Место в цепочке после захода с видом level
    const advance = (s, level) => {
      const p = s.pos + 1, want = levelAt(p);
      if (level >= nT) { // R сдвигает цепочку — учитываем, на какой день круга теперь придётся длинное ТО
        const q = nearPos(nT - 1, p);
        if (s.ring !== null && longEvery) { long[s.slot]--; s.slot = mod(s.slot + T * (p - q), long.length); long[s.slot]++; }
        return q;
      }
      if (level === want || (level > 0 && want > 0 && !heavy[level] && !heavy[want])) return p; // S4 вместо S3 места не меняет
      if (!level || !heavy[want]) return nearPos(level, p);
      let k = 2; // длинное ТО отложено: через 2, 4 или 6 заходов, где свободнее
      if (s.ring !== null) {
        const L = long.length, load = q => long[mod(s.slot + T * q, L)];
        long[s.slot]--;
        const soon = s.majorDue - longEvery * T * PER_DAY < s.last[0]; // ждёт R — пробуем снова как можно раньше
        if (!soon) for (const q of [4, 6]) if (load(q) < load(k)) k = q;
        s.slot = mod(s.slot + T * k, L);
        long[s.slot]++;
      }
      return p - k;
    };
    // Прежний заход вагона, который всё ещё попадает в окно после его последнего ТО (или null)
    const target = s => {
      while (s.k < s.kept.length && s.kept[s.k].slot < s.prev + base - Math.max(pull, PER_DAY)) s.k++;
      const e = s.kept[s.k];
      return e && e.slot <= s.prev + Math.max(maxGap, e.gap || 0) ? e : null; // перегруженный план и сам был с опозданиями
    };
    const available = (s, x) => !inside.has(s) && x >= s.acc && !offAt(s, x) && !(s.jobs.length && x >= s.jobs[0].hold);

    // Есть ли место с x до out с учётом забронированных ручных переносов
    const roomFor = (x, out) => {
      if (inside.size >= places) return false;
      for (const p of pending) {
        if (p.f.slot >= out) break;
        if (p.f.slot <= x) continue;
        let n = 1, wg = 0; // сам кандидат
        for (const s of inside) if (s.leave > p.f.slot) { n++; if (gives(s)) wg++; }
        for (const q of pending) { if (q.f.slot > p.f.slot) break; if (q.out > p.f.slot) { n++; if (q.s.wg) wg++; } }
        if (n > places - Math.max(0, wgMin - wg)) return false; // места для WG тоже держим
      }
      return true;
    };

    const startJob = (s, c, x, flags = {}) => {
      const t = c.t, end = cal.endOf(x, t.dur), scale = base ? t.interval / base : 1;
      s.ev = {
        idx: events.length, wagon: s.id, wtype: s.type, code: t.code, level: t.level, slot: x, begin: cal.begin(x), dur: end - x, shifts: t.dur,
        pos: 0, due: c.due, delay: Math.max(0, x - c.due - Math.round(tol * scale)), early: Math.max(0, s.prev + base - x), gap: x - s.prev,
        fixed: !!flags.fixed, past: !!flags.past, deferred: !!c.deferred, back: !!s.back, out: nextDoor(end), // уточняется при уходе
      };
      events.push(s.ev);
      for (let i = 0; i <= t.level; i++) s.last[i] = x;
      s.onMajor = t.level >= nT;
      if (s.onMajor) { s.majorN++; s.majorDue += types[nT].interval; }
      const held = heavy[levelAt(s.pos + 1)] && !heavy[t.level] && t.level > 0;
      s.pos = advance(s, t.level);
      if (held) s.late++; else if (t.level) s.late = 0; // S2 между попытками не в счёт
      s.first = null;
      s.prev = x;
      s.ev.pos = s.pos;
      s.back = false;
      s.free = end;
      s.leave = s.ev.out;
      weekUsed[weekOf(x)]++;
      weekType[t.level][weekOf(x)]++;
      inside.add(s);
    };
    const wgInside = () => { let n = 0; for (const s of inside) if (gives(s)) n++; return n; };
    const admit = (s, x, urgent) => {
      if (!weekOk(x, urgent)) return false;
      const plan = exact && s.wg ? null : target(s), old = plan && plan.slot === x && types.find(t => t.code === plan.code);
      // свой день прежнего плана — тот же вид ТО, если для него есть место
      const same = old && (old.level < nT ? old.level === levelAt(s.pos + 1) : majorOpen(s, x) && old.level === majorLevel(s.majorN)) && !capped(old.level, x) && (!heavy[old.level] || roomAfter(s, x, nextDoor(cal.endOf(x, old.dur)), old.level >= nT));
      const c = same ? { t: old, due: old.level >= nT ? s.majorDue : old.level ? s.last[old.level] + old.interval : s.prev + base, deferred: false } : chooseType(s, x, urgent);
      if (!c || !roomFor(x, nextDoor(cal.endOf(x, c.t.dur)))) return false;
      startJob(s, c, x);
      return true;
    };

    for (let x = 0, ret = 0; x < slots; x++) {
      const door = isDoor(x);
      for (; ret < returns.length && returns[ret].x <= x; ret++) { // вернулся в работу: срок вышел, пока стоял, — на ТО в первую очередь
        const s = returns[ret].s, at = nextEntry(Math.max(0, returns[ret].x));
        if (s.prev < at - base) { s.prev = at - base; s.back = true; }
      }
      // 1. закончившие ТО уезжают; WG пока остаются — вдруг сменить их некем
      if (door) for (const s of inside) if (s.free <= x && !(gives(s) && wgMin)) leave(s, x);
      if (!door && !jobSlots.has(x)) { tally(x); continue; }
      const before = events.length;

      if (daily && isEntry(x)) { // места в круге: сохранённые — в свой час, остальным подбираем
        const list = (T ? st.filter(s => s.ring === null && !(exact && s.wg) && (circle && circle.wagons[s.id] ? circle.wagons[s.id].at <= x : available(s, x))) : st.filter(s => !(exact && s.wg) && !s.off.some(p => p.b === Infinity)));
        if (list.length && (T || x >= cut || circle)) roundTrip(list, x);
      }

      // 2. ручные переносы и прошедшие ТО важнее ограничений
      for (let i = 0; i < pending.length; i++) {
        const { s, f } = pending[i];
        if (f.slot > x) break;
        if ((f.slot < x && !door) || s.jobs[0] !== f || (inside.has(s) && s.free > x)) continue;
        s.jobs.shift();
        pending.splice(i--, 1);
        weekBooked[weekOf(f.slot)]--;
        startJob(s, { t: types[f.level], due: f.level ? s.last[f.level] + types[f.level].interval : s.prev + base }, x, { fixed: !f.past, past: f.past });
      }

      if (door) {
        const open = isEntry(x) && x >= cut && batchOk(x);
        const next = nextEntry(x + 1);
        // 3. очередь: кому пора, по крайнему сроку
        const queue = open ? st.filter(s => available(s, x)).sort((a, b) => a.prev - b.prev || a.n - b.n) : [];
        // волна впереди: к чьему-то крайнему сроку парк не успевает принять всех, кто стоит перед ним
        let wave = 0;
        for (let i = 0; i < queue.length; i++) if (i + 1 > perDayCap * Math.max(0, queue[i].prev + maxGap - x) / PER_DAY) wave = i + 1;
        // разгон: в первые дни плана сроки совпадают из-за истории, поэтому считаем точно
        const rush = x < maxGap && queue.length > 0 && !safe(null, x);
        if (rush) wave = queue.length;
        const early = rush && pull ? Math.max(pull, Math.round(base / 3)) : pull;
        const now = s => { const e = target(s); return e ? Math.sign(e.slot - x) : null; }; // 0 — его день, 1 — позже, -1 — пропустил
        const goal = new Map(queue.map(s => [s, now(s)]));
        const windowOpen = (s, i) => goal.get(s) != null ? goal.get(s) <= 0 : s.ring !== null ? dueDay(s) <= dayOfSlot(x) || s.prev + maxGap < next : s.prev + base <= x || (i < wave && s.prev + base - early <= x);
        const urgent = s => s.prev + maxGap < next + PER_DAY / 2;

        // 4. WG: в каждой смене не меньше wgMin
        const working = () => { let n = 0; for (const s of inside) if (gives(s) && s.free > x) n++; return n; };
        const wgQueue = queue.filter(s => s.wg);
        const wants = queue.some((s, i) => !s.wg && windowOpen(s, i)) || [...inside].some(s => !s.wg) || wgQueue.some(s => s.prev + base <= x);
        if (exact) {
          const idle = [...inside].filter(q => gives(q) && q.free <= x).sort((p, q) => p.prev - q.prev); // закончили ТО, ждут смены
          if (open && wants) while (working() < wgMin) {
            const s = wgQueue.find(q => !inside.has(q)), old = idle[0];
            // раньше срока зовём, если в парке нет другого WG или если ждать нельзя: очередь не успеет в 17 дней
            if (!s || (old && s.prev + base > x && (s.prev + base - wgEarly(x) > x || wgLate(next, null, x) <= wgLate(x, null, x)))) break;
            if (old) inside.delete(old);
            const ok = admit(s, x, true);
            if (old) { if (ok) { old.ev.out = x; idle.shift(); } else inside.add(old); }
            if (!ok) break;
          }
          // пока в цехе есть вагоны (или начинается заход), отработавший WG ждёт смены; цех пуст — уходит, если завтра есть кому прийти
          const others = (open && wants) || [...inside].some(q => !gives(q));
          const relief = others ? 0 : st.filter(q => q.wg && !idle.includes(q) && q.prev + base <= next && available(q, next)).length;
          idle.reverse().slice(Math.max(0, wgMin - working() - relief)).forEach(q => leave(q, x));
        } else {
        if (wgMin && open && wants) for (let turn = 0; turn < wgMin && working() < wgMin; turn++) {
          const free = wgQueue.filter(q => !inside.has(q)), old = [...inside].filter(q => q.wg && q.free <= x).sort((a, b) => a.prev - b.prev)[0];
          const s = free.find(q => goal.get(q) === 0) || free.find(q => goal.get(q) !== 1 && (q.ring !== null ? dueDay(q) <= dayOfSlot(x) : q.prev + base <= x)) || (wgInside() < wgMin ? free[0] : null);
          // раньше срока WG зовём, только если без него не набирается минимум
          if (!s) break;
          const swap = old && inside.size >= places; // смена WG: закончивший уступает место новому
          if (swap) inside.delete(old);
          const ok = admit(s, x, true);
          if (swap) { if (ok) old.ev.out = x; else inside.add(old); }
          if (!ok) break;
        }
        const idle = [...inside].filter(s => s.wg && s.free <= x).sort((a, b) => b.prev - a.prev); // дольше всех стоящий уходит первым
        // отработавших WG отпускаем, если минимум набирается и без них: другие в парке или подойдут со своим сроком
        // к следующей подаче. В день подачи на обещанных не рассчитываем: без WG остальных ставить нельзя
        const relief = open && wants ? 0 : st.filter(q => q.wg && !idle.includes(q) && q.prev + base <= next && available(q, next)).length;
        idle.slice(Math.max(0, wgMin - working() - relief)).forEach(s => leave(s, x));
        }

        // 5. остальные — пока есть места
        // порядок: у кого 17 дней выходят сегодня, срочные, затем те, чей это день в прежнем плане, затем остальные по сроку
        const rank = s => s.prev + maxGap < next ? -1 : urgent(s) ? 0 : goal.get(s) === 0 ? 1 : 2;
        const order = queue.map((s, i) => [s, i]);
        const isLong = s => longEvery && heavy[levelAt(s.pos + 1)] ? 1 : 0;
        order.sort((a, b) => rank(a[0]) - rank(b[0]) || isLong(b[0]) - isLong(a[0]) || a[1] - b[1]);
        order.forEach(([s, i]) => {
          // WG на R — рядом с тем, кто работает; больше одного такого сразу не берём
          if (exact && s.wg && open && nT < types.length && !inside.has(s) && s.prev + base <= x && majorOpen(s, x) && wgInside() >= wgMin && ![...inside].some(q => q.wg && q.onMajor)) {
            const t = types[majorLevel(s.majorN)], out = nextDoor(cal.endOf(x, t.dur));
            if (weekOk(x, true) && roomFor(x, out) && roomAfter(s, x, out, true)) startJob(s, { t, due: s.majorDue }, x);
            return;
          }
          if (inside.size >= places || inside.has(s) || !windowOpen(s, i) || (exact && s.wg)) return;
          // второй WG не спешит: сменит первого, когда тот закончит, — если успевает по сроку
          if (s.wg && wgMin && s.ring === null && !urgent(s) && goal.get(s) !== 0 && wgInside() >= wgMin) return;
          if (!s.wg && wgInside() < wgMin && wgQueue.some(q => !inside.has(q))) return; // без WG вагоны не ставим
          const must = urgent(s) || i < wave || goal.get(s) === 0;
          admit(s, x, must);
        });
        // цех заполнен меньше чем на 80% — вагоны, которые ждали места под длинное ТО, заходят сегодня
        if (T && T < maxT && st.length / T >= places * 0.8) for (const [s] of order) {
          if (inside.size >= Math.ceil(places * 0.8)) break;
          if (s.ring !== null && !inside.has(s) && !s.wg && s.prev + base <= x && wgInside() >= wgMin) admit(s, x, true);
        }
      }

      const started = events.length - before;
      if (started) {
        groups.push({ slot: x, size: started, noWG: wgInside() < wgMin });
        dayBatches[dayOf(x)]++;
        weekBatches[weekOf(x)]++;
      }
      tally(x);
    }

    function leave(s, x) {
      inside.delete(s);
      s.ev.out = x; // фактический уход из парка (может быть позже конца ТО)
    }

    function tally(x) {
      if (cal.work[x] === 1) { workSlots++; workSum += inside.size; }
      if (inside.size) { busySlots++; filledSum += inside.size; }
      maxInDepot = Math.max(maxInDepot, inside.size);
      let wgIn = 0;
      for (const s of inside) if (gives(s)) wgIn++;
      maxWG = Math.max(maxWG, wgIn);
      if (cal.begin(x) === x && inside.size && wgIn < wgMin) noWGShifts++; // в смене не хватает генераторных
    }

    return {
      circle: T ? { T, wagons: placed } : null, fresh,
      events, groups, slots, types, start, perDay: PER_DAY, slotHours: SLOT_H,
      entryHours: [...new Set(Array.from({ length: Math.min(slots, WEEK * 2) }, (_, x) => x).filter(isEntry).map(x => (x + weekOff) % PER_DAY))].sort((a, b) => a - b),
      minGap: base, maxGap,
      majorCodes: types.slice(nT).map(t => t.code),
      heavyCodes: types.filter((t, l) => heavy[l]).map(t => t.code),
      // длинные ТО (больше одной смены): сколько сделано и сколько нужно, если каждый вагон проходит их не реже допуска
      heavyDone: events.reduce((n, e) => n + (heavy[e.level] ? 1 : 0), 0),
      heavyNorm: heavy.includes(true) ? st.reduce((n, s) => n + slots - Math.max(0, s.acc) - s.off.reduce((m, p) => m + Math.max(0, Math.min(p.b, slots) - Math.max(p.a, s.acc, 0)), 0), 0) / (types[heavy.indexOf(true)].interval * maxGap / base) : 0, maxInDepot, maxWG, hasWG, perDayCap, perDayNeed,
      maxWeek: Math.max(0, ...weekUsed), maxWeekBatches: Math.max(0, ...weekBatches),
      noWGShifts, workFillAvg: workSlots ? workSum / workSlots : 0, avgFill: busySlots ? filledSum / busySlots : 0,
      crewOf: cal.crewOf, crewDay: cal.crewDay, begin: cal.begin, shiftOf: cal.shiftOf, shifts: cal.shifts, workHoursWeek: cal.workHoursWeek, crewHoursWeek: cal.crewHoursWeek,
    };
  }

  // Рабочий календарь: work[x] = 1 в рабочий час; begin(x) — начало первой смены не раньше x;
  // endOf(x, n) — когда готов вагон, поданный в x на n смен: последний час уборки в пределах n-й смены (нет такого — конец смены)
  function calendar(work, start, slots, exch) {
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
    // какой по счёту рабочий день у бригады, ведущей смену в слот x (при 2/2 — 1 или 2); 0 — нерабочее время
    const crewDay = x => {
      const c = work ? crewOf(x) : -1;
      return c < 0 ? 0 : (((Math.floor((x + weekOff - from) / PER_DAY) - (c % crews) * on) % cycle) + cycle) % cycle + 1;
    };
    const workArr = new Uint8Array(slots), firstShift = new Int32Array(slots + 1), starts = [], ends = [];
    for (let x = 0; x < slots; x++) {
      workArr[x] = crewOf(x) >= 0 ? 1 : 0;
      const off = (((x + weekOff - from) % PER_DAY) + PER_DAY) % PER_DAY;
      if (!workArr[x] || off % shiftLen) continue;
      let end = x + shiftLen;
      for (let y = x + shiftLen; y > x; y--) if (exch.has((y + weekOff) % PER_DAY)) { end = y; break; }
      starts.push(x);
      ends.push(end);
    }
    for (let x = slots, k = starts.length; x >= 0; x--) { if (k && starts[k - 1] === x) k--; firstShift[x] = k; }
    const begin = x => starts[firstShift[Math.min(x, slots)]] ?? slots;
    const endOf = (x, n) => ends[firstShift[Math.min(x, slots)] + n - 1] ?? slots;
    // часы работы парка и бригадо-часы в неделю (в среднем за цикл режима, считая с понедельника)
    const days = cycle * 7;
    let open = 0, crewH = 0;
    for (let d = 0; d < days; d++) {
      let n = 0;
      for (let b = 0; b < crews; b++) if (crewOn(d, b)) n++;
      if (n) open += len; crewH += n * len;
    }
    return { work: workArr, begin, endOf, crewOf, crewDay, shiftOf, shifts, weekOff, workHoursWeek: open * SLOT_H / cycle, crewHoursWeek: crewH * SLOT_H / cycle };
  }

  // прошлое ТО вида t могло быть, если от приёмки до него прошло не меньше половины цикла (и не раньше приёмки)
  const plausible = (w, t, h) => h - w.accepted >= (+t.intervalDays || t.interval / PER_DAY) / 2 * 864e5;

  const api = { buildPlan, slotOf, slotDate, plausible, idealSlot, SLOT_H, PER_DAY };
  if (typeof module !== 'undefined') module.exports = api;
  else root.Planner = api;
})(this);
