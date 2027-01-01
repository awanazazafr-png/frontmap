// Логика карты. Подписи, цвета и включатели лежат в config.js, этот файл менять обычно не нужно.

// <logic>
const C = window.CONFIG || {};
const STATUS = C.statuses || {};
const SIDE = C.sides || {};
const FILES = (C.dataFiles || []).concat((C.files || []).map(f => f.file)).filter((f, i, a) => a.indexOf(f) === i);
const ICON_RULES = C.icons || [];
const SHOW_POINTS = C.showPoints === true;
const CITY = Object.assign({lineOpacity: 0.35, fillOpacity: 0.1, lineWidth: 1}, C.cityStyle || {});
const HIDE_ZONES = new Set((C.hideZones || []).map(s => String(s).trim().toLowerCase()).filter(Boolean));
const isHiddenZone = f => HIDE_ZONES.has(String((f.properties || {}).fid).toLowerCase()) || HIDE_ZONES.has(String((f.properties || {}).name).toLowerCase());
const DEFAULT_DATE = C.defaultDate || '2026-12-09';
const R_EARTH = 6378137;
const R_KM = 6371.0088;
const rad = d => d * Math.PI / 180;

function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
}
function ringArea(ring) {
  if (!ring || ring.length < 4) return 0;
  let t = 0;
  for (let i = 0; i < ring.length - 1; i++) {
    const a = ring[i], b = ring[i + 1];
    t += rad(b[0] - a[0]) * (2 + Math.sin(rad(a[1])) + Math.sin(rad(b[1])));
  }
  return Math.abs(t * R_EARTH * R_EARTH / 2) / 1e6;
}
function polyArea(rings) {
  if (!rings || !rings.length) return 0;
  let a = ringArea(rings[0]);
  for (let i = 1; i < rings.length; i++) a -= ringArea(rings[i]);
  return Math.max(0, a);
}
function geomAreaKm2(g) {
  if (!g) return 0;
  if (g.type === 'Polygon') return polyArea(g.coordinates);
  if (g.type === 'MultiPolygon') return g.coordinates.reduce((s, p) => s + polyArea(p), 0);
  return 0;
}
// расстояние между двумя точками [lon, lat] по дуге большого круга, км
function haversineKm(a, b) {
  const dLat = rad(b[1] - a[1]), dLon = rad(b[0] - a[0]);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a[1])) * Math.cos(rad(b[1])) * Math.sin(dLon / 2) ** 2;
  return 2 * R_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}
function pathLengthKm(pts) {
  let s = 0;
  for (let i = 1; i < pts.length; i++) s += haversineKm(pts[i - 1], pts[i]);
  return s;
}
function fmtKm(v) {
  const d = v >= 100 ? 0 : v >= 10 ? 1 : 2;
  return v.toLocaleString('ru-RU', {minimumFractionDigits: d, maximumFractionDigits: d}) + ' км';
}
function snapshotDates(features) {
  return [...new Set(features.map(f => f.properties && f.properties.date).filter(Boolean))].sort();
}
function aggregate(features, date) {
  const out = {};
  for (const f of features) {
    const p = f.properties || {};
    if (p.date !== date) continue;
    const side = SIDE[p.side] ? p.side : 'none';
    const st = STATUS[p.status] ? p.status : 'claimed';
    out[side] = out[side] || {};
    out[side][st] = (out[side][st] || 0) + geomAreaKm2(f.geometry);
  }
  return out;
}
function windowStart(dateStr, days) {
  const d = new Date(dateStr + 'T00:00:00Z');
  if (isNaN(d) || !isFinite(days)) return '0000-01-01';   // битая дата снимка не должна ломать страницу
  d.setUTCDate(d.getUTCDate() - days);
  return d.toISOString().slice(0, 10);
}
function fmtDate(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s || '');
  return m ? `${m[3]}.${m[2]}.${m[1]}` : (s || '—');
}
function isValidDate(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s || '');
  if (!m) return false;
  const d = new Date(s + 'T00:00:00Z');
  return !isNaN(d) && d.toISOString().slice(0, 10) === s;
}
// индекс последнего снимка не позже выбранной даты (если раньше первого, то первый)
function indexForDate(dates, value) {
  let idx = -1;
  for (let i = 0; i < dates.length; i++) if (dates[i] <= value) idx = i;
  return Math.max(0, idx);
}
function safeLinks(text) {
  return String(text || '').split(/[\n;\s]+/).map(s => s.trim()).filter(s => /^https?:\/\//i.test(s));
}
function pickDate(hash, dates) {
  const h = (hash || '').replace(/^#/, '');
  const i = dates.indexOf(h);
  return i >= 0 ? i : Math.max(0, dates.length - 1);
}
function bboxOf(features) {
  let b = [Infinity, Infinity, -Infinity, -Infinity];
  const walk = c => {
    if (typeof c[0] === 'number') {
      b = [Math.min(b[0], c[0]), Math.min(b[1], c[1]), Math.max(b[2], c[0]), Math.max(b[3], c[1])];
    } else c.forEach(walk);
  };
  features.forEach(f => f.geometry && walk(f.geometry.coordinates));
  return b[0] === Infinity ? null : b;
}
function fmtKm2(v) { return Math.round(v).toLocaleString('ru-RU') + ' км²'; }

// ---- города: жёлтые контуры в данных
function hexToHsl(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || '').trim());
  if (!m) return null;
  const n = parseInt(m[1], 16);
  const r = (n >> 16 & 255) / 255, g = (n >> 8 & 255) / 255, b = (n & 255) / 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn, l = (mx + mn) / 2;
  const s = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1));
  let h = 0;
  if (d !== 0) {
    if (mx === r) h = ((g - b) / d) % 6; else if (mx === g) h = (b - r) / d + 2; else h = (r - g) / d + 4;
    h *= 60; if (h < 0) h += 360;
  }
  return {h, s, l};
}
function isCityColor(hex) {
  const c = hexToHsl(hex);
  const k = C.cities || {};
  if (!c) return false;
  return c.h >= (k.hueMin != null ? k.hueMin : 40) && c.h <= (k.hueMax != null ? k.hueMax : 70) &&
    c.s >= (k.minSat != null ? k.minSat : 0.5) && c.l >= 0.3 && c.l <= 0.9;
}

// ---- значок точки по словам в названии/описании (как типы значков в Google Maps)
function pickIcon(p, text) {
  const explicit = String(p.icon || p['marker-symbol'] || '').toLowerCase().trim();
  if (explicit) {
    const r = ICON_RULES.find(x => explicit === x.id || explicit === String(x.label).toLowerCase());
    if (r) return r;
  }
  const hay = (String(p.title || '') + ' ' + text).toLowerCase() + ' ';
  return ICON_RULES.find(r => (r.words || []).some(w => hay.includes(w))) || null;
}

