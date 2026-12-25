// Запуск: node plan.test.js
const assert = require('assert');
const { buildPlan } = require('./plan.js');

const start = new Date('2027-01-01T00:00:00Z');
const D = require('./plan.js').PER_DAY; // слотов в сутках
const S2 = { code: 'S2', intervalDays: 15, shifts: 1 };
const S3 = { code: 'S3', intervalDays: 30, shifts: 1 };
const S4 = { code: 'S4', intervalDays: 90, shifts: 1 };
const S5 = { code: 'S5', intervalDays: 0, shifts: 2 };
const S6 = { code: 'S6', intervalDays: 180, shifts: 2 };
const wl = (id, accepted = start) => ({ id, type: 'WL', accepted });
const ids = p => p.events.map(e => `${e.wagon}:${e.code}@${e.slot / D}`);

// 1. ТО каждые 15 дней: S2 и S3 чередуются, старший вид заменяет младший; S5 без периода не планируется
let p = buildPlan({ wagons: [wl('A')], strategy: [S2, S3, S4, S5, S6], start, years: 0.5, needWG: false });
assert.deepStrictEqual(ids(p).slice(0, 7), ['A:S2@15', 'A:S3@30', 'A:S2@45', 'A:S3@60', 'A:S2@75', 'A:S4@90', 'A:S2@105']);
assert.ok(ids(p).includes('A:S6@180'));
assert.ok(!p.events.some(e => e.code === 'S5'));
assert.strictEqual(p.events.find(e => e.code === 'S6').dur, 2 * D); // две смены — двое суток
assert.ok(p.events.every(e => e.gap === 15 * D));

// 2. Мест в парке 2: третий вагон ждёт, пока освободится место (на следующий день), интервал > 15 дней фиксируется
p = buildPlan({ wagons: [wl('A'), wl('B'), wl('C')], strategy: [S2], start, years: 0.05, needWG: false, places: 2 });
assert.deepStrictEqual(p.events.map(e => [e.wagon, e.slot - 15 * D]), [['A', 0], ['B', 0], ['C', D]]);
assert.ok(p.events[2].gap > p.maxGap);

// 3. В парке всегда хотя бы один WG: сменить его некем — остаётся после своего ТО, пока парк не опустеет
const wg = { id: 'G', type: 'WG', accepted: start };
p = buildPlan({ wagons: [wl('A'), wl('B'), wg], strategy: [S2], start, years: 0.05, places: 2 });
assert.deepStrictEqual(p.events.map(e => [e.wagon, e.slot - 15 * D]), [['G', 0], ['A', 0], ['B', D]]);
assert.ok(p.maxInDepot <= 2);
assert.strictEqual(p.noWGShifts, 0);

// 4. Ручная корректировка: ТО переносится, следующее считается от неё
const moved = new Date(start.getTime() + 20 * 864e5);
p = buildPlan({ wagons: [wl('A')], strategy: [S2], start, years: 0.1, needWG: false, fixed: [{ wagon: 'A', code: 'S2', date: moved }] });
assert.deepStrictEqual(ids(p), ['A:S2@20', 'A:S2@35']);
assert.strictEqual(p.events[0].fixed, true);

// 5. Вагон принят давно без истории: цикл продолжается от приёмки, а не «всё просрочено»
p = buildPlan({ wagons: [wl('A', new Date('2020-01-03T00:00:00Z'))], strategy: [S2, S3], start, years: 0.1, needWG: false });
assert.ok(p.events.length > 0 && p.events.every(e => e.delay === 0));

// 6. Нет ни одного WG при обязательном WG — это видно в результате
p = buildPlan({ wagons: [wl('A')], strategy: [S2], start, years: 0.05 });
assert.ok(!p.hasWG);

