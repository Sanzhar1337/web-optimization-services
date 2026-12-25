const $ = s => document.querySelector(s);
const KEY = 'wagon-to-plan-v2';
const WAGON_TYPES = { WG: 'генераторный', WL: 'плацкарт', WS: 'купе', WSb: 'штабной служебный' };
// цвет закреплён за видом ТО; набор проверен на различимость, в том числе при дальтонизме
const TO_COLORS = { S2: '#257de0', S3: '#f47230', S4: '#00b894', S6: '#f2a600', S7: '#ee7fac', S8: '#008a17', S5: '#6a4ce2', R1: '#b3261e', R2: '#7b4a2d', R3: '#3b4a5e' };
const MONTHS = ['янв', 'фев', 'мар', 'апр', 'май', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];
const MONTH_NAMES = ['Январь', 'Февраль', 'Март', 'Апрель', 'Май', 'Июнь', 'Июль', 'Август', 'Сентябрь', 'Октябрь', 'Ноябрь', 'Декабрь'];
const DAY = 864e5;
const ic = (n, cls = 's') => `<svg class="i ${cls}"><use href="#i-${n}"/></svg>`;
const phone = matchMedia('(max-width:760px)'); // та же граница, что в styles.css
// Сообщение внизу экрана: короткое гаснет само, длинное ждёт закрытия
function notify(msg) {
  const t = $('#toast');
  t.firstElementChild.textContent = msg;
  t.hidden = false;
  clearTimeout(notify.timer);
  if (!msg.includes('\n')) notify.timer = setTimeout(() => t.hidden = true, 7000);
}
// На телефоне таблица .stack становится карточками, подпись поля берём из заголовка столбца
function labelCells(sel) {
  const t = $(sel), heads = [...t.tHead.rows[0].cells].map(c => c.textContent);
  for (const row of t.tBodies[0].rows) if (!row.matches('.total, .detail')) for (const c of row.cells) if (c.colSpan === 1 && heads[c.cellIndex]) c.dataset.l = heads[c.cellIndex];
}
// Вагон сбоку: у каждого типа свои окна, полоса — цвет типа
const WINDOWS = {
  WL: [9, 20.5, 32, 43.5, 55, 66.5, 78, 89.5, 101].map(x => [x, 8.5]), WS: [10, 25, 40, 55, 70, 85, 100].map(x => [x, 11]),
  WSb: [[9, 9], [22, 9], [35, 9], [78, 9], [91, 9], [103, 8]], WG: [[9, 11], [100, 11]],
};
function coachSvg(type, label = '') {
  const wheel = x => `<circle cx="${x}" cy="58" r="5.500" fill="#56657b"/><circle cx="${x}" cy="58" r="2" fill="#d5dde7"/>`;
  const extra = type === 'WG' ? [28, 53, 78].map(x => `<path d="M${x} 19h16M${x} 22.500h16M${x} 26h16" stroke="#9db3cc" stroke-width="1.500"/>`).join('') : type === 'WSb' ? '<rect x="51" y="14" width="20" height="15" rx="1.500" fill="#fff" stroke="#8da0b5"/><path d="M61 14v15" stroke="#8da0b5"/>' : '';
  return `<svg class="coach" viewBox="0 0 120 66" style="--c:${typeColor(type)}" aria-hidden="true"><path d="M8 13q2-8 10-8h84q8 0 10 8z" fill="#aebccb"/><path d="M14 54h26M80 54h26" stroke="#3c4a5f" stroke-width="4" stroke-linecap="round"/>${[20, 34, 86, 100].map(wheel).join('')}
    <rect x="3" y="11" width="114" height="41" rx="7" fill="#fff"/><path d="M3 44.500h114v.5a7 7 0 0 1-7 7H10a7 7 0 0 1-7-7z" fill="var(--c)"/><path d="M3 17h114v12H3z" fill="#22375f"/>${(WINDOWS[type] || []).map(([x, w]) => `<rect x="${x}" y="19" width="${w}" height="8" rx="1.500" fill="#bcd9f0"/>`).join('')}${extra}
    <rect x="3" y="11" width="114" height="41" rx="7" fill="none" stroke="#8294aa" stroke-width="1.200"/><text x="60" y="40.500" text-anchor="middle">${esc(label)}</text></svg>`;
}

const pad = n => String(n).padStart(2, '0');
const iso = d => d.toISOString().slice(0, 10);
const utc = s => new Date(s + 'T00:00:00Z');
const fmt = d => iso(d).split('-').reverse().join('.');
const fmtT = d => `${fmt(d)} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// Длительность ТО — в сменах, а не в часах: S2, S3 и S4 делают за одну смену, S6, S7 и S8 — за две.
// S8 — «2 года» (720 = два цикла S7, иначе S8 шёл бы отдельным заходом через 10 дней)
const S78_DEFAULTS = [
  { code: 'S7', name: 'ТР-1', intervalDays: 360, shifts: 2, ramp: 0 },
  { code: 'S8', name: 'ТР-2', intervalDays: 720, shifts: 2, ramp: 0 },
];
// R1–R3: раз в 4, 8 и 12 лет, трое суток — три дневные смены подряд
const R_DEFAULTS = [
  { code: 'R1', name: 'раз в 4 года', intervalDays: 1461, shifts: 3, ramp: 0 },
  { code: 'R2', name: 'раз в 8 лет', intervalDays: 2922, shifts: 3, ramp: 0 },
  { code: 'R3', name: 'раз в 12 лет', intervalDays: 4383, shifts: 3, ramp: 0 },
];

// 1–3 января 2027 по ISO относятся к 53-й неделе 2026: в годовом виде и в выгрузке это «неделя 0»
const PLAN_START = '2027-01-01';

const DEFAULT_PARAMS = {
  start: PLAN_START, // план с 2027 года, в 2026 ТО нет
  years: 20,
  fleetSize: 142,
  places: 10, // мест в цехе
  wash: 2, // мест на мойке: ТО на ней нет, вагоны ставят вручную
  minWG: 1, // генераторных WG в цехе в каждой смене, ровно
  tolDays: 2, // между ТО 15–17 дней: 15 — период S2, +2 — допуск
  pullDays: 3, // раньше 15 дней — только чтобы погасить «волну» вагонов с одним сроком
  weekLimit: 70, // 7 заходов по 10 вагонов, из шаблона «ТО план»
  batchesPerWeek: 14, // две подачи в сутки
  exchangeHours: [5, 16], // заказчик подаёт и забирает вагоны в 05:00 и 16:00
  work: { onDays: 2, offDays: 2, crews: 2, shifts: 1, startHour: 7, hours: 12 }, // 2/2, две смены (бригады) по очереди, 07:00–19:00
  newWagonType: 'WL',
  newWagonDate: PLAN_START,
  // S0 и S1 в график не входят
  strategy: [
    { code: 'S2', name: 'Эксплуатационный сервис', intervalDays: 15, shifts: 1, ramp: 0 },
    { code: 'S3', name: 'ТО-1', intervalDays: 30, shifts: 1, ramp: 0 },
    { code: 'S4', name: 'ТО-2', intervalDays: 90, shifts: 1, ramp: 0 }, // ramp: плавный рост, +ТО в неделю; 0 — без него, иначе цепочка сбивается
    { code: 'S5', name: 'периодичность не указана в файле', intervalDays: 0, shifts: 2, ramp: 0 },
    { code: 'S6', name: 'ТО-3', intervalDays: 180, shifts: 2, ramp: 0 },
    ...S78_DEFAULTS,
    ...R_DEFAULTS,
  ],
};

let store = loadStore();
const TITLES = { ...Object.fromEntries([...document.querySelectorAll('#tabs [data-tab]')].map(b => [b.dataset.tab, b.textContent])), compare: 'Сравнение режимов' }; // сравнение открывается из «Параметров»
const hashTab = () => location.hash === '#/stats' ? 'summary' : Object.keys(TITLES).find(t => location.hash === `#/${t}`); // раздел в адресе: работает «Назад» и обновление страницы
let plan = null, tab = hashTab() || 'depot', view = 'week', year = null, depotSlot = null;

// Приводит сохранённые данные старых версий к нынешнему виду
function migrate(s) {
      if (s.frozen?.by) s.frozen = { until: s.frozen.until, events: unpackPast(s.frozen.by) };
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
      if (!s.addedR) {
        for (const d of R_DEFAULTS) if (!s.params.strategy.some(x => x.code === d.code)) s.params.strategy.push(structuredClone(d));
        s.addedR = true;
      }
      // длительность раньше была в часах: 24 ч — работа одной смены; у стандартных видов берём уточнённые смены
      for (const x of s.params.strategy) if (x.shifts === undefined) {
        const d = DEFAULT_PARAMS.strategy.find(q => q.code === x.code);
        x.shifts = d ? d.shifts : Math.max(1, Math.ceil(x.hours / 24));
        if (x.code === 'S8') x.name = d.name;
        delete x.hours;
      }
      // правило «15–17 дней» заменило «заполнять до», «запас до срока» и старый допуск раньше срока
      if (s.params.tolDays === undefined) {
        s.params.tolDays = DEFAULT_PARAMS.tolDays;
        s.params.pullDays = DEFAULT_PARAMS.pullDays;
        delete s.params.minFill; delete s.params.marginDays;
      }
      // план начинается с 1 января, а не с понедельника 4-го
      if (!s.startJan1) {
        if (s.params.start === '2027-01-04') s.params.start = PLAN_START;
        s.startJan1 = true;
      }
      // часы работы уточнены: 07:00–19:00 вместо 08:00–20:00; свой режим не трогаем, прошедшие ТО не пересчитываются
      if (!s.hours0719) {
        const w = s.params.work;
        if (w && w.onDays === 2 && w.offDays === 2 && w.crews === 2 && (w.shifts ?? 1) === 1 && w.startHour === 8 && w.hours === 12) w.startHour = 7;
        delete s.cmpScenarios; // список сравнения соберётся заново с новыми часами
        s.hours0719 = true;
      }
      // «нужен WG: да/нет» превратилось в число
      if (s.params.minWG === undefined) { s.params.minWG = s.params.needWG === false ? 0 : 1; delete s.params.needWG; }
      // мойка раньше отрезалась от мест цеха, теперь это отдельные места
      if (s.params.wash === undefined) s.params.wash = DEFAULT_PARAMS.wash;
      // условные даты приёмки из прежних демо-данных один раз меняем на настоящие (введённые вручную не трогаем)
      if (!s.realDates) {
        const fresh = new Map((window.WAGONS_DATA || []).map(w => [w.id, w]));
        for (const w of s.wagons) {
          const f = fresh.get(w.id);
          if (f && ['2026-08-01', '2027-01-11', '2027-02-01'].includes(w.accepted)) Object.assign(w, structuredClone(f));
        }
        s.realDates = true;
      }
      // порядок ТО теперь строгая цепочка; «плавный рост» её сбивал, поэтому один раз выключаем
      if (!s.chain) { for (const x of s.params.strategy) x.ramp = 0; s.chain = true; }
      return s;
}
function loadStore() {
  try {
    const s = JSON.parse(localStorage.getItem(KEY));
    if (s && s.params) return migrate(s);
  } catch {}
  return { params: structuredClone(DEFAULT_PARAMS), wagons: [], fixed: [], savedAt: null, addedS78: true, addedR: true, start2027: true, realDates: true, hours0719: true, startJan1: true, chain: true };
}
// Прошедшие ТО храним коротко: за годы их десятки тысяч, а память браузера ограничена. { вагон: [вид, час, вид, час, …] }
function pack(s) {
  if (!s.frozen) return s;
  const by = {};
  for (const e of s.frozen.events) (by[e.wagon] ||= []).push(e.code, Date.parse(e.date) / 36e5);
  return { ...s, frozen: { until: s.frozen.until, by } };
}
function unpackPast(by) {
  const list = [];
  for (const [wagon, a] of Object.entries(by)) for (let i = 0; i < a.length; i += 2) list.push({ wagon, code: a[i], date: new Date(a[i + 1] * 36e5).toISOString() });
  return list.sort((a, b) => a.date < b.date ? -1 : a.date > b.date ? 1 : 0);
}
function persist() {
  try { localStorage.setItem(KEY, JSON.stringify(pack(store))); return true; }
  catch {
    notify('Не удалось сохранить: в браузере кончилось место или запрещено хранение.\nСейчас же сохраните копию: «Выгрузить» → «Сохранить копию».');
    return false;
  }
}
const canEdit = () => !window.Auth || Auth.role() !== 'view'; // блокируем только роль «просмотр», не экран входа
let viewNoticed = false;
function save() {
  if (!canEdit()) { if (!viewNoticed) { viewNoticed = true; notify('Режим просмотра: изменения не сохраняются.'); } return; }
  const was = store.savedAt;
  store.savedAt = new Date().toISOString();
  if (!persist()) store.savedAt = was;
}
// Сайт открыт в двух вкладках: берём то, что сохранила другая, иначе одна затрёт правки другой
let stale = false;
const fresh = () => { if (stale) { store = loadStore(); stale = false; } };
window.addEventListener('storage', e => {
  if (e.key !== KEY || !e.newValue) return;
  stale = true;
  if (edit || document.querySelector('dialog[open]')) return notify('План только что изменили в другой вкладке. Закончите правку, и он обновится.');
  fresh(); replan();
  notify('План обновлён: его изменили в другой вкладке.');
});
const sd = x => Planner.slotDate(x, plan.start);
const toColor = code => TO_COLORS[code] || '#8a96a3';
const typeColor = t => `var(--${t})`;

// ---------- даты и типы из Excel / ввода ----------
function parseDate(s) {
  let m = /^(\d{1,2})[./-](\d{1,2})[./-](\d{4})$/.exec(s), y, mo, d;
  if (m) [, d, mo, y] = m;
  else if ((m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s))) [, y, mo, d] = m;
  else return null;
  const r = `${y}-${pad(mo)}-${pad(d)}`;
  return iso(utc(r)) === r ? r : null; // отсекает 31.02 и т.п.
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
  { name: '2/2, две смены по очереди, 07–19', work: { onDays: 2, offDays: 2, crews: 2, shifts: 1, startHour: 7, hours: 12 } },
  { name: '2/2, день и ночь по 12 ч (круглосуточно)', work: { onDays: 2, offDays: 2, crews: 2, shifts: 2, startHour: 7, hours: 12 } },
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

// с какой даты считаем ТО: пуск в эксплуатацию, если он известен, иначе акт приёмки
const since = w => w.service || w.accepted;

// Место каждого вагона в круге запоминаем: пересчёт, новый вагон или прошедший день не перетасовывают остальных.
// Поменялись параметры цеха — круг составляется заново; поменялись даты вагона — новое место ищем только ему.
// 'wgLine' — метка правила: с ним WG идут своей очередью, прежний круг уже не подходит
const circleKey = p => JSON.stringify(['wgLine', 'start', 'strategy', 'places', 'minWG', 'tolDays', 'pullDays', 'weekLimit', 'batchesPerWeek', 'exchangeHours', 'work'].map(k => p[k]));
const wagonKey = w => JSON.stringify([w.type, since(w), w.last || {}]);
function savedCircle(p, wagons) {
  const c = store.circle;
  if (!c || c.key !== circleKey(p)) return null;
  return { T: c.T, wagons: Object.fromEntries(wagons.filter(w => c.wagons[w.id]?.key === wagonKey(w)).map(w => [w.id, c.wagons[w.id]])) };
}
function rememberCircle(p) {
  if (!p.circle) { delete store.circle; return; }
  const keys = new Map(fleet().map(w => [w.id, wagonKey(w)]));
  store.circle = { key: circleKey(store.params), T: p.circle.T, wagons: Object.fromEntries(Object.entries(p.circle.wagons).map(([id, c]) => [id, { ...c, key: keys.get(id) }])) };
}

// аргументы планировщика из параметров; для сравнения можно подменить режим работы и размер парка
function planArgs(p, { work = p.work, size = p.fleetSize, fixed = store.fixed, frozen = store.frozen, years = +p.years, withOff = true } = {}) {
  const dated = f => ({ ...f, date: new Date(f.date), from: f.from && new Date(f.from) });
  return {
    circle: savedCircle({ ...p, work }, fleet(size)),
    wagons: fleet(size).map(w => ({
      id: w.id, type: w.type, accepted: utc(since(w)),
      off: withOff ? (w.off || []).map(p => ({ from: utc(p.from), to: p.to ? utc(p.to) : null })) : [],
      last: Object.fromEntries(Object.entries(w.last || {}).map(([k, v]) => [k, utc(v)])),
    })),
    strategy: p.strategy,
    start: utc(p.start),
    years,
    places: +p.places,
    exactWG: true,
    needWG: +(p.minWG ?? 1) > 0,
    minWG: +(p.minWG ?? 1),
    pullDays: +(p.pullDays ?? 3),
    tolDays: +(p.tolDays ?? 2),
    weekLimit: +(p.weekLimit ?? 70),
    batchesPerWeek: +(p.batchesPerWeek ?? 14),
    exchangeHours: p.exchangeHours || [],
    work: work || null,
    fixed: fixed.map(dated),
    frozen: frozen ? frozen.events.map(dated) : [],
    frozenUntil: frozen ? new Date(frozen.until) : null,
  };
}

