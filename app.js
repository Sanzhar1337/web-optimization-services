const $ = s => document.querySelector(s);
const KEY = 'wagon-to-plan-v2';
const WAGON_TYPES = { WG: 'генераторный', WL: 'плацкарт', WS: 'купе', WSb: 'инвалидный / служебный' };
const TO_COLORS = ['#2a9d8f', '#1d6fe0', '#e8590c', '#8e44ad', '#c62828', '#6d4c41'];
const MONTHS = ['янв', 'фев', 'мар', 'апр', 'май', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];
const MONTH_NAMES = ['Январь', 'Февраль', 'Март', 'Апрель', 'Май', 'Июнь', 'Июль', 'Август', 'Сентябрь', 'Октябрь', 'Ноябрь', 'Декабрь'];
const DAY = 864e5;

const pad = n => String(n).padStart(2, '0');
const iso = d => d.toISOString().slice(0, 10);
const utc = s => new Date(s + 'T00:00:00Z');
const fmt = d => iso(d).split('-').reverse().join('.');
const fmtT = d => `${fmt(d)} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// S7/S8 из файла ТО.xlsx: 360 дней и «2 года» (720 = два цикла S7, иначе S8 шёл бы отдельным заходом через 10 дней).
// S7 — 48 ч (уточнено). shortcut: длительность S8 условная — в файле её нет, заменить нормативом
const S78_DEFAULTS = [
  { code: 'S7', name: 'ТР-1', intervalDays: 360, hours: 48, ramp: 1 },
  { code: 'S8', name: 'ТР-2 (длительность условная)', intervalDays: 720, hours: 120, ramp: 1 },
];

// 04.01.2027 — понедельник 1-й ISO-недели 2027, как в шаблоне «ТО план 2027» (1–3 января относятся к 53-й неделе 2026)
const PLAN_START = '2027-01-04';

const DEFAULT_PARAMS = {
  start: PLAN_START, // план с 2027 года, в 2026 ТО нет
  years: 20,
  fleetSize: 142,
  places: 10,
  needWG: true,
  minFill: 10,
  pullDays: 1,
  marginDays: 1, // заход раз в день: берём тех, кому срок до следующего захода
  weekLimit: 70, // 7 заходов по 10 вагонов, из шаблона «ТО план»
  batchesPerWeek: 14, // две подачи в сутки
  exchangeHours: [5, 16], // заказчик подаёт и забирает вагоны в 05:00 и 16:00
  work: { onDays: 2, offDays: 2, crews: 2, shifts: 1, startHour: 8, hours: 12 }, // сейчас: 2/2, две бригады, 08:00–20:00
  newWagonType: 'WL',
  newWagonDate: PLAN_START,
  // из файла ТО.xlsx; S0, S1 и ремонты S7+ в график не входят
  strategy: [
    { code: 'S2', name: 'Эксплуатационный сервис', intervalDays: 15, hours: 5.5, ramp: 0 },
    { code: 'S3', name: 'ТО-1', intervalDays: 30, hours: 5.5, ramp: 0 },
    { code: 'S4', name: 'ТО-2', intervalDays: 90, hours: 24, ramp: 2 }, // ramp: плавный рост, +ТО в неделю
    { code: 'S5', name: 'периодичность не указана в файле', intervalDays: 0, hours: 48, ramp: 2 },
    { code: 'S6', name: 'ТО-3', intervalDays: 180, hours: 48, ramp: 2 },
    ...S78_DEFAULTS,
  ],
};

let store = loadStore();
let plan = null, tab = 'depot', view = 'month', year = null, depotSlot = null;

function loadStore() {
  try {
    const s = JSON.parse(localStorage.getItem(KEY));
    if (s && s.params) {
      // параметры, сохранённые до появления режима работы, получают режим по умолчанию
      if (s.params.work === undefined) s.params.work = structuredClone(DEFAULT_PARAMS.work);
      // план начинается с 2027 года: старое начало в 2026 переводим один раз (потом дату можно менять в параметрах)
      if (!s.start2027) {
        if (s.params.start < '2027-01-01') s.params.start = PLAN_START;
        if (s.params.newWagonDate < '2027-01-01') s.params.newWagonDate = PLAN_START;
        s.start2027 = true;
      }
      // часы подачи/уборки появились позже: по умолчанию 05:00 и 16:00, тогда и заходов до двух в сутки
      if (s.params.exchangeHours === undefined) {
        s.params.exchangeHours = [...DEFAULT_PARAMS.exchangeHours];
        if (s.params.batchesPerWeek === 7) s.params.batchesPerWeek = DEFAULT_PARAMS.batchesPerWeek;
      }
      // S7/S8 появились позже — добавляем один раз; если потом удалите их в параметрах, вернуться не должны
      if (!s.addedS78) {
        for (const d of S78_DEFAULTS) if (!s.params.strategy.some(x => x.code === d.code)) s.params.strategy.push(structuredClone(d));
        s.addedS78 = true;
      }
      // S7 сначала был с условной длительностью 72 ч; если её не меняли вручную — ставим уточнённые 48 ч
      for (const x of s.params.strategy) if (x.code === 'S7' && x.hours === 72 && /условная/.test(x.name || '')) Object.assign(x, S78_DEFAULTS[0]);
      return s;
    }
  } catch {}
  return { params: structuredClone(DEFAULT_PARAMS), wagons: [], fixed: [], savedAt: null, addedS78: true, start2027: true };
}
function save() {
  store.savedAt = new Date().toISOString();
  localStorage.setItem(KEY, JSON.stringify(store));
}
const sd = x => Planner.slotDate(x, plan.start);
const toColor = code => TO_COLORS[Math.max(0, store.params.strategy.findIndex(s => s.code === code)) % TO_COLORS.length];
const typeColor = t => `var(--${t})`;
// «WL 24» → { type: 'WL', num: '24' }
const carLabel = (id, type) => ({ type, num: String(id).replace(new RegExp(`^${type}[\\s\\-_№]*`, 'i'), '') || id });

// ---------- даты и типы из Excel / ввода ----------
function parseDate(s) {
  let m = /^(\d{1,2})[./-](\d{1,2})[./-](\d{4})$/.exec(s), y, mo, d;
  if (m) [, d, mo, y] = m;
  else if ((m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s))) [, y, mo, d] = m;
  else return null;
  const r = `${y}-${pad(mo)}-${pad(d)}`;
  return iso(utc(r)) === r ? r : null; // отсекает 31.02 и т.п.
}
function parseDateTime(s) {
  const [d, t = '00:00'] = s.trim().split(/\s+/);
  const date = parseDate(d), m = /^(\d{1,2}):(\d{2})$/.exec(t);
  if (!date || !m || +m[1] > 23 || +m[2] > 59) return null;
  return `${date}T${pad(m[1])}:${m[2]}:00Z`;
}
function cellDate(v) {
  if (v instanceof Date) {
    if (isNaN(v)) return null;
    const d = new Date(v.getTime() + 12 * 36e5); // SheetJS может сдвинуть время на минуты из-за часового пояса
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  }
  if (typeof v === 'number') return iso(new Date(Math.round((v - 25569) * DAY)));
  return parseDate(String(v).trim());
}
const normType = v => ({ WG: 'WG', WL: 'WL', WS: 'WS', WSB: 'WSb' })[String(v).trim().toUpperCase()] || null;
const typeFromId = id => { const m = /^(wsb|wg|wl|ws)(?![a-z])/i.exec(String(id).trim()); return m ? normType(m[1]) : null; };

// Режимы работы для сравнения; первый — «как в параметрах»
const WORK_PRESETS = [
  { name: '2/2, 1 смена 08–20', work: { onDays: 2, offDays: 2, crews: 2, shifts: 1, startHour: 8, hours: 12 } },
  { name: '2/2, 2 смены по 12 ч (круглосуточно)', work: { onDays: 2, offDays: 2, crews: 2, shifts: 2, startHour: 8, hours: 12 } },
  { name: 'Сутки через трое', work: { onDays: 1, offDays: 3, crews: 4, shifts: 1, startHour: 8, hours: 24 } },
  { name: '5/2, 1 смена 08–17', work: { onDays: 5, offDays: 2, crews: 1, shifts: 1, startHour: 8, hours: 9 } },
  { name: '5/2, 2 смены по 8 ч (08–24)', work: { onDays: 5, offDays: 2, crews: 1, shifts: 2, startHour: 8, hours: 8 } },
];
// поля формы режима: имена с префиксом, чтобы не путаться с полями стратегии (там тоже есть «hours»)
const WORK_FIELDS = { onDays: 'wOn', offDays: 'wOff', crews: 'wCrews', shifts: 'wShifts', startHour: 'wStart', hours: 'wHours' };
// режимы, сохранённые до поля «смен в сутки», считаются односменными
const normWork = w => w && Object.fromEntries(Object.keys(WORK_FIELDS).map(k => [k, +(w[k] ?? (k === 'shifts' ? 1 : 0))]));
const sameWork = (a, b) => JSON.stringify(normWork(a)) === JSON.stringify(normWork(b));
const workLabel = w => { w = normWork(w); return `${w.onDays}/${w.offDays}, ${w.shifts > 1 ? `${w.shifts} смены по` : '1 смена'} ${w.hours} ч с ${pad(w.startHour)}:00, бригад ${w.crews * w.shifts}`; };

// ---------- расчёт ----------
function fleet(size = store.params.fleetSize) {
  const p = store.params, list = store.wagons.slice(0, size);
  for (let i = list.length; i < size; i++) list.push({ id: `${p.newWagonType} НОВ-${i + 1}`, type: p.newWagonType, accepted: p.newWagonDate, last: {} });
  return list;
}

// аргументы планировщика из параметров; для сравнения можно подменить режим работы и размер парка
function planArgs(p, { work = p.work, size = p.fleetSize } = {}) {
  return {
    wagons: fleet(size).map(w => ({
      id: w.id, type: w.type, accepted: utc(w.accepted),
      last: Object.fromEntries(Object.entries(w.last || {}).map(([k, v]) => [k, utc(v)])),
    })),
    strategy: p.strategy,
    start: utc(p.start),
    years: +p.years,
    places: +p.places,
    needWG: !!p.needWG,
    minFill: +(p.minFill ?? 10),
    pullDays: +(p.pullDays ?? 1),
    marginDays: +(p.marginDays ?? 1),
    weekLimit: +(p.weekLimit ?? 70),
    batchesPerWeek: +(p.batchesPerWeek ?? 14),
    exchangeHours: p.exchangeHours || [],
    work: work || null,
    fixed: store.fixed.map(f => ({ ...f, date: new Date(f.date) })),
  };
}

function replan() {
  const has = store.wagons.length > 0;
  $('#emptyState').hidden = has;
  $('#content').hidden = !has;
  $('#saved').textContent = store.savedAt ? `Сохранено: ${new Date(store.savedAt).toLocaleString('ru-RU', { dateStyle: 'short', timeStyle: 'short' })}` : 'Нет данных';
  if (!has) return;
  plan = Planner.buildPlan(planArgs(store.params));
  if (depotSlot == null || depotSlot >= plan.slots) depotSlot = nowSlot();
  render();
}
function nowSlot() {
  const n = new Date();
  const x = Planner.slotOf(new Date(Date.UTC(n.getFullYear(), n.getMonth(), n.getDate(), n.getHours())), plan.start);
  // сегодня раньше начала плана — показываем первую подачу, а не пустой парк в 00:00
  if (x < 0 && plan.events.length) return plan.events[0].slot;
  return Math.min(plan.slots - 1, Math.max(0, x));
}

// ---------- отрисовка ----------
function render() {
  document.querySelectorAll('#tabs button').forEach(b => b.setAttribute('aria-selected', b.dataset.tab === tab));
  document.querySelectorAll('[data-panel]').forEach(s => s.hidden = s.dataset.panel !== tab);
  renderStats();
  ({ depot: renderDepot, gantt: renderGantt, summary: renderSummary, fixed: renderFixed, compare: renderCompare, stats() {} })[tab](); // показатели считает renderStats выше
}

function renderStats() {
  const f = fleet(), byType = Object.keys(WAGON_TYPES).map(t => `${t} ${f.filter(w => w.type === t).length}`).join(' · ');
  const viol = plan.events.filter(e => e.gap > plan.maxGap);
  const maxGap = plan.events.reduce((m, e) => Math.max(m, e.gap), 0) / plan.perDay;
  const maxDelay = plan.events.reduce((m, e) => Math.max(m, e.delay), 0) * plan.slotHours;
  const ruleDays = plan.maxGap / plan.perDay;
  $('#stats').innerHTML = [
    [f.length, `вагонов: ${byType}`],
    [`${fmt(plan.start)} — ${fmt(sd(plan.slots - 1))}`, 'горизонт плана'],
    [plan.events.length, 'ТО запланировано'],
    [Math.round(plan.workHoursWeek), `часов работы парка в неделю (${store.params.work ? workLabel(store.params.work) : 'круглосуточно'})`],
    ...plan.types.map(t => [plan.events.filter(e => e.code === t.code).length, t.code]),
    [viol.length, `интервал > ${ruleDays} дн.`, viol.length > 0],
    [maxGap.toFixed(1), 'макс. интервал, дн', maxGap > ruleDays],
    [maxDelay, 'макс. задержка, ч'],
    [`${plan.maxInDepot} / ${store.params.places}`, 'макс. вагонов в парке', plan.maxInDepot > store.params.places],
    [`${Math.round(plan.workFillShare * 100)}%`, `рабочего времени в парке ≥ ${Math.min(+store.params.minFill || 8, +store.params.places)} ваг.`, plan.workFillShare < 0.9],
    [plan.workFillAvg.toFixed(1), 'вагонов в парке в среднем (рабочее время)'],
    [(plan.groups.reduce((m, g) => m + g.size, 0) / Math.max(1, plan.groups.length)).toFixed(1), 'вагонов в заходе в среднем'],
    ...(store.params.batchesPerWeek ? [[`${plan.maxWeekBatches} / ${store.params.batchesPerWeek}`, 'заходов в неделю (макс.)']] : [[plan.avgFill.toFixed(1), 'в среднем вагонов, когда парк работает']]),
    [store.params.weekLimit ? `${plan.maxWeek} / ${store.params.weekLimit}` : plan.maxWeek, 'макс. вагонов на ТО за неделю', store.params.weekLimit > 0 && plan.maxWeek > store.params.weekLimit],
    ...(store.params.needWG ? [[plan.maxWG, 'WG в парке одновременно (макс.)', plan.maxWG > 1],
      [plan.noWGHours, 'часов: вагоны в парке без WG', plan.noWGHours > 0]] : []),
    ...(plan.types.some(t => t.ramp) ? [[plan.events.filter(e => e.deferred).length, 'раз старшее ТО отложено (плавный рост)']] : []),
    [(plan.events.reduce((m, e) => m + e.gap, 0) / Math.max(1, plan.events.length) / plan.perDay).toFixed(1), 'средний интервал между ТО, дн'],
    ...(store.params.needWG && !plan.hasWG ? [['нет WG', 'в парке нет генераторного вагона', true]] : []),
  ].map(([v, l, bad]) => `<div class="stat"><b class="${bad ? 'bad' : ''}">${v}</b><span>${esc(l)}</span></div>`).join('');
  $('#typeLegend').innerHTML = Object.entries(WAGON_TYPES).map(([t, n]) => `<span><i style="background:${typeColor(t)}"></i>${t} — ${n}</span>`).join('');
}

// Смена ТО (1 или 2), как в выгрузке: при нескольких сменах в сутки — смена, при одной — бригада; без режима — день/ночь
function shiftNo(x) {
  const crew = store.params.work ? plan.crewOf(x) : -1;
  if (crew < 0) { const h = sd(x).getUTCHours(); return h >= 6 && h < 18 ? 1 : 2; }
  return (plan.shifts > 1 ? plan.shiftOf(x) : crew) % 2 + 1;
}

// Состав в парке на выбранный момент
function inDepot(x) {
  const list = [];
  for (const e of plan.events) {
    if (e.slot > x) break; // события идут по времени
    // после ТО вагон стоит до уборки (заказчик забирает в часы подачи) или до следующего захода
    if (x < (e.out ?? e.slot + e.dur)) list.push({ id: e.wagon, type: e.wtype, e, until: e.out ?? e.slot + e.dur, done: x >= e.slot + e.dur });
  }
  list.sort((a, b) => (b.type === 'WG') - (a.type === 'WG'));
  return list;
}

function renderDepot() {
  const x = depotSlot, d = sd(x), places = +store.params.places;
  $('#depotDate').value = iso(d);
  $('#depotDate').min = iso(plan.start);
  $('#depotDate').max = iso(sd(plan.slots - 1));
  $('#depotTime').innerHTML = Array.from({ length: plan.perDay }, (_, i) => {
    const h = i * plan.slotHours;
    return `<option value="${i}" ${i === x % plan.perDay ? 'selected' : ''}>${pad(h)}:00–${pad(h + plan.slotHours)}:00</option>`;
  }).join('');

  const cars = inDepot(x);
  const hasWG = cars.some(c => c.type === 'WG');
  $('#trackTitle').textContent = `Путь ТО — место для: ${places} ваг. · занято ${cars.length}`;
  const crew = plan.crewOf(x);
  $('#depotInfo').innerHTML = (crew < 0 ? '<b>Нерабочее время.</b> ' : `<b>Смену ведёт бригада ${crew + 1}.</b> `) + (cars.length
    ? (hasWG ? 'Генераторный вагон WG на месте' : '<span class="bad">Нет генераторного вагона WG</span>')
    : 'Парк пуст');
  const slots = cars.map(c => {
    const { type, num } = carLabel(c.id, c.type);
    const what = `<span class="to" style="background:${toColor(c.e.code)}">${esc(c.e.code)}${c.done ? ' ✓' : ''}</span>${c.done ? ' ждёт уборки' : ''}`;
    return `<div class="place" title="${esc(c.id)}"><div class="car" style="--c:${typeColor(type)}"><b>${esc(type)}</b><span>${esc(num)}</span></div>
      <div class="cap">${what}<br>до ${fmtT(sd(c.until))}</div></div>`;
  });
  for (let i = cars.length; i < Math.max(places, cars.length); i++) slots.push('<div class="place"><div class="car empty">свободно</div></div>');
  $('#track').innerHTML = slots.join('');

  // ближайшие заходы
  const next = [];
  for (const e of plan.events) { if (e.slot > x) next.push(e); if (next.length >= 30) break; }
  $('#upcoming').innerHTML = '<thead><tr><th>Вагон</th><th>Вид ТО</th><th>Заход</th><th>Выход</th><th>Интервал, дн</th></tr></thead><tbody>'
    + next.map(e => `<tr><td><span class="tchip" style="--c:${typeColor(e.wtype)}">${e.wtype}</span>${esc(e.wagon)}</td><td>${esc(e.code)}</td>
      <td>${fmtT(sd(e.slot))}</td><td>${fmtT(sd(e.slot + e.dur))}</td><td class="${e.gap > plan.maxGap ? 'bad' : ''}">${(e.gap / plan.perDay).toFixed(1)}</td></tr>`).join('')
    + '</tbody>';
}

// «График ТО»: масштаб неделя / месяц / квартал / год. gDate — любая дата внутри показываемого периода.
const GANTT_VIEWS = { week: 'Неделя', month: 'Месяц', quarter: 'Квартал', year: 'Год' };
const WEEKDAYS = ['пн', 'вт', 'ср', 'чт', 'пт', 'сб', 'вс'];
const addDays = (d, n) => new Date(d.getTime() + n * DAY);
const mondayOf = d => addDays(utc(iso(d)), -((d.getUTCDay() + 6) % 7));
function ganttPeriod(view, d) {
  const y = d.getUTCFullYear(), m = d.getUTCMonth(), cols = [];
  const weeks = (from, to) => { for (let a = mondayOf(from); a < to; a = addDays(a, 7)) cols.push({ a, b: addDays(a, 7), week: true }); };
  if (view === 'week') { const a = mondayOf(d); for (let i = 0; i < 7; i++) cols.push({ a: addDays(a, i), b: addDays(a, i + 1) }); }
  else if (view === 'month') { for (let a = new Date(Date.UTC(y, m, 1)); a.getUTCMonth() === m; a = addDays(a, 1)) cols.push({ a, b: addDays(a, 1) }); }
  else if (view === 'quarter') { const q = Math.floor(m / 3); weeks(new Date(Date.UTC(y, q * 3, 1)), new Date(Date.UTC(y, q * 3 + 3, 1))); }
  else { const a = PlanExport.week1Monday(y), b = PlanExport.week1Monday(y + 1); for (let c = a; c < b; c = addDays(c, 7)) cols.push({ a: c, b: addDays(c, 7), week: true }); }
  return cols;
}
const shiftPeriod = (view, d, dir) => {
  if (view === 'week') return addDays(d, 7 * dir);
  const step = { month: 1, quarter: 3, year: 12 }[view];
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + step * dir, view === 'year' ? 15 : 1));
};
let gView = 'month', gDate = null;

function renderGantt() {
  const pStart = plan.start, pEnd = sd(plan.slots);
  if (!gDate) gDate = sd(depotSlot);
  gDate = gDate < pStart ? pStart : gDate >= pEnd ? addDays(pEnd, -1) : gDate;
  const cols = ganttPeriod(gView, gDate);
  const y = gDate.getUTCFullYear(), m = gDate.getUTCMonth();

  document.querySelectorAll('#ganttView button').forEach(b => b.setAttribute('aria-selected', b.dataset.gview === gView));
  const y0 = pStart.getUTCFullYear(), y1 = addDays(pEnd, -1).getUTCFullYear();
  $('#yearSel').innerHTML = Array.from({ length: y1 - y0 + 1 }, (_, i) => y0 + i).map(v => `<option ${v === y ? 'selected' : ''}>${v}</option>`).join('');
  const inPlan = (a, b) => b > pStart && a < pEnd; // период пересекается с горизонтом плана
  $('#monthSel').hidden = !['week', 'month'].includes(gView);
  $('#monthSel').innerHTML = MONTH_NAMES.map((n, i) => `<option value="${i}" ${i === m ? 'selected' : ''} ${inPlan(new Date(Date.UTC(y, i, 1)), new Date(Date.UTC(y, i + 1, 1))) ? '' : 'disabled'}>${n}</option>`).join('');
  $('#quarterSel').hidden = gView !== 'quarter';
  $('#quarterSel').innerHTML = ['I', 'II', 'III', 'IV'].map((n, q) => `<option value="${q}" ${q === Math.floor(m / 3) ? 'selected' : ''} ${inPlan(new Date(Date.UTC(y, q * 3, 1)), new Date(Date.UTC(y, q * 3 + 3, 1))) ? '' : 'disabled'}>${n} квартал</option>`).join('');
  $('#prevMonth').disabled = cols[0].a <= pStart;
  $('#nextMonth').disabled = cols[cols.length - 1].b >= pEnd;
  $('#periodLabel').textContent = gView === 'week' ? `${fmt(cols[0].a)} — ${fmt(addDays(cols[6].b, -1))}` : '';
  $('#toLegend').innerHTML = '<span><i style="background:#DDEBF7"></i>Смена 1</span><span><i style="background:#FCE4D6"></i>Смена 2</span>'
    + '<span><i style="background:#EFEFEF"></i>вагон ещё не поступил</span><span><i style="outline:2px solid #111;outline-offset:-2px"></i>корректировка</span>';

  // столбцы в слотах плана
  const xs = cols.map(c => [Planner.slotOf(c.a, plan.start), Planner.slotOf(c.b, plan.start)]);
  const x0 = xs[0][0], x1 = xs[xs.length - 1][1];
  const colsOf = (from, to) => { const r = []; xs.forEach(([a, b], i) => { if (from < b && to > a) r.push(i); }); return r; };
  const cells = new Map(); // вагон -> [столбец] = { starts: [события], cover: событие, power }
  const cell = (id, i) => { if (!cells.has(id)) cells.set(id, []); const r = cells.get(id); return r[i] || (r[i] = { starts: [] }); };
  for (const e of plan.events) {
    if (e.slot + e.dur <= x0) continue;
    if (e.slot >= x1) break;
    for (const i of colsOf(e.slot, e.slot + e.dur)) {
      const c = cell(e.wagon, i);
      if (e.slot >= xs[i][0] && e.slot < xs[i][1]) c.starts.push(e);
      if (!c.cover || e.level > c.cover.level) c.cover = e;
    }
  }

  // счётчики: сколько ТО каждого вида начинается в столбце (как строки S2…S7 в шаблоне)
  const codes = plan.types.map(t => t.code);
  const counts = codes.map(() => new Array(cols.length).fill(0));
  for (const r of cells.values()) r.forEach((c, i) => { if (c) for (const e of c.starts) counts[e.level][i]++; });

  // шапка как в Excel-шаблоне: легенда смен + месяцы, номера недель/дни, счётчики по видам, заголовки столбцов
  const n = cols.length, L = `<th colspan="3" class="lh">`;
  let top = '', labels = '';
  if (cols[0].week) {
    const groups = [];
    for (const c of cols) { const mm = addDays(c.a, 3).getUTCMonth(); const g = groups[groups.length - 1]; if (g && g.m === mm) g.n++; else groups.push({ m: mm, n: 1 }); }
    top = groups.map(g => `<th colspan="${g.n}" class="mon">${MONTH_NAMES[g.m]}</th>`).join('');
    const isoWeek = c => Math.round((c.a - PlanExport.week1Monday(addDays(c.a, 3).getUTCFullYear())) / (7 * DAY)) + 1; // год недели — год её четверга
    labels = cols.map(c => `<th title="${fmt(c.a)} — ${fmt(addDays(c.b, -1))}">${isoWeek(c)}</th>`).join('');
  } else {
    top = `<th colspan="${n}" class="mon">${gView === 'week' ? `${fmt(cols[0].a)} — ${fmt(addDays(cols[n - 1].b, -1))}` : `${MONTH_NAMES[cols[0].a.getUTCMonth()]} ${cols[0].a.getUTCFullYear()}`}</th>`;
    labels = cols.map(c => {
      const wd = WEEKDAYS[(c.a.getUTCDay() + 6) % 7], off = (c.a.getUTCDay() + 6) % 7 >= 5 ? ' class="wkend"' : '';
      return gView === 'week' ? `<th${off}>${wd} ${fmt(c.a).slice(0, 5)}</th>` : `<th${off} title="${wd}, ${fmt(c.a)}">${c.a.getUTCDate()}</th>`;
    }).join('');
  }
  const head = '<thead>'
    + `<tr><th colspan="3" class="lh legend-shifts"><span class="s1">Смена 1</span><span class="s2">Смена 2</span></th>${top}</tr>`
    + `<tr>${L}${cols[0].week ? 'Неделя' : 'День'}</th>${labels}</tr>`
    + codes.map((code, k) => `<tr class="cnt">${L}${esc(code)}</th>${counts[k].map(v => `<td>${v}</td>`).join('')}</tr>`).join('')
    + `<tr class="cnt total">${L}Всего</th>${cols.map((_, i) => `<td>${counts.reduce((m, r) => m + r[i], 0)}</td>`).join('')}</tr>`
    + `<tr class="cols"><th class="c1">№</th><th class="c2">KTZH №</th><th class="c3">STAKAZ №</th><th colspan="${n}"></th></tr>`
    + '</thead>';

  const body = fleet().map((f, wi) => {
    const row = cells.get(f.id) || [], acc = utc(f.accepted);
    return `<tr><td class="c1">${wi + 1}</td><td class="c2">${esc(f.ktz || '')}</td><td class="c3">${esc(f.id)}</td>${cols.map((col, i) => {
      const c = row[i];
      if (!c) return acc >= col.b ? '<td class="gray"></td>' : '<td></td>';
      const e = c.starts[0] || c.cover;
      const tip = (c.starts.length ? c.starts : [c.cover]).map(e => `${e.code}: ${fmtT(sd(e.slot))} — ${fmtT(sd(e.slot + e.dur))}; смена ${shiftNo(e.slot)}; интервал ${(e.gap / plan.perDay).toFixed(1)} дн.${e.delay ? `; задержка ${Math.round(e.delay * plan.slotHours)} ч` : ''}${e.fixed ? '; корректировка' : ''}`).join('\n');
      // начало ТО — вид текстом, продолжение долгого ТО — только фон смены
      const text = c.starts.map(e => esc(e.code)).join('/') + (gView === 'week' && c.starts.length ? ` <small>${pad(sd(c.starts[0].slot).getUTCHours())}:00</small>` : '');
      const cls = `ev s${shiftNo(e.slot)}${c.starts.length ? '' : ' cont'}${c.starts.some(e => e.fixed) ? ' fx' : ''}`;
      return `<td class="${cls}" data-ev="${e.idx}" title="${esc(tip)}">${text}</td>`;
    }).join('')}</tr>`;
  }).join('');
  $('#gantt').className = `v-${gView}`;
  $('#gantt').innerHTML = head + `<tbody>${body}</tbody>`;
}

// Сводка: неделя / месяц / год. onlyYear=null — весь горизонт.
function aggregate(by, onlyYear) {
  const monday = d => new Date(d.getTime() - ((d.getUTCDay() + 6) % 7) * DAY);
  const key = d => by === 'week' ? iso(monday(d)) : by === 'month' ? iso(d).slice(0, 7) : String(d.getUTCFullYear());
  const label = d => by === 'week' ? `Неделя с ${fmt(monday(d))}` : by === 'month' ? `${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}` : String(d.getUTCFullYear());
  const rows = new Map();
  for (let x = 0; x < plan.slots; x += plan.perDay) {
    const d = sd(x);
    if (onlyYear && d.getUTCFullYear() !== onlyYear) continue;
    const k = key(d);
    if (!rows.has(k)) rows.set(k, { label: label(d), counts: plan.types.map(() => 0), viol: 0 });
  }
  for (const e of plan.events) {
    const r = rows.get(key(sd(e.slot)));
    if (!r) continue;
    r.counts[e.level]++;
    if (e.gap > plan.maxGap) r.viol++;
  }
  return [...rows.values()];
}

function renderSummary() {
  const first = plan.start.getUTCFullYear(), last = sd(plan.slots - 1).getUTCFullYear();
  if (!(year >= first && year <= last)) year = first;
  $('#year').innerHTML = Array.from({ length: last - first + 1 }, (_, i) => first + i).map(y => `<option ${y === year ? 'selected' : ''}>${y}</option>`).join('');
  $('#year').disabled = view === 'year';
  document.querySelectorAll('#viewSeg button').forEach(b => b.setAttribute('aria-selected', b.dataset.view === view));
  const rows = aggregate(view, view === 'year' ? null : year);
  const total = { label: 'Итого', counts: plan.types.map((_, i) => rows.reduce((s, r) => s + r.counts[i], 0)), viol: rows.reduce((s, r) => s + r.viol, 0) };
  const tr = (r, cls = '') => `<tr class="${cls}"><td>${r.label}</td>${r.counts.map(c => `<td>${c || ''}</td>`).join('')}<td>${r.counts.reduce((a, b) => a + b, 0) || ''}</td><td class="${r.viol ? 'bad' : ''}">${r.viol || ''}</td></tr>`;
  $('#summary').innerHTML = `<thead><tr><th>Период</th>${plan.types.map(t => `<th>${esc(t.code)}</th>`).join('')}<th>Всего ТО</th><th>Интервал > ${plan.maxGap / plan.perDay} дн.</th></tr></thead>`
    + `<tbody>${rows.map(r => tr(r)).join('')}${tr(total, 'total')}</tbody>`;
}

function renderFixed() {
  if (!store.fixed.length) { $('#fixed').innerHTML = '<p class="hint">Корректировок пока нет. Откройте «График ТО» и кликните по ТО, чтобы перенести его или внести факт.</p>'; return; }
  $('#fixed').innerHTML = `<table><thead><tr><th>Вагон</th><th>Вид ТО</th><th>Начало</th><th></th></tr></thead><tbody>${
    store.fixed.map((f, i) => `<tr><td>${esc(f.wagon)}</td><td>${esc(f.code)}</td><td>${fmtT(new Date(f.date))}</td><td><button data-del="${i}">Удалить</button></td></tr>`).join('')
  }</tbody></table><button id="clearFixed" style="margin-top:10px">Удалить все корректировки</button>`;
}

// ---------- сравнение режимов работы ----------
const CMP_METRICS = [
  { key: 'viol', title: 'ТО с интервалом больше 15 дней', better: 'меньше — лучше', fmt: v => `${v.toFixed(1)}%` },
  { key: 'avgGap', title: 'Средний интервал между ТО', better: 'меньше — лучше', fmt: v => `${v.toFixed(1)} дн` },
  { key: 'maxGap', title: 'Самый долгий интервал', better: 'меньше — лучше', fmt: v => `${v.toFixed(1)} дн` },
  { key: 'perWeek', title: 'ТО в неделю', better: 'больше — лучше', fmt: v => v.toFixed(1) },
  { key: 'batch', title: 'Вагонов в заходе в среднем', better: 'больше — лучше', fmt: v => v.toFixed(1) },
  { key: 'hours', title: 'Бригадо-часов в неделю', better: 'затраты: меньше — дешевле', fmt: v => `${Math.round(v)} ч` },
  { key: 'perHour', title: 'ТО на 100 бригадо-часов', better: 'отдача: больше — выгоднее', fmt: v => v.toFixed(1) },
];
let cmpResults = null;

async function runCompare() {
  const size = Math.max(1, Math.round(+$('#cmpFleet').value || store.params.fleetSize));
  const scenarios = cmpList().map(x => ({ ...x, name: x.name || workLabel(x.work), cur: sameWork(x.work, store.params.work) }));
  if (!scenarios.length) return alert('Добавьте хотя бы один режим.');
  $('#cmpRun').disabled = true;
  const results = [];
  for (const [i, sc] of scenarios.entries()) {
    $('#cmpStatus').textContent = `Считаю ${i + 1} из ${scenarios.length}: ${sc.name}…`;
    await new Promise(r => setTimeout(r, 30)); // дать браузеру перерисовать статус
    const p = Planner.buildPlan(planArgs(store.params, { work: sc.work, size }));
    const n = Math.max(1, p.events.length), weeks = p.slots / p.perDay / 7, perWeek = p.events.length / weeks;
    results.push({
      ...sc,
      viol: p.events.filter(e => e.gap > p.maxGap).length / n * 100,
      avgGap: p.events.reduce((m, e) => m + e.gap, 0) / n / p.perDay,
      maxGap: p.events.reduce((m, e) => Math.max(m, e.gap), 0) / p.perDay,
      perWeek,
      batch: p.groups.reduce((m, g) => m + g.size, 0) / Math.max(1, p.groups.length),
      hours: p.crewHoursWeek,
      perHour: perWeek / p.crewHoursWeek * 100,
    });
  }
  cmpResults = { size, results };
  $('#cmpRun').disabled = false;
  $('#cmpStatus').textContent = `Готово: ${size} вагонов, ${results.length} режимов, горизонт ${store.params.years} лет. Остальные параметры — как в «Параметрах».`;
  renderCompare();
}

// список режимов для сравнения: сохраняется; по умолчанию — текущий режим и готовые
function cmpList() {
  if (!store.cmpScenarios) {
    const cur = store.params.work;
    store.cmpScenarios = [{ name: 'Текущий режим', work: normWork(cur) }, ...WORK_PRESETS.filter(x => !sameWork(x.work, cur)).map(x => structuredClone(x))];
  }
  return store.cmpScenarios;
}
const CMP_COLS = [['onDays', 'Работают, дн', 1, 30], ['offDays', 'Отдыхают, дн', 0, 30], ['crews', 'Бригад на смену', 1, 10],
  ['shifts', 'Смен в сутки', 1, 4], ['startHour', 'Начало смены, ч', 0, 23], ['hours', 'Смена, ч', 1, 24]];
function renderCmpList() {
  $('#cmpList').innerHTML = `<thead><tr><th>Название (необязательно)</th>${CMP_COLS.map(c => `<th>${c[1]}</th>`).join('')}<th>Часов работы парка в сутки</th><th></th></tr></thead><tbody>${
    cmpList().map((x, i) => {
      const w = normWork(x.work);
      return `<tr data-i="${i}"><td><input data-k="name" value="${esc(x.name || '')}" placeholder="${esc(workLabel(w))}" style="width:180px"></td>${
        CMP_COLS.map(([k, , mn, mx]) => `<td><input data-k="${k}" type="number" min="${mn}" max="${mx}" value="${w[k]}" style="width:64px"></td>`).join('')
      }<td>${Math.min(24, w.shifts * w.hours)}</td><td><button data-rm-cmp>✕</button></td></tr>`;
    }).join('')}</tbody>`;
}
function readCmpList() {
  store.cmpScenarios = [...$('#cmpList').tBodies[0].rows].map(r => {
    const v = k => r.querySelector(`[data-k="${k}"]`).value;
    const work = Object.fromEntries(CMP_COLS.map(([k, , mn, mx]) => [k, Math.min(mx, Math.max(mn, Math.round(+v(k) || mn)))]));
    return { name: v('name').trim(), work };
  });
  save();
}

function renderCompare() {
  if (!$('#cmpFleet').value) $('#cmpFleet').value = store.params.fleetSize;
  if (!$('#cmpList').contains(document.activeElement)) renderCmpList();
  if (!cmpResults) { $('#cmpCharts').innerHTML = ''; $('#cmpTable').innerHTML = ''; return; }
  const rs = cmpResults.results;
  $('#cmpCharts').innerHTML = CMP_METRICS.map(m => {
    const max = Math.max(...rs.map(r => r[m.key])) || 1;
    return `<div class="cmp-chart"><h4>${m.title}</h4><div class="sub">${m.better}</div>${rs.map(r =>
      `<div class="cmp-row${r.cur ? ' cur' : ''}" title="${esc(`${r.name}: ${m.fmt(r[m.key])}`)}"><span class="lbl">${esc(r.name)}</span>
        <span class="cmp-track"><span class="cmp-bar" style="width:${Math.max(0.5, r[m.key] / max * 78)}%"></span><span class="cmp-val">${m.fmt(r[m.key])}</span></span></div>`).join('')}</div>`;
  }).join('');
  $('#cmpTable').innerHTML = `<thead><tr><th>Режим (${cmpResults.size} вагонов)</th>${CMP_METRICS.map(m => `<th>${m.title}</th>`).join('')}</tr></thead><tbody>${
    rs.map(r => `<tr${r.cur ? ' style="font-weight:700"' : ''}><td>${esc(r.name)}</td>${CMP_METRICS.map(m => `<td>${m.fmt(r[m.key])}</td>`).join('')}</tr>`).join('')}</tbody>`;
}

// ---------- действия ----------
function correct(e) {
  const planned = fmtT(sd(e.slot));
  const v = prompt(`Вагон ${e.wagon}, ${e.code}\nПо плану: ${planned}\n\nФактическое или новое начало (дд.мм.гггг чч:мм):`, planned);
  if (v == null) return;
  const date = parseDateTime(v);
  if (!date) return alert('Неверная дата. Формат: дд.мм.гггг чч:мм');
  const start = utc(store.params.start);
  // если ТО уже было корректировкой — заменяем её, а не добавляем вторую
  store.fixed = store.fixed.filter(f => !(e.fixed && f.wagon === e.wagon && f.code === e.code && Planner.slotOf(new Date(f.date), start) === e.slot));
  store.fixed.push({ wagon: e.wagon, code: e.code, date });
  save(); replan();
}

async function importExcel(file) {
  const wb = XLSX.read(await file.arrayBuffer(), { cellDates: true });
  const rows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { defval: '' });
  if (!rows.length) return alert('Первый лист файла пустой.');
  const keys = Object.keys(rows[0]);
  const accKey = keys.find(k => /при[её]м/i.test(k));
  const typeKey = keys.find(k => k !== accKey && /тип/i.test(k));
  const ktzKey = keys.find(k => k !== accKey && /ктж|ktz/i.test(k));
  const idCandidates = keys.filter(k => ![accKey, typeKey, ktzKey].includes(k) && k.trim() !== '№'); // «№» — порядковый номер строки
  const idKey = idCandidates.find(k => /stakaz|вагон/i.test(k)) || idCandidates.find(k => /номер|№/i.test(k));
  if (!idKey || !accKey) return alert(`Не найдены нужные столбцы: «Номер вагона» и «Дата приемки».\nВ файле: ${keys.join(', ')}`);
  const codeKeys = store.params.strategy
    .map(s => [s.code, keys.find(k => k.trim().toLowerCase() === s.code.toLowerCase())])
    .filter(([, k]) => k);

  const wagons = [], bad = [], seen = new Set();
  rows.forEach((r, i) => {
    const id = String(r[idKey]).trim(), accepted = cellDate(r[accKey]);
    if (!id && !r[accKey]) return; // пустая строка
    const type = (typeKey && normType(r[typeKey])) || typeFromId(id);
    if (!id || !accepted || !type || seen.has(id)) return bad.push(i + 2);
    seen.add(id);
    const last = {};
    for (const [code, k] of codeKeys) { const d = cellDate(r[k]); if (d) last[code] = d; }
    wagons.push({ id, type, accepted, last, ktz: ktzKey ? String(r[ktzKey]).trim() : '' });
  });
  if (!wagons.length) return alert('В файле нет ни одной строки с номером, типом (WG/WL/WS/WSb) и правильной датой приёмки.');

  // невозможная история (S8 через 12 дней после приёмки и т.п.) — убираем, цикл пойдёт от даты приёмки
  const dropped = {};
  for (const w of wagons) for (const st of store.params.strategy) {
    const d = w.last[st.code];
    if (d && +st.intervalDays > 0 && !Planner.plausible({ accepted: utc(w.accepted) }, st, utc(d))) { delete w.last[st.code]; dropped[st.code] = (dropped[st.code] || 0) + 1; }
  }
  store.wagons = wagons;
  store.params.fleetSize = wagons.length;
  store.fixed = store.fixed.filter(f => seen.has(f.wagon));
  save(); replan();
  alert(`Загружено вагонов: ${wagons.length}.` + (codeKeys.length ? `\nИстория ТО из столбцов: ${codeKeys.map(c => c[1]).join(', ')}.` : '')
    + (Object.keys(dropped).length ? `\nНевозможные даты прошлых ТО (раньше чем через полцикла после приёмки) не учтены, цикл от даты приёмки: ${Object.entries(dropped).map(([c, n]) => `${c} — ${n} ваг`).join(', ')}.` : '')
    + (bad.length ? `\nПропущены строки (нет номера, типа, неверная дата или повтор): ${bad.join(', ')}` : ''));
}

function downloadTemplate() {
  const codes = Object.fromEntries(store.params.strategy.map(s => [s.code, '']));
  const rows = [
    { 'Номер вагона': 'WG 4-001', 'Номер КТЖ': '068/00000', 'Тип вагона': 'WG', 'Дата приемки': '15.03.2023', ...codes },
    { 'Номер вагона': 'WL 2-024', 'Номер КТЖ': '068/00001', 'Тип вагона': 'WL', 'Дата приемки': '02.06.2023', ...codes },
  ];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows), 'Вагоны');
  XLSX.writeFile(wb, 'шаблон_вагоны.xlsx');
}

function loadDemo() {
  // вагоны парка из wagons-data.js (142 вагона из Excel); если файла нет — условные вагоны
  if (Array.isArray(window.WAGONS_DATA) && window.WAGONS_DATA.length) {
    store.wagons = structuredClone(window.WAGONS_DATA);
    store.params.fleetSize = store.wagons.length;
    store.fixed = [];
    save(); replan();
    return;
  }
  // 142 условных вагона: 14 WG, 10 WSb, 50 WS, 68 WL; приёмка с 2020 по 2026 год
  const mix = [['WG', 14], ['WSb', 10], ['WS', 50], ['WL', 68]];
  const types = mix.flatMap(([t, n]) => Array(n).fill(t));
  const counters = {};
  store.wagons = types.map((t, i) => {
    const d = utc('2020-01-10');
    d.setUTCDate(d.getUTCDate() + Math.floor(((i * 53) % 142) * 2350 / 142));
    counters[t] = (counters[t] || 0) + 1;
    return { id: `${t} ${counters[t]}`, type: t, accepted: iso(d), last: {} };
  });
  store.params.fleetSize = 142;
  store.fixed = [];
  save(); replan();
}

const loadScript = src => new Promise((ok, fail) => {
  if ([...document.scripts].some(s => s.src === src)) return ok();
  const s = document.createElement('script');
  s.src = src; s.onload = ok; s.onerror = () => fail(new Error('не удалось загрузить ' + src));
  document.head.appendChild(s);
});

// Годовой план в шаблоне «ТО план <год>»
async function exportYear() {
  if (!plan) return alert('Сначала загрузите вагоны.');
  const first = plan.start.getUTCFullYear(), last = sd(plan.slots - 1).getUTCFullYear();
  const v = prompt(`Год плана для выгрузки (${first}–${last}):`, String(Math.min(last, Math.max(first, year || first + 1))));
  if (v == null) return;
  const y = +v;
  if (!Number.isInteger(y) || y < first || y > last) return alert(`Укажите год от ${first} до ${last}.`);
  try {
    await loadScript('https://cdn.jsdelivr.net/npm/exceljs@4.4.0/dist/exceljs.min.js');
    await loadScript('https://cdn.jsdelivr.net/npm/jszip@3.10.1/dist/jszip.min.js');
    const codes = [...new Set(['S2', 'S3', 'S4', 'S6', 'S7', 'S8', ...plan.types.map(t => t.code)])]
      .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
    const data = await PlanExport.buildYear({
      ExcelJS, JSZip, year: y, codes,
      wagons: fleet().map(w => ({ id: w.id, ktz: w.ktz, accepted: utc(w.accepted) })),
      // цвет «Смена 1/2»: при нескольких сменах в сутки — смена, при одной — бригада; 0 — по времени суток
      events: plan.events.map(e => ({ wagon: e.wagon, code: e.code, start: sd(e.slot), shift: shiftNo(e.slot) })),
      places: +store.params.places, limit: +store.params.weekLimit || +store.params.places * 7,
    });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([data], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
    a.download = `ТО план ${y}.xlsx`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  } catch (err) { alert('Не удалось выгрузить план: ' + err.message); }
}

function exportExcel() {
  if (!plan) return alert('Сначала загрузите вагоны.');
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(plan.events.map(e => ({
    'Вагон': e.wagon,
    'Тип': e.wtype,
    'Вид ТО': e.code,
    'Начало': fmtT(sd(e.slot)),
    'Окончание': fmtT(sd(e.slot + e.dur)),
    'Срок по циклу': fmtT(sd(e.due)),
    'Задержка, ч': e.delay * plan.slotHours,
    'Дней с прошлого ТО': +(e.gap / plan.perDay).toFixed(2),
    'Нарушение интервала': e.gap > plan.maxGap ? 'да' : '',
    'Корректировка': e.fixed ? 'да' : '',
  }))), 'План ТО');
  for (const [by, name] of [['month', 'По месяцам'], ['year', 'По годам']]) {
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(aggregate(by, null).map(r => ({
      'Период': r.label,
      ...Object.fromEntries(plan.types.map((t, i) => [t.code, r.counts[i]])),
      'Всего ТО': r.counts.reduce((a, b) => a + b, 0),
      'Нарушений интервала': r.viol,
    }))), name);
  }
  XLSX.writeFile(wb, `план_ТО_${store.params.start}.xlsx`);
}

// ---------- параметры ----------
const stratRow = s => `<tr>
  <td><input name="code" value="${esc(s.code)}" required></td>
  <td><input name="name" value="${esc(s.name || '')}"></td>
  <td><input name="intervalDays" type="number" min="0" step="any" value="${s.intervalDays}" required></td>
  <td><input name="hours" type="number" min="0.5" step="any" value="${s.hours}" required></td>
  <td><input name="ramp" type="number" min="0" value="${s.ramp || 0}" required></td>
  <td><button type="button" data-rm title="Удалить вид">✕</button></td></tr>`;

function fillParams(p) {
  $('#workPreset').innerHTML = '<option value="-1">Свой</option>' + WORK_PRESETS.map((x, i) => `<option value="${i}">${esc(x.name)}</option>`).join('');
  const f = $('#pform');
  for (const k of ['start', 'years', 'fleetSize', 'places', 'newWagonType', 'newWagonDate']) f[k].value = p[k];
  f.minFill.value = p.minFill ?? 10;
  f.pullDays.value = p.pullDays ?? 1;
  f.marginDays.value = p.marginDays ?? 1;
  f.weekLimit.value = p.weekLimit ?? 70;
  f.batchesPerWeek.value = p.batchesPerWeek ?? 14;
  f.exchangeHours.value = (p.exchangeHours || []).join(', ');
  const w = normWork(p.work || { onDays: 1, offDays: 0, crews: 1, shifts: 1, startHour: 0, hours: 24 });
  for (const [k, n] of Object.entries(WORK_FIELDS)) f[n].value = w[k];
  f.workPreset.value = String(WORK_PRESETS.findIndex(x => sameWork(x.work, w)));
  f.needWG.checked = !!p.needWG;
  $('#strat').innerHTML = p.strategy.map(stratRow).join('');
}

$('#openParams').onclick = () => { fillParams(store.params); $('#params').showModal(); };
$('#addRow').onclick = () => $('#strat').insertAdjacentHTML('beforeend', stratRow({ code: '', name: '', intervalDays: 30, hours: 8, ramp: 0 }));
$('#strat').onclick = e => { if (e.target.dataset.rm !== undefined && $('#strat').rows.length > 1) e.target.closest('tr').remove(); };
$('#resetParams').onclick = () => fillParams({ ...DEFAULT_PARAMS, fleetSize: store.wagons.length || DEFAULT_PARAMS.fleetSize });
$('#params').addEventListener('close', () => {
  if ($('#params').returnValue !== 'ok') return;
  const f = $('#pform');
  const strategy = [...$('#strat').rows].map(r => ({
    code: r.querySelector('[name=code]').value.trim(),
    name: r.querySelector('[name=name]').value.trim(),
    intervalDays: +r.querySelector('[name=intervalDays]').value,
    hours: +r.querySelector('[name=hours]').value,
    ramp: +r.querySelector('[name=ramp]').value,
  }));
  if (new Set(strategy.map(s => s.code)).size !== strategy.length) return alert('Названия видов ТО не должны повторяться. Изменения не применены.');
  if (!strategy.some(s => s.intervalDays > 0)) return alert('Хотя бы у одного вида ТО должна быть периодичность больше 0. Изменения не применены.');
  store.params = {
    start: f.start.value, years: +f.years.value, fleetSize: +f.fleetSize.value, places: +f.places.value, minFill: +f.minFill.value, pullDays: +f.pullDays.value, marginDays: +f.marginDays.value, weekLimit: +f.weekLimit.value, batchesPerWeek: +f.batchesPerWeek.value,
    exchangeHours: [...new Set(f.exchangeHours.value.split(/[ ,;]+/).filter(Boolean).map(Number).filter(h => Number.isInteger(h) && h >= 0 && h <= 23))].sort((a, b) => a - b),
    work: Object.fromEntries(Object.entries(WORK_FIELDS).map(([k, n]) => [k, +f[n].value])),
    needWG: f.needWG.checked, newWagonType: f.newWagonType.value, newWagonDate: f.newWagonDate.value, strategy,
  };
  depotSlot = null;
  save(); replan();
});

// ---------- прочие обработчики ----------
$('#file').onchange = async e => {
  const file = e.target.files[0];
  e.target.value = '';
  if (file) try { await importExcel(file); } catch (err) { alert('Не удалось прочитать файл: ' + err.message); }
};
$('#template').onclick = downloadTemplate;
$('#demo').onclick = loadDemo;
$('#export').onclick = exportYear;
$('#exportAll').onclick = exportExcel;
$('#tabs').onclick = e => { if (e.target.dataset.tab) { tab = e.target.dataset.tab; render(); } };
$('#cmpRun').onclick = runCompare;
$('#cmpList').addEventListener('change', readCmpList);
$('#cmpList').onclick = e => { if (e.target.dataset.rmCmp !== undefined) { e.target.closest('tr').remove(); readCmpList(); renderCmpList(); } };
$('#cmpAdd').onclick = () => { cmpList().push({ name: '', work: normWork(store.params.work) }); save(); renderCmpList(); };
$('#cmpReset').onclick = () => { delete store.cmpScenarios; save(); renderCmpList(); };
$('#workPreset').onchange = e => {
  const w = WORK_PRESETS[+e.target.value];
  if (w) for (const [k, n] of Object.entries(WORK_FIELDS)) $('#pform')[n].value = w.work[k];
};
$('#viewSeg').onclick = e => { if (e.target.dataset.view) { view = e.target.dataset.view; render(); } };
$('#year').onchange = e => { year = +e.target.value; render(); };
// масштаб и период «Графика ТО»; выход за горизонт плана прижимается к его краю (renderGantt)
$('#ganttView').onclick = e => { if (e.target.dataset.gview) { gView = e.target.dataset.gview; render(); } };
const setPeriod = d => { gDate = d; render(); };
$('#monthSel').onchange = e => setPeriod(new Date(Date.UTC(+$('#yearSel').value, +e.target.value, 1)));
$('#quarterSel').onchange = e => setPeriod(new Date(Date.UTC(+$('#yearSel').value, +e.target.value * 3, 1)));
$('#yearSel').onchange = e => setPeriod(new Date(Date.UTC(+e.target.value, gView === 'year' ? 5 : gDate.getUTCMonth(), gView === 'year' ? 15 : 1)));
$('#prevMonth').onclick = () => setPeriod(shiftPeriod(gView, gDate, -1));
$('#nextMonth').onclick = () => setPeriod(shiftPeriod(gView, gDate, 1));
const setSlot = x => { depotSlot = Math.min(plan.slots - 1, Math.max(0, x)); render(); };
$('#prevSlot').onclick = () => setSlot(depotSlot - 1);
$('#nextSlot').onclick = () => setSlot(depotSlot + 1);
$('#nowSlot').onclick = () => setSlot(nowSlot());
$('#depotDate').onchange = e => { if (e.target.value) setSlot(Planner.slotOf(utc(e.target.value), plan.start) + depotSlot % plan.perDay); };
$('#depotTime').onchange = e => setSlot(depotSlot - depotSlot % plan.perDay + +e.target.value);
$('#gantt').onclick = e => { const td = e.target.closest('[data-ev]'); if (td) correct(plan.events[+td.dataset.ev]); };
$('#fixed').onclick = e => {
  if (e.target.dataset.del !== undefined) store.fixed.splice(+e.target.dataset.del, 1);
  else if (e.target.id === 'clearFixed' && confirm('Удалить все корректировки?')) store.fixed = [];
  else return;
  save(); replan();
};

replan();