// 7. Окно 15–17 дней: 6 вагонов с одним сроком и 2 места — все успевают до 17-го дня, никто не раньше 15-го
const same = Array.from({ length: 6 }, (_, i) => wl(`W${i}`));
p = buildPlan({ wagons: same, strategy: [S2], start, years: 0.06, needWG: false, places: 2, tolDays: 2 });
assert.strictEqual(p.maxGap, 17 * D);
assert.ok(p.events.every(e => e.gap >= 15 * D && e.gap <= 17 * D));

// 8. Волна: 10 вагонов с одним сроком, место одно. С допуском раньше срока часть берётся заранее
const wave = Array.from({ length: 5 }, (_, i) => wl(`V${i}`));
p = buildPlan({ wagons: wave, strategy: [S2], start, years: 0.06, needWG: false, places: 1, tolDays: 2 });
assert.ok(p.events.some(e => e.gap > p.maxGap));
p = buildPlan({ wagons: wave, strategy: [S2], start, years: 0.06, needWG: false, places: 1, tolDays: 2, pullDays: 3 });
assert.ok(p.events.every(e => e.gap <= p.maxGap && e.gap >= 10 * D)); // в начале плана — до 5 дней раньше

// 10. Два WG с одним сроком: второй ждёт и сменяет первого, если успевает в своё окно
const two = [{ id: 'G1', type: 'WG', accepted: start }, { id: 'G2', type: 'WG', accepted: start }, wl('A'), wl('B')];
p = buildPlan({ wagons: two, strategy: [S2], start, years: 0.1, places: 10, tolDays: 2 });
const g1 = p.events.find(e => e.wagon === 'G1'), g2 = p.events.find(e => e.wagon === 'G2');
assert.ok(g2.slot >= g1.slot + g1.dur && g2.gap <= p.maxGap);
assert.strictEqual(p.noWGShifts, 0);

// 12. Лимит вагонов в неделю: 6 вагонов с одним сроком, лимит 4 — двое уходят на следующую неделю (пн)
const mon = new Date('2027-01-04T00:00:00Z'); // понедельник
const six = Array.from({ length: 6 }, (_, i) => wl(`L${i}`, new Date(mon.getTime() - 9 * 864e5))); // срок S2 в пятницу
p = buildPlan({ wagons: six, strategy: [S2], start: mon, years: 0.05, needWG: false, weekLimit: 4 });
const firstWeek = p.events.filter(e => e.slot < 7 * D).length, nextWeek = p.events.filter(e => e.slot >= 7 * D && e.slot < 14 * D);
assert.strictEqual(firstWeek, 4);
assert.strictEqual(nextWeek.length, 2);
assert.ok(nextWeek.every(e => e.slot === 7 * D)); // в понедельник с утра
assert.ok(p.maxWeek <= 4);

// 13. Заходы: не больше одного в день и 7 в неделю, до 10 вагонов, всегда есть WG
const fleet42 = Array.from({ length: 42 }, (_, i) => ({
  id: `V${i}`, type: i < 5 ? 'WG' : 'WL', accepted: new Date(start.getTime() - ((i * 37) % 200) * 864e5),
}));
p = buildPlan({ wagons: fleet42, strategy: [S2, S3, S4, S6], start, years: 1, places: 10, tolDays: 2, batchesPerWeek: 7, weekLimit: 70 });
const perDay = new Map();
for (const g of p.groups) { const d = Math.floor(g.slot / D); perDay.set(d, (perDay.get(d) || 0) + 1); assert.ok(g.size <= 10); }
assert.ok(Math.max(...perDay.values()) === 1, 'больше одного захода в день');
assert.ok(p.maxWeekBatches <= 7 && p.maxWeek <= 70 && p.maxInDepot <= 10);
assert.strictEqual(p.noWGShifts, 0);
assert.ok(p.events.every(e => e.out >= e.slot + e.dur), 'вагон не уходит раньше конца ТО');

