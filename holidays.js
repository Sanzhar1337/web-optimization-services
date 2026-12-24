// Праздники и перенесённые выходные Казахстана — по Закону «О праздниках в Республике Казахстан» (adilet.zan.kz, Z010000267_)
// в редакции с 01.07.2026: День Конституции — 15 марта, 30 августа больше не праздник.
// Смены работают и в праздники, поэтому на расчёт плана календарь не влияет — это подписи на графике.
// Первый день Курбан айта — по мусульманскому календарю, точную дату ежегодно объявляет ДУМК, может отличаться на день.
(function (root) {
  const DAY = 864e5;
  const FIXED = [
    [1, 1, 'Новый год'], [1, 2, 'Новый год'], [3, 8, 'Женский день'], [3, 15, 'День Конституции'],
    [3, 21, 'Наурыз'], [3, 22, 'Наурыз'], [3, 23, 'Наурыз'], [5, 1, 'Единство народа'], [5, 7, 'День защитника'],
    [5, 9, 'День Победы'], [7, 6, 'День Столицы'], [10, 25, 'День Республики'], [12, 16, 'День Независимости'],
  ];
  const iso = d => d.toISOString().slice(0, 10);
  const hijri = new Intl.DateTimeFormat('en-u-ca-islamic-umalqura-nu-latn', { timeZone: 'UTC', month: 'numeric', day: 'numeric' });
  const cache = new Map();
  // Map «ГГГГ-ММ-ДД» -> { name, kind: 'holiday' | 'moved' | 'religious' }
  function ofYear(y) {
    if (cache.has(y)) return cache.get(y);
    const map = new Map(), utc = (m, d) => new Date(Date.UTC(y, m - 1, d));
    for (const [m, d, name] of FIXED) map.set(iso(utc(m, d)), { name, kind: 'holiday' });
    map.set(iso(utc(1, 7)), { name: 'Рождество', kind: 'religious' });
    for (let t = +utc(1, 1); t < +new Date(Date.UTC(y + 1, 0, 1)); t += DAY) {
      const p = Object.fromEntries(hijri.formatToParts(t).map(q => [q.type, q.value]));
      if (+p.month === 12 && +p.day === 10 && !map.has(iso(new Date(t)))) map.set(iso(new Date(t)), { name: 'Курбан айт (предв.)', kind: 'religious' });
    }
    // праздник выпал на субботу или воскресенье — выходным становится следующий рабочий день (религиозные не переносятся)
    const off = d => [0, 6].includes(d.getUTCDay()) || map.has(iso(d));
    for (const [m, d] of FIXED) {
      let t = utc(m, d);
      if (![0, 6].includes(t.getUTCDay())) continue;
      while (off(t)) t = new Date(+t + DAY);
      map.set(iso(t), { name: 'Перенос выходного', kind: 'moved' });
    }
    cache.set(y, map);
    return map;
  }
  const get = d => ofYear(d.getUTCFullYear()).get(iso(d));
  const api = { ofYear, get };
  if (typeof module !== 'undefined') module.exports = api;
  else root.Holidays = api;
})(this);
