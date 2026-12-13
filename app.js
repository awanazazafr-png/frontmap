// Логика карты. Подписи, цвета и включатели лежат в config.js, этот файл менять обычно не нужно.

// <logic>
const C = window.CONFIG || {};
const STATUS = C.statuses || {};
const SIDE = C.sides || {};
const FILES = C.files || (C.dataFiles || []).map(f => ({file: f, label: f}));
const DEFAULT_DATE = C.defaultDate || '2026-12-09';
const R_EARTH = 6378137;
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
    if (!nums || nums.length !== 2) return null;
    lat = parseFloat(nums[0].replace(',', '.')); lon = parseFloat(nums[1].replace(',', '.'));
  }
  if (!isFinite(lat) || !isFinite(lon)) return null;
  if (Math.abs(lat) > 90 && Math.abs(lon) <= 90) { const t = lat; lat = lon; lon = t; }
  if (Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
  return {lat: Math.round(lat * 1e6) / 1e6, lon: Math.round(lon * 1e6) / 1e6};
}

// ---- границы областей и районов в подложке: ищем слои по условию admin_level
function evalFilter(f, props) {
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
async function styleOk(url) {
  try {
    const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 6000);
    const r = await fetch(url, {signal: ctl.signal}); clearTimeout(t);
    return r.ok;
  } catch (e) { return false; }
}
async function pickStyle(dark) {
  const url = dark ? C.styleDark : C.styleLight;
  if (await styleOk(url)) return {style: url, dark};
  if (dark && await styleOk(C.styleLight)) { showError('Тёмная подложка недоступна, показываю светлую.'); return {style: C.styleLight, dark: false}; }
  showError('Подложка OpenFreeMap недоступна, показываю запасную карту OpenStreetMap.');
  return {style: RASTER_STYLE, dark: false};
}
async function loadJson(url) {
  const r = await fetch(encodeURI(url), {cache: 'no-cache'});
  if (!r.ok) throw new Error(url + ': HTTP ' + r.status);
  return r.json();
}