// 14. Плавный рост: 12 вагонов, которым одновременно пора на S4; S4 не больше «прошлая неделя + 2»
const S4r = { ...S4, ramp: 2 };
const twelve = Array.from({ length: 12 }, (_, i) => ({ id: `R${i}`, type: 'WL', accepted: new Date(mon.getTime() - 400 * 864e5), last: { S4: new Date(mon.getTime() - 89 * 864e5), S2: new Date(mon.getTime() - 89 * 864e5) } }));
p = buildPlan({ wagons: twelve, strategy: [S2, S3, S4r], start: mon, years: 0.9, needWG: false, places: 20, tolDays: 2 }); // лимит — по неделям пн–вс
const s4 = p.events.filter(e => e.code === 'S4');
const byWeek = new Array(48).fill(0);
for (const e of s4) byWeek[Math.floor(e.slot / (7 * D))]++;
for (let w = 0; w < byWeek.length; w++) assert.ok(byWeek[w] <= (w ? byWeek[w - 1] : 0) + 2, `неделя ${w}: ${byWeek}`);
assert.strictEqual(byWeek[0], 2);
assert.ok(new Set(s4.map(e => e.wagon)).size >= 8, 'рост держит S4 в пределах, остальным делают S3');
assert.ok(p.events.some(e => e.deferred), 'часть S4 отложена');
assert.ok(p.events.every(e => e.slot < 7 * D || e.gap <= p.maxGap), 'перенос S4 не ломает правило 15–17 дней');

// 15. Режим работы 2/2, две бригады, смена 08:00–20:00: вагон заходит к началу смены, длительность — в сменах
const w22 = { onDays: 2, offDays: 2, crews: 2, startHour: 8, hours: 12 };
p = buildPlan({ wagons: [wl('A', mon)], strategy: [S2, S6], start: mon, years: 0.6, needWG: false, work: w22 });
assert.ok(p.events.every(e => e.slot % D === 8), 'ТО начинается вместе со сменой');
const s6 = p.events.find(e => e.code === 'S6');
assert.strictEqual(s6.dur, 24 + 12); // две смены: с 08:00 до 20:00 следующего дня
assert.strictEqual(p.workHoursWeek, 84);
assert.strictEqual(p.crewHoursWeek, 84);
assert.deepStrictEqual([0, 1, 2, 3, 4].map(d => p.crewOf(d * D + 9)), [0, 0, 1, 1, 0]); // бригады чередуются через 2 дня
assert.strictEqual(p.crewOf(21), -1); // 21:00 — нерабочее время
assert.deepStrictEqual([0, 1, 2, 3, 4, 5].map(d => p.crewDay(d * D + 9)), [1, 2, 1, 2, 1, 2]); // первый и второй день бригады
assert.strictEqual(p.crewDay(21), 0);

// 15а. Две смены по 12 ч: парк работает круглосуточно, у ночной смены свои бригады
p = buildPlan({ wagons: [wl('A', mon)], strategy: [S2, S6], start: mon, years: 0.6, needWG: false, work: { ...w22, shifts: 2 } });
assert.strictEqual(p.events.find(e => e.code === 'S6').dur, 24); // дневная и ночная подряд
assert.strictEqual(p.workHoursWeek, 168);
assert.strictEqual(p.crewHoursWeek, 168);
assert.deepStrictEqual([9, 21, 24 + 9, 2 * 24 + 21].map(h => [p.shiftOf(h), p.crewOf(h)]), [[0, 0], [1, 2], [0, 0], [1, 3]]);

// 16. 5/2: в субботу и воскресенье ТО не начинается
p = buildPlan({ wagons: fleet42, strategy: [S2, S3], start: mon, years: 0.3, needWG: false, work: { onDays: 5, offDays: 2, crews: 1, startHour: 8, hours: 8 } });
assert.ok(p.events.every(e => Math.floor(e.slot / D) % 7 < 5));
assert.strictEqual(p.workHoursWeek, 40);