// Нормализация свойств из Google My Maps / KML
function cleanText(raw) {
  if (!raw) return '';
  const str = typeof raw === 'object' && raw.value ? raw.value : String(raw);
  return str.replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '').trim();
}
function extractDate(p, text) {
  if (p.date && /^\d{4}-\d{2}-\d{2}$/.test(p.date)) return p.date;
  const full = /\b(20\d{2})-(\d{2})-(\d{2})\b/.exec(text);
  if (full) return full[0];
  const dmy = /\b(\d{2})\.(\d{2})\.(20\d{2})\b/.exec(text);
  if (dmy) return `${dmy[3]}-${dmy[2]}-${dmy[1]}`;
  const dm = /\b(\d{2})\.(\d{2})\b/.exec(text);
  if (dm) return `2026-${dm[2]}-${dm[1]}`;
  return DEFAULT_DATE;
}
function inferSide(p) {
  if (p.side && SIDE[p.side]) return p.side;
  const c = String(p.fill || p.stroke || p['icon-color'] || '').toLowerCase();
  if (c.includes('a52714') || c.includes('d64541') || c.includes('ff0000') || c.includes('c62828')) return 'ru';
  if (c.includes('01579b') || c.includes('0288d1') || c.includes('2f6fd6') || c.includes('1565c0')) return 'ua';
  return 'none';
}
function inferStatus(p, text) {
  if (p.status && STATUS[p.status]) return p.status;
  const low = text.toLowerCase();
  if (low.includes('не підтверджено') || low.includes('спорно')) return 'disputed';
  if (low.includes('підтв') || low.includes('супутник') || low.includes('фото') || low.includes('відео')) return 'geolocated';
  return 'claimed';
}
function normalizeFeature(f, idx) {
  const p = Object.assign({}, f.properties || {});
  const text = cleanText(p.text || p.description || p.note);
  const title = cleanText(p.title || p.name) || ('Объект #' + (idx + 1));
  p.title = title;
  p.name = title;
  p.text = text;
  p.note = text;
  p.date = extractDate(p, text);
  p.side = inferSide(p);
  p.status = inferStatus(p, text);
  p.fid = p.fid || ('f_' + idx);
  p.eid = p.eid || ('e_' + idx);
  const isPoint = f.geometry && /Point/.test(f.geometry.type);
  p.kind = (!isPoint && isCityColor(p.fill || p.stroke)) ? 'city' : 'zone';
  if (isPoint) {
    const rule = pickIcon(p, text);
    const own = /^#[0-9a-f]{6}$/i.test(String(p['icon-color'] || '')) ? p['icon-color'] : null;
    p.iconShape = rule ? rule.glyph : 'dot';
    p.iconColor = own || (rule && rule.color) || (STATUS[p.status] || {}).color || '#5f6368';
    p.iconLabel = rule ? rule.label : '';
    p.iconKey = p.iconShape + '|' + p.iconColor;
    p.iconId = 'ic:' + p.iconKey;
  }
  return {type: 'Feature', geometry: f.geometry, properties: p};
}

