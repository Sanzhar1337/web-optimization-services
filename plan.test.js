// Запуск: node plan.test.js
const assert = require('assert');
const { buildPlan } = require('./plan.js');

const start = new Date('2027-01-01T00:00:00Z');
const D = require('./plan.js').PER_DAY; // слотов в сутках
const S2 = { code: 'S2', intervalDays: 15, hours: 5.5 };
const S3 = { code: 'S3', intervalDays: 30, hours: 5.5 };
const S4 = { code: 'S4', intervalDays: 90, hours: 24 };
const S5 = { code: 'S5', intervalDays: 0, hours: 48 };
const S6 = { code: 'S6', intervalDays: 180, hours: 48 };
const wl = (id, accepted = start) => ({ id, type: 'WL', accepted });
const ids = p => p.events.map(e => `${e.wagon}:${e.code}@${e.slot / D}`);

// 1. ТО каждые 15 дней: S2 и S3 чередуются, старший вид заменяет младший; S5 без периода не планируется
let p = buildPlan({ wagons: [wl('A')], strategy: [S2, S3, S4, S5, S6], start, years: 0.5, needWG: false });
assert.deepStrictEqual(ids(p).slice(0, 7), ['A:S2@15', 'A:S3@30', 'A:S2@45', 'A:S3@60', 'A:S2@75', 'A:S4@90', 'A:S2@105']);
assert.ok(ids(p).includes('A:S6@180'));
assert.ok(!p.events.some(e => e.code === 'S5'));
assert.strictEqual(p.events.find(e => e.code === 'S6').dur, 48); // 48 ч круглосуточной работы
assert.ok(p.events.every(e => e.gap === 15 * D));

// 2. Мест в парке 2: третий вагон ждёт, пока освободится место (ТО 5,5 ч → 6 ч), интервал > 15 дней фиксируется
p = buildPlan({ wagons: [wl('A'), wl('B'), wl('C')], strategy: [S2], start, years: 0.05, needWG: false, places: 2 });
assert.deepStrictEqual(p.events.map(e => [e.wagon, e.slot - 15 * D]), [['A', 0], ['B', 0], ['C', 6]]);
assert.ok(p.events[2].gap > p.maxGap);

// 3. В парке ровно один WG и он на своём ТО: когда WG уехал, со следующим заходом приходит WG снова
const wg = { id: 'G', type: 'WG', accepted: start };
p = buildPlan({ wagons: [wl('A'), wl('B'), wg], strategy: [S2], start, years: 0.05, places: 2 });
assert.deepStrictEqual(p.events.map(e => [e.wagon, e.slot - 15 * D]), [['G', 0], ['A', 0], ['G', 6], ['B', 6]]);
assert.ok(p.maxInDepot <= 2 && p.maxWG === 1);
assert.strictEqual(p.noWGHours, 0);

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

// 7. Заполнение парка: при заходе подтягиваются ближайшие ТО (не дальше pullDays), WG всегда на ТО
const day = n => new Date(start.getTime() + n * 864e5);
const fleet10 = [{ id: 'G', type: 'WG', accepted: start }, ...Array.from({ length: 10 }, (_, i) => wl(`W${i}`, day(i)))];
p = buildPlan({ wagons: fleet10, strategy: [S2], start, years: 0.06, places: 10, minFill: 8, pullDays: 6 });
const first = p.events.filter(e => e.slot === 15 * D);
assert.strictEqual(p.groups[0].size, 8);
assert.ok(first.some(e => e.wagon === 'G'));                       // WG пришёл на своё ТО, а не просто на питание
assert.deepStrictEqual(first.filter(e => e.wtype === 'WL').map(e => e.wagon), ['W0', 'W1', 'W2', 'W3', 'W4', 'W5', 'W6']);
assert.ok(first.every(e => e.early <= 6 * D));
assert.ok(p.maxInDepot <= 10 && p.maxWG <= 1);