// 17. Настоящий парк (142 вагона), 10 мест, 2/2 07:00–19:00, обмен в 05:00 и 16:00: все правила соблюдены, длинные ТО помещаются
global.window = {};
require('./wagons-data.js');
const D0 = s => new Date(s + 'T00:00:00Z');
const fleet = window.WAGONS_DATA.map(w => ({ ...w, accepted: D0(w.accepted) }));
assert.strictEqual(fleet.length, 142);
assert.strictEqual(fleet.filter(w => w.noAct).length, 12);
const S7 = { code: 'S7', intervalDays: 360, shifts: 2 }, S8r = { code: 'S8', intervalDays: 720, shifts: 2 };
const real = { wagons: fleet, strategy: [S2, S3, S4, S5, S6, S7, S8r], start, years: 3, // с 1 января 2027
  places: 10, tolDays: 2, pullDays: 3,
  weekLimit: 70, batchesPerWeek: 14, exchangeHours: [5, 16], work: { onDays: 2, offDays: 2, crews: 2, shifts: 1, startHour: 7, hours: 12 } };
const hourOf = x => x % D;
const rules = (p, moved = new Set()) => {
  assert.ok(p.maxInDepot <= 10, `в парке ${p.maxInDepot}`);
  assert.ok(p.maxWeek <= 70, `за неделю ${p.maxWeek}`);
  assert.strictEqual(p.noWGShifts, 0, 'в парке нет WG');
  assert.ok(p.events.every(e => hourOf(e.slot) === 5 && e.begin === e.slot + 2), 'подача в 05:00, работа с 07:00');
  assert.ok(p.events.filter(e => e.out < p.slots).every(e => e.dur === (['S2', 'S3', 'S4'].includes(e.code) ? 11 : 35)), 'S2–S4 готовы к 16:00 того же дня, S6–S8 — следующего');
  assert.ok(p.events.filter(e => e.out < p.slots).every(e => e.out >= e.slot + e.dur && [5, 16].includes(hourOf(e.out))), 'уборка только в 05:00 и 16:00, после конца ТО');
  const busy = {};
  for (const e of p.events) { assert.ok(!(busy[e.wagon] > e.slot), 'вагон заходит, не выйдя'); busy[e.wagon] = e.out; }
  return p.events.filter(e => e.gap > p.maxGap && !moved.has(e.wagon)).length;
};
const basePlan = buildPlan(real);
const ring = { circle: basePlan.circle, seed: basePlan.seed, margin: basePlan.margin, tight: basePlan.tight }; // так же их передаёт сайт
assert.strictEqual(rules(basePlan), 0, 'есть интервалы больше 17 дней');
assert.ok(basePlan.events.filter(e => e.gap < 15 * D).length / basePlan.events.length < 0.02);

assert.ok(basePlan.heavyDone >= basePlan.heavyNorm, 'длинные ТО не помещаются');

// 17=. exactWG: в цехе ровно один WG в любой день, сроки держатся, цех не пустует; длинные ТО у WG реже, но не пропадают
{
  const q = buildPlan({ ...real, exactWG: true });
  assert.ok(q.events.every(e => e.gap <= q.maxGap), 'сроки');
  assert.ok(q.maxInDepot <= 10 && q.maxWeek <= 70);
  assert.strictEqual(q.noWGShifts, 0, 'в цехе нет WG');
  assert.strictEqual(q.maxWG, 1, 'в цехе больше одного WG');
  for (let x = 2 * D + 10; x < q.slots; x += D) assert.ok(q.events.filter(e => e.slot <= x && x < e.out).length >= 8, `мало вагонов в день ${x / D}`);
  // WG перенесли вручную на день раньше: сосед по очереди не занимает этот день длинным ТО
  const e = q.events.find(e => e.wtype === 'WG' && e.slot > 200 * D && e.code === 'S2' && e.gap >= 16 * D), at = x => new Date(+real.start + x * 36e5);
  const moved = buildPlan({ ...real, exactWG: true, years: 2, keep: q.events, circle: q.circle, seed: q.seed, fixed: [{ wagon: e.wagon, code: e.code, date: at(e.slot - D), from: at(e.slot) }] });
  // WG заходят каждый день, поэтому место уступает другой WG: у него может выйти 18 дней, не больше
  assert.ok(moved.maxWG === 1 && !moved.noWGShifts && moved.over <= 1 && moved.events.every(e => e.gap <= moved.maxGap + D), 'перенос WG');
  for (const w of real.wagons.filter(w => w.type === 'WG')) assert.ok(q.events.some(e => e.wagon === w.id && q.heavyCodes.includes(e.code)), `${w.id}: нет длинных ТО`);
}

