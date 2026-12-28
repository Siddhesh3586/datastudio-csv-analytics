'use strict';
/* DataStudio core — hand-written CSV parser + statistics. Pure functions
   are exported for Node unit tests; UI boots only in a browser. */

function parseCSV(text){
  const src = String(text || '').replace(/^\uFEFF/, '');
  const firstLine = src.split(/\r?\n/, 1)[0] || '';
  const delim = (firstLine.split('\t').length > firstLine.split(',').length) ? '\t' : ',';
  const rows = []; let row = [], cell = '', quoted = false;
  for (let i = 0; i < src.length; i++){
    const ch = src[i];
    if (quoted){
      if (ch === '"'){ if (src[i+1] === '"'){ cell += '"'; i++; } else quoted = false; }
      else cell += ch;
    } else if (ch === '"'){ quoted = true; }
    else if (ch === delim){ row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r'){
      if (ch === '\r' && src[i+1] === '\n') i++;
      row.push(cell); cell = '';
      if (row.length > 1 || row[0].trim() !== '') rows.push(row);
      row = [];
    } else cell += ch;
  }
  row.push(cell);
  if (row.length > 1 || row[0].trim() !== '') rows.push(row);
  if (!rows.length) return { headers: [], records: [] };
  const headers = rows[0].map((h, i) => h.trim() || ('column_' + (i + 1)));
  const seen = {};
  headers.forEach((h, i) => { if (seen[h]) headers[i] = h + '_' + (++seen[h]); else seen[h] = 1; });
  const records = rows.slice(1).map(r => {
    const o = {}; headers.forEach((h, i) => { o[h] = (r[i] === undefined ? '' : String(r[i]).trim()); }); return o;
  });
  return { headers, records };
}

const num = v => {
  if (v === null || v === undefined) return NaN;
  const s = String(v).replace(/[₹$€£,\s%]/g, '');
  if (s === '' || s === '-') return NaN;
  const n = Number(s); return Number.isFinite(n) ? n : NaN;
};
const isDateVal = v => /^\d{4}-\d{2}-\d{2}/.test(String(v)) || /^\d{1,2}[\/-]\d{1,2}[\/-]\d{2,4}$/.test(String(v));
const dateVal = v => { const t = Date.parse(String(v)); return Number.isNaN(t) ? NaN : t; };

function columnType(values){
  const filled = values.filter(v => String(v).trim() !== '');
  if (!filled.length) return 'text';
  const numShare = filled.filter(v => !Number.isNaN(num(v))).length / filled.length;
  if (numShare >= 0.85) return 'number';
  const dateShare = filled.filter(v => isDateVal(v) && !Number.isNaN(dateVal(v))).length / filled.length;
  if (dateShare >= 0.85) return 'date';
  const uniq = new Set(filled.map(v => String(v).toLowerCase())).size;
  return uniq <= Math.max(12, filled.length * 0.4) ? 'category' : 'text';
}

function quantile(sorted, q){
  if (!sorted.length) return NaN;
  const pos = (sorted.length - 1) * q, base = Math.floor(pos), rest = pos - base;
  return sorted[base + 1] !== undefined ? sorted[base] + rest * (sorted[base + 1] - sorted[base]) : sorted[base];
}

function profileColumn(name, records){
  const values = records.map(r => r[name]);
  const type = columnType(values);
  const filled = values.filter(v => String(v).trim() !== '');
  const missing = values.length - filled.length;
  const uniq = new Set(filled.map(v => String(v).toLowerCase())).size;
  const p = { name, type, count: values.length, missing, unique: uniq };
  if (type === 'number'){
    const ns = filled.map(num).filter(n => !Number.isNaN(n)).sort((a, b) => a - b);
    const sum = ns.reduce((a, b) => a + b, 0);
    p.sum = sum; p.mean = ns.length ? sum / ns.length : NaN;
    p.median = quantile(ns, 0.5); p.min = ns[0]; p.max = ns[ns.length - 1];
    p.q1 = quantile(ns, 0.25); p.q3 = quantile(ns, 0.75);
    const iqr = p.q3 - p.q1;
    p.outliers = ns.filter(n => n < p.q1 - 1.5 * iqr || n > p.q3 + 1.5 * iqr).length;
    p.std = ns.length > 1 ? Math.sqrt(ns.reduce((a, n) => a + (n - p.mean) ** 2, 0) / (ns.length - 1)) : 0;
    p.hist = histogram(ns, 10);
  } else {
    const counts = {};
    filled.forEach(v => { counts[v] = (counts[v] || 0) + 1; });
    p.top = Object.entries(counts).sort((a, b) => b[1] - a[1]).slice(0, 5)
      .map(([value, count]) => ({ value, count }));
    if (type === 'date'){
      const ts = filled.map(dateVal).filter(t => !Number.isNaN(t)).sort((a, b) => a - b);
      p.min = ts[0]; p.max = ts[ts.length - 1];
    }
  }
  return p;
}