// 8. Без допуска раньше срока парк не заполняется искусственно
p = buildPlan({ wagons: fleet10, strategy: [S2], start, years: 0.06, places: 10, minFill: 8, pullDays: 0 });
assert.strictEqual(p.groups[0].size, 2);

// 9. Запас до срока: вагон встаёт в очередь заранее
p = buildPlan({ wagons: [wl('A')], strategy: [S2], start, years: 0.05, needWG: false, marginDays: 1 });
assert.strictEqual(p.events[0].slot, 14 * D);

// 10. В парке ровно один WG: два WG с одним сроком не стоят вместе, второй сменяет первого
const two = [{ id: 'G1', type: 'WG', accepted: start }, { id: 'G2', type: 'WG', accepted: start }, wl('A'), wl('B')];
p = buildPlan({ wagons: two, strategy: [S2], start, years: 0.1, places: 10, minFill: 4, pullDays: 3 });
assert.strictEqual(p.maxWG, 1);
const g1 = p.events.find(e => e.wagon === 'G1'), g2 = p.events.find(e => e.wagon === 'G2');
assert.ok(g2.slot >= g1.slot + g1.dur);

// 12. Лимит вагонов в неделю: 6 вагонов с одним сроком, лимит 4 — двое уходят на следующую неделю (пн)
const mon = new Date('2027-01-04T00:00:00Z'); // понедельник
const six = Array.from({ length: 6 }, (_, i) => wl(`L${i}`, new Date(mon.getTime() - 9 * 864e5))); // срок S2 в пятницу
p = buildPlan({ wagons: six, strategy: [S2], start: mon, years: 0.05, needWG: false, weekLimit: 4 });
const firstWeek = p.events.filter(e => e.slot < 7 * D).length, nextWeek = p.events.filter(e => e.slot >= 7 * D && e.slot < 14 * D);
assert.strictEqual(firstWeek, 4);
assert.strictEqual(nextWeek.length, 2);
assert.ok(nextWeek.every(e => e.slot === 7 * D)); // в понедельник с утра
assert.ok(p.maxWeek <= 4);

// 13. Заходы: не больше одного в день и 7 в неделю, до 10 вагонов, ровно один WG в парке
const fleet42 = Array.from({ length: 42 }, (_, i) => ({
  id: `V${i}`, type: i < 5 ? 'WG' : 'WL', accepted: new Date(start.getTime() - ((i * 37) % 200) * 864e5),
}));
p = buildPlan({ wagons: fleet42, strategy: [S2, S3, S4, S6], start, years: 1, places: 10, minFill: 8, pullDays: 2, marginDays: 1, batchesPerWeek: 7, weekLimit: 70 });
const perDay = new Map();
for (const g of p.groups) { const d = Math.floor(g.slot / D); perDay.set(d, (perDay.get(d) || 0) + 1); assert.ok(g.size <= 10); }
assert.ok(Math.max(...perDay.values()) === 1, 'больше одного захода в день');
assert.ok(p.maxWeekBatches <= 7 && p.maxWeek <= 70);
assert.strictEqual(p.maxWG, 1);
assert.ok(p.maxInDepot <= 10);
const starts = new Set(p.events.map(e => e.slot));
assert.strictEqual(starts.size, p.groups.length); // все ТО начинаются только в моменты заходов
assert.ok(p.events.every(e => e.out >= e.slot + e.dur), 'вагон не уходит раньше конца ТО');

// 13а. Парк размером с реальный (150 вагонов, 16 WG): в рабочее время в парке 8+ вагонов
const fleet150 = Array.from({ length: 150 }, (_, i) => ({
  id: `F${i}`, type: i < 16 ? 'WG' : 'WL', accepted: new Date(start.getTime() - ((i * 37) % 180) * 864e5),
}));
p = buildPlan({ wagons: fleet150, strategy: [S2, S3, S4, S6], start, years: 1, places: 10, minFill: 10, pullDays: 1, marginDays: 1, batchesPerWeek: 7, weekLimit: 70,
  work: { onDays: 2, offDays: 2, crews: 2, startHour: 8, hours: 12 } });