// 17r. R1–R3 (4, 8, 12 лет, трое суток): за 9 лет каждый вагон проходит R1 и почти все R2, правила держатся, второй WG — только рядом с WG на R
{
  const R = [['R1', 1461], ['R2', 2922], ['R3', 4383]].map(([code, intervalDays]) => ({ code, intervalDays, shifts: 3 }));
  const q = buildPlan({ ...real, strategy: [...real.strategy, ...R], exactWG: true, years: 9 }), isR = e => q.majorCodes.includes(e.code);
  assert.deepStrictEqual(q.majorCodes, ['R1', 'R2', 'R3']);
  assert.ok(q.events.every(e => e.gap <= q.maxGap), 'сроки');
  assert.ok(q.maxInDepot <= 10 && q.maxWeek <= 70 && q.maxWG === 1 && !q.noWGShifts);
  assert.ok(q.events.filter(e => isR(e) && e.out < q.slots).every(e => e.dur === 2 * D + 11), 'трое суток: с 05:00 до 16:00 третьего дня');
  for (const w of real.wagons) {
    const list = q.events.filter(e => e.wagon === w.id && isR(e)), age = (list[0].slot / D + (start - w.accepted) / 864e5) / 365.25;
    assert.ok(list[0].code === 'R1' && age > 2.9 && age < 5, `${w.id}: R1 через ${age} лет`);
    assert.ok(list.length < 2 || list[1].code === 'R2', 'после R1 идёт R2');
  }
  for (let x = 2 * D + 10; x < q.slots; x += D) {
    const c = q.events.filter(e => e.slot <= x && x < e.out), wg = c.filter(e => e.wtype === 'WG');
    assert.ok(c.length >= 8 && wg.length - wg.filter(isR).length === 1 && wg.length <= 2, `день ${x / D}`);
  }
}

// 17+. Выгрузка: ТО попадает в свой день или месяц, два ТО за месяц остаются оба и по порядку
{
  const { gridCells } = require('./export.js'), d = s => new Date(s + 'Z');
  const cols = [{ a: d('2027-01-01T00:00'), b: d('2027-02-01T00:00') }, { a: d('2027-02-01T00:00'), b: d('2027-03-01T00:00') }];
  const c = gridCells(cols, [['2027-01-01T05:00', 'S2'], ['2027-01-31T05:00', 'S2'], ['2027-02-01T00:00', 'S3'], ['2027-03-01T00:00', 'S4']].map(([t, code]) => ({ wagon: 'A', code, start: d(t) })));
  assert.deepStrictEqual([...c].map(([k, v]) => [k, v.codes.join('/')]), [['A|0', 'S2/S2'], ['A|1', 'S3']]);
}