function histogram(ns, bins){
  if (!ns.length) return [];
  const min = ns[0], max = ns[ns.length - 1];
  if (min === max) return [{ from: min, to: max, count: ns.length }];
  const w = (max - min) / bins, out = [];
  for (let i = 0; i < bins; i++) out.push({ from: min + i * w, to: min + (i + 1) * w, count: 0 });
  ns.forEach(n => { const i = Math.min(bins - 1, Math.floor((n - min) / w)); out[i].count++; });
  return out;
}

function aggregate(records, groupCol, valueCol, agg){
  const groups = new Map();
  records.forEach(r => {
    const key = String(r[groupCol] ?? '').trim() || '(blank)';
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(r);
  });
  return [...groups.entries()].map(([key, rs]) => {
    const ns = rs.map(r => num(r[valueCol])).filter(n => !Number.isNaN(n));
    let value;
    if (agg === 'count') value = rs.length;
    else if (!ns.length) value = 0;
    else if (agg === 'avg') value = ns.reduce((a, b) => a + b, 0) / ns.length;
    else if (agg === 'max') value = Math.max(...ns);
    else value = ns.reduce((a, b) => a + b, 0);
    return { key, value, n: rs.length };
  });
}

function correlation(records, a, b){
  const pairs = records.map(r => [num(r[a]), num(r[b])]).filter(([x, y]) => !Number.isNaN(x) && !Number.isNaN(y));
  if (pairs.length < 3) return { r: NaN, n: pairs.length, slope: NaN, intercept: NaN, pairs };
  const mx = pairs.reduce((s, p) => s + p[0], 0) / pairs.length;
  const my = pairs.reduce((s, p) => s + p[1], 0) / pairs.length;
  let sxy = 0, sxx = 0, syy = 0;
  pairs.forEach(([x, y]) => { sxy += (x - mx) * (y - my); sxx += (x - mx) ** 2; syy += (y - my) ** 2; });
  const r = (sxx && syy) ? sxy / Math.sqrt(sxx * syy) : NaN;
  const slope = sxx ? sxy / sxx : NaN;
  return { r, n: pairs.length, slope, intercept: my - slope * mx, pairs };
}

function qualityScore(headers, records, profiles){
  if (!records.length || !headers.length) return 0;
  const cells = records.length * headers.length;
  const missing = profiles.reduce((s, p) => s + p.missing, 0);
  const dupRows = records.length - new Set(records.map(r => headers.map(h => r[h]).join('\u0001'))).size;
  const outliers = profiles.reduce((s, p) => s + (p.outliers || 0), 0);
  let score = 100 - (missing / cells) * 60 - (dupRows / records.length) * 25 - Math.min(15, outliers);
  return Math.max(0, Math.min(100, Math.round(score)));
}

function fmt(n){
  if (n === null || n === undefined || Number.isNaN(n)) return '—';
  const abs = Math.abs(n);
  if (abs >= 1e7) return (n / 1e7).toFixed(2).replace(/\.?0+$/, '') + ' Cr';
  if (abs >= 1e5) return (n / 1e5).toFixed(2).replace(/\.?0+$/, '') + ' L';
  if (abs >= 1000) return n.toLocaleString('en-IN', { maximumFractionDigits: 0 });
  return String(Math.round(n * 100) / 100);
}