// План считается в три шага: 1) все вагоны в работе; 2) с выбывшими; 3) с переносами. Каждый следующий держится предыдущего (keep),
// поэтому поломка или перенос двигает только тех, кому мешает, а результат не зависит от порядка правок.
const pastKey = f => { let h = 0; if (f) for (const e of f.events) h = (h * 31 + Date.parse(e.date) / 36e5 + e.wagon.charCodeAt(e.wagon.length - 1) + e.wagon.charCodeAt(e.wagon.length - 2)) | 0; return f ? `${f.until}|${f.events.length}|${h}` : ''; };
const planCache = { full: {}, base: {} };
const cached = (slot, key, make) => planCache[slot].key === key ? planCache[slot].plan : (planCache[slot] = { key, plan: make() }).plan;
// until — в черновике считаем только до этой даты + год, чтобы перетаскивание было быстрым
function calcPlan(fixed = store.fixed, frozen = store.frozen, until = null) {
  const wagons = store.wagons.map(({ off, ...w }) => w), key = JSON.stringify([store.params, wagons]) + pastKey(frozen);
  const offs = store.wagons.filter(w => w.off?.length).map(w => [w.id, w.off]);
  const full = cached('full', key, () => { const p = Planner.buildPlan(planArgs(store.params, { fixed: [], frozen, withOff: false })); rememberCircle(p); return p; });
  const same = { circle: full.circle, seed: full.seed, margin: full.margin, tight: full.tight }; // тот же круг и те же оговорки
  const base = offs.length ? cached('base', key + JSON.stringify(offs), () => Planner.buildPlan({ ...planArgs(store.params, { fixed: [], frozen }), keep: full.events, ...same })) : full;
  if (!fixed.length) return base;
  const years = until ? Math.min(+store.params.years, (until - base.start) / DAY / 365.25 + 1) : +store.params.years;
  return Planner.buildPlan({ ...planArgs(store.params, { fixed, frozen, years }), keep: base.events, ...same });
}

const nowUTC = () => { const n = new Date(); return new Date(Date.UTC(n.getFullYear(), n.getMonth(), n.getDate(), n.getHours())); };
// Прошедшие ТО запоминаем до любой правки: пересчёт меняет только будущее
function pastDue() { // были ли подачи с прошлого раза; если нет, запоминать нечего и пересчёт не нужен
  const now = nowUTC();
  if (!plan || now <= plan.start) return false;
  if (!store.frozen) return true;
  const cut = Planner.slotOf(now, plan.start), was = Planner.slotOf(new Date(store.frozen.until), plan.start);
  for (let x = was; x < cut; x++) if (plan.entryHours.includes(x % plan.perDay)) return true;
  return plan.events.some(e => e.slot >= was && e.slot < cut);
}
function freezePast() {
  if (!pastDue()) return false;
  const now = nowUTC(), cut = Planner.slotOf(now, plan.start);
  store.frozen = { until: now.toISOString(), events: plan.events.filter(e => e.slot < cut).map(e => ({ wagon: e.wagon, code: e.code, date: sd(e.slot).toISOString() })) };
  store.fixed = store.fixed.filter(f => new Date(f.date) >= now);
  return true;
}

function replan() {
  const has = store.wagons.length > 0;
  $('#emptyState').hidden = has;
  $('#content').hidden = !has;
  document.body.classList.toggle('nodata', !has);
  $('#saved').textContent = store.savedAt ? `Сохранено: ${new Date(store.savedAt).toLocaleString('ru-RU', { dateStyle: 'short', timeStyle: 'short' })}` : 'Нет данных';
  if (!has) return;
  // расчёт на 20 лет занимает несколько секунд — сначала показываем, что он идёт
  $('#busy').hidden = false;
  clearTimeout(replan.timer);
  replan.timer = setTimeout(() => {
    try {
      plan = calcPlan();
      if (!edit && freezePast()) plan = calcPlan();
      persist(); // место вагонов в круге и прошедшие ТО
      if (depotSlot == null || depotSlot >= plan.slots) depotSlot = nowSlot();
      render();
    } finally { $('#busy').hidden = true; }
  }, 30);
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
  if (hashTab() !== tab) { if (location.hash) location.hash = `/${tab}`; else history.replaceState(null, '', `#/${tab}`); }
  document.querySelectorAll('[data-tab]').forEach(b => b.dataset.tab === tab ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current'));
  $('#openParams').toggleAttribute('aria-current', false);
  if (tab === 'compare') $('#openParams').setAttribute('aria-current', 'page');
  $('#pageTitle').textContent = TITLES[tab];
  const y0 = plan.start.getUTCFullYear(), y1 = sd(plan.slots - 1).getUTCFullYear();
  if ($('#exportYearSel').length !== y1 - y0 + 1 || +$('#exportYearSel').options[0].value !== y0) $('#exportYearSel').innerHTML = Array.from({ length: y1 - y0 + 1 }, (_, i) => `<option>${y0 + i}</option>`).join('');
  if (!$('#exportMonthSel').length) {
    const now = sd(nowSlot());
    $('#exportMonthSel').innerHTML = MONTH_NAMES.map((n, i) => `<option value="${i}">${n}</option>`).join('');
    $('#exportMonthSel').value = now.getUTCMonth(); $('#exportYearSel').value = now.getUTCFullYear();
  }
  document.querySelectorAll('[data-panel]').forEach(s => s.hidden = s.dataset.panel !== tab);
  renderShortage();
  $('#typeLegend').innerHTML = Object.entries(WAGON_TYPES).map(([t, n]) => `<span><i style="background:${typeColor(t)}"></i>${t} — ${n}</span>`).join('');
  ({ depot: renderDepot, gantt: renderGantt, summary: renderSummary, wagons: renderWagons, activity: renderActivity, park: renderPark, fines: renderFines, compare: renderCompare })[tab]();
}

// Правило 17 дней держится всегда, поэтому нехватка мест видна по длинным ТО: сколько их помещается от нормы
const heavyShare = p => p.heavyNorm ? Math.min(1, p.heavyDone / p.heavyNorm) : 1;
function renderShortage() {
  const share = heavyShare(plan), box = $('#shortage'), max = plan.maxGap / plan.perDay, over = plan.events.filter(e => e.gap > plan.maxGap && !e.fixed && !e.past); // прошедшие — это факт, а не прогноз
  box.hidden = !!edit || (share >= 0.9 && !over.length);
  if (box.hidden) return;
  box.innerHTML = `<p>${over.length ? `<b class="bad">Цех не успевает: у ${num(over.length)} ТО интервал больше ${max} дней, первое ${fmt(sd(over[0].slot))}.</b>`
    : `<b>Интервал ${plan.minGap / plan.perDay}–${max} дней соблюдён, но длинные ТО (${plan.heavyCodes.join(', ')}) помещаются только на ${Math.round(share * 100)}%.</b> Остальные откладываются, вагон проходит младшее ТО.`}</p>
    <button class="small" data-growth>Что поможет</button> <button class="small" data-tab="compare">Сравнить режимы работы</button>`;
}

const num = v => Math.round(v).toLocaleString('ru-RU');
const isOff = (w, day) => (w.off || []).find(p => p.from <= day && (!p.to || day < p.to)); // day — 'ГГГГ-ММ-ДД'
function renderStats() {
  const f = fleet(), E = plan.events, p = store.params, day = plan.perDay, today = iso(nowUTC());
  const gaps = E.map(e => e.gap / day).sort((a, b) => a - b), maxGap = gaps[gaps.length - 1] || 0, rule = plan.maxGap / day;
  const count = (list, key) => list.reduce((m, x) => m.set(key(x), (m.get(key(x)) || 0) + 1), new Map());
  const share = heavyShare(plan), years = plan.slots / day / 365.25, off = f.filter(w => isOff(w, today)).length;
  // как часто WG проходит длинное ТО: дней на них не хватает, поэтому реже периода из файла
  const lastLong = new Map(), longGaps = [];
  for (const e of E) if (e.wtype === 'WG' && plan.heavyCodes.includes(e.code)) { if (lastLong.has(e.wagon)) longGaps.push((e.slot - lastLong.get(e.wagon)) / day); lastLong.set(e.wagon, e.slot); }
  const wgLong = +p.minWG ? Math.round(longGaps.sort((a, b) => a - b)[longGaps.length >> 1] || 0) : 0;
  // 1. правила: что должно быть и что вышло
  const rules = [
    ['Промежуток между ТО', `до ${maxGap.toLocaleString('ru-RU', { maximumFractionDigits: 1 })} дн.`, `не больше ${rule} дн.`, maxGap <= rule],
    ['Вагонов в цехе одновременно', `до ${plan.maxInDepot}`, `не больше ${p.places}`, plan.maxInDepot <= p.places],
    ...(p.weekLimit ? [['ТО в неделю', `до ${plan.maxWeek}`, `не больше ${p.weekLimit}`, plan.maxWeek <= p.weekLimit]] : []),
    ...(+p.minWG ? [['Генераторных WG в цехе, каждая смена', !plan.hasWG ? 'в парке нет WG' : plan.noWGShifts ? `не хватает в ${num(plan.noWGShifts)} сменах` : tooManyWG(plan) ? `бывает ${plan.maxWG}` : `ровно ${p.minWG}`, `ровно ${p.minWG}${plan.majorCodes.length ? `, не считая WG на ${plan.majorCodes.join(', ')}` : ''}`, plan.hasWG && !plan.noWGShifts && !tooManyWG(plan)]] : []),
    ...(plan.heavyCodes.length ? [[`Длинные ТО (${plan.heavyCodes.join(', ')})`, (share >= 0.9 ? 'помещаются' : `помещается ${Math.round(share * 100)}%`) + (wgLong ? `; у WG раз в ${wgLong} дн.` : ''), +p.minWG ? 'помещаются все, у WG — по очереди' : 'помещаются все', share >= 0.9]] : []),
  ];
  // 2. виды ТО
  const byCode = count(E, e => e.code), most = Math.max(1, ...byCode.values());
  // промежуток между ТО этого вида: старшее включает работы младшего, поэтому считаем «этот вид или старше»; первый — от приёмки
  const codeGaps = plan.types.map((t, l) => {
    const last = new Map(f.map(w => [w.id, Planner.idealSlot(Planner.slotOf(utc(since(w)), plan.start), t.interval)])), g = [];
    for (const e of E) if (e.level >= l && last.has(e.wagon)) { g.push((e.slot - last.get(e.wagon)) / day); last.set(e.wagon, e.slot); }
    g.sort((a, b) => a - b);
    return { mid: Math.round(g[g.length >> 1] || 0), max: Math.round(g[g.length - 1] || 0) };
  });
  const byType = count(f, w => w.type), bigType = Math.max(1, ...byType.values());
  const bar = (v, max, color) => `<span class="hbar"><i style="width:${v / max * 100}%;background:${color}"></i></span>`;
  const tile = (v, l) => `<div class="tile"><b>${v}</b><span>${l}</span></div>`;
  $('#stats').innerHTML = `
    <div class="card"><h2>Соблюдение правил</h2>
    <div class="chart"><table class="clean"><thead><tr><th>Правило</th><th>По плану</th><th>Норма</th><th>Итог</th></tr></thead><tbody>${rules.map(([n, fact, norm, ok]) =>
      `<tr><td>${n}</td><td><b>${fact}</b></td><td>${norm}</td><td><span class="verdict ${ok ? 'good' : 'bad'}">${ic(ok ? 'ok' : 'x')}${ok ? 'соблюдено' : 'нарушено'}</span></td></tr>`).join('')}</tbody></table></div></div>
    <div class="card"><h2>План целиком</h2>
    <div class="tiles">${tile(num(E.length), `ТО за ${Math.round(years)} лет, с ${fmt(plan.start)}`)}${tile(num(E.length / years), 'ТО в год')}${tile((E.length / years / 365.25).toLocaleString('ru-RU', { maximumFractionDigits: 1 }), 'вагонов на ТО в день')}${tile(`${Math.round(gaps[gaps.length >> 1] || 0)} дн.`, 'обычный промежуток между ТО')}${tile(`${Math.round((1 - plan.perDayNeed / plan.perDayCap) * 100)}%`, 'запас мощности парка')}</div></div>
    <div class="cols2"><div class="card">
    <h2>Виды ТО</h2>
    <div class="chart"><table class="clean"><thead><tr><th>Вид</th><th></th><th class="num">Всего</th><th class="num">В год</th><th class="num" data-tip="Период из файла «ТО.xlsx»">По файлу, дн.</th><th class="num" data-tip="Считается этот вид или старше: старшее ТО включает работы младшего">В плане обычно</th><th class="num" data-tip="Вместе с первым ТО после приёмки: в 2027 году длинные ТО разводятся по дням, поэтому первое может сдвинуться">Самое долгое</th></tr></thead><tbody>${plan.types.map((t, l) => {
      const n = byCode.get(t.code) || 0;
      return `<tr><td><b>${esc(t.code)}</b></td><td>${bar(n, most, toColor(t.code))}</td><td class="num">${num(n)}</td><td class="num">${num(n / years)}</td><td class="num">${Math.round(t.interval / day)}</td><td class="num"><b>${codeGaps[l].mid}</b></td><td class="num">${codeGaps[l].max}</td></tr>`;
    }).join('')}</tbody></table></div></div><div class="card">
    <h2>Парк</h2>
    <table class="clean"><tbody>${Object.entries(WAGON_TYPES).map(([t, n]) => `<tr><td>${t}, ${n}</td><td>${bar(byType.get(t) || 0, bigType, typeColor(t))}</td><td class="num">${byType.get(t) || 0}</td></tr>`).join('')}
      <tr><td><b>Всего вагонов</b></td><td></td><td class="num"><b>${f.length}</b></td></tr>
      <tr><td>Активны сегодня</td><td></td><td class="num">${f.length - off}</td></tr>
      <tr><td>Без акта приёмки</td><td></td><td class="num">${f.filter(w => w.noAct).length}</td></tr></tbody></table></div></div>`;
}

// Смена ТО (1 или 2), как в выгрузке: при нескольких сменах в сутки — смена, при одной — бригада; без режима — день/ночь.
// Вагон подают до начала смены, поэтому смотрим на первую рабочую смену ТО, а не на час подачи
function shiftNo(e) {
  const x = Math.min(e.begin, plan.slots - 1);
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

const washPlaces = () => +store.params.wash || 0;
const tooManyWG = p => +store.params.minWG > 0 && p.maxWG > +store.params.minWG;
// Мойка: store.wash[день] = [номер вагона | null, …]. ТО на ней нет, вагоны ставят вручную, план про неё не знает.
// Пока у вагона идёт ТО, он в цехе, даже если на этот день записан на мойку
function onWash(x) {
  const busy = new Set(inDepot(x).filter(c => !c.done).map(c => c.id)), all = new Map(fleet().map(w => [w.id, w])), list = store.wash?.[iso(sd(x))] || [];
  return Array.from({ length: washPlaces() }, (_, i) => busy.has(list[i]) ? null : all.get(list[i]) || null);
}
// В цехе: вагоны на ТО и те, кого вручную перевели с мойки (store.guests[день] = [номер, …]) — они стоят без ТО, пока есть место
function inShop(x) {
  const depot = inDepot(x), wash = new Set(onWash(x).filter(Boolean).map(w => w.id)), cars = depot.filter(c => !wash.has(c.id));
  const known = new Set([...wash, ...depot.map(c => c.id)]), all = new Map(fleet().map(w => [w.id, w]));
  for (const id of store.guests?.[iso(sd(x))] || []) if (all.has(id) && !known.has(id) && cars.length < +store.params.places) cars.push({ id, type: all.get(id).type, guest: true, done: true });
  return cars;
}
function dropGuest(day, id) {
  const list = (store.guests?.[day] || []).filter(v => v !== id);
  if (list.length) store.guests[day] = list; else if (store.guests) delete store.guests[day];
}
function putInShop(id, place) {
  const x = depotSlot, day = iso(sd(x)), w = fleet().find(w => w.id === id), places = +store.params.places, spots = trackOrder(inShop(x), x, places).map(c => c && c.id);
  const to = spots[place] ? spots.indexOf(null) : place; // место занято — ставим на первое свободное
  const no = w.type === 'WG' && +store.params.minWG ? `Генераторный вагон ${id} нельзя перевести с мойки в цех: в цехе должен быть ровно ${store.params.minWG} WG по плану.`
    : to < 0 ? `В цехе заняты все ${places} мест. Вагон ${id} остаётся на мойке.` : '';
  if (no) { notify(no); return renderDepot(); }
  store.wash[day] = store.wash[day].map(v => v === id ? null : v);
  if (!store.wash[day].some(Boolean)) delete store.wash[day];
  if (!inDepot(x).some(c => c.id === id)) ((store.guests ||= {})[day] ||= []).push(id);
  spots[to] = id;
  (store.track ||= {})[day] = spots;
  save();
  renderDepot();
}
function putOnWash(i, id) {
  const x = depotSlot, cars = inShop(x), c = cars.find(c => c.id === id);
  const no = !c ? '' : !c.done ? `У вагона ${id} идёт ТО до ${fmtT(sd(c.e.slot + c.e.dur))}. На мойке ТО не проводится.`
    : c.type === 'WG' && +store.params.minWG && cars.length > 1 && cars.filter(q => q.type === 'WG' && !plan.majorCodes.includes(q.e?.code)).length <= +store.params.minWG ? `Вагон ${id} нельзя убрать из цеха: там останется меньше ${store.params.minWG} WG.` : '';
  if (no) { notify(no); return renderDepot(); }
  const day = iso(sd(x)), list = Array.from({ length: washPlaces() }, (_, k) => store.wash?.[day]?.[k] || null).map(v => v === id ? null : v);
  list[i] = id || null;
  if (id) dropGuest(day, id);
  if (list.some(Boolean)) (store.wash ||= {})[day] = list; else if (store.wash) delete store.wash[day];
  save();
  renderDepot();
}
// Расстановка вагонов в цехе: store.track[день] = [номер вагона | null, …]. Нет своей расстановки — WG первым, дальше по порядку;
// двухсменный вагон на второй день остаётся там, куда его поставили накануне
function trackOrder(cars, x, places) {
  const spots = new Array(Math.max(places, cars.length)).fill(null), rest = new Map(cars.map(c => [c.id, c]));
  const put = (id, i) => { if (rest.has(id) && i < spots.length && !spots[i]) { spots[i] = rest.get(id); rest.delete(id); } };
  const today = store.track?.[iso(sd(x))], before = store.track?.[iso(addDays(sd(x), -1))];
  if (today) today.forEach(put); else if (before) before.forEach((id, i) => { if (rest.get(id)?.e?.slot < x - x % plan.perDay) put(id, i); });
  for (const c of rest.values()) spots[spots.indexOf(null)] = c;
  return spots;
}
function swapPlaces(a, b) {
  const list = trackOrder(inShop(depotSlot), depotSlot, +store.params.places).map(c => c && c.id);
  [list[a], list[b]] = [list[b], list[a]];
  (store.track ||= {})[iso(sd(depotSlot))] = list;
  save();
  renderDepot();
}
// Перетащили или нажали: место в цехе — номер, место на мойке — data-wash
function moveCar(from, to) {
  if (to.dataset.wash !== undefined) return putOnWash(+to.dataset.wash, from.dataset.id);
  if (from.dataset.wash !== undefined) return putInShop(from.dataset.id, +to.dataset.place);
  swapPlaces(+from.dataset.place, +to.dataset.place);
}
// Нажатие (палец, мышь, Enter): первое выбирает вагон, второе меняет его местами с другим
let picked = null;
const TRACK_HINT = () => phone.matches ? 'Нажмите на вагон, потом на другое место: они поменяются.' : 'Перетащите вагон на другое место: два вагона поменяются, порядок сохранится на этот день.';
function pickPlace(el) {
  if (!canEdit()) return;
  if (picked && picked !== el) return moveCar(picked, el);
  if (!picked && !el.dataset.id) return;
  picked = picked ? null : el;
  el.classList.toggle('picked', picked === el);
  $('#trackHint').textContent = picked === null ? TRACK_HINT() : `Выбран ${el.dataset.id}. Нажмите на место, куда его поставить.`;
}
function trackPointer(ev) {
  if (ev.target.closest('select')) return;
  const from = ev.target.closest('.place');
  if (!canEdit() || ev.button || ev.pointerType === 'touch' || !from || !from.dataset.id) return; // палец листает страницу, для него есть нажатие
  ev.preventDefault();
  const ghost = $('#dragGhost'), name = from.dataset.id;
  let over = null;
  const move = p => {
    over?.classList.remove('over');
    over = document.elementFromPoint(p.clientX, p.clientY)?.closest('#track .place') || null;
    if (over === from) over = null;
    over?.classList.add('over');
    ghost.hidden = false;
    ghost.classList.remove('no');
    ghost.style.left = `${p.clientX + 14}px`; ghost.style.top = `${p.clientY + 14}px`;
    ghost.textContent = over ? `${name} → ${over.dataset.wash !== undefined ? `мойка, место ${+over.dataset.wash + 1}` : `цех, место ${+over.dataset.place + 1}`}` : name;
  };
  const done = p => {
    for (const [t, f] of [['pointermove', move], ['pointerup', done], ['pointercancel', done]]) document.removeEventListener(t, f);
    ghost.hidden = true;
    over?.classList.remove('over');
    if (p.type === 'pointercancel' || !over) return;
    moveCar(from, over);
  };
  for (const [t, f] of [['pointermove', move], ['pointerup', done], ['pointercancel', done]]) document.addEventListener(t, f);
}

// «Смену ведёт бригада 2, день 1 из 2»; вне смены — кто выйдет следующим
function crewText(x) {
  const who = y => `<b>бригада ${plan.crewOf(y) + 1}</b>${plan.crewDay(y) ? `, <b>день ${plan.crewDay(y)}</b> из ${normWork(store.params.work).onDays}` : ''}`;
  if (plan.crewOf(x) >= 0) return `Смену ведёт ${who(x)}`;
  const next = plan.begin(x);
  return `Нерабочее время${next < plan.slots ? `, с ${fmtT(sd(next)).slice(11)} выходит ${who(next)}` : ''}`;
}
function renderDepot() {
  const x = depotSlot, d = sd(x), places = +store.params.places, need = +store.params.minWG;
  $('#depotDate').value = iso(d);
  $('#depotDate').min = iso(plan.start);
  $('#depotDate').max = iso(sd(plan.slots - 1));
  $('#depotTime').innerHTML = Array.from({ length: plan.perDay }, (_, i) => {
    const h = i * plan.slotHours;
    return `<option value="${i}" ${i === x % plan.perDay ? 'selected' : ''}>${pad(h)}:00–${pad(h + plan.slotHours)}:00</option>`;
  }).join('');

  const cars = inShop(x), wash = onWash(x), washed = wash.filter(Boolean).length, onR = c => c.type === 'WG' && plan.majorCodes.includes(c.e?.code), wgHere = cars.filter(c => c.type === 'WG' && !onR(c)).length, wgR = cars.find(onR);
  $('#depotInfo').innerHTML = `<span>Цех: <b>${cars.length} из ${places}</b></span>${wash.length ? `<span>Мойка: <b>${washed} из ${wash.length}</b></span>` : ''}${need ? `<span class="${cars.length && wgHere !== need ? 'bad' : ''}"><b>WG в цехе: ${wgHere}</b>, нужно ровно ${need}${wgR ? ` (ещё ${esc(wgR.id)} на ${esc(wgR.e.code)})` : ''}</span>` : ''}<span>${crewText(x)}</span>`;
  const slots = trackOrder(cars, x, places).map((c, i) => {
    if (c?.guest) return `<div class="place" data-place="${i}" data-id="${esc(c.id)}" tabindex="0" role="button" aria-label="Цех, место ${i + 1}: ${esc(c.id)}, без ТО"><div class="car">${coachSvg(c.type, c.id)}</div><div class="cap">с мойки,<br>без ТО</div></div>`;
    if (!c) return `<div class="place" data-place="${i}" tabindex="0" role="button" aria-label="Цех, место ${i + 1}, свободно"><div class="car empty">свободно</div></div>`;
    return `<div class="place" data-place="${i}" data-id="${esc(c.id)}" tabindex="0" role="button" aria-label="Цех, место ${i + 1}: ${esc(c.id)}, ${esc(c.e.code)}"><div class="car">${coachSvg(c.type, c.id)}</div>
      <div class="cap"><span class="to" style="--to:${toColor(c.e.code)}">${esc(c.e.code)}${c.done ? ic('ok') : ''}</span><br>${c.done ? 'ждёт уборки<br>' : ''}до ${fmtT(sd(c.until)).replace(/\.\d{4} /, ', ')}</div></div>`;
  });
  // на мойку можно поставить любой вагон, у которого сейчас не идёт ТО
  const atWork = new Set(cars.filter(c => !c.done).map(c => c.id)), free = fleet().filter(w => !atWork.has(w.id));
  const washSlots = wash.map((w, i) => `<div class="place" data-wash="${i}" ${w ? `data-id="${esc(w.id)}"` : ''} tabindex="0" role="button" aria-label="Мойка, место ${i + 1}: ${w ? esc(w.id) : 'свободно'}">${w ? `<div class="car">${coachSvg(w.type, w.id)}</div>` : '<div class="car empty">свободно</div>'}
      ${canEdit() ? `<select data-washpick="${i}" aria-label="Вагон на мойке, место ${i + 1}"><option value="">${w ? 'Убрать' : 'Поставить…'}</option>${free.map(q => `<option ${q.id === w?.id ? 'selected' : ''}>${esc(q.id)}</option>`).join('')}</select>` : ''}</div>`);
  picked = null;
  $('#trackHint').textContent = TRACK_HINT();
  $('#trackReset').hidden = !store.track?.[iso(d)] && !store.guests?.[iso(d)];
  const zone = (cls, name, list) => list.length ? `<div class="zone ${cls}" style="--n:${list.length}"><h3>${ic(cls)}${name} <span>${list.length} ${list.length < 5 ? 'места' : 'мест'}</span></h3><div class="cars">${list.join('')}</div></div>` : '';
  $('#track').innerHTML = zone('wash', 'Мойка', washSlots) + zone('shop', 'Цех', slots);

  // ближайшие заходы, по подачам
  const groups = [];
  let n = 0;
  for (const e of plan.events) {
    if (e.slot <= x) continue;
    const g = groups[groups.length - 1];
    if (n++ >= 30 && g.slot !== e.slot) break;
    if (g && g.slot === e.slot) g.list.push(e); else groups.push({ slot: e.slot, list: [e] });
  }
  $('#upcoming').innerHTML = groups.map(g => `<section><h4>${sd(g.slot).toLocaleDateString('ru-RU', { weekday: 'short', day: 'numeric', month: 'long', timeZone: 'UTC' })}, ${pad(sd(g.slot).getUTCHours())}:00 <span>вагонов: ${plan.events.filter(e => e.slot === g.slot).length}</span></h4><div class="arr">${g.list.map(e =>
    `<div><span class="to" style="--to:${toColor(e.code)}">${esc(e.code)}</span><span><b><i class="tchip" style="--c:${typeColor(e.wtype)}"></i>${esc(e.wagon)}</b><small class="${e.gap > plan.maxGap ? 'bad' : ''}">${e.back ? 'после простоя' : `интервал ${Math.round(e.gap / plan.perDay)} дн.`}, выход ${iso(sd(e.slot)) === iso(sd(e.slot + e.dur)) ? `в ${fmtT(sd(e.slot + e.dur)).slice(11)}` : fmtT(sd(e.slot + e.dur)).replace(/\.\d{4} /, ' в ')}</small></span><button class="small" data-move="${e.idx}">Перенести</button></div>`).join('')}</div></section>`).join('') || '<p class="hint">Дальше в плане заходов нет.</p>';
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
  else { const a = addDays(PlanExport.week1Monday(y), -7 * PlanExport.leadWeeks(y, plan.start)), b = PlanExport.week1Monday(y + 1); for (let c = a; c < b; c = addDays(c, 7)) cols.push({ a: c, b: addDays(c, 7), week: true }); }
  return cols;
}
const shiftPeriod = (view, d, dir) => {
  if (view === 'week') return addDays(d, 7 * dir);
  const step = { month: 1, quarter: 3, year: 12 }[view];
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + step * dir, view === 'year' ? 15 : 1));
};
let gView = phone.matches ? 'week' : 'month', gDate = null, ganttCounts = !phone.matches; // ganttCounts — раскрыты ли строки по видам ТО
const ganttFleet = () => { const q = $('#ganttSearch').value.trim().toLowerCase(); return fleet().map((f, i) => ({ ...f, no: i + 1 })).filter(f => !q || `${f.id} ${f.ktz || ''}`.toLowerCase().includes(q)); };