// 17-. Порядок ТО — строгая цепочка S2, S3, S2, S3, S2, S4, S2, S3, S2, S3, S2, S6…, и заходов каждый день поровну
{
  const want = q => q % 48 === 0 ? 'S8' : q % 24 === 0 ? 'S7' : q % 12 === 0 ? 'S6' : q % 6 === 0 ? 'S4' : q % 2 === 0 ? 'S3' : 'S2';
  assert.ok(!basePlan.events.some(e => e.deferred), 'длинные ТО не откладываются');
  assert.ok(basePlan.events.filter(e => e.slot > 400 * D).every(e => e.code === want(e.pos)), 'после разводки 2027 года — ровно по цепочке');
  const perDayN = new Array(3 * 365).fill(0);
  for (const e of basePlan.events) if (e.slot < perDayN.length * D) perDayN[Math.floor(e.slot / D)]++;
  assert.ok(Math.min(...perDayN) >= 6 && Math.max(...perDayN) <= 10, `заходов в день: ${Math.min(...perDayN)}–${Math.max(...perDayN)}`);
}

// 17--. Прошло 100 дней: план на будущее не перетасовывается, если передать место вагонов в круге
{
  const c = 100 * D + 12, back = x => new Date(+start + x * 36e5), key = e => `${e.wagon}|${e.slot}|${e.code}`;
  const q = buildPlan({ ...real, circle: basePlan.circle, frozen: basePlan.events.filter(e => e.slot < c).map(e => ({ wagon: e.wagon, code: e.code, date: back(e.slot) })), frozenUntil: back(c) });
  assert.deepStrictEqual(q.events.map(key).sort(), basePlan.events.map(key).sort());
}

// 17+. Мест мало (9): 17 дней важнее, место уступают длинные ТО
const tight = { ...real, places: 9, years: 2 };
const tightPlan = buildPlan(tight);
assert.ok(tightPlan.events.filter(e => e.gap > tightPlan.maxGap).length <= 10);
assert.ok(tightPlan.heavyDone < tightPlan.heavyNorm * 0.9);

// 17++. Перенос на день: другие вагоны не выходят за 17 дней
const t1 = basePlan.events.find(e => e.slot > 60 * D && e.wagon.startsWith('WS'));
p = buildPlan({ ...real, keep: basePlan.events, ...ring, fixed: [{ wagon: t1.wagon, code: t1.code, from: new Date(+start + t1.slot * 36e5), date: new Date(+start + (t1.slot + D) * 36e5) }] });
assert.strictEqual(rules(p, new Set([t1.wagon])), 0, 'перенос одного вагона не выводит другие за 17 дней');

// 17+++. Минимум 2 WG в смене: с 11 местами держится всё, с 10 — 17 дней держатся, но длинные ТО помещаются не все
p = buildPlan({ ...real, minWG: 2, places: 11 });
assert.ok(p.maxInDepot <= 11 && p.noWGShifts === 0 && p.events.every(e => e.gap <= p.maxGap));
assert.ok(p.heavyDone >= p.heavyNorm * 0.9);
p = buildPlan({ ...real, minWG: 2 });
assert.strictEqual(rules(p), 0);
for (let d = 0; d < 300; d++) { const x = d * D + 8; assert.ok(p.events.filter(e => e.wtype === 'WG' && e.slot <= x && e.out > x).length >= 2, `день ${d}: меньше двух WG`); }

// 17++++. Предел цеха: +6 вагонов к 142 помещаются полностью, +14 — 17 дней держатся, но длинные ТО уже не все, +30 — срок ломается
{
  const plus = k => buildPlan({ ...real, years: 5, wagons: [...real.wagons, ...Array.from({ length: k }, (_, i) => ({ id: `WL N-${i}`, type: 'WL', accepted: new Date('2027-02-01T00:00:00Z'), last: {} }))] });
  const over = q => q.events.filter(e => e.gap > q.maxGap).length, share = q => q.heavyDone / q.heavyNorm;
  const [a, b, c] = [6, 14, 30].map(plus);
  assert.ok(over(a) === 0 && share(a) >= 0.9, 'шесть вагонов должны помещаться');
  assert.ok(over(b) === 0 && share(b) < 0.9);
  assert.ok(over(c) > 0);
}