/* ---------------- Sample editions (labelled sample data) ---------------- */
function sampleCSV(kind){
  if (kind === 'traffic'){
    const rows = [['date','visitors','signups','bounce_pct','channel']];
    const chans = ['Search','Social','Direct','Referral'];
    for (let d = 1; d <= 30; d++){
      const base = 800 + d * 42 + Math.round(180 * Math.sin(d / 4.5));
      rows.push(['2026-12-' + String(d).padStart(2,'0'), base, Math.round(base * (0.05 + (d % 5) * 0.008)),
        (38 + Math.round(9 * Math.cos(d / 3))).toFixed(0), chans[d % 4]]);
    }
    return rows.map(r => r.join(',')).join('\n');
  }
  if (kind === 'students'){
    const names = ['Aarav','Meera','Rohan','Sana','Kiran','Priya','Vikram','Anaya','Dev','Ishita','Nikhil','Tara','Arjun','Kavya','Rahul','Sneha','Manav','Riya','Kabir','Anika','Yash','Divya','Om','Shreya'];
    const rows = [['student','maths','science','english','attendance_pct','section']];
    names.forEach((n, i) => {
      const att = 62 + ((i * 37) % 38);
      const m = Math.min(100, Math.round(att * 0.72 + ((i * 53) % 34)));
      rows.push([n, m, Math.min(100, m - 6 + ((i * 29) % 18)), Math.min(100, m - 10 + ((i * 41) % 24)), att, i % 2 ? 'B' : 'A']);
    });
    return rows.map(r => r.join(',')).join('\n');
  }
  const cats = [['Atta & Rice', 420],['Snacks', 260],['Dairy', 310],['Beverages', 190],['Personal Care', 150],['Cleaning', 130]];
  const cities = ['Panvel','Pune','Mumbai','Nashik'];
  const rows = [['date','category','city','orders','revenue_inr']];
  for (let d = 1; d <= 28; d++){
    cats.forEach(([cat, base], ci) => {
      const orders = Math.round(base / 12 + 9 * Math.sin((d + ci * 3) / 3.2) + (d % 7 === 0 ? 14 : 0));
      rows.push(['2026-12-' + String(d).padStart(2,'0'), cat, cities[(d + ci) % 4], orders, orders * (95 + ci * 22)]);
    });
  }
  return rows.map(r => r.join(',')).join('\n');
}

if (typeof module !== 'undefined' && module.exports){
  module.exports = { parseCSV, num, columnType, profileColumn, histogram, aggregate, correlation, qualityScore, fmt, sampleCSV };
}