function renderGantt() {
  const pStart = plan.start, pEnd = sd((edit ? edit.saved : plan).slots);
  if (!gDate) gDate = sd(depotSlot);
  gDate = gDate < pStart ? pStart : gDate >= pEnd ? addDays(pEnd, -1) : gDate;
  if (edit && edit.fixed.length && addDays(gDate, 380) > sd(plan.slots) && plan.slots < edit.saved.slots) plan = draftPlan(); // ушли за край черновика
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
  $('#toLegend').innerHTML = '<span><i class="s1"></i>Смена 1</span><span><i class="s2"></i>Смена 2</span>' + plan.types.map(t => `<span><i style="background:linear-gradient(${toColor(t.code)},${toColor(t.code)}) 0 100%/100% 4px no-repeat,#edf2f7"></i>${esc(t.code)}</span>`).join('')
    + '<span><i class="gray"></i>вагон ещё не поступил</span><span><i class="offmark"></i>вне эксплуатации</span><span><i style="outline:2px solid #111b2e;outline-offset:-2px"></i>перенос</span>'
    + (phone.matches ? '<span><i class="noact"></i>нет акта приёмки</span>' : '') + (edit ? '<span><i style="outline:2px dashed #b45309;outline-offset:-2px"></i>подстроился</span>' : '');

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
  const n = cols.length, compact = phone.matches, L = `<th colspan="${compact ? 1 : 3}" class="lh">`, today = nowUTC();
  const mark = (c, more = '') => { const k = [more, c.a <= today && today < c.b ? 'today' : ''].filter(Boolean).join(' '); return k ? ` class="${k}"` : ''; };
  let top = '', labels = '';
  if (cols[0].week) {
    const groups = [];
    for (const c of cols) { const mm = (c.a < plan.start && addDays(c.a, 3) < plan.start ? plan.start : addDays(c.a, 3)).getUTCMonth(); const g = groups[groups.length - 1]; if (g && g.m === mm) g.n++; else groups.push({ m: mm, n: 1 }); }
    top = groups.map(g => `<th colspan="${g.n}" class="mon">${MONTH_NAMES[g.m]}</th>`).join('');
    const isoWeek = c => c.a < plan.start && addDays(c.a, 3) < plan.start ? 0 : Math.round((c.a - PlanExport.week1Monday(addDays(c.a, 3).getUTCFullYear())) / (7 * DAY)) + 1; // год недели — год её четверга
    labels = cols.map(c => `<th${mark(c)} title="${fmt(c.a)} — ${fmt(addDays(c.b, -1))}">${isoWeek(c)}</th>`).join('');
  } else {
    top = `<th colspan="${n}" class="mon">${gView === 'week' ? `${fmt(cols[0].a)} — ${fmt(addDays(cols[n - 1].b, -1))}` : `${MONTH_NAMES[cols[0].a.getUTCMonth()]} ${cols[0].a.getUTCFullYear()}`}</th>`;
    labels = cols.map(c => {
      const wd = WEEKDAYS[(c.a.getUTCDay() + 6) % 7], h = Holidays.get(c.a), off = mark(c, h ? 'wkend h' : (c.a.getUTCDay() + 6) % 7 >= 5 ? 'wkend' : '');
      return gView === 'week' ? `<th${off}>${wd}${compact ? '<br>' : ' '}${fmt(c.a).slice(0, 5)}</th>` : `<th${off} title="${wd}, ${fmt(c.a)}${h ? `, ${esc(h.name)}` : ''}">${c.a.getUTCDate()}</th>`;
    }).join('');
  }
  // праздники РК под днями; смены в эти дни работают
  const hol = cols.map(c => { const r = []; for (let d = c.a; d < c.b; d = addDays(d, 1)) { const h = Holidays.get(d); if (h && !r.includes(h.name)) r.push(h.name); } return r.join(', '); });
  let holRow = '';
  if (hol.some(Boolean)) {
    for (let i = 0; i < n;) {
      let k = 1;
      while (hol[i] && hol[i + k] === hol[i]) k++;
      holRow += hol[i] ? `<td colspan="${k}" class="h" title="${esc(hol[i])}, смены работают"><span>${esc(hol[i])}</span></td>` : '<td></td>';
      i += k;
    }
    holRow = `<tr class="hol">${L}${compact ? 'Праздник' : 'Праздники РК'}</th>${holRow}</tr>`;
  }
  const cap = c => +store.params.places * (c.b - c.a) / DAY, total = i => counts.reduce((m, r) => m + r[i], 0);
  const head = `<thead><tr>${L}</th>${top}</tr><tr>${compact ? '<th class="c3">Вагон</th>' : '<th class="c1">№</th><th class="c2">KTZH №</th><th class="c3">STAKAZ №</th>'}${labels}</tr></thead>`
    // счётчики и праздники прокручиваются вместе с таблицей, липнут только даты
    + `<tbody class="counts"><tr class="cnt total">${L}<button class="small" data-counts aria-expanded="${ganttCounts}">Всего${ic('next')}</button></th>${cols.map((c, i) => `<td style="--load:${Math.round(Math.min(1, total(i) / cap(c)) * 45)}%">${total(i)}</td>`).join('')}</tr>`
    + (ganttCounts ? codes.map((code, k) => `<tr class="cnt">${L}${esc(code)}</th>${counts[k].map(v => `<td${v ? '' : ' class="z"'}>${v}</td>`).join('')}</tr>`).join('') : '') + holRow + '</tbody>';

  // куда можно перенести выделенное: 15–17 дней после прошлого ТО — ярко, раньше — бледно, позже нельзя
  const prevDay = new Map();
  if (edit && !cols[0].week) for (const e of selected()) prevDay.set(e.wagon, Math.floor((e.slot - e.gap) / plan.perDay));
  const winClass = (id, i) => {
    if (!prevDay.has(id)) return '';
    const d = xs[i][0] / plan.perDay - prevDay.get(id);
    return d <= 0 || d > plan.maxGap / plan.perDay ? '' : d < plan.minGap / plan.perDay ? 'win0' : 'win';
  };
  const body = ganttFleet().map(f => {
    const row = cells.get(f.id) || [], acc = utc(since(f));
    return `<tr>${compact ? '' : `<td class="c1">${f.no}</td><td class="c2">${esc(f.ktz || '')}</td>`}<td class="c3"${f.noAct ? ' title="Акта приёмки пока нет, дата предварительная"' : ''}>${esc(f.id)}${f.noAct ? ' <i class="noact">нет акта</i>' : ''}</td>${cols.map((col, i) => {
      const c = row[i];
      if (!c) {
        const p = f.off && (isOff(f, iso(col.a)) || isOff(f, iso(addDays(col.b, -1))));
        return `<td data-c="${i}" class="${acc >= col.b ? 'gray' : p ? 'off' : winClass(f.id, i)}"${p ? ` title="Вне эксплуатации: ${esc(offText(p))}"` : ''}></td>`;
      }
      const e = c.starts[0] || c.cover, goesOn = k => !col.week && row[k] && row[k].cover === e && !row[k].starts.length;
      if (!c.starts.length && i && goesOn(i)) return ''; // день объединён с началом этого ТО
      let span = 1;
      while (goesOn(i + span)) span++;
      const tip = (c.starts.length ? c.starts : [c.cover]).map(e => `${e.code}: ${fmtT(sd(e.slot))} — ${fmtT(sd(e.slot + e.dur))}; смена ${shiftNo(e)}; ${e.back ? 'первое после простоя' : `промежуток ${(e.gap / plan.perDay).toFixed(0)} дн.`}${e.fixed ? '; перенос' : ''}`).join('\n');
      const text = (c.starts.length ? c.starts : col.week ? [] : [e]).map(e => esc(e.code)).join('/') + (gView === 'week' && c.starts.length ? ` <small>${pad(sd(c.starts[0].slot).getUTCHours())}:00</small>` : '');
      const cls = `ev s${shiftNo(e)}${text ? '' : ' cont'}${e.fixed ? ' fx' : ''}`
        + (edit && edit.sel.has(evKey(e)) ? ' sel' : '') + (edit && !e.fixed && !edit.savedKeys.has(evKey(e)) ? ' chg' : '');
      return `<td class="${cls}" data-c="${i}"${span > 1 ? ` colspan="${span}"` : ''} data-ev="${e.idx}" style="--to:${toColor(e.code)}" title="${esc(tip)}">${text}</td>`;
    }).join('')}</tr>`;
  }).join('');
  renderEditBar();
  $('#gantt').className = `v-${gView}${compact ? ' compact' : ''}`;
  $('#gantt').innerHTML = head + `<tbody class="rows">${body || `<tr><td colspan="${n + 3}">Такого вагона нет</td></tr>`}</tbody>`;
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
    if (!rows.has(k)) rows.set(k, { label: label(d), short: by === 'week' ? fmt(monday(d)).slice(0, 5) : by === 'month' ? MONTHS[d.getUTCMonth()] : String(d.getUTCFullYear()), counts: plan.types.map(() => 0), viol: 0, gap: 0 });
  }
  for (const e of plan.events) {
    const r = rows.get(key(sd(e.slot)));
    if (!r) continue;
    r.counts[e.level]++;
    if (e.gap > plan.maxGap) r.viol++;
    r.gap = Math.max(r.gap, e.gap);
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
  const sum = r => r.counts.reduce((a, b) => a + b, 0), rule = plan.maxGap / plan.perDay;
  const total = { label: 'Итого', counts: plan.types.map((_, i) => rows.reduce((s, r) => s + r.counts[i], 0)), gap: Math.max(0, ...rows.map(r => r.gap)) };
  const series = plan.types.map(t => ({ name: t.code, color: toColor(t.code) }));
  const limit = view === 'week' && store.params.weekLimit ? { value: store.params.weekLimit, text: `лимит ${store.params.weekLimit}` } : null;
  $('#loadTitle').textContent = `График нагрузки: ТО по ${{ week: 'неделям', month: 'месяцам', year: 'годам' }[view]}${view === 'year' ? '' : `, ${year}`}`;
  $('#loadChart').innerHTML = Charts.legend(series) + Charts.stacked(rows.map(r => ({
    label: r.short, values: r.counts, tip: `${r.label}\nВсего ТО: ${sum(r)}\n${plan.types.map((t, i) => r.counts[i] ? `${t.code}: ${r.counts[i]}` : '').filter(Boolean).join('\n')}\nСамый долгий промежуток: ${Math.round(r.gap / plan.perDay)} дн.`,
  })), series, { width: Math.max(300, $('#loadChart').clientWidth), limit });
  const tr = (r, cls = '') => `<tr class="${cls}"><td>${r.label}</td>${r.counts.map(c => `<td class="num">${c || ''}</td>`).join('')}<td class="num"><b>${sum(r) || ''}</b></td><td class="num ${r.gap > plan.maxGap ? 'bad' : ''}">${r.gap ? Math.round(r.gap / plan.perDay * 10) / 10 : ''}</td></tr>`;
  renderGrowth();
  renderStats();
  $('#summary').innerHTML = `<thead><tr><th>Период</th>${plan.types.map(t => `<th class="num">${esc(t.code)}</th>`).join('')}<th class="num">Всего ТО</th><th class="num">Макс. промежуток, дн.<br>норма до ${rule}</th></tr></thead>`
    + `<tbody>${rows.map(r => tr(r)).join('')}${tr(total, 'total')}</tbody>`;
}