// 17+++++. Вагон внесли в июне, а принят он в марте: он не «просрочен», прошлые ТО считаем сделанными по графику
{
  const f = buildPlan({ ...real, years: 1 }), cut = 160 * D, at = x => new Date(+start + x * 36e5);
  const q = buildPlan({ ...real, years: 1, frozen: f.events.filter(e => e.slot < cut).map(e => ({ wagon: e.wagon, code: e.code, date: at(e.slot) })), frozenUntil: at(cut), wagons: [...real.wagons, { id: 'WL поздний', type: 'WL', accepted: at(70 * D), last: {} }] });
  const own = q.events.filter(e => e.wagon === 'WL поздний');
  assert.ok(own.length && own[0].slot >= cut && own.every(e => e.gap <= q.maxGap));
}

// 17а. Пересчёт без переносов ничего не меняет
const id = e => `${e.wagon}|${e.slot}|${e.code}`;
assert.deepStrictEqual(buildPlan({ ...real, keep: basePlan.events }).events.map(id).sort(), basePlan.events.map(id).sort());

// 17б. Перенос одного вагона: ТО стоит там, куда поставили, прошлые ТО на месте, чужих сдвинулось мало
const at = x => new Date(start.getTime() + x * 36e5);
const move = (e, days) => ({ wagon: e.wagon, code: e.code, from: at(e.slot), date: at(e.slot + days * D) });
const e1 = basePlan.events.find(e => e.code === 'S4' && e.slot > 60 * D);
p = buildPlan({ ...real, keep: basePlan.events, ...ring, fixed: [move(e1, 3)] });
assert.strictEqual(rules(p, new Set([e1.wagon])), 0);
assert.ok(p.events.some(e => e.fixed && e.wagon === e1.wagon && e.slot === e1.slot + 3 * D));
const before = ev => ev.filter(e => e.wagon === e1.wagon && e.slot < e1.slot).map(id);
assert.deepStrictEqual(before(p.events), before(basePlan.events), 'ТО до переноса не пропадают');
const known = new Set(basePlan.events.map(id));
const touched = new Set(p.events.filter(e => e.slot < e1.slot + 30 * D && !known.has(id(e))).map(e => e.wagon));
assert.ok(touched.size <= 30, `сдвинулось вагонов: ${touched.size}`);

// 17в. Перенос группы из 8 вагонов на 5 дней: места, лимит, WG и подача соблюдены, остальные — не позже 18 дней
const group = [...new Map(basePlan.events.filter(e => e.slot > 100 * D && e.slot < 104 * D).map(e => [e.wagon, e])).values()].slice(0, 8);
p = buildPlan({ ...real, keep: basePlan.events, ...ring, fixed: group.map(e => move(e, 5)) });
rules(p);
const names = new Set(group.map(e => e.wagon));
for (const e of group) assert.ok(p.events.some(q => q.fixed && q.wagon === e.wagon && q.slot === e.slot + 5 * D));
assert.ok(p.events.every(e => names.has(e.wagon) || e.gap <= 18 * D));

// 17в+. Вагон вне эксплуатации: ТО на это время нет, после возвращения — на ТО за 2 дня, остальные не страдают
const day0 = n => new Date(start.getTime() + n * 864e5);
const broken = { 'WS 1-010': [60, 100], 'WL 2-005': [60, null], 'WG 4-004': [80, 140] };
const offFleet = fleet.map(w => broken[w.id] ? { ...w, off: [{ from: day0(broken[w.id][0]), to: broken[w.id][1] ? day0(broken[w.id][1]) : null }] } : w);
p = buildPlan({ ...real, wagons: offFleet, keep: basePlan.events, ...ring });
assert.strictEqual(rules(p), 0, 'из-за выбывших вагонов у остальных больше 17 дней');
for (const [w, [a, b]] of Object.entries(broken)) {
  const ev = p.events.filter(e => e.wagon === w);
  assert.ok(!ev.some(e => e.slot >= a * D && e.slot < (b || 1e9) * D), `${w}: ТО, пока вагон не в работе`);
  if (b) { const f = ev.find(e => e.slot >= b * D); assert.ok(f.slot <= (b + 2) * D + 5 && f.back, `${w}: после возвращения сразу на ТО`); }
}
const strangers = new Set(p.events.filter(e => e.slot >= 60 * D && e.slot < 90 * D && !known.has(id(e)) && !broken[e.wagon]).map(e => e.wagon));
assert.ok(strangers.size <= 40, `сдвинулось вагонов: ${strangers.size}`);