assert.ok(p.workFillShare > 0.95, `парк в рабочее время заполнен до 8+ только ${(p.workFillShare * 100).toFixed(0)}% времени`);
assert.ok(p.maxInDepot <= 10 && p.maxWG <= 1);
assert.strictEqual(p.noWGHours, 0, 'в парке всегда есть WG');

// 14. Плавный рост: 12 вагонов, которым одновременно пора на S4; S4 не больше «прошлая неделя + 2»
const S4r = { ...S4, ramp: 2 };
const twelve = Array.from({ length: 12 }, (_, i) => ({ id: `R${i}`, type: 'WL', accepted: new Date(mon.getTime() - 400 * 864e5), last: { S4: new Date(mon.getTime() - 89 * 864e5), S2: new Date(mon.getTime() - 89 * 864e5) } }));
p = buildPlan({ wagons: twelve, strategy: [S2, S3, S4r], start: mon, years: 0.25, needWG: false, places: 20 }); // лимит — по неделям пн–вс
const s4 = p.events.filter(e => e.code === 'S4');
const byWeek = [0, 0, 0, 0, 0, 0];
for (const e of s4) if (e.slot < 6 * 7 * D) byWeek[Math.floor(e.slot / (7 * D))]++;
assert.ok(p.events.length < 100, 'вагон не заходит на младшее ТО каждый слот');
for (let w = 0; w < byWeek.length; w++) assert.ok(byWeek[w] <= (w ? byWeek[w - 1] : 0) + 2, `неделя ${w}: ${byWeek}`);
assert.strictEqual(byWeek[0], 2);
assert.ok(s4.length >= 12, 'все S4 в итоге сделаны');
assert.deepStrictEqual(byWeek.slice(0, 3), [2, 4, 6]);
assert.ok(s4.some(e => e.delay > 0), 'часть S4 отложена');
assert.ok(p.events.every(e => e.gap <= p.maxGap), 'перенос S4 не ломает правило 15 дней');

// 15. Режим работы 2/2, две бригады, смена 08:00–20:00: ТО только в рабочие часы, длительность — в рабочих часах
const w22 = { onDays: 2, offDays: 2, crews: 2, startHour: 8, hours: 12 };
p = buildPlan({ wagons: [wl('A', mon)], strategy: [S2, S6], start: mon, years: 0.6, needWG: false, work: w22 });
assert.ok(p.events.every(e => e.slot % D >= 8 && e.slot % D < 20), 'ТО начинается только в смену');
const s6 = p.events.find(e => e.code === 'S6');
assert.strictEqual(s6.dur, 3 * 24 + 12); // 48 рабочих часов = 4 смены по 12 ч: с 08:00 до 20:00 четвёртого дня
assert.strictEqual(p.workHoursWeek, 84);
assert.strictEqual(p.crewHoursWeek, 84);
assert.deepStrictEqual([0, 1, 2, 3, 4].map(d => p.crewOf(d * D + 9)), [0, 0, 1, 1, 0]); // бригады чередуются через 2 дня
assert.strictEqual(p.crewOf(21), -1); // 21:00 — нерабочее время

// 15а. Две смены по 12 ч: парк работает круглосуточно, у ночной смены свои бригады
p = buildPlan({ wagons: [wl('A', mon)], strategy: [S2, S6], start: mon, years: 0.6, needWG: false, work: { ...w22, shifts: 2 } });
assert.strictEqual(p.events.find(e => e.code === 'S6').dur, 48);
assert.strictEqual(p.workHoursWeek, 168);
assert.strictEqual(p.crewHoursWeek, 168);
assert.deepStrictEqual([9, 21, 24 + 9, 2 * 24 + 21].map(h => [p.shiftOf(h), p.crewOf(h)]), [[0, 0], [1, 2], [0, 0], [1, 3]]);

// 16. 5/2: в субботу и воскресенье ТО не начинается
p = buildPlan({ wagons: fleet42, strategy: [S2, S3], start: mon, years: 0.3, needWG: false, work: { onDays: 5, offDays: 2, crews: 1, startHour: 8, hours: 8 } });
assert.ok(p.events.every(e => Math.floor(e.slot / D) % 7 < 5));
assert.strictEqual(p.workHoursWeek, 40);