// ---------- вагоны: приёмка и последние ТО ----------
// Пустая дата ТО = «идеальная»: цикл шёл по графику от приёмки. Она показана серым, введённая вручную — чёрным.
// карточки на телефоне: свёрнуты до номера и главного, раскрываются нажатием на номер
const openCards = new Set();
const foldCell = (key, name) => `<td class="key" data-fold="${esc(key)}">${esc(name)}<span class="more">${openCards.has(key) ? 'Свернуть' : 'Подробнее'}</span></td>`;
function renderWagons() {
  const types = plan.types, next = new Map();
  const now = Planner.slotOf(nowUTC(), plan.start);
  for (const e of plan.events) if (e.slot >= now && !next.has(e.wagon)) next.set(e.wagon, e);
  const q = $('#wagonSearch').value.trim().toLowerCase();
  const box = $('#wagons').parentElement, top = box.scrollTop, focus = document.activeElement?.dataset?.cell;
  $('#wagons').innerHTML = `<thead><tr><th>№</th><th>KTZH №</th><th class="key">STAKAZ №</th><th>Дата приёмки</th><th>Акт подписан</th><th>Пуск в эксплуатацию</th>${types.map(t => `<th>Последнее ${esc(t.code)}</th>`).join('')}<th>Следующее ТО</th><th></th></tr></thead><tbody>${
    store.wagons.map((w, i) => {
      if (q && !`${w.id} ${w.ktz || ''}`.toLowerCase().includes(q)) return '';
      const acc = Planner.slotOf(utc(since(w)), plan.start), e = next.get(w.id), open = openCards.has(`w ${w.id}`);
      return `<tr class="${w.noAct ? 'flag ' : ''}${open ? 'open' : ''}"><td class="n">${i + 1}</td><td><input data-cell="${i}|ktz" value="${esc(w.ktz || '')}" class="ktz" aria-label="Номер КТЖ ${esc(w.id)}"></td>${foldCell(`w ${w.id}`, w.id)}
        <td><input type="date" data-cell="${i}|accepted" value="${w.accepted}" required aria-label="Дата приёмки ${esc(w.id)}"></td>
        <td><input type="checkbox" data-cell="${i}|act" ${w.noAct ? '' : 'checked'} aria-label="Акт подписан ${esc(w.id)}"></td>
        <td><input type="date" data-cell="${i}|service" value="${w.service || ''}" aria-label="Пуск в эксплуатацию ${esc(w.id)}"></td>${
        types.map(t => {
          const own = w.last && w.last[t.code], ideal = Planner.idealSlot(acc, t.interval);
          const wrong = own && !Planner.plausible({ accepted: utc(since(w)) }, t, utc(own));
          const val = own || (ideal !== acc ? iso(sd(ideal)) : '');
          return `<td><input type="date" data-cell="${i}|${esc(t.code)}" value="${val}" class="${wrong ? 'wrong' : own ? '' : 'calc'}" title="${wrong ? 'Не учтено: раньше чем через полцикла после приёмки' : own ? 'Введено вручную. Очистите, чтобы вернуть расчётную дату' : 'Расчётная дата: по графику от приёмки'}" aria-label="Последнее ${esc(t.code)} ${esc(w.id)}"></td>`;
        }).join('')}<td class="always">${e ? `<span class="to" style="--to:${toColor(e.code)}">${esc(e.code)}</span> ${fmtT(sd(e.slot))} <button class="small" data-move="${e.idx}">Перенести</button>` : ''}</td><td class="wide"><button class="small" data-del="${esc(w.id)}">${ic('x')}Убрать</button></td></tr>`;
    }).join('') || '<tr><td class="key" colspan="14">Такого вагона нет</td></tr>'}</tbody>`;
  labelCells('#wagons');
  box.scrollTop = top;
  if (focus) $(`[data-cell="${CSS.escape(focus)}"]`)?.focus();
}
function editWagon(input) {
  if (!canEdit()) return renderWagons();
  const [i, key] = input.dataset.cell.split('|'), w = store.wagons[+i], v = input.value;
  if (key === 'accepted' && !v) return renderWagons(); // без даты приёмки план не посчитать
  if (key === 'ktz') { w.ktz = v.trim(); return save(); }
  freezePast();
  if (key === 'accepted') w.accepted = v;
  else if (key === 'service') { if (v) w.service = v; else delete w.service; }
  else if (key === 'act') { if (input.checked) delete w.noAct; else w.noAct = true; }
  else { w.last = w.last || {}; if (v) w.last[key] = v; else delete w.last[key]; }
  save(); replan();
}

// ---------- можно ли добавить вагоны в цех ----------
// Настоящий расчёт на 3 года вперёд при нынешних параметрах, без ручных переносов. Считает фоновый поток, чтобы страница не
// подвисала; если открыть сайт двойным кликом по файлу, браузер поток не даёт — тогда считаем здесь же.
function digest(p) {
  const ahead = p.events.filter(e => !e.past), over = ahead.filter(e => e.gap > p.maxGap), share = p.heavyNorm ? Math.min(1, p.heavyDone / p.heavyNorm) : 1;
  return { over: over.length, first: over.length ? +p.start + over[0].slot * 36e5 : null, max: ahead.reduce((m, e) => Math.max(m, e.gap), 0) / p.perDay, share, week: p.maxWeek, codes: p.heavyCodes, level: over.length ? 2 : share < 0.9 ? 1 : 0 };
}
let calc = null;
const jobs = new Map();
function inBackground(args) {
  const here = () => new Promise(ok => setTimeout(() => ok(digest(Planner.buildPlan(args))), 0));
  if (calc === false) return here();
  if (!calc) try {
    const src = `importScripts(${JSON.stringify(new URL('plan.js', location.href).href)}); ${digest}; onmessage = e => postMessage({ id: e.data.id, r: digest(Planner.buildPlan(e.data.args)) });`;
    calc = new Worker(URL.createObjectURL(new Blob([src], { type: 'text/javascript' })));
    calc.onmessage = e => { const j = jobs.get(e.data.id); jobs.delete(e.data.id); if (j) j.ok(e.data.r); };
    calc.onerror = e => { e.preventDefault(); calc = false; for (const j of jobs.values()) j.here().then(j.ok); jobs.clear(); };
  } catch { calc = false; return here(); }
  return new Promise(ok => { const id = Math.random(); jobs.set(id, { ok, here }); calc.postMessage({ id, args }); });
}
async function effect(list = [], change = {}) {
  const years = Math.min(+store.params.years, Math.max(0, (nowUTC() - plan.start) / DAY / 365.25) + 3);
  const a = planArgs({ ...store.params, ...change }, { fixed: [], years });
  a.wagons = [...a.wagons, ...list.map(w => ({ id: w.id, type: w.type, accepted: utc(w.accepted), last: {}, off: [] }))];
  if (a.circle) a.seed = 7; // места прежних вагонов уже известны, перебирать начала не нужно
  return { n: a.wagons.length, ...await inBackground(a) };
}
// Чего не хватает: добавляем по одному месту (недельный лимит вместе с ним), пока всё не поместится
async function remedy(list, go = () => true) {
  const { places, weekLimit } = store.params;
  for (let k = 1; k <= 10 && go(); k++) {
    const change = { places: +places + k, weekLimit: Math.ceil(+weekLimit * (+places + k) / places) };
    if (!(await effect(list, change)).level) return change;
  }
  return null;
}
const remedyText = r => r ? `Чтобы всё помещалось, нужно мест в цехе: <b>${r.places}</b>${r.weekLimit ? ` и лимит <b>${r.weekLimit}</b> ТО в неделю` : ''}.` : 'Даже десяти дополнительных мест не хватит: разбейте вагоны на меньшее число.';
const LEVELS = [['good', 'ok', 'Можно добавить, последствий нет'], ['warn', 'warn', 'Поместятся, но длинные ТО начнут выпадать'], ['bad', 'x', 'Нельзя: цех не уложится в 17 дней']];
// Сколько вагонов ещё поместится: ok — без последствий, rule — пока держатся 17 дней
const growth = { key: '', ok: null, rule: null, help: null };
async function findGrowth() {
  const key = JSON.stringify([store.params, store.wagons]) + pastKey(store.frozen);
  if (growth.key === key) return;
  Object.assign(growth, { key, ok: null, rule: null, help: null });
  const from = new Date(Math.max(+nowUTC(), +plan.start)), some = k => Array.from({ length: k }, (_, i) => ({ id: `проба ${i}`, type: 'WL', accepted: iso(addDays(from, i)) })); // по одному в день, иначе мешает не их число, а общий срок
  const largest = async (level, lo) => { // наибольшее k, при котором последствия не хуже level
    let hi = lo + 8;
    while (hi < 400 && (await effect(some(hi))).level <= level) { lo = hi; hi *= 2; if (growth.key !== key) return null; }
    while (hi - lo > 1 && growth.key === key) { const m = (lo + hi) >> 1; if ((await effect(some(m))).level <= level) lo = m; else hi = m; }
    return lo;
  };
  const now = (await effect()).level;
  const ok = now ? 0 : await largest(0, 0), rule = now > 1 ? 0 : await largest(1, ok || 0), help = now ? await remedy([], () => growth.key === key) : null;
  if (growth.key !== key) return;
  Object.assign(growth, { ok, rule, help, now });
  if (tab === 'summary') drawGrowth();
}
function drawGrowth() {
  const { ok, rule, help, now } = growth, n = fleet().length, box = $('#growth');
  if (ok === null) return box.innerHTML = '<p class="hint">Считаю, сколько вагонов ещё поместится…</p>';
  const part = (cls, v, text) => v > 0 ? `<span class="${cls}" style="flex:${v} 1 0">${text}</span>` : '';
  box.innerHTML = `<p>${now === 2 ? `<b class="bad">Вагонов уже больше, чем успевает цех.</b> ${remedyText(help)}` : now === 1 ? `<b>Новых вагонов без последствий добавить нельзя:</b> длинные ТО уже не помещаются. ${remedyText(help)}`
    : `<b>${ok ? `Без последствий можно добавить ещё ${ok}.` : 'Цех заполнен: без последствий добавить нельзя ни одного.'}</b> Если ${ok ? 'больше' : 'добавить'}, длинные ТО (${plan.heavyCodes.join(', ')}) начнут выпадать: чем больше вагонов, тем меньше их поместится, вплоть до нуля.`}${now < 2 ? ` После +${rule} цех не уложится и в ${plan.maxGap / plan.perDay} дней.` : ''}</p>
    ${now < 2 ? `<div class="gauge" role="img" aria-label="Без последствий до ${n + ok} вагонов, с выпадением длинных ТО до ${n + rule}">${part('g0', ok, `до ${n + ok}`)}${part('g1', rule - ok, `до ${n + rule}`)}${part('g2', Math.max(4, rule * 0.25), 'дальше нельзя')}</div>
    <div class="legend"><span><i class="g0"></i>всё помещается</span><span><i class="g1"></i>S2–S4 в срок, длинные ТО не все</span><span><i class="g2"></i>больше ${plan.maxGap / plan.perDay} дней между ТО</span></div>` : ''}
    <p class="hint">Расчёт на 3 года при нынешних параметрах: мест в цехе ${store.params.places}, лимит ${store.params.weekLimit || 'не задан'} в неделю. Сейчас вагонов: ${n}. Проба: плацкартные WL, приёмка по одному в день. Для своих дат и типов нажмите «Проверить и добавить».</p>`;
}
function renderGrowth() { findGrowth(); drawGrowth(); }

// Новые вагоны: номера идут подряд после последнего, даты приёмки — партиями
const SERIES = { WS: 1, WL: 2, WSb: 3, WG: 4 }; // первая цифра в номере Stadler: WL 2-024
const nextNumber = type => 1 + Math.max(0, ...store.wagons.filter(w => w.type === type).map(w => +(/(\d+)$/.exec(w.id)?.[1] || 0)));
let lastAdded = [];
function newWagons() {
  const f = $('#addForm'), v = n => f.elements[n].value, type = v('type'), count = Math.round(+v('count')), first = Math.round(+v('number')), lot = Math.round(+v('lot')) || count, every = Math.round(+v('every')) || 0;
  if (!v('date') || !(count > 0) || !(first > 0) || +v('date').slice(0, 4) < 2000) return null;
  return Array.from({ length: Math.min(count, 1000) }, (_, i) => ({
    id: `${type} ${SERIES[type]}-${String(first + i).padStart(3, '0')}`, ktz: '', type, accepted: iso(addDays(utc(v('date')), Math.floor(i / lot) * every)), last: {}, ...(f.elements.act.checked ? {} : { noAct: true }),
  }));
}
function addPreview() {
  const list = newWagons(), have = new Set(store.wagons.map(w => w.id)), same = (list || []).filter(w => have.has(w.id));
  $('#addGo').disabled = !list || same.length > 0;
  if (!list) return $('#addInfo').textContent = 'Заполните номер, количество и дату.';
  const a = list[0], b = list[list.length - 1];
  $('#addInfo').innerHTML = same.length ? `<span class="bad">Уже есть в парке: ${same.slice(0, 5).map(w => esc(w.id)).join(', ')}${same.length > 5 ? ` и ещё ${same.length - 5}` : ''}. Измените первый номер.</span>`
    : `<b>${esc(a.id)}${list.length > 1 ? ` … ${esc(b.id)}` : ''}</b>, вагонов: ${list.length}, приёмка ${a.accepted === b.accepted ? fmt(utc(a.accepted)) : `с ${fmt(utc(a.accepted))} по ${fmt(utc(b.accepted))}`}.`;
  clearTimeout(addPreview.timer);
  $('#addGo').textContent = 'Добавить';
  $('#addEffect').innerHTML = same.length ? '' : '<p class="hint">Считаю последствия…</p>';
  if (!same.length) addPreview.timer = setTimeout(() => showEffect(list), 350);
}
let effectNow = { key: '', r: null }; // расчёт «как сейчас» — один на открытое окно
async function showEffect(list) {
  const go = showEffect.turn = (showEffect.turn || 0) + 1, mine = () => showEffect.turn === go;
  const key = JSON.stringify([store.params, store.wagons]) + pastKey(store.frozen);
  if (effectNow.key !== key) effectNow = { key, r: await effect() };
  const was = effectNow.r, r = await effect(list);
  if (!mine()) return; // пока считали, ввели другое
  if (r.level === 2) $('#addGo').textContent = 'Всё равно добавить';
  const [cls, icon, title] = LEVELS[r.level], max = plan.maxGap / plan.perDay, limit = +store.params.weekLimit;
  const gap = v => `${v.toLocaleString('ru-RU', { maximumFractionDigits: 1 })} дн.`, part = v => v >= 0.9 ? 'все' : `${Math.round(v * 100)}%`;
  const row = (name, a, b, worse) => `<tr><td>${name}</td><td class="num">${a}</td><td class="num ${worse ? 'bad' : ''}"><b>${b}</b></td></tr>`;
  $('#addEffect').innerHTML = `<p class="verdict ${cls}">${ic(icon)}<b>${title}</b></p>
    <table class="clean"><thead><tr><th>Последствия, 3 года вперёд</th><th class="num">Сейчас</th><th class="num">После</th></tr></thead><tbody>
    ${row('Вагонов', was.n, r.n)}${row(`Самый долгий промежуток, норма до ${max} дн.`, gap(was.max), gap(r.max), r.max > max)}${row(`ТО позже ${max} дней`, num(was.over), num(r.over), r.over > was.over)}
    ${row(`Длинные ТО (${r.codes.join(', ')}) помещаются`, part(was.share), part(r.share), r.share < 0.9)}${row(`ТО в неделю${limit ? `, лимит ${limit}` : ''}, до`, was.week, r.week)}</tbody></table>
    ${r.first ? `<p class="bad">Первое нарушение: ${fmt(new Date(r.first))}.</p>` : ''}${r.level ? '<p id="addHelp" class="hint">Считаю, что поможет…</p>' : ''}`;
  if (!r.level) return;
  const help = await remedy(list, mine);
  if (mine() && $('#addHelp')) { $('#addHelp').className = ''; $('#addHelp').innerHTML = remedyText(help); }
}
function openAdd() {
  const f = $('#addForm'), today = iso(nowUTC());
  f.elements.number.value = nextNumber(f.elements.type.value);
  if (!f.elements.date.value) f.elements.date.value = today < iso(plan.start) ? iso(plan.start) : today;
  addPreview();
  $('#addDlg').showModal();
}
function applyFleet(wagons, text) { // общий конец для «добавить», «убрать» и Excel
  freezePast();
  store.wagons = wagons;
  store.params.fleetSize = wagons.length;
  const ids = new Set(wagons.map(w => w.id));
  store.fixed = store.fixed.filter(f => ids.has(f.wagon));
  $('#addUndo').hidden = !lastAdded.length;
  if (lastAdded.length) $('#addUndo').textContent = `Отменить добавление (${lastAdded.length})`;
  save(); replan();
  notify(text);
}
function addWagons() {
  const list = newWagons();
  $('#addDlg').close();
  fresh();
  lastAdded = list.map(w => w.id);
  tab = 'wagons';
  applyFleet([...store.wagons, ...list], `Добавлено вагонов: ${list.length}. План пересчитан.`);
}
function removeWagons(ids, ask) {
  if (!confirm(ask)) return;
  const gone = new Set(ids);
  lastAdded = lastAdded.filter(id => !gone.has(id));
  applyFleet(store.wagons.filter(w => !gone.has(w.id)), `Убрано вагонов: ${gone.size}.`);
}

