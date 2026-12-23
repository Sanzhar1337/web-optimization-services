// Запуск: node plan.test.js
const assert = require('assert');
const { buildPlan } = require('./plan.js');

const start = new Date('2027-01-01T00:00:00Z');
const D = 4; // слотов в сутках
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
assert.strictEqual(p.events.find(e => e.code === 'S6').dur, 8); // 48 ч = 8 слотов по 6 ч
assert.ok(p.events.every(e => e.gap === 15 * D));

// 2. Мест в парке 2: третий вагон ждёт следующий слот, интервал > 15 дней фиксируется
p = buildPlan({ wagons: [wl('A'), wl('B'), wl('C')], strategy: [S2], start, years: 0.05, needWG: false, places: 2 });
assert.deepStrictEqual(p.events.map(e => [e.wagon, e.slot - 15 * D]), [['A', 0], ['B', 0], ['C', 1]]);
assert.ok(p.events[2].gap > p.maxGap);

// 3. Обязательный WG: одно место держится под WG, после своего ТО он остаётся дежурить
const wg = { id: 'G', type: 'WG', accepted: start };
p = buildPlan({ wagons: [wl('A'), wl('B'), wg], strategy: [S2], start, years: 0.05, places: 2 });
assert.deepStrictEqual(p.events.map(e => [e.wagon, e.slot - 15 * D]), [['G', 0], ['A', 0], ['B', 1]]);
assert.deepStrictEqual(p.standby, [{ wagon: 'G', from: 15 * D + 1, to: 15 * D + 2 }]);
assert.ok(p.maxInDepot <= 2);
assert.strictEqual(p.noWGSlots, 0);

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
assert.ok(!p.hasWG && p.noWGSlots > 0);

// 7. Заполнение парка: при заходе подтягиваются ближайшие ТО (не дальше pullDays), WG всегда на ТО
const day = n => new Date(start.getTime() + n * 864e5);
const fleet10 = [{ id: 'G', type: 'WG', accepted: start }, ...Array.from({ length: 10 }, (_, i) => wl(`W${i}`, day(i)))];
p = buildPlan({ wagons: fleet10, strategy: [S2], start, years: 0.06, places: 10, minFill: 8, pullDays: 6 });
const first = p.events.filter(e => e.slot === 15 * D);
assert.strictEqual(p.groups[0], 8);
assert.ok(first.some(e => e.wagon === 'G'));                       // WG пришёл на своё ТО, а не просто на питание
assert.deepStrictEqual(first.filter(e => e.wtype === 'WL').map(e => e.wagon), ['W0', 'W1', 'W2', 'W3', 'W4', 'W5', 'W6']);
assert.ok(first.every(e => e.early <= 6 * D));
assert.ok(p.maxInDepot <= 10 && p.noWGSlots === 0);

// 8. Без допуска раньше срока парк не заполняется искусственно
p = buildPlan({ wagons: fleet10, strategy: [S2], start, years: 0.06, places: 10, minFill: 8, pullDays: 0 });
assert.strictEqual(p.groups[0], 2);

// 9. Запас до срока: вагон встаёт в очередь заранее
p = buildPlan({ wagons: [wl('A')], strategy: [S2], start, years: 0.05, needWG: false, marginDays: 1 });
assert.strictEqual(p.events[0].slot, 14 * D);

console.log('OK: все тесты планировщика прошли');