// 17. Подача и уборка вагонов заказчиком только в 05:00 и 16:00; бригада работает 08:00–20:00
p = buildPlan({ wagons: fleet150, strategy: [S2, S3, S4, S6], start: mon, years: 0.5, places: 10, minFill: 10, pullDays: 1, marginDays: 1,
  batchesPerWeek: 14, weekLimit: 0, work: { onDays: 2, offDays: 2, crews: 2, startHour: 8, hours: 12 }, exchangeHours: [5, 16] });
const hourOf = x => x % D;
assert.ok(p.events.every(e => [5, 16].includes(hourOf(e.slot))), 'вагоны подают только в 05:00 и 16:00');
assert.ok(p.events.filter(e => e.out < p.slots).every(e => e.out >= e.slot + e.dur && [5, 16].includes(hourOf(e.out))), 'увозят только в 05:00 и 16:00, после конца ТО'); // уборка за горизонтом плана не считается
// S2 (6 ч), поданный в 16:00: 16–20 и 08–10 следующего дня → готов в 10:00, увозят в 16:00
const s2eve = p.events.find(e => e.code === 'S2' && hourOf(e.slot) === 16);
assert.strictEqual(s2eve.dur, 18);
assert.strictEqual(s2eve.out - s2eve.slot, 24);
// S2, поданный в 05:00: 08–14 → готов в 14:00, увозят в 16:00 того же дня
const s2morn = p.events.find(e => e.code === 'S2' && hourOf(e.slot) === 5);
assert.strictEqual(s2morn.out - s2morn.slot, 11);
assert.ok(p.workFillShare > 0.9, `парк заполнен до 8+ только ${(p.workFillShare * 100).toFixed(0)}% рабочего времени`);
assert.ok(p.maxInDepot <= 10 && p.maxWG <= 1);
assert.strictEqual(p.noWGHours, 0, 'при подаче в 05:00/16:00 в парке всегда ровно один WG');

// 18. Невозможная история игнорируется: S8 через 12 дней после приёмки не бывает — цикл от приёмки
const S8 = { code: 'S8', intervalDays: 720, hours: 120 };
const acc26 = new Date('2026-01-01T00:00:00Z');
p = buildPlan({ wagons: [{ id: 'A', type: 'WL', accepted: acc26, last: { S8: new Date('2026-01-13T00:00:00Z') } }], strategy: [S2, S8], start: mon, years: 2, needWG: false });
const firstS8 = p.events.find(e => e.code === 'S8');
assert.ok(!firstS8 || firstS8.slot >= Math.floor((acc26.getTime() + 720 * 864e5 - mon.getTime()) / 36e5) - 2 * D, 'S8 не раньше чем через 720 дней после приёмки');
// правдоподобная история сохраняется: S2 через 200 дней после приёмки
p = buildPlan({ wagons: [{ id: 'B', type: 'WL', accepted: acc26, last: { S2: new Date('2026-12-28T00:00:00Z') } }], strategy: [S2], start: mon, years: 0.1, needWG: false });
assert.strictEqual(p.events[0].slot, 15 * D - 7 * D); // 28.12 + 15 дней = 12.01 = неделя после 04.01

// 11. Недели для экспорта: ISO-недели, как в шаблоне «ТО план 2027» (52 недели, 1-я неделя с 4 января)
const X = require('./export.js');
assert.strictEqual(X.weeksInYear(2027), 52);
assert.strictEqual(X.weeksInYear(2026), 53);
assert.strictEqual(X.week1Monday(2027).toISOString().slice(0, 10), '2027-01-04');
assert.strictEqual(X.shiftOf(new Date('2027-01-04T06:00:00Z')), 1);
assert.strictEqual(X.shiftOf(new Date('2027-01-04T18:00:00Z')), 2);

console.log('OK: все тесты планировщика прошли');