// ---------- активность парка ----------
// w.off = [{ from, to?, why? }] — периоды вне эксплуатации; to — день возвращения, нет to — ещё не вернулся. По умолчанию все активны.
let actYear = null;
const datesOf = y => Array.from({ length: Math.round((Date.UTC(y + 1, 0, 1) - Date.UTC(y, 0, 1)) / DAY) }, (_, i) => iso(new Date(Date.UTC(y, 0, 1 + i))));
const offText = p => `${p.to ? '' : 'с '}${fmt(utc(p.from))}${p.to ? ` — ${fmt(utc(p.to))}` : ''}${p.why ? `, ${p.why}` : ''}`;
function renderActivity() {
  const list = store.wagons, n = list.length, today = iso(nowUTC()), first = plan.start.getUTCFullYear(), last = sd(plan.slots - 1).getUTCFullYear();
  if (!(actYear >= first && actYear <= last)) actYear = Math.min(last, Math.max(first, +today.slice(0, 4)));
  $('#actYear').innerHTML = Array.from({ length: last - first + 1 }, (_, i) => first + i).map(y => `<option ${y === actYear ? 'selected' : ''}>${y}</option>`).join('');
  const days = datesOf(actYear), off = list.filter(w => isOff(w, today)), pct = v => `${(Math.floor(v * 1000) / 10).toLocaleString('ru-RU')}%`;
  $('#actTiles').innerHTML = `<div class="tile"><b>${n - off.length} из ${n}</b><span>вагонов активны сегодня, ${pct((n - off.length) / n)}</span></div><div class="tile"><b>${off.length}</b><span>вне эксплуатации сегодня</span></div>`;
  const broken = list.filter(w => w.off?.length), points = days.map(d => ({ d, on: n - broken.filter(w => isOff(w, d)).length }));
  const worst = Math.min(...points.map(p => p.on)) / n * 100, low = [90, 80, 60, 0].find(v => worst >= v); // шкала не от нуля, иначе один вагон не виден
  const avg = points.reduce((m, p) => m + p.on, 0) / points.length / n;
  $('#actChart').innerHTML = Charts.line(points.map(p => ({ label: p.d.slice(8) === '01' ? MONTHS[+p.d.slice(5, 7) - 1] : '', value: p.on / n * 100, tip: `${fmt(utc(p.d))}\nАктивны: ${p.on} из ${n} (${pct(p.on / n)})\nВне эксплуатации: ${n - p.on}` })),
    { width: Math.max(300, $('#actChart').clientWidth), min: low, max: 100, fmt: v => `${v.toLocaleString('ru-RU')}%`, color: '#2c5697', end: pct(points[points.length - 1].on / n) });
  $('#actAvg').textContent = `В среднем за ${actYear} год активны ${pct(avg)} парка.${low ? ` Шкала начинается с ${low}%.` : ''}`;
  const q = $('#actSearch').value.trim().toLowerCase(), only = $('#actOnly').checked;
  const rows = list.map((w, i) => ({ w, i })).filter(({ w }) => (!q || `${w.id} ${w.ktz || ''}`.toLowerCase().includes(q)) && (!only || w.off?.length));
  $('#activity').innerHTML = `<thead><tr><th>№</th><th>KTZH №</th><th class="key">STAKAZ №</th><th>Сейчас</th><th>Активность за ${actYear}</th><th>Январь — декабрь ${actYear}</th><th>Вне эксплуатации</th><th></th></tr></thead><tbody>${rows.map(({ w, i }) => {
    const now = isOff(w, today), a = days.map(d => !isOff(w, d)), on = a.filter(Boolean).length;
    const strip = []; // отрезки простоя на годовой полосе
    a.forEach((v, k) => { if (!v) { const s = strip[strip.length - 1]; if (s && s[0] + s[1] === k) s[1]++; else strip.push([k, 1]); } });
    return `<tr class="${now ? 'flag ' : ''}${openCards.has(`a ${w.id}`) ? 'open' : ''}"><td class="n">${i + 1}</td><td>${esc(w.ktz || '')}</td>${foldCell(`a ${w.id}`, w.id)}<td class="always"><span class="verdict ${now ? 'bad' : 'good'}">${ic(now ? 'x' : 'ok')}${now ? 'не в работе' : 'активен'}</span></td><td>${pct(on / days.length)}</td>
      <td class="wide"><span class="strip">${strip.map(([k, c]) => `<i style="left:${k / days.length * 100}%;width:${c / days.length * 100}%"></i>`).join('')}</span></td>
      <td class="wide">${(w.off || []).map(p => esc(offText(p))).join('<br>')}</td><td class="always"><button class="small" data-off="${i}">${now ? 'Вернуть или изменить' : 'Отметить простой'}</button></td></tr>`;
  }).join('') || '<tr><td colspan="8">Таких вагонов нет</td></tr>'}</tbody>`;
  labelCells('#activity');
}
let offIdx = null, offDraft = [];
const offRow = p => `<tr><td data-l="Не в работе с"><input type="date" name="from" value="${p.from || ''}" required></td><td data-l="Вернулся (пусто — ещё нет)"><input type="date" name="to" value="${p.to || ''}"></td><td class="wide" data-l="Причина"><input name="why" value="${esc(p.why || '')}" placeholder="например, ремонт тележки"></td><td><button type="button" class="small icon" data-rm aria-label="Удалить период">${ic('x')}</button></td></tr>`;
function openOff(i) {
  if (!canEdit()) return;
  offIdx = i;
  const w = store.wagons[i], today = iso(nowUTC());
  $('#offTitle').textContent = `${w.id}: периоды вне эксплуатации`;
  offDraft = w.off?.length ? w.off : [{ from: today < iso(plan.start) ? iso(plan.start) : today }];
  $('#offRows').innerHTML = offDraft.map(offRow).join('');
  $('#offMsg').textContent = '';
  $('#offDlg').showModal();
}
function saveOff() {
  const list = [...$('#offRows').rows].map(r => { const v = n => r.querySelector(`[name=${n}]`).value.trim(); return { from: v('from'), ...(v('to') && { to: v('to') }), ...(v('why') && { why: v('why') }) }; }).sort((a, b) => a.from < b.from ? -1 : 1);
  const bad = list.some(p => !p.from) ? 'Укажите, с какого дня вагон не в работе.' : list.some(p => p.to && p.to <= p.from) ? 'День возвращения должен быть позже начала простоя.'
    : list.some((p, i) => i && (!list[i - 1].to || list[i - 1].to > p.from)) ? 'Периоды пересекаются.' : '';
  if (bad) { $('#offMsg').textContent = bad; return; }
  fresh();
  freezePast();
  const w = store.wagons[offIdx];
  if (list.length) w.off = list; else delete w.off;
  $('#offDlg').close();
  save(); replan();
}

// ---------- парк: учётные номера из «Парк.xlsx» ----------
const PARK = new Map((window.WAGONS_DATA || []).map(w => [w.id, w]));
function renderPark() {
  const q = $('#parkSearch').value.trim().toLowerCase();
  const rows = store.wagons.map(w => ({ ...w, mp: w.mp || PARK.get(w.id)?.mp || '', fl: w.fl || PARK.get(w.id)?.fl || '', no: w.no || PARK.get(w.id)?.no || '' })).sort((a, b) => (a.no || 1e9) - (b.no || 1e9));
  const group = id => `${{ WS: 1, WL: 2, WSb: 3, WG: 4 }[id.split(' ')[0]]}${id.slice(-3)}`; // 90270004001/1 — WG 4-001
  $('#park').innerHTML = `<thead><tr><th>№ п/п</th><th>ИНВ</th><th>Maintenance plan</th><th>Functional location</th><th>Зав. № вагона</th><th>Тип</th></tr></thead><tbody>${rows
    .filter(w => !q || [w.id, w.ktz, w.mp, w.fl].join(' ').toLowerCase().includes(q)).map(w => {
      const odd = w.fl && !w.fl.startsWith(`9027000${group(w.id)}`);
      return `<tr><td class="n">${w.no}</td><td>${esc(w.ktz || '')}</td><td>${esc(w.mp)}</td><td class="${odd ? 'bad' : ''}"${odd ? ' title="Номер не совпадает с номером вагона, проверьте в исходном файле"' : ''}>${esc(w.fl)}${odd ? ` ${ic('warn')}` : ''}</td><td class="key">${esc(w.id)}</td><td>${WAGON_TYPES[w.type]}</td></tr>`;
    }).join('') || '<tr><td colspan="6">Ничего не найдено</td></tr>'}</tbody>`;
  labelCells('#park');
}

// ---------- штрафы за опоздание вагонов ----------
// store.fines = { month: 'ГГГГ-ММ', tariff, rows: [{ wagon, code, plan, fact }], history: [закрытые месяцы] }; время — 'ГГГГ-ММ-ДДTчч:мм'
const fines = () => store.fines ||= { month: iso(new Date(Math.max(+nowUTC(), +plan.start))).slice(0, 7), tariff: '', rows: [], history: [] };
const monthName = m => `${MONTH_NAMES[+m.slice(5) - 1]} ${m.slice(0, 4)}`;
const nextMonth = m => iso(new Date(Date.UTC(+m.slice(0, 4), +m.slice(5), 1))).slice(0, 7);
const money = v => `${v.toLocaleString('ru-RU', { maximumFractionDigits: 2 })} ₸`;
const hoursText = v => `${v.toLocaleString('ru-RU', { maximumFractionDigits: 2 })} ч`;
const stamp = d => d.toISOString().slice(0, 16);
// опоздание в часах; раньше срока — отрицательное, штрафа за него нет
const lateHours = r => r.plan && r.fact ? (Date.parse(`${r.fact}Z`) - Date.parse(`${r.plan}Z`)) / 36e5 : null;
const fineOf = (r, tariff) => Math.round(Math.max(0, lateHours(r) || 0) * (+tariff || 0) * 100) / 100;
const fineTotals = (rows, tariff) => ({ sum: rows.reduce((n, r) => n + fineOf(r, tariff), 0), late: rows.filter(r => lateHours(r) > 0).length, hours: rows.reduce((n, r) => n + Math.max(0, lateHours(r) || 0), 0) });
function renderFines() {
  const f = fines();
  const now = iso(nowUTC()).slice(0, 7);
  $('#finesMonth').value = f.month;
  $('#finesTariff').value = f.tariff;
  $('#finesHint').textContent = now > f.month ? `${monthName(f.month)} закончился: проверьте строки и закройте месяц.` : '';
  $('#finesWagons').innerHTML = store.wagons.map(w => `<option value="${esc(w.id)}">`).join('');
  $('#finesRows').innerHTML = `<thead><tr><th>Вагон</th><th>Вид ТО</th><th>Вход по плану</th><th>Вход по факту</th><th>Разница</th><th>Штраф</th><th></th></tr></thead><tbody>${f.rows.map((r, i) => {
    const inp = (k, type, label) => `<input data-fine="${i}|${k}" type="${type}" value="${esc(r[k] || '')}" ${k === 'wagon' ? 'list="finesWagons"' : ''} aria-label="${label}, строка ${i + 1}">`;
    return `<tr><td>${inp('wagon', 'text', 'Вагон')}</td><td class="code">${inp('code', 'text', 'Вид ТО')}</td><td class="wide">${inp('plan', 'datetime-local', 'Вход по плану')}</td><td class="wide">${inp('fact', 'datetime-local', 'Вход по факту')}</td>
      <td></td><td></td><td class="wide"><button class="small" data-fine-del="${i}" aria-label="Удалить строку ${i + 1}">${ic('x')}Удалить</button></td></tr>`;
  }).join('') || '<tr><td colspan="7">Строк пока нет. Добавьте вагон или все заходы месяца из плана.</td></tr>'}
    ${f.rows.length ? `<tr class="total"><td colspan="4">Итого</td><td></td><td></td><td></td></tr>` : ''}</tbody>`;
  labelCells('#finesRows');
  updateFines();
  $('#finesHistory').innerHTML = f.history.length ? `<thead><tr><th>Месяц</th><th>Тариф за час</th><th>С опозданием</th><th>Часов</th><th>Штраф</th><th></th></tr></thead><tbody>${[...f.history].reverse().map((m, k) => {
    const i = f.history.length - 1 - k, q = fineTotals(m.rows, m.tariff);
    return `<tr><td class="key">${monthName(m.month)}</td><td>${money(+m.tariff || 0)}</td><td>${q.late}</td><td>${hoursText(q.hours)}</td><td><b>${money(q.sum)}</b></td><td class="wide"><button class="small" data-hist="${i}">Подробно</button> <button class="small" data-hist-xls="${i}">Excel</button>${k ? '' : ` <button class="small" data-hist-back>Вернуть в работу</button>`}</td></tr>
      <tr class="detail" hidden><td colspan="6">${m.rows.map(r => `${esc(r.wagon)}${r.code ? `, ${esc(r.code)}` : ''}: план ${fmtT(new Date(`${r.plan}Z`))}, факт ${fmtT(new Date(`${r.fact}Z`))}, ${lateHours(r) > 0 ? `+${hoursText(lateHours(r))}, ${money(fineOf(r, m.tariff))}` : 'без штрафа'}`).join('<br>') || 'Штрафов не было'}</td></tr>`;
  }).join('')}<tr class="total"><td colspan="4">Всего за закрытые месяцы</td><td>${money(f.history.reduce((n, m) => n + fineTotals(m.rows, m.tariff).sum, 0))}</td><td></td></tr></tbody>` : '<tbody><tr><td colspan="6">Закрытых месяцев пока нет.</td></tr></tbody>';
  if (f.history.length) labelCells('#finesHistory');
}
// Только суммы, без перерисовки полей: иначе при вводе даты сбивается курсор
function updateFines() {
  const f = fines(), t = fineTotals(f.rows, f.tariff);
  $('#finesTiles').innerHTML = `<div class="tile"><b>${money(t.sum)}</b><span>штраф за ${monthName(f.month).toLowerCase()}</span></div><div class="tile"><b>${t.late}</b><span>заходов с опозданием</span></div><div class="tile"><b>${hoursText(t.hours)}</b><span>опоздание всего</span></div>`;
  const trs = $('#finesRows').tBodies[0].rows;
  f.rows.forEach((r, i) => {
    const h = lateHours(r), [diff, fine] = [trs[i].cells[4], trs[i].cells[5]];
    diff.className = h > 0 ? 'bad' : '';
    diff.textContent = h == null ? '' : h > 0 ? `+${hoursText(h)}` : h < 0 ? `раньше на ${hoursText(-h)}` : 'вовремя';
    fine.textContent = h > 0 ? money(fineOf(r, f.tariff)) : '';
  });
  if (f.rows.length) { const c = trs[f.rows.length].cells; c[1].textContent = hoursText(t.hours); c[2].textContent = money(t.sum); }
}
// Заходы месяца из плана: одного вагона или всех; уже добавленные не повторяем
function addFromPlan(id) {
  const f = fines(), have = new Set(f.rows.map(r => `${r.wagon}|${r.plan}`));
  const add = plan.events.filter(e => (!id || e.wagon === id) && stamp(sd(e.slot)).startsWith(f.month)).map(e => ({ wagon: e.wagon, code: e.code, plan: stamp(sd(e.slot)), fact: '' })).filter(r => !have.has(`${r.wagon}|${r.plan}`));
  f.rows.push(...add);
  save(); renderFines();
  return add.length;
}
function closeMonth() {
  const f = fines(), done = f.rows.filter(r => r.plan && r.fact), t = fineTotals(done, f.tariff), skip = f.rows.length - done.length;
  if (t.late && !+f.tariff) return notify('Укажите тариф за час, без него штраф не посчитать.');
  if (f.history.some(m => m.month === f.month)) return notify(`${monthName(f.month)} уже есть в истории.`);
  if (!confirm(`Закрыть ${monthName(f.month).toLowerCase()}?\nШтраф: ${money(t.sum)}, заходов с опозданием: ${t.late}.${skip ? `\nСтрок без факта: ${skip}, в историю они не попадут.` : ''}`)) return;
  f.history.push({ month: f.month, tariff: f.tariff, rows: done, closedAt: new Date().toISOString() });
  f.month = nextMonth(f.month);
  f.rows = [];
  save(); renderFines();
}
function finesExcel(m) {
  const t = fineTotals(m.rows, m.tariff), wb = XLSX.utils.book_new(), row = (a, b, c, d, e, f) => ({ 'Вагон': a, 'Вид ТО': b, 'Вход по плану': c, 'Вход по факту': d, 'Опоздание, ч': e, 'Штраф, ₸': f });
  const rows = m.rows.map(r => row(r.wagon, r.code || '', r.plan ? fmtT(new Date(`${r.plan}Z`)) : '', r.fact ? fmtT(new Date(`${r.fact}Z`)) : '', +Math.max(0, lateHours(r) || 0).toFixed(2), fineOf(r, m.tariff)));
  rows.push(row(`Итого, тариф ${m.tariff || 0} ₸/ч`, '', '', '', +t.hours.toFixed(2), t.sum));
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows), monthName(m.month));
  XLSX.writeFile(wb, `штрафы_${m.month}.xlsx`);
}

