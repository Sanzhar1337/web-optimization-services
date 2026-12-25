// Экспорт годового плана в шаблон «ТО план <год>»: лист «<год> г.» (вагоны × недели) и «График загрузки» с диаграммой.
// Работает и в браузере (window.PlanExport), и в Node (require) — ExcelJS и JSZip передаются снаружи.
(function (root) {
  const DAY = 864e5;
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const SHIFT_FILL = { 1: 'FFDDEBF7', 2: 'FFFCE4D6' }; // цвета смен из шаблона
  const GRAY = 'FFEFEFEF';                              // вагон ещё не поступил
  const BAR_COLORS = ['2A9D8F', '1D6FE0', 'E8590C', '8E44AD', 'C62828', '6D4C41', '7F7F7F', 'F2A600', '3B4A5E'];
  const thin = { style: 'thin', color: { indexed: 64 } };
  const BORDER = { top: thin, left: thin, bottom: thin, right: thin };
  const fill = argb => ({ type: 'pattern', pattern: 'solid', fgColor: { argb } });

  // ISO-неделя: понедельник 1-й недели года и число недель в году
  const week1Monday = y => { const d = new Date(Date.UTC(y, 0, 4)); return new Date(d - ((d.getUTCDay() + 6) % 7) * DAY); };
  const weeksInYear = y => Math.round((week1Monday(y + 1) - week1Monday(y)) / (7 * DAY));
  // «Неделя 0»: план начался в первые дни года, которые по ISO относятся к прошлому году (1–3 января 2027)
  const leadWeeks = (y, from) => from && from.getUTCFullYear() === y && from < week1Monday(y) ? 1 : 0;
  // Смена 1 — дневная (06:00–18:00), Смена 2 — ночная
  const shiftOf = d => (d.getUTCHours() >= 6 && d.getUTCHours() < 18 ? 1 : 2);
  const colName = n => { let s = ''; for (n++; n; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + (n - 1) % 26) + s; return s; };
  const xmlEsc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  // year: ISO-год; wagons: [{ id, ktz, accepted: Date }] в нужном порядке; events: [{ wagon, code, start: Date }];
  // from — начало плана (для «недели 0»); codes: виды ТО для строк-счётчиков; limit — лимит вагонов в неделю
  async function buildYear({ ExcelJS, JSZip, year, from: planStart, wagons, events, codes, limit, places }) {
    const lead = leadWeeks(year, planStart), W = weeksInYear(year) + lead, mon1 = new Date(week1Monday(year) - lead * 7 * DAY);
    const weekNo = w => w + 1 - lead, monthOf = w => w < lead ? 0 : new Date(+mon1 + (w * 7 + 3) * DAY).getUTCMonth();
    const weekIdx = d => Math.floor((d - mon1) / (7 * DAY)); // 0..W-1 в пределах года
    const C0 = 3;                                            // первая колонка недель (D), 0-based
    // строки: 3.. — счётчики по видам, затем «Всего», затем заголовок и вагоны
    const codeRow0 = 3, totalRow = codeRow0 + codes.length, headRow = totalRow + 1, row0 = headRow + 1, lastRow = row0 + wagons.length - 1;
    const sheetName = `${year} г.`, loadName = 'График загрузки';

    // ТО по вагонам и неделям
    const cells = new Map(); // `${wagon}|${week}` -> { codes: [], shift }
    for (const e of events) {
      const w = weekIdx(e.start);
      if (w < 0 || w >= W) continue;
      const k = `${e.wagon}|${w}`;
      const c = cells.get(k) || { codes: [], shift: e.shift || shiftOf(e.start) }; // смена = бригада из режима работы
      if (!c.codes.includes(e.code)) c.codes.push(e.code);
      cells.set(k, c);
    }
    const counts = codes.map(() => new Array(W).fill(0));
    for (const [k, c] of cells) {
      const w = +k.split('|').pop();
      codes.forEach((code, i) => { if (c.codes.includes(code)) counts[i][w]++; });
    }
    // партия = вагоны, зашедшие в парк в один момент
    const batchSets = Array.from({ length: W }, () => new Set());
    for (const e of events) { const w = weekIdx(e.start); if (w >= 0 && w < W) batchSets[w].add(+e.start); }
    const batches = batchSets.map(s => s.size);

    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet(sheetName, { views: [{ state: 'frozen', xSplit: 3, ySplit: headRow, zoomScale: 85 }] });
    ws.getColumn(1).width = 4.55; ws.getColumn(2).width = 9.78; ws.getColumn(3).width = 11.1;
    for (let w = 0; w < W; w++) ws.getColumn(C0 + w + 1).width = 3.89;

    const set = (r, c, value, style = {}) => { const cell = ws.getCell(r, c + 1); cell.value = value; Object.assign(cell, style); return cell; };
    const center = { alignment: { horizontal: 'center', vertical: 'middle' }, border: BORDER };

    set(1, 0, 'Смена 1', { font: { bold: true }, fill: fill(SHIFT_FILL[1]) });
    set(1, 1, 'Смена 2', { font: { bold: true }, fill: fill(SHIFT_FILL[2]) });
    set(2, 0, 'Цвет = смена; серый = вагон ещё не поступил', { font: { italic: true, size: 7 }, alignment: { vertical: 'middle' } });
    set(2, 2, 'Cycle/week', { font: { bold: true }, alignment: { vertical: 'middle' }, border: BORDER });
    // месяцы над неделями: неделя относится к месяцу своего четверга
    let from = 0;
    for (let w = 0; w <= W; w++) {
      const m = w < W ? monthOf(w) : -1;
      const prev = monthOf(from);
      if (w === W || m !== prev) {
        if (w - 1 > from) ws.mergeCells(1, C0 + from + 1, 1, C0 + w);
        set(1, C0 + from, MONTHS[prev], { font: { bold: true }, ...center });
        from = w;
      }
    }
    for (let w = 0; w < W; w++) set(2, C0 + w, weekNo(w), center);

    // счётчики по видам ТО
    codes.forEach((code, i) => {
      const r = codeRow0 + i;
      set(r, 2, code, center);
      for (let w = 0; w < W; w++) {
        const col = colName(C0 + w);
        set(r, C0 + w, { formula: `COUNTIF(${col}$${row0}:${col}$${lastRow},"*"&$C$${r}&"*")`, result: counts[i][w] }, center);
      }
    });
    set(totalRow, 2, 'Всего', { ...center, font: { bold: true } });
    for (let w = 0; w < W; w++) {
      const col = colName(C0 + w);
      set(totalRow, C0 + w, { formula: `SUM(${col}${codeRow0}:${col}${totalRow - 1})`, result: counts.reduce((m, r) => m + r[w], 0) }, { ...center, font: { bold: true } });
    }
    ['№', 'KTZH №', 'STAKAZ №'].forEach((t, c) => set(headRow, c, t, { font: { bold: true }, alignment: { vertical: 'middle' }, border: BORDER }));

    // вагоны
    wagons.forEach((wg, i) => {
      const r = row0 + i;
      set(r, 0, i + 1, center);
      set(r, 1, wg.ktz || '', center);
      set(r, 2, wg.id, center);
      for (let w = 0; w < W; w++) {
        const c = cells.get(`${wg.id}|${w}`);
        const sunday = new Date(+mon1 + (w * 7 + 6) * DAY);
        const cell = set(r, C0 + w, c ? c.codes.join('/') : null, center);
        if (c) {
          cell.fill = fill(SHIFT_FILL[c.shift]);
          if (c.codes.length > 1) cell.alignment = { ...center.alignment, shrinkToFit: true }; // два ТО за неделю: «S3/S4»
        }
        else if (wg.accepted > sunday) cell.fill = fill(GRAY);
      }
    });

    // «График загрузки»
    const ls = wb.addWorksheet(loadName);
    ls.getColumn(1).width = 18;
    ls.getCell('A1').value = `ТО по неделям, вагонов (неделя начала ТО), ${year}`;
    ls.getCell('A1').font = { bold: true, size: 12 };
    ls.getCell('A2').value = 'Лимит, вагонов/нед'; ls.getCell('A2').font = { bold: true };
    ls.getCell('B2').value = limit; ls.getCell('B2').font = { color: { argb: 'FF0000FF' } }; ls.getCell('B2').fill = fill('FFFFFF00');
    ls.getCell('C2').value = limit === places * 7 ? `из условий: не более 7 заходов по ${places} вагонов в неделю` : `из условий: не более ${limit} вагонов в неделю`; ls.getCell('C2').font = { italic: true, size: 9 };
    const heads = ['Неделя', ...codes, 'Всего', 'Лимит', 'Партий'];
    heads.forEach((h, c) => {
      const cell = ls.getCell(5, c + 1);
      cell.value = h; cell.font = { bold: true }; cell.fill = fill('FFD9D9D9');
      cell.alignment = { horizontal: 'center', vertical: 'middle' };
    });
    const range = `'${sheetName}'!$D$${codeRow0}:$${colName(C0 + W - 1)}$${codeRow0 + codes.length - 1}`;
    for (let w = 0; w < W; w++) {
      const r = 6 + w;
      ls.getCell(r, 1).value = weekNo(w);
      codes.forEach((_, i) => { ls.getCell(r, 2 + i).value = { formula: `INDEX(${range},${i + 1},$A${r}${lead ? '+1' : ''})`, result: counts[i][w] }; });
      ls.getCell(r, 2 + codes.length).value = { formula: `SUM(B${r}:${colName(codes.length)}${r})`, result: counts.reduce((m, c) => m + c[w], 0) };
      ls.getCell(r, 2 + codes.length).font = { bold: true };
      ls.getCell(r, 3 + codes.length).value = { formula: '$B$2', result: limit };
      ls.getCell(r, 4 + codes.length).value = batches[w];
    }

    // ExcelJS не умеет диаграммы — дописываем её в готовый файл
    const zip = await JSZip.loadAsync(await wb.xlsx.writeBuffer());
    await addChart(zip, { loadName, codes, counts, limit, W, lead, year });
    return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
  }

  // Клетки таблицы: `${вагон}|${колонка}` -> { codes, shift }. Колонки — отрезки времени { a, b }, ТО относится к колонке, где началось
  function gridCells(cols, events) {
    const cells = new Map();
    for (const e of events) {
      const i = cols.findIndex(c => e.start >= c.a && e.start < c.b);
      if (i < 0) continue;
      const k = `${e.wagon}|${i}`;
      if (!cells.has(k)) cells.set(k, { codes: [], shift: e.shift });
      cells.get(k).codes.push(e.code);
    }
    return cells;
  }

  // Листы «вагоны × дни» и «вагоны × месяцы». sheets: [{ name, title, note, cols: [{ a, b, label }], info: [{ label, values }], events, shifts, total, width }]
  // info — строки над таблицей (день недели, бригада); shifts — красить по сменам; total — добавить столбец «Всего»
  async function buildGrid({ ExcelJS, wagons, codes, sheets }) {
    const wb = new ExcelJS.Workbook();
    const center = { alignment: { horizontal: 'center', vertical: 'middle' }, border: BORDER }, bold = { ...center, font: { bold: true } };
    for (const s of sheets) {
      const N = s.cols.length, C0 = 3, cells = gridCells(s.cols, s.events);
      const headRow = 2 + s.info.length, codeRow0 = headRow + 1, totalRow = codeRow0 + codes.length, row0 = totalRow + 1, lastRow = row0 + wagons.length - 1;
      const ws = wb.addWorksheet(s.name, {
        views: [{ state: 'frozen', xSplit: 3, ySplit: totalRow, zoomScale: 85 }],
        pageSetup: { paperSize: 9, orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0, printTitlesRow: `1:${headRow}` },
      });
      const set = (r, c, value, style) => { const cell = ws.getCell(r, c + 1); cell.value = value; Object.assign(cell, style); return cell; };
      [4.55, 9.78, 11.1].forEach((w, c) => { ws.getColumn(c + 1).width = w; });
      for (let i = 0; i < N + (s.total ? 1 : 0); i++) ws.getColumn(C0 + i + 1).width = s.width;
      set(1, 0, s.title, { font: { bold: true, size: 12 } });
      if (s.shifts) [1, 2].forEach(n => set(1, C0 + 6 + n * 3, `Смена ${n}`, { font: { bold: true }, fill: fill(SHIFT_FILL[n]) }));
      set(1, C0 + (s.shifts ? 16 : 4), s.note, { font: { italic: true, size: 9 } });
      s.info.forEach((row, k) => { set(2 + k, 2, row.label, center); row.values.forEach((v, i) => set(2 + k, C0 + i, v, center)); });
      ['№', 'KTZH №', 'STAKAZ №'].forEach((t, c) => set(headRow, c, t, bold));
      s.cols.forEach((c, i) => set(headRow, C0 + i, c.label, bold));
      if (s.total) set(headRow, C0 + N, 'Всего', bold);

      // считаем сами ТО, а не клетки: в месяце у вагона бывает два S2
      const count = (code, i) => { let n = 0; for (const w of wagons) for (const c of cells.get(`${w.id}|${i}`)?.codes || []) if (c === code) n++; return n; };
      const sums = new Array(N).fill(0);
      codes.forEach((code, k) => {
        const r = codeRow0 + k;
        let all = 0;
        set(r, 2, code, center);
        for (let i = 0; i < N; i++) {
          const col = colName(C0 + i), rng = `${col}$${row0}:${col}$${lastRow}`, n = count(code, i);
          set(r, C0 + i, { formula: `SUMPRODUCT(LEN(${rng})-LEN(SUBSTITUTE(${rng},$C$${r},"")))/LEN($C$${r})`, result: n }, center);
          sums[i] += n; all += n;
        }
        if (s.total) set(r, C0 + N, { formula: `SUM(${colName(C0)}${r}:${colName(C0 + N - 1)}${r})`, result: all }, bold);
      });
      set(totalRow, 2, 'Всего', bold);
      for (let i = 0; i < N + (s.total ? 1 : 0); i++) {
        const col = colName(C0 + i);
        set(totalRow, C0 + i, { formula: `SUM(${col}${codeRow0}:${col}${totalRow - 1})`, result: i < N ? sums[i] : sums.reduce((a, b) => a + b, 0) }, bold);
      }

      wagons.forEach((w, n) => {
        const r = row0 + n;
        [n + 1, w.ktz || '', w.id].forEach((v, c) => set(r, c, v, center));
        let all = 0;
        s.cols.forEach((col, i) => {
          const c = cells.get(`${w.id}|${i}`), cell = set(r, C0 + i, c ? c.codes.join('/') : null, center);
          if (c) all += c.codes.length;
          if (c && s.shifts) cell.fill = fill(SHIFT_FILL[c.shift]);
          else if (!c && w.accepted >= col.b) cell.fill = fill(GRAY);
        });
        if (s.total) set(r, C0 + N, all, bold);
      });
    }
    return wb.xlsx.writeBuffer();
  }

  function chartXml({ loadName, codes, counts, limit, W, lead, year }) {
    const q = `'${loadName.replace(/'/g, "''")}'`, last = 5 + W;
    const ref = (c, r1, r2) => `${q}!$${c}$${r1}${r2 ? `:$${c}$${r2}` : ''}`;
    const cache = vals => `<c:numCache><c:formatCode>General</c:formatCode><c:ptCount val="${vals.length}"/>${vals.map((v, i) => `<c:pt idx="${i}"><c:v>${v}</c:v></c:pt>`).join('')}</c:numCache>`;
    const weeks = Array.from({ length: W }, (_, i) => i + 1 - lead);
    const cat = `<c:cat><c:numRef><c:f>${ref('A', 6, last)}</c:f>${cache(weeks)}</c:numRef></c:cat>`;
    const tx = (col, name) => `<c:tx><c:strRef><c:f>${ref(col, 5)}</c:f><c:strCache><c:ptCount val="1"/><c:pt idx="0"><c:v>${xmlEsc(name)}</c:v></c:pt></c:strCache></c:strRef></c:tx>`;
    const bars = codes.map((code, i) => {
      const col = colName(1 + i);
      return `<c:ser><c:idx val="${i}"/><c:order val="${i}"/>${tx(col, code)}`
        + `<c:spPr><a:solidFill><a:srgbClr val="${BAR_COLORS[i % BAR_COLORS.length]}"/></a:solidFill></c:spPr><c:invertIfNegative val="0"/>`
        + `${cat}<c:val><c:numRef><c:f>${ref(col, 6, last)}</c:f>${cache(counts[i])}</c:numRef></c:val></c:ser>`;
    }).join('');
    const lc = colName(2 + codes.length), n = codes.length; // после столбца «Всего»
    const line = `<c:ser><c:idx val="${n}"/><c:order val="${n}"/>${tx(lc, 'Лимит')}`
      + '<c:spPr><a:ln w="28575"><a:solidFill><a:srgbClr val="C00000"/></a:solidFill><a:prstDash val="dash"/></a:ln></c:spPr><c:marker><c:symbol val="none"/></c:marker>'
      + `${cat}<c:val><c:numRef><c:f>${ref(lc, 6, last)}</c:f>${cache(weeks.map(() => limit))}</c:numRef></c:val><c:smooth val="0"/></c:ser>`;
    const title = (t, sz = 1100) => `<c:title><c:tx><c:rich><a:bodyPr/><a:lstStyle/><a:p><a:pPr><a:defRPr sz="${sz}" b="0"/></a:pPr><a:r><a:rPr lang="ru-RU" sz="${sz}" b="0"/><a:t>${xmlEsc(t)}</a:t></a:r></a:p></c:rich></c:tx><c:overlay val="0"/></c:title>`;
    return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
      + '<c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">'
      + '<c:roundedCorners val="0"/><c:chart>' + title('ТО по неделям, вагонов', 1400) + '<c:autoTitleDeleted val="0"/><c:plotArea><c:layout/>'
      + `<c:barChart><c:barDir val="col"/><c:grouping val="stacked"/><c:varyColors val="0"/>${bars}<c:gapWidth val="50"/><c:overlap val="100"/><c:axId val="50010"/><c:axId val="50020"/></c:barChart>`
      + `<c:lineChart><c:grouping val="standard"/><c:varyColors val="0"/>${line}<c:marker val="1"/><c:axId val="50010"/><c:axId val="50020"/></c:lineChart>`
      + `<c:catAx><c:axId val="50010"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="b"/>${title(`неделя ${year}`)}<c:numFmt formatCode="General" sourceLinked="1"/><c:tickLblPos val="nextTo"/><c:crossAx val="50020"/><c:crosses val="autoZero"/><c:auto val="1"/><c:lblAlgn val="ctr"/><c:lblOffset val="100"/><c:noMultiLvlLbl val="0"/></c:catAx>`
      + `<c:valAx><c:axId val="50020"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="l"/><c:majorGridlines/>${title('вагонов в неделю')}<c:numFmt formatCode="General" sourceLinked="1"/><c:tickLblPos val="nextTo"/><c:crossAx val="50010"/><c:crosses val="autoZero"/><c:crossBetween val="between"/></c:valAx>`
      + '</c:plotArea><c:legend><c:legendPos val="b"/><c:overlay val="0"/></c:legend><c:plotVisOnly val="1"/><c:dispBlanksAs val="gap"/></c:chart></c:chartSpace>';
  }

  async function addChart(zip, opts) {
    // лист «График загрузки» — второй по порядку
    const wbXml = await zip.file('xl/workbook.xml').async('string');
    const rels = await zip.file('xl/_rels/workbook.xml.rels').async('string');
    const sheetRid = [...wbXml.matchAll(/<sheet [^>]*r:id="([^"]+)"/g)][1][1];
    const target = new RegExp(`<Relationship [^>]*Id="${sheetRid}"[^>]*Target="([^"]+)"`).exec(rels)
      || new RegExp(`<Relationship [^>]*Target="([^"]+)"[^>]*Id="${sheetRid}"`).exec(rels);
    const sheetPath = 'xl/' + target[1].replace(/^\/?xl\//, '');
    const sheetFile = sheetPath.split('/').pop();
    const relsPath = sheetPath.replace(sheetFile, `_rels/${sheetFile}.rels`);

    zip.file('xl/charts/chart1.xml', chartXml(opts));
    zip.file('xl/drawings/drawing1.xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
      + '<xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">'
      + '<xdr:twoCellAnchor><xdr:from><xdr:col>9</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>1</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:from>'
      + '<xdr:to><xdr:col>26</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>30</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:to>'
      + '<xdr:graphicFrame macro=""><xdr:nvGraphicFramePr><xdr:cNvPr id="2" name="Chart 1"/><xdr:cNvGraphicFramePr/></xdr:nvGraphicFramePr>'
      + '<xdr:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/></xdr:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart">'
      + '<c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" r:id="rId1"/>'
      + '</a:graphicData></a:graphic></xdr:graphicFrame><xdr:clientData/></xdr:twoCellAnchor></xdr:wsDr>');
    zip.file('xl/drawings/_rels/drawing1.xml.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
      + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
      + '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/chart" Target="../charts/chart1.xml"/></Relationships>');

    const drawingRel = '<Relationship Id="rIdDrawing1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/drawing" Target="../drawings/drawing1.xml"/>';
    const oldRels = zip.file(relsPath) && await zip.file(relsPath).async('string');
    zip.file(relsPath, oldRels
      ? oldRels.replace('</Relationships>', drawingRel + '</Relationships>')
      : '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' + drawingRel + '</Relationships>');

    let sheet = await zip.file(sheetPath).async('string');
    if (!/xmlns:r=/.test(sheet)) sheet = sheet.replace('<worksheet ', '<worksheet xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" ');
    // <drawing> по схеме идёт перед legacyDrawing/tableParts/extLst
    const at = sheet.search(/<(legacyDrawing|legacyDrawingHF|picture|oleObjects|controls|webPublishItems|tableParts|extLst)[\s>/]|<\/worksheet>/);
    zip.file(sheetPath, sheet.slice(0, at) + '<drawing r:id="rIdDrawing1"/>' + sheet.slice(at));

    let ct = await zip.file('[Content_Types].xml').async('string');
    ct = ct.replace('</Types>',
      '<Override PartName="/xl/charts/chart1.xml" ContentType="application/vnd.openxmlformats-officedocument.drawingml.chart+xml"/>'
      + '<Override PartName="/xl/drawings/drawing1.xml" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/></Types>');
    zip.file('[Content_Types].xml', ct);
  }

  const api = { buildYear, buildGrid, gridCells, weeksInYear, week1Monday, leadWeeks, shiftOf };
  if (typeof module !== 'undefined') module.exports = api;
  else root.PlanExport = api;
})(this);