// ---- координаты: «46.659, 32.725», градусы-минуты-секунды, ссылка Google Maps
function parseCoordinates(text) {
  const s = String(text || '').trim();
  if (!s) return null;
  let lat, lon;
  const url = /[@?&]q=(-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?)/.exec(s) || /@(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/.exec(s);
  if (url) { lat = +url[1]; lon = +url[2]; }
  else if (/[°º]/.test(s)) {
    const re = /(\d{1,3})\s*[°º]\s*(?:(\d{1,2}(?:[.,]\d+)?)\s*['′’]\s*)?(?:(\d{1,2}(?:[.,]\d+)?)\s*(?:["″”]|'')\s*)?([NSEWnsewСЮВЗсювз])?/g;
    const parts = [];
    let m;
    while ((m = re.exec(s)) && parts.length < 2) {
      let v = +m[1] + (m[2] ? +m[2].replace(',', '.') / 60 : 0) + (m[3] ? +m[3].replace(',', '.') / 3600 : 0);
      const h = (m[4] || '').toUpperCase();
      if (h === 'S' || h === 'W' || h === 'Ю' || h === 'З') v = -v;
      parts.push({v, h});
    }
    if (parts.length !== 2) return null;
    const isLat = h => h === 'N' || h === 'S' || h === 'С' || h === 'Ю';
    const isLon = h => h === 'E' || h === 'W' || h === 'В' || h === 'З';
    if (isLon(parts[0].h) && isLat(parts[1].h)) { lon = parts[0].v; lat = parts[1].v; }
    else { lat = parts[0].v; lon = parts[1].v; }
  } else {
    const nums = s.match(/[-+]?\d+(?:[.,]\d+)?/g);
    if (!nums || nums.length !== 2 || /[A-Za-zА-Яа-яЁё]/.test(s)) return null;
    lat = parseFloat(nums[0].replace(',', '.')); lon = parseFloat(nums[1].replace(',', '.'));
  }
  if (!isFinite(lat) || !isFinite(lon)) return null;
  if (Math.abs(lat) > 90 && Math.abs(lon) <= 90) { const t = lat; lat = lon; lon = t; }
  if (Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
  return {lat: Math.round(lat * 1e6) / 1e6, lon: Math.round(lon * 1e6) / 1e6};
}

// ---- границы областей и районов в подложке: ищем слои по условию admin_level
function evalFilter(f, props) {
  if (f === false) return false;
  if (!Array.isArray(f) || !f.length) return true;
  const op = f[0];
  const key = k => (typeof k === 'string' ? props[k] : (Array.isArray(k) && k[0] === 'get' ? props[k[1]] : undefined));
  const lit = v => (Array.isArray(v) && v[0] === 'literal' ? v[1] : v);
  switch (op) {
    case 'all': return f.slice(1).every(x => evalFilter(x, props));
    case 'any': return f.slice(1).some(x => evalFilter(x, props));
    case 'none': return !f.slice(1).some(x => evalFilter(x, props));
    case '!': return !evalFilter(f[1], props);
    case '==': case '!=': case '<': case '<=': case '>': case '>=': {
      const a = key(f[1]), b = lit(f[2]);
      if (a === undefined) return true;        // свойство нам неизвестно: считаем, что подходит
      if (op === '==') return a === b;
      if (op === '!=') return a !== b;
      if (op === '<') return a < b;
      if (op === '<=') return a <= b;
      if (op === '>') return a > b;
      return a >= b;
    }
    case 'in': case '!in': {
      const a = key(f[1]);
      if (a === undefined) return true;
      const vals = (Array.isArray(f[2]) && f.length === 3) ? lit(f[2]) : f.slice(2);
      const has = Array.isArray(vals) && vals.includes(a);
      return op === 'in' ? has : !has;
    }
    case 'match': {
      const a = key(f[1]);
      if (a === undefined) return true;
      const out = v => (v === true || v === false) ? v : evalFilter(v, props);
      for (let i = 2; i + 1 < f.length; i += 2) {
        const labels = Array.isArray(f[i]) ? f[i] : [f[i]];
        if (labels.includes(a)) return out(f[i + 1]);
      }
      return out(f[f.length - 1]);
    }
    default: return true;
  }
}
function classifyBoundary(layers) {
  const out = {oblast: [], raion: []};
  for (const l of layers || []) {
    if (l.type !== 'line') continue;
    if (l['source-layer'] !== 'boundary' && !/boundary/i.test(l.id || '')) continue;
    const lv = [];
    for (let n = 2; n <= 10; n++) if (evalFilter(l.filter, {admin_level: n})) lv.push(n);
    if (!lv.length || lv.some(n => n <= 3)) continue;     // границы государств не трогаем
    if (lv.includes(4)) out.oblast.push(l.id);
    else if (lv.some(n => n >= 5)) out.raion.push(l.id);
  }
  return out;
}
// подписи в подложке: улицы, районы и области, города и сёла, страны
const PLACE_GROUPS = {
  countries: ['continent', 'country'],
  regions: ['state', 'province', 'county', 'region', 'borough', 'suburb', 'quarter', 'neighbourhood'],
  cities: ['city', 'town', 'village', 'hamlet', 'isolated_dwelling', 'locality']
};
function classifyLabels(layers) {
  const out = {all: [], streets: [], countries: [], regions: [], cities: []};
  const everyClass = [].concat(...Object.values(PLACE_GROUPS));
  for (const l of layers || []) {
    if (l.type !== 'symbol' || !l.layout || l.layout['text-field'] == null) continue;
    out.all.push(l.id);
    if (l['source-layer'] === 'transportation_name') { out.streets.push(l.id); continue; }
    if (l['source-layer'] !== 'place') continue;
    const pass = everyClass.filter(c => evalFilter(l.filter, {class: c}));
    const groups = Object.keys(PLACE_GROUPS).filter(g => pass.some(c => PLACE_GROUPS[g].includes(c)));
    if (groups.length === 1 && pass.every(c => PLACE_GROUPS[groups[0]].includes(c))) out[groups[0]].push(l.id);
  }
  return out;
}
const fmtLL = (lat, lon) => `${Number(lat).toFixed(6)}, ${Number(lon).toFixed(6)}`;
// </logic>

// ---------------------------------------------------------------- приложение
const $ = id => document.getElementById(id);
function showError(msg) { const e = $('err'); e.hidden = false; e.textContent = (e.textContent ? e.textContent + '\n' : '') + msg; }
window.addEventListener('error', ev => showError('Ошибка: ' + ev.message));
window.addEventListener('unhandledrejection', ev => showError('Ошибка: ' + (ev.reason && ev.reason.message || ev.reason)));

const RASTER_STYLE = {
  version: 8,
  sources: {osm: {type: 'raster', tileSize: 256, tiles: ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'], attribution: '© OpenStreetMap'}},
  layers: [{id: 'osm', type: 'raster', source: 'osm'}]
};
function satStyle() {
  const S = C.satellite || {};
  const sources = {sat: {type: 'raster', tiles: [S.tiles], tileSize: 256, maxzoom: S.maxzoom || 18, attribution: S.attribution || ''}};
  const layers = [{id: 'sat', type: 'raster', source: 'sat'}];
  if (S.labels) { sources.satlabels = {type: 'raster', tiles: [S.labels], tileSize: 256, maxzoom: 13}; layers.push({id: 'satlabels', type: 'raster', source: 'satlabels'}); }
  return {version: 8, sources, layers};
}
async function styleOk(url) {
  try {
    const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 6000);
    const r = await fetch(url, {signal: ctl.signal}); clearTimeout(t);
    return r.ok;
  } catch (e) { return false; }
}
// kind: 'light' | 'dark' | 'sat'
async function pickStyle(kind) {
  if (kind === 'sat') return {style: satStyle(), kind};
  const url = kind === 'dark' ? C.styleDark : C.styleLight;
  if (await styleOk(url)) return {style: url, kind};
  if (kind === 'dark' && await styleOk(C.styleLight)) { showError('Тёмная подложка недоступна, показываю светлую.'); return {style: C.styleLight, kind: 'light'}; }
  showError('Подложка OpenFreeMap недоступна, показываю запасную карту OpenStreetMap.');
  return {style: RASTER_STYLE, kind: 'light'};
}
async function loadJson(url) {
  const r = await fetch(encodeURI(url), {cache: 'no-cache'});
  if (!r.ok) throw new Error(url + ': HTTP ' + r.status);
  return r.json();
}

// значки: цветной круг с белым рисунком (как в Google Maps)
function makeIconImage(shape, color) {
  const S = 64, cv = document.createElement('canvas');
  cv.width = S; cv.height = S;
  const g = cv.getContext('2d');
  g.beginPath(); g.arc(S / 2, S / 2, S / 2 - 3, 0, Math.PI * 2);
  g.fillStyle = color; g.fill();
  g.lineWidth = 4; g.strokeStyle = '#ffffff'; g.stroke();
  g.fillStyle = '#ffffff'; g.strokeStyle = '#ffffff';
  const u = S / 40;
  g.save(); g.translate(S / 2, S / 2);
  const poly = pts => { g.beginPath(); pts.forEach(([x, y], i) => (i ? g.lineTo(x * u, y * u) : g.moveTo(x * u, y * u))); g.closePath(); g.fill(); };
  if (shape === 'plane') {
    if (typeof Path2D !== 'undefined') {
      const k = (S * 0.52) / 24;
      g.save(); g.scale(k, k); g.translate(-12, -12);
      g.fill(new Path2D('M21 16v-2l-8-5V3.5c0-.83-.67-1.5-1.5-1.5S10 2.67 10 3.5V9l-8 5v2l8-2.5V19l-2 1.5V22l3.5-1 3.5 1v-1.5L13 19v-5.5l8 2.5z'));
      g.restore();
    } else poly([[0, -13], [3, -4], [13, 3], [13, 6], [3, 2], [2, 9], [5, 11], [5, 13], [0, 12], [-5, 13], [-5, 11], [-2, 9], [-3, 2], [-13, 6], [-13, 3], [-3, -4]]);
  } else if (shape === 'burst') {
    const pts = [];
    for (let i = 0; i < 16; i++) { const r = i % 2 ? 6 : 14, a = i * Math.PI / 8 - Math.PI / 2; pts.push([r * Math.cos(a), r * Math.sin(a)]); }
    poly(pts);
  } else if (shape === 'factory') {
    poly([[-13, 11], [-13, -3], [-4, 3], [-4, -3], [5, 3], [5, -10], [9, -10], [9, 3], [13, 3], [13, 11]]);
  } else if (shape === 'anchor') {
    g.lineWidth = 3.4 * u; g.lineCap = 'round';
    g.beginPath(); g.arc(0, -9 * u, 3 * u, 0, Math.PI * 2); g.stroke();
    g.beginPath(); g.moveTo(0, -6 * u); g.lineTo(0, 11 * u); g.moveTo(-6 * u, -1 * u); g.lineTo(6 * u, -1 * u); g.stroke();
    g.beginPath(); g.arc(0, 2 * u, 10 * u, 0.15 * Math.PI, 0.85 * Math.PI); g.stroke();
  } else if (shape === 'shield') {
    g.beginPath(); g.moveTo(0, -13 * u); g.lineTo(11 * u, -9 * u); g.lineTo(11 * u, 1 * u);
    g.quadraticCurveTo(11 * u, 9 * u, 0, 13 * u); g.quadraticCurveTo(-11 * u, 9 * u, -11 * u, 1 * u); g.lineTo(-11 * u, -9 * u);
    g.closePath(); g.fill();
  } else { g.beginPath(); g.arc(0, 0, 7 * u, 0, Math.PI * 2); g.fill(); }
  g.restore();
  return g.getImageData(0, 0, S, S);
}

const THEME_KEY = 'frontmap.theme';
const THEMES = ['auto', 'light', 'dark', 'sat'];
function savedTheme() { try { return localStorage.getItem(THEME_KEY); } catch (e) { return null; } }
function saveTheme(m) { try { localStorage.setItem(THEME_KEY, m); } catch (e) {} }
const prefersDark = () => !!(window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
// вид подложки по выбору: светлая, тёмная или спутник
const kindOf = mode => (mode === 'sat' ? 'sat' : (mode === 'dark' || (mode === 'auto' && prefersDark())) ? 'dark' : 'light');

(async function main() {
  if (!window.CONFIG) { showError('Не загрузился файл config.js. Проверь, что он лежит рядом с index.html.'); return; }
  if (!window.maplibregl) { showError('Не загрузилась библиотека карты. Проверь интернет и обнови страницу.'); return; }

  // тексты из config.js
  const T = C.text || {};
  document.querySelectorAll('[data-t]').forEach(el => { if (T[el.dataset.t] != null) el.textContent = T[el.dataset.t]; });
  document.querySelectorAll('[data-ph]').forEach(el => { if (T[el.dataset.ph] != null) el.placeholder = T[el.dataset.ph]; });
  document.title = C.siteTitle || 'Карта';
  if (C.title) { $('titlePill').textContent = C.title; $('titlePill').hidden = false; }

  // тема интерфейса: спутник и тёмная подложка используют тёмный интерфейс
  let map = null, basemapKind = null;
  let themeMode = THEMES.includes(savedTheme()) ? savedTheme() : (THEMES.includes(C.theme) ? C.theme : 'auto');
  function applyThemeUi(mode) {
    themeMode = mode;
    const kind = kindOf(mode);
    if (mode === 'auto') document.documentElement.removeAttribute('data-theme');
    else document.documentElement.setAttribute('data-theme', kind === 'light' ? 'light' : 'dark');
    document.querySelectorAll('[data-theme-btn]').forEach(b => b.classList.toggle('primary', b.dataset.themeBtn === kind));
  }
  applyThemeUi(themeMode);

  // данные
  const loaded = await Promise.all(FILES.map(f =>
    loadJson(f).then(fc => fc.features || []).catch(err => { showError('Файл ' + f + ' не загружен: ' + err.message); return []; })
  ));
  const rawFeatures = loaded.flat().filter(f => f && f.geometry);
  const allFeatures = rawFeatures.map((f, i) => normalizeFeature(f, i)).filter(f => !isHiddenZone(f));

  const frontFeatures = allFeatures.filter(f => ['Polygon', 'MultiPolygon', 'LineString', 'MultiLineString'].includes(f.geometry.type));
  const eventFeatures = SHOW_POINTS ? allFeatures.filter(f => ['Point', 'MultiPoint'].includes(f.geometry.type)) : [];
  $('rowEvents').hidden = !SHOW_POINTS;
  const frontById = {}; frontFeatures.forEach(f => { frontById[f.properties.fid] = f; });
  const eventById = {}; eventFeatures.forEach(f => { eventById[f.properties.eid] = f; });
  const iconKeys = [...new Set(eventFeatures.map(f => f.properties.iconKey).filter(Boolean))];

  const dates = snapshotDates(SHOW_POINTS ? allFeatures : (frontFeatures.length ? frontFeatures : allFeatures));
  if (!dates.length) dates.push(DEFAULT_DATE);
  if (allFeatures.some(f => f.properties && f.properties.demo)) $('banner').hidden = false;

  // условные обозначения: стороны и типы значков (без пояснений про статусы)
  const usedIcons = !SHOW_POINTS ? [] : [...new Map(eventFeatures.filter(f => f.properties.iconLabel).map(f => [f.properties.iconLabel, f.properties.iconColor])).entries()];
  $('legend').innerHTML =
    Object.entries(SIDE).map(([k, v]) => `<div><span class="dot" style="background:${v.color}"></span>${esc(v.label)}</div>`).join('') +
    usedIcons.map(([label, color]) => `<div><span class="dot" style="background:${esc(color)}"></span>${esc(label)}</div>`).join('');

  // календарь: границы по реальным датам снимков
  const validDates = dates.filter(isValidDate);
  if (validDates.length) {
    [$('datePick'), $('cmpPick')].forEach(el => { el.min = validDates[0]; el.max = validDates[validDates.length - 1]; });
  }

  const picked = await pickStyle(kindOf(themeMode));
  basemapKind = picked.kind;
  function setAttrib() {
    const A = C.attribution || {};
    $('attrib').textContent = [basemapKind === 'sat' ? A.satellite : A.vector, A.search].filter(Boolean).join(' · ');
    $('attrib').hidden = C.showAttribution === false;
  }
  setAttrib();
  map = new maplibregl.Map({container: 'map', style: picked.style, center: [32, 48.5], zoom: 5, attributionControl: false});
  map.addControl(new maplibregl.NavigationControl({showCompass: false}), 'top-right');

  let cur = pickDate(location.hash, dates);
  const curDate = () => dates[cur] || DEFAULT_DATE;
  let pinCoord = null, measuring = false, measureMode = 'area', pts = [], redoPts = [], boundary = {oblast: [], raion: []}, compareDate = null;

  const isPoly = ['any', ['==', ['geometry-type'], 'Polygon'], ['==', ['geometry-type'], 'MultiPolygon']];
  const dateF = () => ['any', ['==', ['get', 'date'], curDate()], ['==', ['get', 'date'], DEFAULT_DATE]];
  const stIs = (...a) => ['any', ...a.map(s => ['==', ['get', 'status'], s])];
  const baseConds = () => [dateF(), ...(($('chkCities').checked) ? [] : [['!=', ['get', 'kind'], 'city']])];

  function applyFilters() {
    if (!map || !map.getLayer('front-fill')) return;
    map.setFilter('front-fill', ['all', isPoly, ...baseConds()]);
    map.setFilter('front-line-solid', ['all', ...baseConds(), stIs('geolocated', 'agreed')]);
    map.setFilter('front-line-dash', ['all', ...baseConds(), stIs('claimed')]);
    map.setFilter('front-line-dot', ['all', ...baseConds(), stIs('disputed')]);
    const days = C.strikesWindowDays || 100000;
    const d = curDate();
    if (map.getLayer('events')) map.setFilter('events', ['all', ['<=', ['get', 'date'], d], ['>=', ['get', 'date'], windowStart(d, days)]]);
    const vis = (id, on) => map.setLayoutProperty(id, 'visibility', on ? 'visible' : 'none');
    vis('front-fill', $('chkFill').checked);
    ['front-line-solid', 'front-line-dash', 'front-line-dot'].forEach(id => vis(id, $('chkOutline').checked));
    if (map.getLayer('events')) vis('events', $('chkEvents').checked);
    applyCompare();
  }
  // сравнение двух дат: контуры другой даты жёлтым пунктиром + разница площадей
  const polyOnly = () => frontFeatures.filter(f => f.geometry.type === 'Polygon' || f.geometry.type === 'MultiPolygon');
  function applyCompare() {
    if (!map.getLayer('cmp-line')) return;
    map.setFilter('cmp-line', ['all', ['==', ['get', 'date'], compareDate || '__none__'], ...(($('chkCities').checked) ? [] : [['!=', ['get', 'kind'], 'city']])]);
    map.setLayoutProperty('cmp-line', 'visibility', compareDate ? 'visible' : 'none');
  }
  function renderCompare() {
    if (!compareDate) { $('cmpOut').textContent = ''; return; }
    const A = aggregate(polyOnly(), compareDate), B = aggregate(polyOnly(), curDate());
    const sum = o => Object.values(o || {}).reduce((s, v) => s + v, 0);
    const rows = Object.keys(SIDE).filter(k => A[k] || B[k]).map(k => {
      const d = sum(B[k]) - sum(A[k]);
      const sign = Math.round(d) > 0 ? '+' : Math.round(d) < 0 ? '−' : '';
      return `<div class="s"><span class="dot" style="background:${SIDE[k].color}"></span><b>${esc(SIDE[k].label)}</b>: ${sign}${fmtKm2(Math.abs(d))}</div>`;
    });
    $('cmpOut').innerHTML = `<div class="muted">Изменение с ${fmtDate(compareDate)} по ${fmtDate(curDate())}. Жёлтый пунктир на карте: контуры на ${fmtDate(compareDate)}.</div>` +
      (rows.join('') || '<div class="muted">На этих датах нет полигонов для сравнения.</div>');
  }
  // дороги в тёмной теме: нейтральный серый вместо «болотного» оттенка
  function applyDarkRoads() {
    try {
      if (basemapKind !== 'dark') return;
      const R = C.darkRoads || {};
      (map.getStyle().layers || []).forEach(l => {
        if (l.type !== 'line' || l['source-layer'] !== 'transportation') return;
        const casing = /casing/i.test(l.id);
        map.setPaintProperty(l.id, 'line-color', casing ? (R.casing || '#15181c') : (R.color || '#555a62'));
        if (R.opacity != null && !casing) map.setPaintProperty(l.id, 'line-opacity', R.opacity);
      });
    } catch (e) { console.warn('dark roads:', e); }
  }
  // границы областей и районов из подложки
  function applyBasemapToggles() {
    try {
      const layers = (map.getStyle() || {}).layers || [];
      boundary = classifyBoundary(layers);
      const labels = classifyLabels(layers);
      const roads = layers.filter(l => l.type === 'line' && l['source-layer'] === 'transportation').map(l => l.id);
      const setVis = (ids, on) => ids.forEach(l => map.setLayoutProperty(l, 'visibility', on ? 'visible' : 'none'));
      const lock = (id, has) => { $(id).disabled = !has; $(id).title = has ? '' : 'Для этой подложки недоступно'; };
      [['chkOblast', 'oblast'], ['chkRaion', 'raion']].forEach(([id, key]) => { lock(id, boundary[key].length > 0); setVis(boundary[key], $(id).checked); });
      lock('chkRoads', roads.length > 0); setVis(roads, $('chkRoads').checked);
      // подписи: «Все подписи» и отдельные группы
      const satLabels = !!map.getLayer('satlabels');
      const allOn = $('chkLabelsAll').checked;
      lock('chkLabelsAll', labels.all.length > 0 || satLabels);
      setVis(labels.all, allOn);
      if (satLabels) map.setLayoutProperty('satlabels', 'visibility', allOn ? 'visible' : 'none');
      [['chkLabelsStreets', 'streets'], ['chkLabelsRegions', 'regions'], ['chkLabelsCities', 'cities'], ['chkLabelsCountries', 'countries']].forEach(([id, key]) => {
        lock(id, labels[key].length > 0);
        if (!allOn) $(id).disabled = true;              // «Все подписи» выключены: группы недоступны
        else if (!$(id).checked) setVis(labels[key], false);
      });
    } catch (e) { console.warn('basemap toggles:', e); }
  }

  function renderStats() {
    const d = curDate();
    const polyFeatures = frontFeatures.filter(f => f.geometry.type === 'Polygon' || f.geometry.type === 'MultiPolygon');
    if (!polyFeatures.length) {
      $('stats').innerHTML = `<span class="muted">Линий и контуров: ${frontFeatures.length}, точек: ${eventFeatures.length}.</span>`;
      return;
    }
    const agg = aggregate(polyFeatures, d);
    const rows = Object.entries(agg).map(([side, st]) => {
      const total = Object.values(st).reduce((a, b) => a + b, 0);
      return `<div class="s"><span class="dot" style="background:${SIDE[side].color}"></span><b>${esc(SIDE[side].label)}</b>: ${fmtKm2(total)}</div>`;
    });
    $('stats').innerHTML = (rows.join('') || '<span class="muted">На эту дату полигонов нет.</span>') +
      '<div class="muted">Площади приблизительные, по нарисованным контурам.</div>';
  }

  let toastT = null;
  function showToast(msg) {
    $('toast').textContent = msg; $('toast').hidden = false;
    clearTimeout(toastT); toastT = setTimeout(() => { $('toast').hidden = true; }, 6000);
  }
  // одновременно открыта только одна панель: settings, search или tools (null = все закрыты)
  function openPanel(name) {
    [['settings', 'settings', 'btnSettings'], ['search', 'searchPanel', 'btnSearch'], ['tools', 'toolsPanel', 'btnTools']].forEach(([k, panel, btn]) => {
      $(panel).hidden = k !== name;
      $(btn).setAttribute('aria-expanded', String(k === name));
    });
    if (name) $('info').hidden = true;
  }
  const openSettings = open => openPanel(open ? 'settings' : null);
  const openSearch = open => openPanel(open ? 'search' : null);
  const openTools = open => openPanel(open ? 'tools' : null);

  function setDate(i, fromUser, requested) {
    cur = Math.max(0, Math.min(dates.length - 1, i));
    if (isValidDate(curDate())) $('datePick').value = curDate();
    $('dateText').textContent = fmtDate(curDate());
    if (requested && requested !== curDate()) {
      showToast(`На ${fmtDate(requested)} данных нет. Показаны данные за ${fmtDate(curDate())} (ближайшая предыдущая дата).`);
    }
    if (curDate() && fromUser) history.replaceState(null, '', '#' + curDate());
    applyFilters(); renderStats(); renderCompare(); $('info').hidden = true;
  }

  function showInfo(html) {
    openSettings(false); openSearch(false);
    const i = $('info'); i.innerHTML = html + '<div class="row"><button id="infoClose">Закрыть</button></div>'; i.hidden = false;
    $('infoClose').onclick = () => { i.hidden = true; };
  }
  function srcList(text) { const l = safeLinks(text); return l.length ? '<ul>' + l.map(u => `<li><a href="${esc(u)}" target="_blank" rel="noopener noreferrer">${esc(u)}</a></li>`).join('') + '</ul>' : ''; }

  // ---- слои данных. Всё добавляется «если ещё нет», поэтому вызывать можно сколько угодно раз
  const isInstalled = () => { try { return !!map.getLayer('measure-pts'); } catch (e) { return false; } };
  function registerIcons() {
    iconKeys.forEach(k => {
      const id = 'ic:' + k;
      if (map.hasImage(id)) return;
      const [shape, color] = k.split('|');
      map.addImage(id, makeIconImage(shape, color), {pixelRatio: 3});
    });
  }
  function installLayers() {
    if (isInstalled()) return;
    const addSrc = (id, data) => { if (!map.getSource(id)) map.addSource(id, {type: 'geojson', data}); };
    const addLyr = (layer, before) => { if (!map.getLayer(layer.id)) map.addLayer(layer, before); };
    const firstSymbol = (map.getStyle().layers || []).find(l => l.type === 'symbol');
    const before = firstSymbol ? firstSymbol.id : undefined;
    addSrc('front', {type: 'FeatureCollection', features: frontFeatures});
    if (SHOW_POINTS) addSrc('events', {type: 'FeatureCollection', features: eventFeatures});
    addSrc('measure', {type: 'FeatureCollection', features: []});
    addSrc('pin', {type: 'FeatureCollection', features: pinCoord ? [{type: 'Feature', properties: {}, geometry: {type: 'Point', coordinates: [pinCoord.lon, pinCoord.lat]}}] : []});
    if (SHOW_POINTS) registerIcons();

    const sideMatch = ['match', ['get', 'side'], 'ru', (SIDE.ru || {}).color || '#d64541', 'ua', (SIDE.ua || {}).color || '#2f6fd6', (SIDE.none || {}).color || '#7f8c8d'];
    const sideColor = ['coalesce', ['get', 'stroke'], ['get', 'fill'], sideMatch];
    const fillColor = ['coalesce', ['get', 'fill'], sideMatch];
    const op = k => (STATUS[k] || {}).op;
    const isCity = ['==', ['get', 'kind'], 'city'];

    addLyr({id: 'front-fill', type: 'fill', source: 'front', paint: {
      'fill-color': fillColor,
      'fill-opacity': ['case', isCity, CITY.fillOpacity,
        ['match', ['get', 'status'], 'geolocated', op('geolocated') || 0.45, 'agreed', op('agreed') || 0.45, 'claimed', op('claimed') || 0.25, 'disputed', op('disputed') || 0.3, 0.25]]}}, before);
    const lineOp = ['case', isCity, CITY.lineOpacity, 1];
    const lineW = w => ['case', isCity, CITY.lineWidth, w];
    addLyr({id: 'front-line-solid', type: 'line', source: 'front', paint: {'line-color': sideColor, 'line-width': lineW(2.2), 'line-opacity': lineOp}}, before);
    addLyr({id: 'front-line-dash', type: 'line', source: 'front', paint: {'line-color': sideColor, 'line-width': lineW(2), 'line-opacity': lineOp, 'line-dasharray': [3, 2]}}, before);
    addLyr({id: 'front-line-dot', type: 'line', source: 'front', paint: {'line-color': sideColor, 'line-width': lineW(2), 'line-opacity': lineOp, 'line-dasharray': [1, 2]}}, before);
    addLyr({id: 'cmp-line', type: 'line', source: 'front', layout: {visibility: 'none'}, filter: ['==', ['get', 'date'], '__none__'],
      paint: {'line-color': '#ffcc00', 'line-width': 2.5, 'line-dasharray': [2, 2]}}, before);
    if (SHOW_POINTS) addLyr({id: 'events', type: 'symbol', source: 'events', layout: {
      'icon-image': ['get', 'iconId'], 'icon-size': 1, 'icon-allow-overlap': true, 'icon-ignore-placement': true}});
    addLyr({id: 'pin', type: 'circle', source: 'pin', paint: {'circle-radius': 9, 'circle-color': '#ff2d55', 'circle-stroke-width': 3, 'circle-stroke-color': '#ffffff'}});
    addLyr({id: 'measure-fill', type: 'fill', source: 'measure', filter: ['==', ['geometry-type'], 'Polygon'], paint: {'fill-color': '#f1c40f', 'fill-opacity': 0.25}});
    addLyr({id: 'measure-line', type: 'line', source: 'measure', paint: {'line-color': '#f1c40f', 'line-width': 3}});
    addLyr({id: 'measure-pts', type: 'circle', source: 'measure', filter: ['==', ['geometry-type'], 'Point'], paint: {'circle-radius': 5, 'circle-color': '#f1c40f', 'circle-stroke-width': 2, 'circle-stroke-color': '#7d6608'}});
    applyFilters();
    applyBasemapToggles();
    applyDarkRoads();
    if (measuring) drawMeasure();
  }

  // Смена подложки. MapLibre при смене стиля стирает наши слои, поэтому после смены их возвращаем:
  // по событию style.load и повторными попытками (стиль может грузиться дольше, чем кажется).
  let swapId = 0;
  function swapStyle(style) {
    const my = ++swapId;
    return new Promise(resolve => {
      let finished = false;
      const attempt = () => {
        if (finished || my !== swapId) return true;
        try { installLayers(); } catch (e) { /* стиль ещё грузится, попробуем позже */ }
        if (isInstalled()) { finished = true; resolve(true); return true; }
        return false;
      };
      map.once('style.load', attempt);
      map.setStyle(style, {diff: false});
      let n = 0;
      const t = setInterval(() => {
        n++;
        if (attempt() || n > 60) {
          clearInterval(t);
          if (!finished) { finished = true; showError('Не удалось вернуть слои после смены карты. Обнови страницу.'); resolve(false); }
        }
      }, 250);
    });
  }
  async function setBasemap(kind) {
    if (basemapKind === kind) return;
    if (kind !== 'sat') {
      const url = kind === 'dark' ? C.styleDark : C.styleLight;
      if (!(await styleOk(url))) { showError('Не удалось загрузить ' + (kind === 'dark' ? 'тёмную' : 'светлую') + ' подложку, оставляю прежнюю.'); return; }
    }
    basemapKind = kind;
    setAttrib();
    await swapStyle(kind === 'sat' ? satStyle() : (kind === 'dark' ? C.styleDark : C.styleLight));
  }
  function applyTheme(mode, persist) {
    applyThemeUi(mode);
    if (persist) saveTheme(mode);
    return setBasemap(kindOf(mode));
  }
  document.querySelectorAll('[data-theme-btn]').forEach(b => { b.onclick = () => applyTheme(b.dataset.themeBtn, true); });
  if (window.matchMedia) {
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = () => { if (themeMode === 'auto') applyTheme('auto', false); };
    if (mq.addEventListener) mq.addEventListener('change', onChange);
  }

  map.on('load', () => {
    installLayers();
    const bb = bboxOf([...frontFeatures, ...eventFeatures]);
    if (bb) map.fitBounds([[bb[0], bb[1]], [bb[2], bb[3]]], {padding: {top: 80, bottom: 60, left: 40, right: 40}, maxZoom: 7, duration: 0});
    setDate(cur, false);
  });

  // ---- клики по карте
  map.on('click', e => {
    if (measuring) { pts.push([e.lngLat.lng, e.lngLat.lat]); redoPts = []; drawMeasure(); return; }
    const panelWasOpen = !$('settings').hidden || !$('searchPanel').hidden || !$('toolsPanel').hidden;
    openSettings(false); openSearch(false);
    const coordsHtml = `<div class="muted">Координаты: ${fmtLL(e.lngLat.lat, e.lngLat.lng)}</div>`;
    const queryLayers = ['events', 'front-fill', 'front-line-solid', 'front-line-dash', 'front-line-dot']
      .filter(id => map.getLayer(id) && map.getLayoutProperty(id, 'visibility') !== 'none');
    const hits = map.queryRenderedFeatures(e.point, {layers: queryLayers});
    if (!hits.length) {
      if (panelWasOpen) { $('info').hidden = true; return; }     // первое нажатие только закрывает панель
      showInfo(`<h3>Точка на карте</h3>${coordsHtml}`); return;
    }
    const h = hits[0], p = h.properties;
    if (h.layer.id === 'events') {
      const ev = eventById[p.eid] || {properties: p}, q = ev.properties;
      const st = STATUS[q.status] || STATUS.claimed || {label: ''};
      showInfo(`<h3>${esc(q.title || 'Удар')}</h3><div>${q.iconLabel ? `<span class="badge">${esc(q.iconLabel)}</span>` : ''}<span class="badge">${esc(st.label)}</span><span class="badge">${esc(fmtDate(q.date))}</span></div>` +
        `<p style="white-space:pre-line">${esc(q.text || '')}</p>${srcList(q.sources || q.text)}${coordsHtml}`);
    } else {
      const fr = frontById[p.fid] || {properties: p}, q = fr.properties;
      const sd = SIDE[q.side] || SIDE.none || {label: ''};
      showInfo(`<h3>${esc(q.name || 'Зона')}</h3><div><span class="badge">${esc(sd.label)}</span></div>` +
        `${q.note ? '<p style="white-space:pre-line">' + esc(q.note) + '</p>' : ''}${srcList(q.sources || q.note)}${coordsHtml}` +
        (C.showIds ? `<div class="muted">ID: ${esc(q.fid)}</div>` : ''));
    }
  });
  map.on('mouseenter', 'front-fill', () => { if (!measuring) map.getCanvas().style.cursor = 'pointer'; });
  map.on('mouseleave', 'front-fill', () => { map.getCanvas().style.cursor = ''; });
  map.on('mouseenter', 'events', () => { if (!measuring) map.getCanvas().style.cursor = 'pointer'; });
  map.on('mouseleave', 'events', () => { map.getCanvas().style.cursor = ''; });

  // ---- измерения: площадь и расстояние
  function drawMeasure() {
    $('btnMeasureUndo').disabled = !pts.length;
    $('btnMeasureRedo').disabled = !redoPts.length;
    const feats = pts.map(c => ({type: 'Feature', properties: {}, geometry: {type: 'Point', coordinates: c}}));
    if (measureMode === 'area') {
      if (pts.length >= 3) feats.push({type: 'Feature', properties: {}, geometry: {type: 'Polygon', coordinates: [[...pts, pts[0]]]}});
      else if (pts.length === 2) feats.push({type: 'Feature', properties: {}, geometry: {type: 'LineString', coordinates: pts}});
    } else if (pts.length >= 2) feats.push({type: 'Feature', properties: {}, geometry: {type: 'LineString', coordinates: pts}});
    if (map.getSource('measure')) map.getSource('measure').setData({type: 'FeatureCollection', features: feats});
    if (measureMode === 'area') {
      $('measureOut').textContent = pts.length >= 3
        ? `Площадь: ${fmtKm2(ringArea([...pts, pts[0]]))} (точек: ${pts.length})`
        : `Ставь точки на карте (сейчас ${pts.length}, нужно минимум 3)`;
    } else {
      $('measureOut').textContent = pts.length >= 2
        ? `Расстояние: ${fmtKm(pathLengthKm(pts))} · последний отрезок ${fmtKm(haversineKm(pts[pts.length - 2], pts[pts.length - 1]))} (точек: ${pts.length})`
        : `Ставь точки на карте (сейчас ${pts.length}, нужно минимум 2)`;
    }
  }
  function startMeasure(mode) {
    measuring = true; measureMode = mode; pts = []; redoPts = [];
    $('measureChip').hidden = false; $('info').hidden = true; openSettings(false); openSearch(false);
    map.getCanvas().style.cursor = 'crosshair';
    drawMeasure();
  }
  function stopMeasure() {
    measuring = false; pts = []; redoPts = [];
    $('measureChip').hidden = true;
    map.getCanvas().style.cursor = '';
    if (map.getSource('measure')) map.getSource('measure').setData({type: 'FeatureCollection', features: []});
    $('measureOut').textContent = '';
  }
  $('btnMeasure').onclick = () => { if (measuring) stopMeasure(); startMeasure('area'); };
  $('btnMeasureDist').onclick = () => { if (measuring) stopMeasure(); startMeasure('dist'); };
  $('btnMeasureUndo').onclick = () => { if (pts.length) redoPts.push(pts.pop()); drawMeasure(); };
  $('btnMeasureRedo').onclick = () => { if (redoPts.length) pts.push(redoPts.pop()); drawMeasure(); };
  $('btnMeasureDone').onclick = () => { pts = []; redoPts = []; drawMeasure(); };
  $('btnMeasureStop').onclick = stopMeasure;

  // ---- поиск: координаты или название города
  function setPin(c) {
    pinCoord = c;
    if (map.getSource('pin')) map.getSource('pin').setData({type: 'FeatureCollection', features: c ? [{type: 'Feature', properties: {}, geometry: {type: 'Point', coordinates: [c.lon, c.lat]}}] : []});
  }
  function flyTo(c, bbox) {
    if (bbox) map.fitBounds([[bbox[2], bbox[0]], [bbox[3], bbox[1]]], {padding: 60, maxZoom: 13, duration: 800});
    else map.flyTo({center: [c.lon, c.lat], zoom: Math.max(map.getZoom ? map.getZoom() : 0, 11), duration: 800});
  }
  function describe(c, title) {
    const link = `https://www.google.com/maps?q=${c.lat},${c.lon}`;
    $('coordOut').innerHTML = (title ? `<b>${esc(title)}</b><br>` : '') + `Широта ${c.lat}, долгота ${c.lon}. <a href="${esc(link)}" target="_blank" rel="noopener noreferrer">Открыть в Google Maps</a><br><span class="muted">Если метка не там, поменяй числа местами.</span>`;
  }
  let lastResults = [];
  async function geocode(q) {
    const G = C.geocoder || {};
    const url = `${G.url}?format=jsonv2&limit=${G.limit || 5}&accept-language=${encodeURIComponent(G.lang || 'ru')}&q=${encodeURIComponent(q)}`;
    const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 8000);
    try {
      const r = await fetch(url, {signal: ctl.signal});
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return await r.json();
    } finally { clearTimeout(t); }
  }
  function pickResult(i) {
    const r = lastResults[i];
    if (!r) return;
    const c = {lat: Math.round(+r.lat * 1e6) / 1e6, lon: Math.round(+r.lon * 1e6) / 1e6};
    const bb = Array.isArray(r.boundingbox) ? r.boundingbox.map(Number) : null;
    setPin(c); flyTo(c, bb && bb.every(isFinite) ? bb : null);
    describe(c, r.display_name);
    $('searchResults').innerHTML = '';
  }
  async function runSearch() {
    const q = $('coordInput').value.trim();
    $('searchResults').innerHTML = '';
    if (!q) return;
    const c = parseCoordinates(q);
    if (c) { setPin(c); flyTo(c, null); describe(c, ''); return; }
    $('coordOut').textContent = 'Ищу…';
    try {
      const res = await geocode(q);
      lastResults = Array.isArray(res) ? res : [];
      if (!lastResults.length) { $('coordOut').textContent = 'Ничего не найдено. Проверь название или введи координаты.'; return; }
      if (lastResults.length === 1) { pickResult(0); return; }
      $('coordOut').textContent = 'Выбери место:';
      $('searchResults').innerHTML = lastResults.map((r, i) => `<button data-i="${i}">${esc(String(r.display_name || '').slice(0, 110))}</button>`).join('');
    } catch (e) {
      $('coordOut').textContent = 'Поиск по названию сейчас недоступен (нужен интернет). Координаты работают без него.';
    }
  }
  $('btnCoordGo').onclick = runSearch;
  $('coordInput').onkeydown = e => { if (e.key === 'Enter') runSearch(); };
  $('searchResults').onclick = e => { const i = e.target.dataset && e.target.dataset.i; if (i != null) pickResult(+i); };
  $('btnCoordClear').onclick = () => { setPin(null); $('coordOut').textContent = ''; $('searchResults').innerHTML = ''; $('coordInput').value = ''; };
  $('btnSearch').onclick = () => openSearch($('searchPanel').hidden);
  $('btnSearchClose').onclick = () => openSearch(false);

  // ---- управление
  $('datePick').onchange = e => {
    const v = e.target.value;
    if (!isValidDate(v)) return;
    setDate(indexForDate(dates, v), true, v);
  };
  $('chkFill').onchange = $('chkOutline').onchange = $('chkEvents').onchange = $('chkCities').onchange = applyFilters;
  ['chkOblast', 'chkRaion', 'chkRoads', 'chkLabelsAll', 'chkLabelsStreets', 'chkLabelsRegions', 'chkLabelsCities', 'chkLabelsCountries']
    .forEach(id => { $(id).onchange = applyBasemapToggles; });
  $('btnSettings').onclick = () => openSettings($('settings').hidden);
  $('btnSettingsClose').onclick = () => openSettings(false);
  $('btnTools').onclick = () => openTools($('toolsPanel').hidden);
  $('btnToolsClose').onclick = () => openTools(false);
  $('cmpPick').onchange = e => {
    const v = e.target.value;
    if (!isValidDate(v)) return;
    compareDate = dates[indexForDate(dates, v)];
    if (isValidDate(compareDate)) $('cmpPick').value = compareDate;
    if (v !== compareDate) showToast(`На ${fmtDate(v)} данных нет. Для сравнения взята ближайшая предыдущая дата: ${fmtDate(compareDate)}.`);
    applyCompare(); renderCompare();
  };
  $('btnCmpOff').onclick = () => { compareDate = null; $('cmpPick').value = ''; applyCompare(); renderCompare(); };
  window.addEventListener('hashchange', () => { if (map.loaded()) setDate(pickDate(location.hash, dates), false); });
})();