// ---------- сравнение режимов работы ----------
const CMP_METRICS = [
  { key: 'viol', title: 'ТО с интервалом больше допустимого', better: 'меньше — лучше', fmt: v => `${v.toFixed(1)}%` },
  { key: 'heavy', title: 'Длинные ТО (S6–S8, R) от нормы', better: 'больше — лучше', fmt: v => `${Math.round(v)}%` },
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
  if (!scenarios.length) return notify('Добавьте хотя бы один режим.');
  $('#cmpRun').disabled = true;
  const results = [];
  for (const [i, sc] of scenarios.entries()) {
    $('#cmpStatus').textContent = `Считаю ${i + 1} из ${scenarios.length}: ${sc.name}…`;
    await new Promise(r => setTimeout(r, 30)); // дать браузеру перерисовать статус
    const p = Planner.buildPlan(planArgs(store.params, { work: sc.work, size }));
    const n = Math.max(1, p.events.length), weeks = p.slots / p.perDay / 7, perWeek = p.events.length / weeks;
    results.push({
      ...sc,
      heavy: heavyShare(p) * 100,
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
      return `<tr data-i="${i}"><td class="wide"><input data-k="name" value="${esc(x.name || '')}" placeholder="${esc(workLabel(w))}" style="width:180px"></td>${
        CMP_COLS.map(([k, , mn, mx]) => `<td><input data-k="${k}" type="number" min="${mn}" max="${mx}" value="${w[k]}" style="width:64px"></td>`).join('')
      }<td>${Math.min(24, w.shifts * w.hours)}</td><td><button class="small" data-rm-cmp>${ic('x')}Убрать</button></td></tr>`;
    }).join('')}</tbody>`;
  labelCells('#cmpList');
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
  $('#cmpOut').hidden = $('#cmpTableBox').hidden = !cmpResults;
  if (!cmpResults) { $('#cmpCharts').innerHTML = ''; $('#cmpTable').innerHTML = ''; return; }
  const rs = cmpResults.results;
  $('#cmpCharts').innerHTML = CMP_METRICS.map(m => {
    const max = Math.max(...rs.map(r => r[m.key])) || 1;
    return `<div class="cmp-chart"><h3>${m.title}</h3><div class="sub">${m.better}</div>${rs.map(r =>
      `<div class="cmp-row${r.cur ? ' cur' : ''}" title="${esc(`${r.name}: ${m.fmt(r[m.key])}`)}"><span class="lbl">${esc(r.name)}</span>
        <span class="cmp-track"><span class="cmp-bar" style="width:${Math.max(0.5, r[m.key] / max * 78)}%"></span><span class="cmp-val">${m.fmt(r[m.key])}</span></span></div>`).join('')}</div>`;
  }).join('');
  $('#cmpTable').innerHTML = `<thead><tr><th>Режим (${cmpResults.size} вагонов)</th>${CMP_METRICS.map(m => `<th>${m.title}</th>`).join('')}</tr></thead><tbody>${
    rs.map(r => `<tr${r.cur ? ' style="font-weight:700"' : ''}><td>${esc(r.name)}</td>${CMP_METRICS.map(m => `<td>${m.fmt(r[m.key])}</td>`).join('')}</tr>`).join('')}</tbody>`;
}

// ---------- действия ----------
// ---------- режим правки: перенос одного или нескольких ТО ----------
// Черновик живёт в edit, пока не нажато «Сохранить»: { fixed, frozen, saved, savedKeys, sel, undo }
let edit = null;
const evKey = e => `${e.wagon}|${e.slot}`;
const selected = () => plan.events.filter(e => edit.sel.has(evKey(e)));

function startEdit(e) {
  if (!canEdit()) return;
  if (freezePast()) plan = calcPlan();
  edit = { fixed: structuredClone(store.fixed), frozen: structuredClone(store.frozen || null), saved: plan, savedKeys: new Map(plan.events.map(e => [evKey(e), e.gap])), sel: new Set(e ? [evKey(e)] : []), undo: [] };
  render();
}
// Открыть график на этом ТО и сразу выделить его
function openMove(e) {
  tab = 'gantt';
  if (gView === 'quarter' || gView === 'year') gView = 'month';
  gDate = sd(e.slot);
  startEdit(e);
}
function stopEdit(keep) {
  if (!keep && edit.undo.length && !confirm('Выйти без сохранения? Переносы в черновике пропадут.')) return;
  if (keep && stale && !confirm('Пока вы правили, план изменили в другой вкладке. Сохранить ваши переносы вместо переносов из неё? Остальные её правки останутся.')) return;
  if (keep) { fresh(); store.fixed = edit.fixed; if (edit.frozen) store.frozen = edit.frozen; save(); }
  edit = null;
  replan();
}
// План черновика: до последнего переноса или до показанного на графике периода, плюс год
function draftPlan() {
  const cols = ganttPeriod(gView, gDate || edit.saved.start), end = cols[cols.length - 1].b;
  return calcPlan(edit.fixed, edit.frozen || undefined, new Date(Math.max(end, ...edit.fixed.map(f => +new Date(f.date)))));
}
// Вернуть перенесённые ТО на место: выделенные или все сразу
function resetMoves(all) {
  const gone = new Set(all ? edit.fixed : selected().filter(e => e.fixed).map(e => edit.fixed.filter(f => f.wagon === e.wagon && Planner.slotOf(new Date(f.date), plan.start) <= e.slot).sort((a, b) => a.date < b.date ? 1 : -1)[0]));
  if (!gone.size) return;
  const left = edit.fixed.filter(f => !gone.has(f));
  edit.undo.push(structuredClone({ fixed: edit.fixed, frozen: edit.frozen, sel: edit.sel }));
  edit.fixed = left;
  edit.sel.clear();
  plan = draftPlan();
  render();
}
function undoEdit() {
  Object.assign(edit, edit.undo.pop());
  plan = draftPlan();
  render();
}
// Сдвинуть выделенные ТО на days дней (hour — новый час подачи, null — как было)
function moveSelected(days, hour = null) {
  const jobs = selected().map(e => {
    const x = e.slot + days * plan.perDay;
    return { e, slot: hour == null ? x : x - x % plan.perDay + hour }; // план начинается в 00:00
  }).filter(j => j.slot !== j.e.slot);
  if (!jobs.length) return;
  if (jobs.some(j => j.slot < 0 || j.slot >= edit.saved.slots)) return notify('Дата выходит за пределы плана.');
  edit.undo.push(structuredClone({ fixed: edit.fixed, frozen: edit.frozen, sel: edit.sel }));
  for (const { e, slot } of jobs) {
    const date = sd(slot).toISOString(), at = sd(e.slot).toISOString();
    if (e.past && edit.frozen) { // прошедшее ТО: правим факт
      const f = edit.frozen.events.find(f => f.wagon === e.wagon && f.date === at);
      if (date < edit.frozen.until) { f.date = date; continue; }
      edit.frozen.events.splice(edit.frozen.events.indexOf(f), 1);
    }
    // уже перенесённое ТО двигаем дальше, а не добавляем второй перенос
    const own = e.fixed && edit.fixed.filter(f => f.wagon === e.wagon && f.date <= at).sort((a, b) => a.date < b.date ? 1 : -1)[0];
    if (own) own.date = date; else edit.fixed.push({ wagon: e.wagon, code: e.code, from: at, date });
  }
  plan = draftPlan();
  edit.sel = new Set(jobs.map(j => `${j.e.wagon}|${j.slot}`));
  const shown = ganttPeriod(gView, gDate), first = sd(Math.min(...jobs.map(j => j.slot)));
  if (first < shown[0].a || first >= shown[shown.length - 1].b) gDate = first; // ушло за край показанного периода — идём следом
  render();
  showSelected();
}

// Что изменилось из-за черновика: кто подстроился и какие правила пострадали (60 дней после последнего переноса)
function editImpact() {
  const was = new Map(store.fixed.map(f => [`${f.wagon}|${f.code}|${f.from || f.date}`, f.date]));
  const moved = edit.fixed.filter(f => was.get(`${f.wagon}|${f.code}|${f.from || f.date}`) !== f.date);
  if (!edit.undo.length) return null;
  const now = new Set(edit.fixed.map(f => `${f.wagon}|${f.code}|${f.from || f.date}`)), undone = store.fixed.filter(f => !now.has(`${f.wagon}|${f.code}|${f.from || f.date}`)); // возвращённые на место
  const xs = [...moved, ...undone].flatMap(f => [f.date, f.from || f.date]).map(d => Planner.slotOf(new Date(d), plan.start));
  const from = xs.length ? Math.min(...xs) - 20 * plan.perDay : 0, to = xs.length ? Math.max(...xs) + 60 * plan.perDay : 90 * plan.perDay;
  const names = new Set([...moved, ...undone].map(f => f.wagon));
  const byWagon = p => { const m = new Map(); for (const e of p.events) if (e.slot >= from && e.slot < to) { if (!m.has(e.wagon)) m.set(e.wagon, []); m.get(e.wagon).push(e); } return m; };
  const a = byWagon(edit.saved), b = byWagon(plan), others = [];
  for (const [w, list] of b) {
    if (names.has(w)) continue;
    const old = a.get(w) || [], i = list.findIndex((e, k) => !old[k] || old[k].slot !== e.slot);
    if (i >= 0) others.push({ wagon: w, code: list[i].code, from: old[i], to: list[i] });
  }
  const late = [...b.values()].flat().filter(e => e.gap > plan.maxGap && !(edit.savedKeys.get(evKey(e)) >= e.gap));
  // больше максимума сохранить нельзя; исключение — факт за прошедший день: он уже случился
  const old = new Set((store.frozen?.events || []).map(e => `${e.wagon}|${e.date}`)), fixedPast = (edit.frozen?.events || []).filter(e => !old.has(`${e.wagon}|${e.date}`)).length;
  return { fixedPast, moved, undone, others, late, blocked: late.length > 0 && moved.length > 0 };
}

let editMore = false; // раскрыты ли дополнительные кнопки переноса
let dragging = false; // пока ТО тянут, на экране ничего не сдвигаем: панель появится, когда отпустят
// Панель стоит под графиком и укорачивает его — подвигаем график, чтобы выделенное ТО было видно
function showSelected() {
  const td = $('#gantt .sel'), box = $('#gantt').parentElement;
  scrollTo(0, 0);
  if (!td) return;
  const r = td.getBoundingClientRect(), b = box.getBoundingClientRect(), top = b.top + $('#gantt thead').offsetHeight, left = b.left + $('#gantt thead tr:last-child .c3').getBoundingClientRect().right - b.left;
  if (r.top < top || r.bottom > b.bottom - 30) box.scrollTop += (r.top + r.bottom) / 2 - (top + b.bottom) / 2;
  if (r.left < left || r.right > b.right - 20) box.scrollLeft += (r.left + r.right) / 2 - (left + b.right) / 2;
}
function renderEditBar() {
  if (dragging) return;
  document.body.classList.toggle('editing', !!edit);
  for (const el of [$('#rail'), document.querySelector('header')]) el.inert = !!edit; // пока черновик открыт, менять остальное нельзя
  $('#editToggle').disabled = !!edit;
  $('#editBar').hidden = !edit;
  if (!edit) return;
  const sel = selected(), first = sel[0], d = first && sd(first.slot);
  const hours = plan.entryHours;
  const im = editImpact(), max = plan.maxGap / plan.perDay, warn = [];
  if (im) {
    if (im.late.length) warn.push(`${im.blocked ? `Сохранить нельзя: между ТО не больше ${max} дней` : `Интервал больше ${max} дней`}. ${im.late.slice(0, 5).map(e => `${e.wagon} — ${(e.gap / plan.perDay).toFixed(1)}${e.fixed ? ` (не позже ${fmt(sd(e.slot - e.gap + plan.maxGap))})` : ''}`).join(', ')}${im.late.length > 5 ? ` и ещё ${im.late.length - 5}` : ''}`);
    if (plan.maxInDepot > store.params.places && plan.maxInDepot > edit.saved.maxInDepot) warn.push(`В цехе одновременно ${plan.maxInDepot} вагонов при ${store.params.places} местах`);
    if (tooManyWG(plan) && plan.maxWG > edit.saved.maxWG) warn.push(`В цехе одновременно ${plan.maxWG} WG, а нужно ровно ${store.params.minWG}`);
    if (store.params.weekLimit && plan.maxWeek > store.params.weekLimit && plan.maxWeek > edit.saved.maxWeek) warn.push(`За неделю ${plan.maxWeek} ТО при лимите ${store.params.weekLimit}`);
    if (plan.noWGShifts > edit.saved.noWGShifts) warn.push(`Есть смены, где WG в цехе меньше ${store.params.minWG}`);
  }
  // одно ТО — кнопки с допустимыми днями; несколько — насколько можно сдвинуть всех вместе
  let where = phone.matches ? 'Нажмите на ТО в графике, чтобы выбрать его.' : 'Выделите ТО кликом или рамкой.';
  if (sel.length === 1) {
    const prev = first.slot - first.gap, list = [];
    for (let g = plan.minGap; g <= plan.maxGap; g += plan.perDay) list.push(sd(prev + g));
    where = `<span><b>${esc(first.wagon)}, ${esc(first.code)}</b>, ${first.back ? 'первое ТО после простоя' : `прошлое ТО ${fmt(sd(prev))}`}, можно на:</span>${list.map(q => `<button class="okday" data-day="${iso(q)}" ${iso(q) === iso(d) ? 'disabled' : ''}>${fmt(q).slice(0, 5)}</button>`).join(' ')}`;
  } else if (sel.length) {
    const fwd = Math.floor((plan.maxGap - Math.max(...sel.map(e => e.gap))) / plan.perDay);
    where = `<span><b>Выделено ТО: ${sel.length}</b>, позже можно ${fwd > 0 ? `не больше чем на ${fwd} дн.` : 'нельзя: у кого-то уже предел'}</span>`;
  }
  $('#editBar').innerHTML = `<div class="bar where">${where}</div>
    <details class="tools" ${editMore ? 'open' : ''}><summary>Другая дата и действия</summary><div class="bar">
      <button data-act="-1" ${sel.length ? '' : 'disabled'}>${ic('prev')}На день раньше</button>
      <button data-act="1" ${sel.length ? '' : 'disabled'}>На день позже${ic('next')}</button>
      <input type="date" id="editDate" value="${d ? iso(d) : ''}" ${sel.length ? '' : 'disabled'} aria-label="Новая дата первого выделенного ТО">
      <select id="editHour" ${sel.length ? '' : 'disabled'} aria-label="Час подачи"><option value="">час как был</option>${hours.map(h => `<option value="${h}">${pad(h)}:00</option>`).join('')}</select>
      <button data-act="go" ${sel.length ? '' : 'disabled'}>Перенести</button>
      <button data-act="clear" ${sel.length ? '' : 'disabled'}>Снять выделение</button>
      ${sel.some(e => e.fixed) ? '<button data-act="reset">Вернуть на место</button>' : ''}
      ${edit.fixed.length ? `<button data-act="resetAll">Отменить все переносы (${edit.fixed.length})</button>` : ''}</div></details>
    ${im ? `<div class="impact"><span class="${warn.length ? 'bad' : 'good'}">${warn.length ? ic('warn') + ' ' + warn.map(esc).join('. ') : ic('ok') + ' Правила соблюдены'}</span>
      <details><summary>${im.fixedPast ? `Исправлено прошедших: ${im.fixedPast}. ` : ''}Перенесено: ${im.moved.length}.${im.undone.length ? ` Возвращено на место: ${im.undone.length}.` : ''} Подстроилось других вагонов: ${im.others.length}</summary>${im.others.map(o =>
        `<div>${esc(o.wagon)}, ${esc(o.code)}: ${o.from ? fmtT(sd(o.from.slot)) : '—'} → ${fmtT(sd(o.to.slot))}</div>`).join('') || '<div>Остальной план не изменился.</div>'}</details></div>` : ''}
    <div class="bar end"><span class="grow"></span><button data-act="undo" ${edit.undo.length ? '' : 'disabled'}>Отменить шаг</button><button data-act="cancel">Выйти</button>
      <button data-act="save" class="primary" ${edit.undo.length && !im?.blocked ? '' : 'disabled'}>Сохранить</button></div>`;
}

// Мышь на графике: потянуть ТО — перенос (вместе со всеми выделенными), клик — выделить, Ctrl + клик — добавить к выделенным,
// потянуть по пустому месту в режиме правки — рамка. Режим правки включается сам, как только ТО сдвинули.
function ganttPointer(ev) {
  const cellAt = p => { const td = document.elementFromPoint(p.clientX, p.clientY)?.closest('#gantt tbody td'); return td && td.dataset.c !== undefined ? td : null; };
  const td0 = ev.target.closest('#gantt tbody td');
  if (ev.button || !td0 || td0.dataset.c === undefined) return;
  let e0 = td0.dataset.ev === undefined ? null : plan.events[+td0.dataset.ev];
  if (!edit && !e0) return;
  if (ev.pointerType === 'touch') { // палец листает график; перенос — нажатием и кнопками внизу
    const end = p => {
      for (const t of ['pointerup', 'pointercancel']) document.removeEventListener(t, end);
      if (p.type !== 'pointerup' || Math.hypot(p.clientX - ev.clientX, p.clientY - ev.clientY) > 10) return;
      if (!edit) return startEdit(e0);
      if (!e0) edit.sel.clear(); else if (!edit.sel.delete(evKey(e0))) edit.sel.add(evKey(e0));
      render();
    };
    for (const t of ['pointerup', 'pointercancel']) document.addEventListener(t, end);
    return;
  }
  ev.preventDefault();
  let rows = [...$('#gantt tbody.rows').rows];
  const cols = ganttPeriod(gView, gDate), names = ganttFleet().map(f => f.id);
  // двухсменное ТО — одна ячейка на несколько дней: день внутри неё определяем по положению мыши
  const col = (td, p) => { const r = td.getBoundingClientRect(); return +td.dataset.c + Math.min(td.colSpan - 1, Math.max(0, Math.floor((p.clientX - r.left) / r.width * td.colSpan))); };
  const at = (w, c) => [...(rows[w]?.cells || [])].find(t => t.dataset.c !== undefined && +t.dataset.c <= c && c < +t.dataset.c + t.colSpan);
  const row = td => td.parentElement.sectionRowIndex;
  const c0 = col(td0, ev), r0 = row(td0), ghost = $('#dragGhost'), box = $('#gantt').parentElement;
  let c1 = c0, r1 = r0, marks = [], targets = null;
  const mark = cells => { for (const [t, c] of marks) t.classList.remove(c); marks = cells.filter(q => q[0]); for (const [t, c] of marks) t.classList.add(c); };
  const days = () => (cols[c1].a - cols[c0].a) / DAY;
  const begin = () => { // первое движение: включаем правку и выделяем то, что тянут
    dragging = true;
    if (!edit) {
      const key = evKey(e0);
      startEdit(e0);
      e0 = plan.events.find(e => evKey(e) === key);
    } else if (!edit.sel.has(evKey(e0))) { edit.sel = new Set([evKey(e0)]); render(); }
    rows = [...$('#gantt tbody.rows').rows];
    targets = selected().map(e => ({ e, w: names.indexOf(e.wagon), c: cols.findIndex(c => sd(e.slot) >= c.a && sd(e.slot) < c.b) }));
  };
  const move = p => {
    const r = box.getBoundingClientRect(); // у края графика — прокрутка
    if (p.clientX > r.right - 40) box.scrollLeft += 25; else if (p.clientX < r.left + 260) box.scrollLeft -= 25;
    if (p.clientY > r.bottom - 25) box.scrollTop += 20;
    const td = cellAt(p);
    if (!td || (col(td, p) === c1 && row(td) === r1)) return;
    c1 = col(td, p); r1 = row(td);
    if (e0) {
      if (!targets) begin();
      const shift = days() * plan.perDay, bad = e => e.gap + shift > plan.maxGap;
      mark(targets.flatMap(({ e, w, c }) => c < 0 ? [] : Array.from({ length: cols[0].week ? 1 : Math.ceil(e.dur / plan.perDay) }, (_, k) => [at(w, c + c1 - c0 + k), bad(e) ? 'dropbad' : 'drop'])));
      const gap = Math.round((e0.gap + shift) / plan.perDay), no = targets.filter(t => bad(t.e)).length;
      ghost.hidden = false;
      ghost.style.left = `${p.clientX + 14}px`; ghost.style.top = `${p.clientY + 14}px`;
      ghost.classList.toggle('no', no > 0);
      ghost.textContent = targets.length > 1
        ? `ТО: ${targets.length}, ${days() > 0 ? '+' : ''}${days()} дн.${no ? ` · нельзя: у ${no} больше ${plan.maxGap / plan.perDay} дней` : ''}`
        : `${fmt(new Date(+sd(e0.slot) + days() * DAY))} · ${e0.back ? 'первое ТО после простоя' : `${gap} дн. после прошлого ТО`}${no ? ' — нельзя' : ''}`;
    } else {
      const cells = [];
      for (let y = Math.min(r0, r1); y <= Math.max(r0, r1); y++) for (let x = Math.min(c0, c1); x <= Math.max(c0, c1); x++) cells.push([at(y, x), 'lasso']);
      mark(cells);
    }
  };
  const done = p => {
    document.removeEventListener('pointermove', move);
    document.removeEventListener('pointerup', done);
    document.removeEventListener('pointercancel', done);
    ghost.hidden = true;
    const ids = new Set(marks.map(m => names[row(m[0])]));
    mark([]);
    dragging = false;
    if (p.type === 'pointercancel') { if (targets) render(); return; }
    if (e0) {
      if (targets) { if (days()) moveSelected(days()); else { render(); showSelected(); } return; }
      const k = evKey(e0); // просто клик
      if (!edit) return startEdit(e0);
      if (p.ctrlKey || p.metaKey || p.shiftKey) { if (!edit.sel.delete(k)) edit.sel.add(k); } else edit.sel = new Set([k]);
    } else if (c1 === c0 && r1 === r0) edit.sel.clear();
    else {
      const x0 = Planner.slotOf(cols[Math.min(c0, c1)].a, plan.start), x1 = Planner.slotOf(cols[Math.max(c0, c1)].b, plan.start);
      for (const e of plan.events) if (e.slot >= x0 && e.slot < x1 && ids.has(e.wagon)) edit.sel.add(evKey(e));
    }
    render();
  };
  document.addEventListener('pointermove', move);
  document.addEventListener('pointerup', done);
  document.addEventListener('pointercancel', done);
}

const normId = v => { const id = String(v).trim().replace(/\s+/g, ' '), t = typeFromId(id); return t ? `${t} ${id.slice(t.length).trim()}` : id; }; // «wl2-003» → «WL 2-003»
const askImport = html => new Promise(ok => {
  const d = $('#impDlg');
  $('#impText').innerHTML = html;
  d.returnValue = '';
  d.addEventListener('close', () => ok(d.returnValue), { once: true });
  d.showModal();
});
async function importExcel(file) {
  const wb = XLSX.read(await file.arrayBuffer(), { cellDates: true });
  const rows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { defval: '' });
  if (!rows.length) return notify('На первом листе файла нет таблицы с вагонами.');
  const keys = Object.keys(rows[0]), col = re => keys.find(k => re.test(k));
  const accKey = col(/при[её]м/i), noKey = col(/п\/п/i), mpKey = col(/maintenance/i), flKey = col(/functional/i), typeKey = keys.find(k => k !== accKey && /^тип/i.test(k.trim()));
  const svcKey = keys.find(k => k !== accKey && /эксплуат|пуск/i.test(k)), ktzKey = keys.find(k => k !== accKey && /ктж|ktz|^инв/i.test(k.trim()));
  const idCandidates = keys.filter(k => ![accKey, svcKey, typeKey, ktzKey, noKey, mpKey, flKey].includes(k) && k.trim() !== '№'); // «№» — порядковый номер строки
  const idKey = idCandidates.find(k => /stakaz|вагон/i.test(k)) || idCandidates.find(k => /номер|№/i.test(k));
  if (!idKey || (!accKey && !store.wagons.length)) return notify(`Не найдены нужные столбцы: «Номер вагона» и «Дата приемки».\nВ файле: ${keys.join(', ')}`);
  const codeKeys = store.params.strategy.map(s => [s.code, keys.find(k => k.trim().toLowerCase() === s.code.toLowerCase())]).filter(([, k]) => k);

  const have = new Map(store.wagons.map(w => [w.id, w])), file2 = new Map(), bad = [], today = iso(nowUTC());
  rows.forEach((row, i) => {
    const text = k => k ? String(row[k]).trim() : '', id = normId(row[idKey]), raw = accKey ? row[accKey] : '';
    if (!id && raw === '') return; // пустая строка
    const old = have.get(id), type = normType(text(typeKey)) || typeFromId(id), accepted = raw === '' ? null : cellDate(raw);
    const why = !id ? 'нет номера' : !type ? 'непонятный тип' : raw !== '' && !accepted ? 'неверная дата' : !accepted && !old ? 'нет даты приёмки' : file2.has(id) ? 'номер повторяется' : '';
    if (why) return bad.push(`строка ${i + 2}: ${why}`);
    const last = {};
    for (const [code, k] of codeKeys) { const d = cellDate(row[k]); if (d) last[code] = d; }
    const service = text(svcKey) && cellDate(row[svcKey]);
    // пустая ячейка ничего не стирает
    const w = { ktz: '', ...old, id, type, ...(accepted && { accepted }), ...(service && { service }), ...(text(ktzKey) && { ktz: text(ktzKey) }), ...(text(mpKey) && { mp: text(mpKey) }), ...(text(flKey) && { fl: text(flKey) }), ...(+text(noKey) && { no: +text(noKey) }), last: { ...old?.last, ...last } };
    if (!old && accepted > today) w.noAct = true; // ещё не принят
    for (const st of store.params.strategy) { // невозможная история (S8 через 12 дней после приёмки и т.п.) — убираем, цикл пойдёт от приёмки
      const d = last[st.code];
      if (d && +st.intervalDays > 0 && !Planner.plausible({ accepted: utc(since(w)) }, st, utc(d))) { delete w.last[st.code]; bad.push(`строка ${i + 2}: невозможная дата ${st.code}, не учтена`); }
    }
    file2.set(id, w);
  });
  const problems = bad.length ? `Пропущено — ${bad.slice(0, 8).join('; ')}${bad.length > 8 ? ` и ещё ${bad.length - 8}` : ''}.` : '';
  if (!file2.size) return notify(`В файле нет ни одной подходящей строки.\n${problems}`);
  const fresh2 = [...file2.values()].filter(w => !have.has(w.id)), changed = [...file2.values()].filter(w => have.has(w.id) && JSON.stringify(w) !== JSON.stringify({ ktz: '', ...have.get(w.id), last: { ...have.get(w.id).last } })), rest = store.wagons.filter(w => !file2.has(w.id));
  let mode = 'merge';
  if (store.wagons.length) {
    if (!fresh2.length && !changed.length && !rest.length) return notify(`В файле нет изменений.${problems ? `\n${problems}` : ''}`);
    mode = await askImport(`<p>Новых вагонов: <b>${fresh2.length}</b>${fresh2.length ? ` (${fresh2.slice(0, 3).map(w => esc(w.id)).join(', ')}${fresh2.length > 3 ? '…' : ''})` : ''}. Обновятся данные: <b>${changed.length}</b>.</p>${rest.length ? `<p>В парке есть ещё <b>${rest.length}</b> ваг., которых нет в файле.</p>` : ''}${problems ? `<p class="bad">${esc(problems)}</p>` : ''}`);
    if (!mode || (mode === 'replace' && rest.length && !confirm(`Убрать из парка вагоны, которых нет в файле (${rest.length})? Их ТО, переносы и отметки пропадут.`))) return;
    fresh();
  }
  lastAdded = mode === 'merge' ? fresh2.map(w => w.id) : [];
  applyFleet(mode === 'replace' ? [...file2.values()] : [...store.wagons.map(w => file2.get(w.id) || w), ...fresh2], `Добавлено вагонов: ${fresh2.length}, обновлено: ${changed.length}. Всего в парке: ${mode === 'replace' ? file2.size : store.wagons.length + fresh2.length}.${problems ? `\n${problems}` : ''}`);
}

function downloadTemplate() {
  const codes = Object.fromEntries(store.params.strategy.map(s => [s.code, '']));
  const rows = [
    { 'Номер вагона': 'WG 4-001', 'Номер КТЖ': '068/00000', 'Тип вагона': 'WG', 'Дата приемки': '15.03.2023', 'Пуск в эксплуатацию': '', ...codes },
    { 'Номер вагона': 'WL 2-024', 'Номер КТЖ': '068/00001', 'Тип вагона': 'WL', 'Дата приемки': '02.06.2023', 'Пуск в эксплуатацию': '20.06.2023', ...codes },
  ];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows), 'Вагоны');
  XLSX.writeFile(wb, 'шаблон_вагоны.xlsx');
}

function loadDemo() {
  if (store.wagons.length && !confirm(`Вернуть исходный парк?\n\nПропадут: переносы ТО (${store.fixed.length}), отметки простоя (${store.wagons.filter(w => w.off?.length).length} ваг.) и даты, введённые вручную.\nШтрафы и расстановка на пути останутся.\n\nЧтобы ничего не потерять, сначала сохраните копию: «Выгрузить» → «Сохранить копию».`)) return;
  // вагоны парка из wagons-data.js (142 вагона из Excel); если файла нет — условные вагоны
  if (Array.isArray(window.WAGONS_DATA) && window.WAGONS_DATA.length) {
    store.wagons = structuredClone(window.WAGONS_DATA);
    store.params.fleetSize = store.wagons.length;
    store.fixed = [];
    delete store.frozen;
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
  delete store.frozen;
  save(); replan();
}

// ---------- резервная копия: все данные сайта одним файлом ----------
const BACKUP = 'План ТО вагонов';
function saveBackup() {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([JSON.stringify({ app: BACKUP, saved: new Date().toISOString(), store: pack(store) })], { type: 'application/json' }));
  a.download = `план_ТО_копия_${iso(nowUTC())}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}