/* ---------------- Browser UI ---------------- */
if (typeof document !== 'undefined'){
  const $ = id => document.getElementById(id);
  const state = { headers: [], records: [], profiles: [], chart: 'bar', sortCol: null, sortDir: 1, name: '' };
  const INK = '#1a1a1a', CLARET = '#990f3d', TEAL = '#0d7680', OCHRE = '#b8860b';
  const PALETTE = [CLARET, TEAL, OCHRE, '#5b4a8a', '#2e7d4f', '#c25e2e', '#33658a', '#8a3324'];

  $('mastDate').textContent = new Date().toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });

  function toast(msg){
    const t = $('toast'); t.textContent = msg; t.hidden = false;
    clearTimeout(t._h); t._h = setTimeout(() => { t.hidden = true; }, 3200);
  }
  const esc = s => String(s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

  function loadData(text, name){
    const { headers, records } = parseCSV(text);
    if (!headers.length || !records.length){ toast('That file had no data rows — check the CSV and try again.'); return; }
    state.headers = headers; state.records = records; state.name = name;
    state.profiles = headers.map(h => profileColumn(h, records));
    state.sortCol = null;
    renderAll();
    toast('Analysed ' + records.length + ' rows × ' + headers.length + ' columns.');
  }

  function colsOf(type){ return state.profiles.filter(p => p.type === type).map(p => p.name); }
  function fillSelect(el, options, preferred){
    el.innerHTML = options.map(o => '<option' + (o === preferred ? ' selected' : '') + '>' + esc(o) + '</option>').join('');
    if (preferred && options.includes(preferred)) el.value = preferred;
  }

  function renderAll(){
    const { headers, records, profiles } = state;
    $('dsName').textContent = state.name;
    $('statRows').textContent = fmt(records.length);
    $('statCols').textContent = headers.length;
    const cells = records.length * headers.length;
    const missing = profiles.reduce((s, p) => s + p.missing, 0);
    $('statMissing').textContent = (cells ? (missing / cells * 100) : 0).toFixed(1) + '%';
    const q = qualityScore(headers, records, profiles);
    $('statQuality').textContent = q + '/100';
    $('qualityFill').style.width = q + '%';
    $('qualityBar').setAttribute('aria-valuenow', q);
    renderInsights(); renderProfiles(); setupControls(); drawChart(); renderPivot(); renderTable();
  }

  function buildInsights(){
    const { records, profiles } = state;
    const out = [];
    const nums = profiles.filter(p => p.type === 'number');
    const cats = profiles.filter(p => p.type === 'category');
    const dates = profiles.filter(p => p.type === 'date');
    if (cats.length && nums.length){
      const agg = aggregate(records, cats[0].name, nums[0].name, 'sum').sort((a, b) => b.value - a.value);
      const total = agg.reduce((s, g) => s + g.value, 0);
      if (agg.length && total) out.push('<b>' + esc(agg[0].key) + '</b> leads ' + esc(cats[0].name) + ' with ' +
        fmt(agg[0].value) + ' of ' + esc(nums[0].name) + ' — ' + Math.round(agg[0].value / total * 100) + '% of the total.');
    }
    if (dates.length && nums.length){
      const sorted = [...records].sort((a, b) => dateVal(a[dates[0].name]) - dateVal(b[dates[0].name]));
      const half = Math.max(1, Math.floor(sorted.length / 2));
      const avg = rs => { const ns = rs.map(r => num(r[nums[0].name])).filter(n => !Number.isNaN(n));
        return ns.length ? ns.reduce((a, b) => a + b, 0) / ns.length : NaN; };
      const first = avg(sorted.slice(0, half)), second = avg(sorted.slice(half));
      if (first && !Number.isNaN(second)){
        const pct = Math.round((second - first) / Math.abs(first) * 100);
        out.push(esc(nums[0].name) + ' is <b>' + (pct >= 0 ? 'up ' + pct + '%' : 'down ' + Math.abs(pct) + '%') +
          '</b> in the second half of the period (avg ' + fmt(first) + ' → ' + fmt(second) + ').');
      }
    }
    if (nums.length >= 2){
      let best = null;
      for (let i = 0; i < nums.length; i++) for (let j = i + 1; j < nums.length; j++){
        const c = correlation(records, nums[i].name, nums[j].name);
        if (!Number.isNaN(c.r) && (!best || Math.abs(c.r) > Math.abs(best.r))) best = { ...c, a: nums[i].name, b: nums[j].name };
      }
      if (best && Math.abs(best.r) >= 0.3) out.push('<b>' + esc(best.a) + '</b> and <b>' + esc(best.b) +
        '</b> move together (r = ' + best.r.toFixed(2) + ', ' + (Math.abs(best.r) > 0.7 ? 'strong' : 'moderate') +
        (best.r < 0 ? ', opposite directions' : '') + '). Correlation, not proof of cause.');
    }
    const outCol = profiles.find(p => p.outliers > 0);
    if (outCol) out.push('<b>' + outCol.outliers + ' outlier' + (outCol.outliers > 1 ? 's' : '') + '</b> in ' +
      esc(outCol.name) + ' sit beyond 1.5×IQR — worth a look before you trust the average (' + fmt(outCol.mean) +
      ' vs median ' + fmt(outCol.median) + ').');
    const missCol = profiles.filter(p => p.missing > 0).sort((a, b) => b.missing - a.missing)[0];
    if (missCol) out.push('<b>' + esc(missCol.name) + '</b> has ' + missCol.missing + ' missing values (' +
      Math.round(missCol.missing / records.length * 100) + '% of rows).');
    if (!out.length) out.push('Clean file: no missing cells, no strong correlations, no outliers flagged.');
    return out.slice(0, 4);
  }
  function renderInsights(){ $('insights').innerHTML = buildInsights().map(i => '<li>' + i + '</li>').join(''); }

  function renderProfiles(){
    $('profileGrid').innerHTML = state.profiles.map(p => {
      let body = '';
      if (p.type === 'number'){
        const maxC = Math.max(...p.hist.map(h => h.count), 1);
        body = '<dl>' +
          '<dt>Average</dt><dd>' + fmt(p.mean) + '</dd><dt>Median</dt><dd>' + fmt(p.median) + '</dd>' +
          '<dt>Range</dt><dd>' + fmt(p.min) + ' – ' + fmt(p.max) + '</dd>' +
          '<dt>Total</dt><dd>' + fmt(p.sum) + '</dd>' +
          '<dt>Std dev</dt><dd>' + fmt(p.std) + '</dd>' +
          '<dt>Missing</dt><dd' + (p.missing ? ' class="warn"' : '') + '>' + p.missing + '</dd>' +
          '<dt>Outliers</dt><dd' + (p.outliers ? ' class="warn"' : '') + '>' + p.outliers + '</dd></dl>' +
          '<div class="mini-bars" aria-hidden="true">' + p.hist.map((h, i) =>
            '<i class="' + (i === p.hist.length - 1 && p.outliers ? 'hot' : '') + '" style="height:' +
            Math.max(8, h.count / maxC * 100) + '%"></i>').join('') + '</div>';
      } else {
        const range = p.type === 'date' && p.min
          ? '<dl><dt>From</dt><dd>' + new Date(p.min).toLocaleDateString('en-IN') + '</dd>' +
            '<dt>To</dt><dd>' + new Date(p.max).toLocaleDateString('en-IN') + '</dd>' +
            '<dt>Missing</dt><dd' + (p.missing ? ' class="warn"' : '') + '>' + p.missing + '</dd></dl>' : '';
        body = range + '<ul class="top-list">' + (p.top || []).map(t =>
          '<li><span>' + esc(t.value) + '</span><b>' + t.count + '×</b></li>').join('') + '</ul>' +
          '<dl style="margin-top:10px"><dt>Unique values</dt><dd>' + p.unique + '</dd>' +
          (p.type !== 'date' ? '<dt>Missing</dt><dd' + (p.missing ? ' class="warn"' : '') + '>' + p.missing + '</dd>' : '') + '</dl>';
      }
      return '<article class="profile-card"><h3>' + esc(p.name) + '</h3>' +
        '<span class="type-tag type-' + p.type + '">' + p.type + '</span>' + body + '</article>';
    }).join('');
  }

  function setupControls(){
    const nums = colsOf('number'), cats = colsOf('category'), dates = colsOf('date');
    const all = state.headers;
    fillSelect($('xCol'), all, cats[0] || dates[0] || all[0]);
    fillSelect($('yCol'), nums.length ? nums : all, nums[0] || all[1] || all[0]);
    fillSelect($('pivotRow'), all, cats[0] || all[0]);
    fillSelect($('pivotCol'), all, cats[1] || dates[0] || all[1] || all[0]);
    fillSelect($('pivotVal'), nums.length ? nums : all, nums[0] || all[0]);
  }

  /* ---- Charts (hand-drawn canvas) ---- */
  function drawChart(){
    const canvas = $('chart'), dpr = Math.min(2, window.devicePixelRatio || 1);
    const W = canvas.clientWidth || canvas.parentElement.clientWidth - 36, H = 340;
    canvas.width = W * dpr; canvas.height = H * dpr; canvas.style.height = H + 'px';
    const ctx = canvas.getContext('2d'); ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, W, H);
    const pad = { l: 58, r: 16, t: 18, b: 52 };
    const iw = W - pad.l - pad.r, ih = H - pad.t - pad.b;
    const type = state.chart, x = $('xCol').value, y = $('yCol').value, agg = $('aggSel').value;
    $('aggWrap').style.visibility = (type === 'bar' || type === 'line') ? 'visible' : 'hidden';
    ctx.font = '11px ui-monospace, monospace'; ctx.fillStyle = '#5c4a3a';
    const grid = (min, max) => {
      for (let i = 0; i <= 4; i++){
        const v = min + (max - min) * i / 4, yy = pad.t + ih - ih * i / 4;
        ctx.strokeStyle = i === 0 ? INK : '#e3d2bc'; ctx.beginPath(); ctx.moveTo(pad.l, yy); ctx.lineTo(pad.l + iw, yy); ctx.stroke();
        ctx.textAlign = 'right'; ctx.fillText(fmt(v), pad.l - 8, yy + 4);
      }
    };
    const xLabel = (txt, cx) => {
      ctx.save(); ctx.translate(cx, pad.t + ih + 10); ctx.rotate(-0.5);
      ctx.textAlign = 'right'; ctx.fillText(String(txt).slice(0, 18), 0, 0); ctx.restore();
    };

    if (type === 'bar' || type === 'line'){
      let data = aggregate(state.records, x, y, agg);
      const xIsDate = state.profiles.find(p => p.name === x)?.type === 'date';
      data.sort((a, b) => xIsDate ? dateVal(a.key) - dateVal(b.key) : b.value - a.value);
      if (type === 'bar') data = data.slice(0, 14);
      const max = Math.max(...data.map(d => d.value), 0) * 1.12 || 1;
      grid(0, max);
      const step = iw / Math.max(1, data.length);
      if (type === 'bar'){
        data.forEach((d, i) => {
          const bw = Math.min(54, step * 0.68), bh = ih * d.value / max;
          ctx.fillStyle = PALETTE[i % PALETTE.length];
          ctx.fillRect(pad.l + step * i + (step - bw) / 2, pad.t + ih - bh, bw, bh);
          ctx.fillStyle = INK; ctx.textAlign = 'center';
          ctx.fillText(fmt(d.value), pad.l + step * i + step / 2, pad.t + ih - bh - 6);
          ctx.fillStyle = '#5c4a3a'; xLabel(d.key, pad.l + step * i + step / 2);
        });
      } else {
        ctx.beginPath();
        data.forEach((d, i) => {
          const cx = pad.l + (data.length === 1 ? iw / 2 : iw * i / (data.length - 1));
          const cy = pad.t + ih - ih * d.value / max;
          i ? ctx.lineTo(cx, cy) : ctx.moveTo(cx, cy);
        });
        ctx.strokeStyle = CLARET; ctx.lineWidth = 2.5; ctx.stroke();
        ctx.lineTo(pad.l + iw, pad.t + ih); ctx.lineTo(pad.l, pad.t + ih); ctx.closePath();
        ctx.fillStyle = 'rgba(153,15,61,.10)'; ctx.fill(); ctx.lineWidth = 1;
        data.forEach((d, i) => {
          const cx = pad.l + (data.length === 1 ? iw / 2 : iw * i / (data.length - 1));
          const cy = pad.t + ih - ih * d.value / max;
          ctx.beginPath(); ctx.arc(cx, cy, 3.4, 0, 7); ctx.fillStyle = TEAL; ctx.fill();
          if (i % Math.ceil(data.length / 8) === 0) xLabel(d.key, cx);
        });
      }
      $('chartCaption').textContent = 'Fig. 1 — ' + agg + ' of ' + y + ' by ' + x + (type === 'bar' && data.length === 14 ? ' (top 14)' : '');
      $('chartNote').textContent = data.length + ' groups · ' + state.records.length + ' rows · drawn in-browser';
    } else if (type === 'scatter'){
      const c = correlation(state.records, x, y);
      if (c.pairs.length < 3){ $('chartCaption').textContent = 'Scatter needs two numeric columns.'; return; }
      const xs = c.pairs.map(p => p[0]), ys = c.pairs.map(p => p[1]);
      const xMin = Math.min(...xs), xMax = Math.max(...xs), yMin = Math.min(...ys), yMax = Math.max(...ys);
      grid(yMin, yMax);
      const X = v => pad.l + iw * (v - xMin) / ((xMax - xMin) || 1);
      const Y = v => pad.t + ih - ih * (v - yMin) / ((yMax - yMin) || 1);
      ctx.strokeStyle = CLARET; ctx.setLineDash([6, 5]); ctx.beginPath();
      ctx.moveTo(X(xMin), Y(c.slope * xMin + c.intercept)); ctx.lineTo(X(xMax), Y(c.slope * xMax + c.intercept)); ctx.stroke();
      ctx.setLineDash([]);
      c.pairs.forEach(([px, py]) => {
        ctx.beginPath(); ctx.arc(X(px), Y(py), 4, 0, 7);
        ctx.fillStyle = 'rgba(13,118,128,.75)'; ctx.fill(); ctx.strokeStyle = INK; ctx.lineWidth = .6; ctx.stroke();
      });
      ctx.lineWidth = 1; ctx.fillStyle = '#5c4a3a'; ctx.textAlign = 'center';
      ctx.fillText(x + ' →', pad.l + iw / 2, H - 8);
      $('chartCaption').textContent = 'Fig. 1 — ' + y + ' against ' + x;
      $('chartNote').textContent = 'r = ' + c.r.toFixed(3) + ' · n = ' + c.n + ' · dashed line = least-squares fit';
    } else {
      const p = state.profiles.find(pr => pr.name === y);
      if (!p || p.type !== 'number'){ $('chartCaption').textContent = 'Histogram needs a numeric Y column.'; return; }
      const max = Math.max(...p.hist.map(h => h.count), 1) * 1.12;
      grid(0, max);
      const step = iw / p.hist.length;
      p.hist.forEach((h, i) => {
        const bh = ih * h.count / max;
        ctx.fillStyle = i === p.hist.length - 1 && p.outliers ? CLARET : TEAL;
        ctx.fillRect(pad.l + step * i + 2, pad.t + ih - bh, step - 4, bh);
        ctx.fillStyle = INK; ctx.textAlign = 'center';
        ctx.fillText(h.count, pad.l + step * i + step / 2, pad.t + ih - bh - 6);
        ctx.fillStyle = '#5c4a3a'; xLabel(fmt(h.from), pad.l + step * i + step / 2);
      });
      $('chartCaption').textContent = 'Fig. 1 — distribution of ' + y;
      $('chartNote').textContent = 'median ' + fmt(p.median) + ' · average ' + fmt(p.mean) + ' · ' + p.outliers + ' outliers (red tail)';
    }
  }

  function renderPivot(){
    const rowC = $('pivotRow').value, colC = $('pivotCol').value, valC = $('pivotVal').value, agg = $('pivotAgg').value;
    const rowKeys = [...new Set(state.records.map(r => String(r[rowC] ?? '').trim() || '(blank)'))].slice(0, 16);
    const colKeys = [...new Set(state.records.map(r => String(r[colC] ?? '').trim() || '(blank)'))].slice(0, 10);
    const cell = (rk, ck) => {
      const rs = state.records.filter(r =>
        (String(r[rowC] ?? '').trim() || '(blank)') === rk && (String(r[colC] ?? '').trim() || '(blank)') === ck);
      if (!rs.length) return null;
      if (agg === 'count') return rs.length;
      const ns = rs.map(r => num(r[valC])).filter(n => !Number.isNaN(n));
      if (!ns.length) return null;
      return agg === 'avg' ? ns.reduce((a, b) => a + b, 0) / ns.length : ns.reduce((a, b) => a + b, 0);
    };
    const matrix = rowKeys.map(rk => colKeys.map(ck => cell(rk, ck)));
    const flat = matrix.flat().filter(v => v !== null);
    const max = Math.max(...flat, 0), min = Math.min(...flat, 0);
    let html = '<thead><tr><th>' + esc(rowC) + ' \\ ' + esc(colC) + '</th>' +
      colKeys.map(ck => '<th class="num">' + esc(ck) + '</th>').join('') + '<th class="num total">Total</th></tr></thead><tbody>';
    rowKeys.forEach((rk, i) => {
      const total = matrix[i].reduce((s, v) => s + (v || 0), 0);
      html += '<tr><th>' + esc(rk) + '</th>' + matrix[i].map(v => {
        if (v === null) return '<td class="heat">·</td>';
        const t = max > min ? (v - min) / (max - min) : 0.5;
        return '<td class="heat" style="background:rgba(13,118,128,' + (0.06 + t * 0.34).toFixed(2) + ')">' + fmt(v) + '</td>';
      }).join('') + '<td class="heat total">' + fmt(total) + '</td></tr>';
    });
    html += '</tbody>';
    $('pivotTable').innerHTML = html;
  }

  function renderTable(){
    const q = $('rowSearch').value.trim().toLowerCase();
    let rows = state.records.filter(r => !q || state.headers.some(h => String(r[h]).toLowerCase().includes(q)));
    if (state.sortCol){
      const c = state.sortCol, isNum = state.profiles.find(p => p.name === c)?.type === 'number';
      rows = [...rows].sort((a, b) => state.sortDir * (isNum
        ? (num(a[c]) || 0) - (num(b[c]) || 0)
        : String(a[c]).localeCompare(String(b[c]))));
    }
    const shown = rows.slice(0, 100);
    $('tableNote').textContent = 'Showing ' + shown.length + ' of ' + rows.length + ' rows' +
      (q ? ' matching “' + q + '”' : '') + ' · tap a column head to sort';
    if (!shown.length){ $('dataTable').innerHTML = '<tbody><tr><td class="empty">No rows match that search.</td></tr></tbody>'; return; }
    const numCols = new Set(colsOf('number'));
    $('dataTable').innerHTML = '<thead><tr>' + state.headers.map(h =>
      '<th data-col="' + esc(h) + '"' + (numCols.has(h) ? ' class="num"' : '') + '>' + esc(h) +
      (state.sortCol === h ? (state.sortDir > 0 ? ' ↑' : ' ↓') : '') + '</th>').join('') + '</tr></thead><tbody>' +
      shown.map(r => '<tr>' + state.headers.map(h =>
        '<td' + (numCols.has(h) ? ' class="num"' : '') + '>' + esc(r[h]) + '</td>').join('') + '</tr>').join('') + '</tbody>';
    $('dataTable').querySelectorAll('th[data-col]').forEach(th => th.addEventListener('click', () => {
      const c = th.dataset.col;
      if (state.sortCol === c) state.sortDir *= -1; else { state.sortCol = c; state.sortDir = 1; }
      renderTable();
    }));
  }

  function download(name, blob){
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = name; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }

  /* ---- Events ---- */
  document.querySelectorAll('[data-sample]').forEach(btn => btn.addEventListener('click', () => {
    document.querySelectorAll('[data-sample]').forEach(b => b.classList.toggle('on', b === btn));
    const labels = { sales: 'Kirana sales', traffic: 'Website traffic', students: 'Class marks' };
    loadData(sampleCSV(btn.dataset.sample), 'Sample edition · ' + labels[btn.dataset.sample] + ' (sample data)');
  }));
  $('fileInput').addEventListener('change', e => {
    const f = e.target.files[0]; if (!f) return;
    f.text().then(t => loadData(t, 'Your file · ' + f.name + ' (parsed locally, never uploaded)'));
  });
  $('pasteToggle').addEventListener('click', () => { $('pasteBox').hidden = !$('pasteBox').hidden; });
  $('pasteLoad').addEventListener('click', () => loadData($('pasteArea').value, 'Pasted data (parsed locally)'));
  $('chartTypeSeg').querySelectorAll('button').forEach(btn => btn.addEventListener('click', () => {
    state.chart = btn.dataset.chart;
    if (state.chart === 'scatter'){
      const nums = colsOf('number');
      const xType = state.profiles.find(p => p.name === $('xCol').value)?.type;
      if (xType !== 'number' && nums.length) $('xCol').value = nums.find(n => n !== $('yCol').value) || nums[0];
      if (!nums.includes($('yCol').value) && nums.length) $('yCol').value = nums.find(n => n !== $('xCol').value) || nums[0];
    }
    $('chartTypeSeg').querySelectorAll('button').forEach(b => {
      b.classList.toggle('on', b === btn); b.setAttribute('aria-selected', b === btn);
    });
    drawChart();
  }));
  ['xCol','yCol','aggSel'].forEach(id => $(id).addEventListener('change', drawChart));
  ['pivotRow','pivotCol','pivotVal','pivotAgg'].forEach(id => $(id).addEventListener('change', renderPivot));
  $('rowSearch').addEventListener('input', renderTable);
  $('pngBtn').addEventListener('click', () => $('chart').toBlob(b => download('datastudio-chart.png', b)));
  $('exportCsv').addEventListener('click', () => {
    const q = v => /[",\n]/.test(v) ? '"' + String(v).replace(/"/g, '""') + '"' : v;
    const csv = [state.headers.join(',')].concat(
      state.records.map(r => state.headers.map(h => q(r[h])).join(','))).join('\n');
    download('datastudio-export.csv', new Blob([csv], { type: 'text/csv' }));
  });
  $('exportJson').addEventListener('click', () =>
    download('datastudio-export.json', new Blob([JSON.stringify(state.records, null, 2)], { type: 'application/json' })));
  $('copyInsights').addEventListener('click', async () => {
    const text = 'DataStudio — ' + state.name + '\n' +
      buildInsights().map(i => '• ' + i.replace(/<[^>]+>/g, '')).join('\n');
    try { await navigator.clipboard.writeText(text); toast('Story copied — paste it anywhere.'); }
    catch { toast('Copy blocked by the browser — select the text manually.'); }
  });
  let resizeT; window.addEventListener('resize', () => { clearTimeout(resizeT); resizeT = setTimeout(drawChart, 180); });

  document.querySelector('[data-sample="sales"]').classList.add('on');
  loadData(sampleCSV('sales'), 'Sample edition · Kirana sales (sample data)');
}