// 17г. Прошлое не пересчитывается: до frozenUntil остаётся ровно то, что было
const cut = 40 * D, past = basePlan.events.filter(e => e.slot < cut);
p = buildPlan({ ...real, places: 12, frozen: past.map(e => ({ wagon: e.wagon, code: e.code, date: at(e.slot) })), frozenUntil: at(cut) });
assert.deepStrictEqual(p.events.filter(e => e.slot < cut).map(id).sort(), past.map(id).sort());
assert.ok(p.events.some(e => e.slot >= cut));

// 18. Невозможная история игнорируется: S8 через 12 дней после приёмки не бывает — цикл от приёмки
const S8 = { code: 'S8', intervalDays: 720, hours: 120 };
const acc26 = new Date('2026-01-01T00:00:00Z');
p = buildPlan({ wagons: [{ id: 'A', type: 'WL', accepted: acc26, last: { S8: new Date('2026-01-13T00:00:00Z') } }], strategy: [S2, S8], start: mon, years: 2, needWG: false });
const firstS8 = p.events.find(e => e.code === 'S8');
assert.ok(!firstS8 || firstS8.slot >= Math.floor((acc26.getTime() + 720 * 864e5 - mon.getTime()) / 36e5) - 2 * D, 'S8 не раньше чем через 720 дней после приёмки');
// правдоподобная история сохраняется: S2 через 200 дней после приёмки
p = buildPlan({ wagons: [{ id: 'B', type: 'WL', accepted: acc26, last: { S2: new Date('2026-12-28T00:00:00Z') } }], strategy: [S2], start: mon, years: 0.1, needWG: false });
assert.strictEqual(p.events[0].slot, 15 * D - 7 * D); // 28.12 + 15 дней = 12.01 = неделя после 04.01

// 19. Календарь РК 2027: праздники и переносы, как в опубликованном производственном календаре
const H = require('./holidays.js').ofYear(2027), of = k => [...H].filter(([, h]) => h.kind === k).map(([d]) => d).sort();
assert.deepStrictEqual(of('moved'), ['2027-01-04', '2027-03-24', '2027-05-03', '2027-05-10']);
assert.deepStrictEqual(of('religious'), ['2027-01-07', '2027-05-16']);
assert.strictEqual(of('holiday').length, 13);
assert.ok(H.has('2027-03-15') && !H.has('2027-08-30'));

// 11. Недели для экспорта: ISO-недели, как в шаблоне «ТО план 2027» (52 недели, 1-я неделя с 4 января)
const X = require('./export.js');
assert.strictEqual(X.weeksInYear(2027), 52);
assert.strictEqual(X.weeksInYear(2026), 53);
assert.strictEqual(X.week1Monday(2027).toISOString().slice(0, 10), '2027-01-04');
assert.strictEqual(X.leadWeeks(2027, new Date('2027-01-01T00:00:00Z')), 1); // 1–3 января — «неделя 0»
assert.strictEqual(X.leadWeeks(2027, new Date('2027-01-04T00:00:00Z')), 0);
assert.strictEqual(X.leadWeeks(2028, new Date('2027-01-01T00:00:00Z')), 0);
assert.strictEqual(X.shiftOf(new Date('2027-01-04T06:00:00Z')), 1);
assert.strictEqual(X.shiftOf(new Date('2027-01-04T18:00:00Z')), 2);

console.log('OK: все тесты планировщика прошли');