const isDay = v => typeof v === 'string' && /^\d{4}-\d\d-\d\d$/.test(v) && parseDate(v) === v;
const goodBackup = s => !!s && !!s.params && isDay(s.params.start) && Array.isArray(s.params.strategy) && s.params.strategy.length > 0 && Array.isArray(s.fixed)
  && Array.isArray(s.wagons) && s.wagons.length > 0 && s.wagons.every(w => w && w.id && WAGON_TYPES[w.type] && isDay(w.accepted));
async function openBackup(file) {
  let b = null;
  // файл мог прийти от кого угодно: знаки разметки в тексте обезвреживаем
  try { b = JSON.parse(await file.text(), (k, v) => typeof v === 'string' ? v.replace(/[<>"]/g, c => ({ '<': '‹', '>': '›', '"': '″' }[c])) : v); } catch {}
  if (b?.app !== BACKUP || !goodBackup(b.store)) return notify('Это не копия плана. Нужен файл .json, сохранённый кнопкой «Сохранить копию».');
  const when = new Date(b.saved).toLocaleString('ru-RU', { dateStyle: 'short', timeStyle: 'short' });
  if (store.wagons.length && !confirm(`Открыть копию от ${when}?\n\nОна заменит всё, что сейчас на сайте: вагоны, переносы, простои, штрафы и параметры.`)) return;
  $('#busy').hidden = false;
  await new Promise(r => setTimeout(r, 30));
  const old = [store, plan];
  try { store = migrate(b.store); plan = calcPlan(); }
  catch { [store, plan] = old; return notify('Копия повреждена. Данные на сайте не изменились.'); }
  finally { $('#busy').hidden = true; }
  depotSlot = gDate = year = actYear = cmpResults = null;
  $('#cmpFleet').value = '';
  openCards.clear();
  save(); replan();
  notify(`Открыта копия от ${when}: вагонов ${store.wagons.length}, переносов ${store.fixed.length}, закрытых месяцев штрафов ${store.fines?.history?.length || 0}.`);
}

const loadScript = src => new Promise((ok, fail) => {
  if ([...document.scripts].some(s => s.src === src)) return ok();
  const s = document.createElement('script');
  s.src = src; s.onload = ok; s.onerror = () => fail(new Error('не удалось загрузить ' + src));
  document.head.appendChild(s);
});

function download(data, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([data], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}
const exportCodes = () => [...new Set(['S2', 'S3', 'S4', 'S6', 'S7', 'S8', ...plan.types.map(t => t.code)])].sort((a, b) => (b[0] > a[0]) - (b[0] < a[0]) || a.localeCompare(b, 'en', { numeric: true })); // S2…S8, затем R1…R3
const exportWagons = () => fleet().map(w => ({ id: w.id, ktz: w.ktz, accepted: utc(since(w)) }));

// Лист «вагоны × дни месяца»: в день начала — вид ТО, в следующие дни длинного ТО — стрелка
function monthSheet(y, m) {
  const cols = Array.from({ length: new Date(Date.UTC(y, m + 1, 0)).getUTCDate() }, (_, i) => { const a = new Date(Date.UTC(y, m, i + 1)); return { a, b: addDays(a, 1), label: i + 1 }; });
  const shiftAt = c => { const x = Planner.slotOf(c.a, plan.start), b = x < 0 || x >= plan.slots ? plan.slots : plan.begin(x); return store.params.work && b < x + plan.perDay && b < plan.slots ? b : null; };
  const events = [];
  for (const e of plan.events) {
    events.push({ wagon: e.wagon, code: e.code, start: sd(e.slot), shift: shiftNo(e) });
    for (let x = e.slot + plan.perDay; x < e.slot + e.dur; x += plan.perDay) events.push({ wagon: e.wagon, code: '→', start: sd(x), shift: shiftNo({ begin: plan.begin(x) }) });
  }
  return {
    name: `${MONTH_NAMES[m]} ${y}`, title: `План ТО по дням, ${MONTH_NAMES[m].toLowerCase()} ${y}`, note: '→ ТО продолжается; серый — вагон ещё не поступил',
    cols, events: events.filter(e => e.start >= cols[0].a && e.start < cols[cols.length - 1].b), shifts: true, width: 4.4,
    info: [
      { label: 'День', values: cols.map(c => WEEKDAYS[(c.a.getUTCDay() + 6) % 7]) },
      { label: 'Бригада', values: cols.map(c => { const x = shiftAt(c); return x === null ? null : plan.crewOf(x) + 1; }) },
      { label: 'День бриг.', values: cols.map(c => { const x = shiftAt(c); return x === null ? null : plan.crewDay(x); }) },
    ],
  };
}
async function exportGrid(sheets, name) {
  try {
    await loadScript('https://cdn.jsdelivr.net/npm/exceljs@4.4.0/dist/exceljs.min.js');
    download(await PlanExport.buildGrid({ ExcelJS, wagons: exportWagons(), codes: exportCodes(), sheets }), name);
  } catch (err) { notify('Не удалось выгрузить план: ' + err.message); }
}
const inPlanMonth = (y, m) => new Date(Date.UTC(y, m + 1, 1)) > plan.start && new Date(Date.UTC(y, m, 1)) < sd(plan.slots);
function exportMonth() {
  if (!plan) return notify('Сначала загрузите вагоны.');
  const y = +$('#exportYearSel').value, m = +$('#exportMonthSel').value;
  if (!inPlanMonth(y, m)) return notify(`${MONTH_NAMES[m]} ${y} не входит в план.`);
  return exportGrid([monthSheet(y, m)], `ТО план ${y}-${pad(m + 1)} по дням.xlsx`);
}
// Первый лист — год по месяцам, за ним каждый месяц по дням
function exportYearMonths() {
  if (!plan) return notify('Сначала загрузите вагоны.');
  const y = +$('#exportYearSel').value, months = MONTH_NAMES.map((_, m) => m).filter(m => inPlanMonth(y, m));
  const cols = months.map(m => ({ a: new Date(Date.UTC(y, m, 1)), b: new Date(Date.UTC(y, m + 1, 1)), label: MONTH_NAMES[m] }));
  const events = plan.events.map(e => ({ wagon: e.wagon, code: e.code, start: sd(e.slot) }));
  return exportGrid([{ name: `${y} по месяцам`, title: `План ТО по месяцам, ${y}`, note: 'S2/S3 — два ТО за месяц по порядку; серый — вагон ещё не поступил', cols, events, info: [], total: true, width: 11 }, ...months.map(m => monthSheet(y, m))], `ТО план ${y} по месяцам.xlsx`);
}

// Годовой план в шаблоне «ТО план <год>»
async function exportYear() {
  if (!plan) return notify('Сначала загрузите вагоны.');
  const y = +$('#exportYearSel').value;
  try {
    await loadScript('https://cdn.jsdelivr.net/npm/exceljs@4.4.0/dist/exceljs.min.js');
    await loadScript('https://cdn.jsdelivr.net/npm/jszip@3.10.1/dist/jszip.min.js');
    const data = await PlanExport.buildYear({
      ExcelJS, JSZip, year: y, codes: exportCodes(), from: plan.start,
      wagons: exportWagons(),
      // цвет «Смена 1/2»: при нескольких сменах в сутки — смена, при одной — бригада; 0 — по времени суток
      events: plan.events.map(e => ({ wagon: e.wagon, code: e.code, start: sd(e.slot), shift: shiftNo(e) })),
      places: +store.params.places, limit: +store.params.weekLimit || +store.params.places * 7,
    });
    download(data, `ТО план ${y}.xlsx`);
  } catch (err) { notify('Не удалось выгрузить план: ' + err.message); }
}

function exportExcel() {
  if (!plan) return notify('Сначала загрузите вагоны.');
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(plan.events.map(e => ({
    'Вагон': e.wagon,
    'Тип': e.wtype,
    'Вид ТО': e.code,
    'Начало': fmtT(sd(e.slot)),
    'Окончание': fmtT(sd(e.slot + e.dur)),
    'Срок по циклу': fmtT(sd(e.due)),
    'Задержка, ч': e.delay * plan.slotHours,
    'Дней с прошлого ТО': e.back ? 'после простоя' : +(e.gap / plan.perDay).toFixed(2),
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
  <td><input name="shifts" type="number" min="1" step="1" value="${s.shifts}" required></td>
  <td><input name="ramp" type="number" min="0" value="${s.ramp || 0}" required></td>
  <td><button type="button" class="small icon" data-rm aria-label="Удалить вид">${ic('x')}</button></td></tr>`;

function fillParams(p) {
  $('#workPreset').innerHTML = '<option value="-1">Свой</option>' + WORK_PRESETS.map((x, i) => `<option value="${i}">${esc(x.name)}</option>`).join('');
  const f = $('#pform');
  for (const k of ['start', 'years', 'fleetSize', 'places', 'newWagonType', 'newWagonDate']) f[k].value = p[k];
  f.tolDays.value = p.tolDays ?? 2;
  f.pullDays.value = p.pullDays ?? 3;
  f.weekLimit.value = p.weekLimit ?? 70;
  f.batchesPerWeek.value = p.batchesPerWeek ?? 14;
  f.exchangeHours.value = (p.exchangeHours || []).join(', ');
  const w = normWork(p.work || { onDays: 1, offDays: 0, crews: 1, shifts: 1, startHour: 0, hours: 24 });
  for (const [k, n] of Object.entries(WORK_FIELDS)) f[n].value = w[k];
  f.workPreset.value = String(WORK_PRESETS.findIndex(x => sameWork(x.work, w)));
  f.minWG.value = p.minWG ?? 1;
  f.wash.value = p.wash ?? 0;
  $('#strat').innerHTML = p.strategy.map(stratRow).join('');
}

const paramsText = () => JSON.stringify([...$('#pform').querySelectorAll('input, select')].map(x => x.value));
let paramsWas = '';
const openParams = () => { fillParams(store.params); paramsWas = paramsText(); $('#params').returnValue = ''; $('#params').showModal(); };
$('#openParams').onclick = $('#backParams').onclick = openParams;
$('#openCompare').onclick = () => {
  if (paramsText() !== paramsWas && !confirm('Вы изменили параметры, но не применили их. Перейти к сравнению без этих изменений?')) return;
  $('#params').close('cancel');
  tab = 'compare'; render(); scrollTo(0, 0);
};
$('#addRow').onclick = () => $('#strat').insertAdjacentHTML('beforeend', stratRow({ code: '', name: '', intervalDays: 30, shifts: 1, ramp: 0 }));
$('#strat').onclick = e => { if (e.target.dataset.rm !== undefined && $('#strat').rows.length > 1) e.target.closest('tr').remove(); };
$('#resetParams').onclick = () => fillParams({ ...DEFAULT_PARAMS, fleetSize: store.wagons.length || DEFAULT_PARAMS.fleetSize });
$('#params').addEventListener('close', () => {
  if ($('#params').returnValue !== 'ok') { if (stale) { fresh(); replan(); } return; }
  fresh();
  const f = $('#pform');
  const strategy = [...$('#strat').rows].map(r => ({
    code: r.querySelector('[name=code]').value.trim(),
    name: r.querySelector('[name=name]').value.trim(),
    intervalDays: +r.querySelector('[name=intervalDays]').value,
    shifts: +r.querySelector('[name=shifts]').value,
    ramp: +r.querySelector('[name=ramp]').value,
  }));
  if (new Set(strategy.map(s => s.code)).size !== strategy.length) return notify('Названия видов ТО не должны повторяться. Изменения не применены.');
  if (!strategy.some(s => s.intervalDays > 0)) return notify('Хотя бы у одного вида ТО должна быть периодичность больше 0. Изменения не применены.');
  if (f.start.value === store.params.start) freezePast(); else delete store.frozen; // новое начало плана — новая история
  store.params = {
    start: f.start.value, years: +f.years.value, fleetSize: +f.fleetSize.value, places: +f.places.value, wash: +f.wash.value, tolDays: +f.tolDays.value, pullDays: +f.pullDays.value, weekLimit: +f.weekLimit.value, batchesPerWeek: +f.batchesPerWeek.value,
    exchangeHours: [...new Set(f.exchangeHours.value.split(/[ ,;]+/).filter(Boolean).map(Number).filter(h => Number.isInteger(h) && h >= 0 && h <= 23))].sort((a, b) => a - b),
    work: Object.fromEntries(Object.entries(WORK_FIELDS).map(([k, n]) => [k, +f[n].value])),
    minWG: Math.min(+f.minWG.value, +f.places.value), newWagonType: f.newWagonType.value, newWagonDate: f.newWagonDate.value, strategy,
  };
  depotSlot = null;
  save(); replan();
});

// ---------- прочие обработчики ----------
$('#file').onchange = async e => {
  const file = e.target.files[0];
  e.target.value = '';
  if (file) try { await importExcel(file); } catch (err) { notify('Не удалось прочитать файл: ' + err.message); }
};
$('#backupSave').onclick = saveBackup;
$('#backupOpen').onclick = $('#startBackup').onclick = () => $('#backupFile').click();
$('#backupFile').onchange = async e => { const f = e.target.files[0]; e.target.value = ''; if (f) await openBackup(f); };
$('#template').onclick = downloadTemplate;
$('#demo').onclick = loadDemo;
$('#export').onclick = exportYear;
$('#exportMonth').onclick = exportMonth;
$('#exportYearMonths').onclick = exportYearMonths;
$('#exportAll').onclick = exportExcel;
// разделы: боковая панель, нижнее меню телефона, адрес страницы
const drawer = on => document.body.classList.toggle('drawer', on);
document.addEventListener('click', e => {
  for (const m of document.querySelectorAll('.menu[open]')) if (!m.contains(e.target) || e.target.closest('.menu button')) m.open = false;
  const t = e.target.closest('[data-tab]')?.dataset.tab;
  if (e.target.closest('#rail button, #shade')) drawer(false);
  if (!t || !plan || edit) return;
  tab = t; render(); scrollTo(0, 0);
});
document.addEventListener('keydown', e => { if (e.key === 'Escape') { drawer(false); for (const m of document.querySelectorAll('.menu[open]')) m.open = false; } });
$('#more').onclick = () => drawer(true);
window.addEventListener('hashchange', () => {
  const t = hashTab();
  if (!t || t === tab || !plan) return;
  if (edit) { location.hash = `/${tab}`; return; } // черновик открыт — остаёмся на графике
  tab = t; render();
});
phone.addEventListener('change', () => { if (plan) render(); });
$('#toast button').onclick = () => { $('#toast').hidden = true; };
$('#pickFile').onclick = $('#startFile').onclick = () => $('#file').click();
$('#startDemo').onclick = loadDemo;
$('#ganttSearch').oninput = () => renderGantt();
$('#wagonSearch').oninput = renderWagons;
document.addEventListener('click', e => {
  const td = phone.matches && e.target.closest('[data-fold]'), key = td && td.dataset.fold;
  if (!td) return;
  const open = !openCards.delete(key);
  if (open) openCards.add(key);
  td.parentElement.classList.toggle('open', open);
  td.querySelector('.more').textContent = open ? 'Свернуть' : 'Подробнее';
});
$('#gantt').addEventListener('click', e => { if (e.target.closest('[data-counts]')) { ganttCounts = !ganttCounts; renderGantt(); } });
$('#track').onchange = e => { if (e.target.dataset.washpick !== undefined) putOnWash(+e.target.dataset.washpick, e.target.value); };
$('#track').onclick = e => { if (e.target.closest('select')) return; const p = e.target.closest('.place'); if (p) pickPlace(p); };
$('#track').onkeydown = e => { if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('.place')) { e.preventDefault(); pickPlace(e.target); } };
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
// Дату вводят по цифрам: ждём, пока закончат, иначе год «0002» запускает пересчёт и сбивает курсор
const slowDate = fn => e => {
  const el = e.target;
  clearTimeout(el.wait);
  if (el.type !== 'date') return fn(e);
  if (el.value && +el.value.slice(0, 4) < 2000) return;
  el.wait = setTimeout(() => fn({ target: el }), 700);
};
$('#depotDate').onchange = slowDate(e => { if (e.target.value) setSlot(Planner.slotOf(utc(e.target.value), plan.start) + depotSlot % plan.perDay); });
$('#depotTime').onchange = e => setSlot(depotSlot - depotSlot % plan.perDay + +e.target.value);
$('#gantt').addEventListener('pointerdown', ganttPointer);
document.addEventListener('click', e => { const b = e.target.closest?.('[data-move]'); if (b) openMove(plan.events[+b.dataset.move]); });
document.addEventListener('keydown', e => {
  if (!edit || /^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName)) return;
  const step = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
  if (step && edit.sel.size) moveSelected(step);
  else if (e.key === 'Escape') { if (edit.sel.size) { edit.sel.clear(); render(); } else stopEdit(false); }
  else if ((e.ctrlKey || e.metaKey) && e.code === 'KeyZ' && edit.undo.length) undoEdit();
  else return;
  e.preventDefault();
});
$('#editToggle').onclick = () => startEdit();
$('#editBar').onclick = e => {
  if (e.target.matches('.tools > summary')) { editMore = !e.target.parentElement.open; return; }
  const act = e.target.dataset.act;
  const day = e.target.dataset.day;
  if (day) moveSelected((utc(day) - utc(iso(sd(selected()[0].slot)))) / DAY);
  else if (act === '1' || act === '-1') moveSelected(+act);
  else if (act === 'go') {
    const v = $('#editDate').value, h = $('#editHour').value;
    if (v) moveSelected((utc(v) - utc(iso(sd(selected()[0].slot)))) / DAY, h === '' ? null : +h);
  }
  else if (act === 'clear') { edit.sel.clear(); render(); }
  else if (act === 'reset') resetMoves(false);
  else if (act === 'resetAll') resetMoves(true);
  else if (act === 'undo') undoEdit();
  else if (act === 'save') stopEdit(true);
  else if (act === 'cancel') stopEdit(false);
};
window.addEventListener('beforeunload', e => { if (edit && edit.undo.length) e.preventDefault(); });
$('#track').addEventListener('pointerdown', trackPointer);
$('#trackReset').onclick = () => { const day = iso(sd(depotSlot)); delete store.track?.[day]; delete store.guests?.[day]; save(); renderDepot(); };
$('#parkSearch').oninput = renderPark;
$('#finesMonth').onchange = e => {
  if (fines().rows.length) notify('В таблице есть строки этого месяца. Сначала закройте месяц или удалите строки.');
  else if (e.target.value && +e.target.value.slice(0, 4) < 2000) return; // год ещё вводят
  else if (e.target.value) { fines().month = e.target.value; save(); }
  renderFines();
};
$('#finesTariff').onchange = e => { fines().tariff = e.target.value; save(); updateFines(); };
$('#finesRows').onchange = e => { const k = e.target.dataset.fine?.split('|'); if (!k) return; fines().rows[+k[0]][k[1]] = e.target.value.trim(); save(); updateFines(); };
$('#finesRows').onclick = e => { const i = e.target.dataset.fineDel; if (i !== undefined) { fines().rows.splice(+i, 1); save(); renderFines(); } };
$('#finesAdd').onclick = () => {
  const id = $('#finesWagon').value.trim();
  if (!store.wagons.some(w => w.id === id)) return notify('Выберите вагон из списка, например WL 2-005.');
  if (!addFromPlan(id)) notify('Новых заходов этого вагона в этом месяце нет. Можно добавить пустую строку и заполнить вручную.');
  $('#finesWagon').value = '';
};
$('#finesAll').onclick = () => { if (!addFromPlan()) notify('Все заходы месяца уже в таблице.'); };
$('#finesEmpty').onclick = () => { fines().rows.push({ wagon: '', code: '', plan: '', fact: '' }); save(); renderFines(); };
$('#finesClose').onclick = closeMonth;
$('#finesXls').onclick = () => finesExcel(fines());
$('#finesHistory').onclick = e => {
  const d = e.target.dataset, f = fines();
  if (d.hist !== undefined) { const row = e.target.closest('tr').nextElementSibling; row.hidden = !row.hidden; }
  else if (d.histXls !== undefined) finesExcel(f.history[+d.histXls]);
  else if (d.histBack !== undefined) { // ошиблись при закрытии
    if (f.rows.length) return notify('Сначала уберите строки текущего месяца, иначе они потеряются.');
    const m = f.history.pop();
    Object.assign(f, { month: m.month, tariff: m.tariff, rows: m.rows });
    save(); renderFines();
  }
};
$('#activity').onclick = e => { if (e.target.dataset.off !== undefined) openOff(+e.target.dataset.off); };
$('#actYear').onchange = e => { actYear = +e.target.value; render(); };
$('#actSearch').oninput = renderActivity;
$('#actOnly').onchange = renderActivity;
$('#offAdd').onclick = () => $('#offRows').insertAdjacentHTML('beforeend', offRow({}));
$('#offRows').onclick = e => { if (e.target.dataset.rm !== undefined) e.target.closest('tr').remove(); };
$('#offForm').onsubmit = e => { e.preventDefault(); saveOff(); };
$('#offCancel').onclick = () => $('#offDlg').close();
window.addEventListener('resize', () => { if (plan && !edit && ['summary', 'activity'].includes(tab)) render(); });
$('#wagons').onchange = slowDate(e => { if (e.target.dataset.cell) editWagon(e.target); });
$('#wagons').addEventListener('click', e => { const id = e.target.dataset.del; if (id) removeWagons([id], `Убрать ${id} из парка? Его будущие ТО, переносы и отметки пропадут.`); });
$('#addOpen').onclick = openAdd;
$('#addExcel').onclick = () => $('#file').click();
$('#addUndo').onclick = () => removeWagons(lastAdded, `Убрать только что добавленные вагоны (${lastAdded.length})?`);
$('#addForm').oninput = e => { if (e.target.name === 'type') e.currentTarget.elements.number.value = nextNumber(e.target.value); addPreview(); };
$('#addForm').onsubmit = e => { e.preventDefault(); addWagons(); };
$('#addCancel').onclick = () => $('#addDlg').close();
// вкладку оставили открытой на ночь: утром запоминаем прошедшее и пересчитываем заранее, а не посреди переноса
document.addEventListener('click', e => {
  if (!e.target.closest('[data-growth]') || edit) return;
  tab = 'summary'; render(); $('#growthCard').scrollIntoView({ block: 'center' });
});
$('#growthAdd').onclick = () => openAdd();
document.addEventListener('visibilitychange', () => { if (!document.hidden && !edit && !document.querySelector('dialog[open]') && pastDue()) replan(); });
$('#loginTrain').innerHTML = ['WL', 'WL', 'WS', 'WS', 'WSb', 'WS', 'WG'].map(t => coachSvg(t)).join('');
replan();