const THEME_KEY = 'frontmap.theme';
const THEMES = ['auto', 'light', 'dark'];
function savedTheme() { try { return localStorage.getItem(THEME_KEY); } catch (e) { return null; } }
function saveTheme(m) { try { localStorage.setItem(THEME_KEY, m); } catch (e) {} }
const prefersDark = () => !!(window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
const resolveDark = mode => mode === 'dark' || (mode === 'auto' && prefersDark());

(async function main() {
  if (!window.CONFIG) { showError('Не загрузился файл config.js. Проверь, что он лежит рядом с index.html.'); return; }
  if (!window.maplibregl) { showError('Не загрузилась библиотека карты. Проверь интернет и обнови страницу.'); return; }

  // тексты и включатели из config.js
  const T = C.text || {};
  document.querySelectorAll('[data-t]').forEach(el => { if (T[el.dataset.t] != null) el.textContent = T[el.dataset.t]; });
  document.title = C.siteTitle || 'Карта';
  if (C.title) { $('titlePill').textContent = C.title; $('titlePill').hidden = false; }
  $('btnMethod').hidden = !C.showMethod;

  // тема
  let map = null, basemapDark = null;
  let themeMode = THEMES.includes(savedTheme()) ? savedTheme() : (THEMES.includes(C.theme) ? C.theme : 'auto');
  function applyThemeUi(mode) {
    themeMode = mode;
    if (mode === 'auto') document.documentElement.removeAttribute('data-theme');
    else document.documentElement.setAttribute('data-theme', mode);
    const eff = resolveDark(mode) ? 'dark' : 'light';
    document.querySelectorAll('[data-theme-btn]').forEach(b => b.classList.toggle('primary', b.dataset.themeBtn === eff));
  }
  applyThemeUi(themeMode);

  // данные
  const loaded = await Promise.all(FILES.map(f =>
    loadJson(f.file)
      .then(fc => ({file: f.file, features: (fc.features || []).map(ft => Object.assign({}, ft, {properties: Object.assign({}, ft.properties, {srcFile: f.file})}))}))
      .catch(err => { showError('Файл ' + f.file + ' не загружен: ' + err.message); return {file: f.file, features: []}; })
  ));
  const rawFeatures = loaded.flatMap(fc => fc.features).filter(f => f && f.geometry);
  const allFeatures = rawFeatures.map((f, i) => normalizeFeature(f, i));

  const frontFeatures = allFeatures.filter(f => ['Polygon', 'MultiPolygon', 'LineString', 'MultiLineString'].includes(f.geometry.type));
  const eventFeatures = allFeatures.filter(f => ['Point', 'MultiPoint'].includes(f.geometry.type));
  const frontById = {}; frontFeatures.forEach(f => { frontById[f.properties.fid] = f; });
  const eventById = {}; eventFeatures.forEach(f => { eventById[f.properties.eid] = f; });

  const dates = snapshotDates(allFeatures);
  if (!dates.length) dates.push(DEFAULT_DATE);
  if (allFeatures.some(f => f.properties && f.properties.demo)) $('banner').hidden = false;

  $('legend').innerHTML =
    Object.entries(SIDE).map(([k, v]) => `<div><span class="dot" style="background:${v.color}"></span>${esc(v.label)}</div>`).join('') +
    Object.entries(STATUS).map(([k, v]) => `<div><b>${esc(v.label)}</b>: ${esc(v.hint)}</div>`).join('') +
    `<div class="muted">${esc(T.legendNote || '')}</div>`;

  // переключатели слоёв по файлам данных
  const hiddenFiles = new Set();
  if (FILES.length > 1) {
    $('fileToggles').innerHTML = FILES.map((f, i) =>
      `<label class="chk"><input type="checkbox" data-file="${i}" checked> <span>${esc(f.label || f.file)}</span></label>`).join('');
    $('fileToggles').onchange = e => {
      const i = e.target.dataset && e.target.dataset.file;
      if (i == null) return;
      if (e.target.checked) hiddenFiles.delete(FILES[+i].file); else hiddenFiles.add(FILES[+i].file);
      applyFilters();
    };
  }

  // календарь: границы по реальным датам снимков
  const validDates = dates.filter(isValidDate);
  if (validDates.length) { $('datePick').min = validDates[0]; $('datePick').max = validDates[validDates.length - 1]; }

  const picked = await pickStyle(resolveDark(themeMode));
  basemapDark = picked.dark;
  map = new maplibregl.Map({container: 'map', style: picked.style, center: [32, 48.5], zoom: 5, attributionControl: {compact: true}});
  map.addControl(new maplibregl.NavigationControl({showCompass: false}), 'top-right');

  let cur = pickDate(location.hash, dates);
  const curDate = () => dates[cur] || DEFAULT_DATE;
  let pinCoord = null, measuring = false, pts = [], installing = false, boundary = {oblast: [], raion: []};

  const isPoly = ['any', ['==', ['geometry-type'], 'Polygon'], ['==', ['geometry-type'], 'MultiPolygon']];
  const dateF = () => ['any', ['==', ['get', 'date'], curDate()], ['==', ['get', 'date'], DEFAULT_DATE]];
  const stIs = (...a) => ['any', ...a.map(s => ['==', ['get', 'status'], s])];
  const fileConds = () => [...hiddenFiles].map(f => ['!=', ['get', 'srcFile'], f]);
  const baseConds = () => [dateF(), ...(($('chkCities').checked) ? [] : [['!=', ['get', 'kind'], 'city']]), ...fileConds()];

  function applyFilters() {
    if (!map || !map.getLayer('front-fill')) return;
    map.setFilter('front-fill', ['all', isPoly, ...baseConds()]);
    map.setFilter('front-line-solid', ['all', ...baseConds(), stIs('geolocated', 'agreed')]);
    map.setFilter('front-line-dash', ['all', ...baseConds(), stIs('claimed')]);
    map.setFilter('front-line-dot', ['all', ...baseConds(), stIs('disputed')]);
    const days = C.strikesWindowDays || 100000;
    const d = curDate();
    map.setFilter('events', ['all', ['<=', ['get', 'date'], d], ['>=', ['get', 'date'], windowStart(d, days)], ...fileConds()]);
    const vis = (id, on) => map.setLayoutProperty(id, 'visibility', on ? 'visible' : 'none');
    vis('front-fill', $('chkFill').checked);
    ['front-line-solid', 'front-line-dash', 'front-line-dot'].forEach(id => vis(id, $('chkOutline').checked));
    vis('events', $('chkEvents').checked);
  }
  // границы областей и районов из подложки
  function applyBasemapToggles() {
    try {
      boundary = classifyBoundary((map.getStyle() || {}).layers);
      [['chkOblast', 'oblast'], ['chkRaion', 'raion']].forEach(([id, key]) => {
        const has = boundary[key].length > 0;
        $(id).disabled = !has;
        $(id).title = has ? '' : 'Эта подложка не поддерживает переключение';
        boundary[key].forEach(l => map.setLayoutProperty(l, 'visibility', $(id).checked ? 'visible' : 'none'));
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
      const conf = (st.geolocated || 0) + (st.agreed || 0);
      const parts = [];
      if (conf) parts.push(`подтверждено ${fmtKm2(conf)}`);
      if (st.claimed) parts.push(`заявлено ${fmtKm2(st.claimed)}`);
      if (st.disputed) parts.push(`спорно ${fmtKm2(st.disputed)}`);
      return `<div class="s"><span class="dot" style="background:${SIDE[side].color}"></span><b>${esc(SIDE[side].label)}</b>: ${parts.join(' · ')}</div>`;
    });
    $('stats').innerHTML = (rows.join('') || '<span class="muted">На эту дату полигонов нет.</span>') +
      '<div class="muted">Площади приблизительные, по нарисованным контурам.</div>';
  }

  let toastT = null;
  function showToast(msg) {
    $('toast').textContent = msg; $('toast').hidden = false;
    clearTimeout(toastT); toastT = setTimeout(() => { $('toast').hidden = true; }, 6000);
  }
  function openSettings(open) {
    $('settings').hidden = !open;
    $('btnSettings').setAttribute('aria-expanded', String(open));
    if (open) { $('info').hidden = true; openSearch(false); }
  }
  function openSearch(open) {
    $('searchPanel').hidden = !open;
    $('btnSearch').setAttribute('aria-expanded', String(open));
    if (open) { $('info').hidden = true; $('settings').hidden = true; $('btnSettings').setAttribute('aria-expanded', 'false'); }
  }

  function setDate(i, fromUser, requested) {
    cur = Math.max(0, Math.min(dates.length - 1, i));
    if (isValidDate(curDate())) $('datePick').value = curDate();
    $('dateText').textContent = fmtDate(curDate());
    if (requested && requested !== curDate()) {
      showToast(`На ${fmtDate(requested)} данных нет. Показаны данные за ${fmtDate(curDate())} (ближайшая предыдущая дата).`);
    }
    if (curDate() && fromUser) history.replaceState(null, '', '#' + curDate());
    applyFilters(); renderStats(); $('info').hidden = true;
  }

  function showInfo(html) {
    openSettings(false); openSearch(false);
    const i = $('info'); i.innerHTML = html + '<div class="row"><button id="infoClose">Закрыть</button></div>'; i.hidden = false;
    $('infoClose').onclick = () => { i.hidden = true; };
  }
  function srcList(text) { const l = safeLinks(text); return l.length ? '<ul>' + l.map(u => `<li><a href="${esc(u)}" target="_blank" rel="noopener noreferrer">${esc(u)}</a></li>`).join('') + '</ul>' : ''; }

  // слои добавляются при первой загрузке и после смены подложки (светлая/тёмная)
  function installLayers() {
    if (installing || map.getSource('front')) return;
    installing = true;
    try {
      const firstSymbol = (map.getStyle().layers || []).find(l => l.type === 'symbol');
      const before = firstSymbol ? firstSymbol.id : undefined;
      map.addSource('front', {type: 'geojson', data: {type: 'FeatureCollection', features: frontFeatures}});
      map.addSource('events', {type: 'geojson', data: {type: 'FeatureCollection', features: eventFeatures}});
      map.addSource('measure', {type: 'geojson', data: {type: 'FeatureCollection', features: []}});
      map.addSource('pin', {type: 'geojson', data: {type: 'FeatureCollection', features: pinCoord ? [{type: 'Feature', properties: {}, geometry: {type: 'Point', coordinates: [pinCoord.lon, pinCoord.lat]}}] : []}});

      const sideMatch = ['match', ['get', 'side'], 'ru', (SIDE.ru || {}).color || '#d64541', 'ua', (SIDE.ua || {}).color || '#2f6fd6', (SIDE.none || {}).color || '#7f8c8d'];
      const sideColor = ['coalesce', ['get', 'stroke'], ['get', 'fill'], sideMatch];
      const fillColor = ['coalesce', ['get', 'fill'], sideMatch];
      const op = k => (STATUS[k] || {}).op;
      const stColor = k => (STATUS[k] || {}).color || '#7f8c8d';

      map.addLayer({id: 'front-fill', type: 'fill', source: 'front', paint: {
        'fill-color': fillColor,
        'fill-opacity': ['match', ['get', 'status'], 'geolocated', op('geolocated') || 0.45, 'agreed', op('agreed') || 0.45, 'claimed', op('claimed') || 0.25, 'disputed', op('disputed') || 0.3, 0.25]}}, before);
      map.addLayer({id: 'front-line-solid', type: 'line', source: 'front', paint: {'line-color': sideColor, 'line-width': 2.2}}, before);
      map.addLayer({id: 'front-line-dash', type: 'line', source: 'front', paint: {'line-color': sideColor, 'line-width': 2, 'line-dasharray': [3, 2]}}, before);
      map.addLayer({id: 'front-line-dot', type: 'line', source: 'front', paint: {'line-color': sideColor, 'line-width': 2, 'line-dasharray': [1, 2]}}, before);
      map.addLayer({id: 'events', type: 'circle', source: 'events', paint: {
        'circle-radius': 6.5, 'circle-stroke-width': 2, 'circle-stroke-color': '#ffffff',
        'circle-color': ['coalesce', ['get', 'icon-color'], ['match', ['get', 'status'], 'geolocated', stColor('geolocated'), 'agreed', stColor('agreed'), 'claimed', stColor('claimed'), 'disputed', stColor('disputed'), '#7f8c8d']]}});
      map.addLayer({id: 'pin', type: 'circle', source: 'pin', paint: {'circle-radius': 9, 'circle-color': '#ff2d55', 'circle-stroke-width': 3, 'circle-stroke-color': '#ffffff'}});
      map.addLayer({id: 'measure-fill', type: 'fill', source: 'measure', filter: ['==', ['geometry-type'], 'Polygon'], paint: {'fill-color': '#f1c40f', 'fill-opacity': 0.25}});
      map.addLayer({id: 'measure-line', type: 'line', source: 'measure', paint: {'line-color': '#b7950b', 'line-width': 2.5}});
      map.addLayer({id: 'measure-pts', type: 'circle', source: 'measure', filter: ['==', ['geometry-type'], 'Point'], paint: {'circle-radius': 5, 'circle-color': '#f1c40f', 'circle-stroke-width': 2, 'circle-stroke-color': '#7d6608'}});
    } finally { installing = false; }
    applyFilters();
    applyBasemapToggles();
    if (measuring) drawMeasure();
  }
  // после любой смены стиля слои возвращаются сами
  function ensureLayers() {
    if (!map || installing || map.getSource('front')) return;
    if (!map.isStyleLoaded()) return;
    installLayers();
  }
  map.on('styledata', ensureLayers);
  map.on('style.load', ensureLayers);

  // смена подложки при смене темы
  async function setBasemap(dark) {
    if (basemapDark === dark) return;
    const url = dark ? C.styleDark : C.styleLight;
    if (!(await styleOk(url))) { showError('Не удалось загрузить ' + (dark ? 'тёмную' : 'светлую') + ' подложку, оставляю прежнюю.'); return; }
    basemapDark = dark;
    // diff:false = полная перезагрузка стиля; иначе MapLibre молча удаляет наши слои и не сообщает об этом
    map.setStyle(url, {diff: false});
  }
  function applyTheme(mode, persist) {
    applyThemeUi(mode);
    if (persist) saveTheme(mode);
    return setBasemap(resolveDark(mode));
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
    if (measuring) { pts.push([e.lngLat.lng, e.lngLat.lat]); drawMeasure(); return; }
    openSettings(false); openSearch(false);
    const queryLayers = ['events', 'front-fill', 'front-line-solid', 'front-line-dash', 'front-line-dot']
      .filter(id => map.getLayer(id) && map.getLayoutProperty(id, 'visibility') !== 'none');
    const hits = map.queryRenderedFeatures(e.point, {layers: queryLayers});
    if (!hits.length) { $('info').hidden = true; return; }
    const h = hits[0], p = h.properties;
    if (h.layer.id === 'events') {
      const ev = eventById[p.eid] || {properties: p}, q = ev.properties;
      const st = STATUS[q.status] || STATUS.claimed || {label: ''};
      showInfo(`<h3>${esc(q.title || 'Удар')}</h3><div><span class="badge">${esc(st.label)}</span><span class="badge">${esc(fmtDate(q.date))}</span></div>` +
        `<p style="white-space:pre-line">${esc(q.text || '')}</p>${srcList(q.sources || q.text)}`);
    } else {
      const fr = frontById[p.fid] || {properties: p}, q = fr.properties;
      const st = STATUS[q.status] || STATUS.claimed || {label: ''}, sd = SIDE[q.side] || SIDE.none || {label: ''};
      const area = geomAreaKm2(fr.geometry);
      showInfo(`<h3>${esc(q.name || 'Зона')}</h3><div><span class="badge">${esc(sd.label)}</span><span class="badge">${esc(st.label)}</span></div>` +
        `${q.note ? '<p style="white-space:pre-line">' + esc(q.note) + '</p>' : ''}${srcList(q.sources || q.note)}` +
        (area > 0 ? `<div class="muted">Площадь контура: ${fmtKm2(area)}</div>` : ''));
    }
  });
  map.on('mouseenter', 'front-fill', () => { if (!measuring) map.getCanvas().style.cursor = 'pointer'; });
  map.on('mouseleave', 'front-fill', () => { map.getCanvas().style.cursor = ''; });
  map.on('mouseenter', 'events', () => { if (!measuring) map.getCanvas().style.cursor = 'pointer'; });
  map.on('mouseleave', 'events', () => { map.getCanvas().style.cursor = ''; });

  // ---- измерение площади
  function drawMeasure() {
    const feats = pts.map(c => ({type: 'Feature', properties: {}, geometry: {type: 'Point', coordinates: c}}));
    if (pts.length >= 3) feats.push({type: 'Feature', properties: {}, geometry: {type: 'Polygon', coordinates: [[...pts, pts[0]]]}});
    else if (pts.length === 2) feats.push({type: 'Feature', properties: {}, geometry: {type: 'LineString', coordinates: pts}});
    if (map.getSource('measure')) map.getSource('measure').setData({type: 'FeatureCollection', features: feats});
    $('measureOut').textContent = pts.length >= 3
      ? `Площадь: ${fmtKm2(ringArea([...pts, pts[0]]))} (точек: ${pts.length})`
      : `Ставь точки на карте (сейчас ${pts.length}, нужно минимум 3)`;
  }
  function startMeasure() {
    measuring = true; pts = [];
    $('measureChip').hidden = false; $('info').hidden = true; openSettings(false); openSearch(false);
    map.getCanvas().style.cursor = 'crosshair';
    drawMeasure();
  }
  function stopMeasure() {
    measuring = false; pts = [];
    $('measureChip').hidden = true;
    map.getCanvas().style.cursor = '';
    if (map.getSource('measure')) map.getSource('measure').setData({type: 'FeatureCollection', features: []});
    $('measureOut').textContent = '';
  }
  $('btnMeasure').onclick = () => { if (measuring) stopMeasure(); else startMeasure(); };
  $('btnMeasureDone').onclick = () => { pts = []; drawMeasure(); };
  $('btnMeasureStop').onclick = stopMeasure;

  // ---- поиск по координатам
  function setPin(c) {
    pinCoord = c;
    if (map.getSource('pin')) map.getSource('pin').setData({type: 'FeatureCollection', features: c ? [{type: 'Feature', properties: {}, geometry: {type: 'Point', coordinates: [c.lon, c.lat]}}] : []});
  }
  function goCoords() {
    const c = parseCoordinates($('coordInput').value);
    if (!c) { $('coordOut').textContent = 'Не получилось понять координаты. Пример: 46.65939, 32.72533'; return; }
    setPin(c);
    map.flyTo({center: [c.lon, c.lat], zoom: Math.max(map.getZoom ? map.getZoom() : 0, 11), duration: 800});
    const link = `https://www.google.com/maps?q=${c.lat},${c.lon}`;
    $('coordOut').innerHTML = `Широта ${c.lat}, долгота ${c.lon}. <a href="${esc(link)}" target="_blank" rel="noopener noreferrer">Открыть в Google Maps</a><br><span class="muted">Если метка не там, поменяй числа местами.</span>`;
  }
  $('btnCoordGo').onclick = goCoords;
  $('coordInput').onkeydown = e => { if (e.key === 'Enter') goCoords(); };
  $('btnCoordClear').onclick = () => { setPin(null); $('coordOut').textContent = ''; $('coordInput').value = ''; };
  $('btnSearch').onclick = () => openSearch($('searchPanel').hidden);
  $('btnSearchClose').onclick = () => openSearch(false);

  // ---- управление
  $('datePick').onchange = e => {
    const v = e.target.value;
    if (!isValidDate(v)) return;
    setDate(indexForDate(dates, v), true, v);
  };
  $('chkFill').onchange = $('chkOutline').onchange = $('chkEvents').onchange = $('chkCities').onchange = applyFilters;
  $('chkOblast').onchange = $('chkRaion').onchange = applyBasemapToggles;
  $('btnSettings').onclick = () => openSettings($('settings').hidden);
  $('btnSettingsClose').onclick = () => openSettings(false);
  $('btnMethod').onclick = () => $('method').showModal();
  window.addEventListener('hashchange', () => { if (map.loaded()) setDate(pickDate(location.hash, dates), false); });
})();
