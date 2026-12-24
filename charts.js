// Графики сводки и активности: SVG без библиотек. Подсказка — по атрибуту data-tip, общая для всей страницы.
(function (root) {
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const INK = '#526178', GRID = '#dfe7ef', H = 280, L = 40, T = 14, B = 34;
  let R = 78; // место справа под подпись; на узком экране подпись ложится над линией
  const niceMax = v => { const p = 10 ** Math.floor(Math.log10(Math.max(1, v))); return [1, 1.5, 2, 3, 4, 5, 6, 8, 10].map(k => k * p).find(k => k >= v); };
  const frame = (W, max, fmt, inner, min = 0) => {
    const y = v => T + (H - T - B) * (1 - (v - min) / (max - min));
    const ticks = [0, .25, .5, .75, 1].map(k => min + k * (max - min));
    return `<svg viewBox="0 0 ${W} ${H}" width="100%" height="${H}" role="img" style="display:block;font:12px Roboto,'Segoe UI',system-ui,sans-serif">`
      + ticks.map(v => `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" stroke="${GRID}"/><text x="${L - 8}" y="${y(v) + 4}" text-anchor="end" fill="${INK}">${fmt(v)}</text>`).join('')
      + inner(y) + '</svg>';
  };
  const xLabels = (labels, x, W) => { // подписи не чаще, чем помещаются
    const step = labels.includes('') ? 1 : Math.max(1, Math.ceil(labels.length / Math.floor((W - L - R) / 62))); // пустые подписи — уже прорежено
    const named = labels.map((l, i) => l ? i : -1).filter(i => i >= 0), skip = labels.includes('') ? Math.ceil(named.length * 34 / (W - L - R)) : 1; // на телефоне — месяцы через один
    return labels.map((l, i) => i % step || !l || named.indexOf(i) % skip ? '' : `<text x="${x(i)}" y="${H - 12}" text-anchor="middle" fill="${INK}">${esc(l)}</text>`).join('');
  };
  const limitLine = (W, y, v, text) => `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" stroke="${INK}" stroke-width="1.5" stroke-dasharray="6 4"/><text ${W < 480 ? `x="${W - R}" y="${y(v) - 6}" text-anchor="end"` : `x="${W - R + 6}" y="${y(v) + 4}"`} fill="#111b2e">${esc(text)}</text>`;

  // Столбцы с накоплением. bars: [{ label, tip, values: [] }], series: [{ name, color }], limit: { value, text }
  function stacked(bars, series, { width: W, limit = null }) {
    R = W < 480 ? 10 : 78;
    const max = niceMax(Math.max(limit ? limit.value * 1.08 : 0, ...bars.map(b => b.values.reduce((a, v) => a + v, 0))));
    const band = (W - L - R) / bars.length, w = Math.min(24, band * .72), x = i => L + band * (i + .5);
    return frame(W, max, v => Math.round(v), y => {
      const cols = bars.map((b, i) => {
        let sum = 0;
        const top = b.values.reduce((k, v, j) => v ? j : k, -1);
        return b.values.map((v, j) => {
          if (!v) return '';
          const y0 = y(sum), y1 = y(sum += v), gap = j === top ? 0 : Math.min(2, (y0 - y1) / 2), h = Math.max(.5, y0 - y1 - gap), r = j === top ? Math.min(4, w / 2, h) : 0, xl = x(i) - w / 2, yt = y1 + gap;
          return `<path d="M${xl},${yt + h}V${yt + r}q0,${-r} ${r},${-r}h${w - 2 * r}q${r},0 ${r},${r}V${yt + h}z" fill="${series[j].color}"/>`;
        }).join('');
      }).join('');
      return cols + (limit ? limitLine(W, y, limit.value, limit.text) : '') + xLabels(bars.map(b => b.label), x, W)
        + bars.map((b, i) => `<rect class="hit" x="${L + band * i}" y="${T}" width="${band}" height="${H - T - B}" fill="transparent" data-tip="${esc(b.tip)}"/>`).join('');
    });
  }
  // Линия; min — низ шкалы. points: [{ label, tip, value }]
  function line(points, { width: W, min = 0, max, fmt, color, end }) {
    R = W < 480 ? 10 : 78;
    const x = i => L + (W - L - R) * (points.length > 1 ? i / (points.length - 1) : .5), step = (W - L - R) / points.length;
    return frame(W, max, fmt, y => {
      const path = points.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(p.value).toFixed(1)}`).join(''), last = points.length - 1;
      return `<path d="${path}" fill="none" stroke="${color}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>`
        + `<circle cx="${x(last)}" cy="${y(points[last].value)}" r="4.5" fill="${color}" stroke="#fff" stroke-width="2"/><text ${W < 480 ? `x="${x(last)}" y="${y(points[last].value) + 20}" text-anchor="end"` : `x="${x(last) + 9}" y="${y(points[last].value) + 4}"`} fill="#111b2e">${esc(end)}</text>`
        + xLabels(points.map(p => p.label), x, W)
        + points.map((p, i) => `<rect class="hit" x="${x(i) - step / 2}" y="${T}" width="${step}" height="${H - T - B}" fill="transparent" data-tip="${esc(p.tip)}"/>`).join('');
    }, min);
  }
  const legend = series => `<div class="legend">${series.map(s => `<span><i style="background:${s.color}"></i>${esc(s.name)}</span>`).join('')}</div>`;

  const tip = document.createElement('div');
  tip.id = 'tip';
  tip.hidden = true;
  document.body.append(tip);
  const show = e => {
    const t = e.target.closest?.('[data-tip]');
    tip.hidden = !t;
    if (!t) return;
    tip.textContent = t.dataset.tip;
    const r = tip.getBoundingClientRect();
    tip.style.left = `${Math.min(e.clientX + 14, innerWidth - r.width - 8)}px`;
    tip.style.top = `${Math.min(e.clientY + 14, innerHeight - r.height - 8)}px`;
  };
  for (const t of ['pointermove', 'pointerdown']) document.addEventListener(t, show); // pointerdown — для касания
  root.Charts = { stacked, line, legend };
})(this);
