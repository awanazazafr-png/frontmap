// Логика карты. Подписи, цвета и включатели лежат в config.js, этот файл менять обычно не нужно.

// <logic>
const C = window.CONFIG || {};
const STATUS = C.statuses || {};
const SIDE = C.sides || {};
const DATA_FILES = C.dataFiles || [];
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
  return {type: 'Feature', geometry: f.geometry, properties: p};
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
    document.querySelectorAll('[data-theme-btn]').forEach(b => b.classList.toggle('primary', b.dataset.themeBtn === mode));
  }
  applyThemeUi(themeMode);

  // данные
  const loaded = await Promise.all(
    DATA_FILES.map(f => loadJson(f).catch(err => { showError('Файл ' + f + ' не загружен: ' + err.message); return {features: []}; }))
  );
  const rawFeatures = loaded.flatMap(fc => fc.features || []).filter(f => f && f.geometry);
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
    '<div class="muted">Сплошной контур: подтверждено. Пунктир: заявлено. Точки: спорно. Круги: события.</div>';

  // выбор даты: границы календаря по реальным датам снимков
  const validDates = dates.filter(isValidDate);
  if (validDates.length) { $('datePick').min = validDates[0]; $('datePick').max = validDates[validDates.length - 1]; }

  const picked = await pickStyle(resolveDark(themeMode));
  basemapDark = picked.dark;
  map = new maplibregl.Map({container: 'map', style: picked.style, center: [32, 48.5], zoom: 5, attributionControl: {compact: true}});
  map.addControl(new maplibregl.NavigationControl({showCompass: false}), 'top-right');

  let cur = pickDate(location.hash, dates);
  const curDate = () => dates[cur] || DEFAULT_DATE;

  const isPoly = ['any', ['==', ['geometry-type'], 'Polygon'], ['==', ['geometry-type'], 'MultiPolygon']];
  const dateF = () => ['any', ['==', ['get', 'date'], curDate()], ['==', ['get', 'date'], DEFAULT_DATE]];
  const stIs = (...a) => ['any', ...a.map(s => ['==', ['get', 'status'], s])];

  function applyFilters() {
    if (!map.getLayer('front-fill')) return;
    map.setFilter('front-fill', ['all', isPoly, dateF()]);
    map.setFilter('front-line-solid', ['all', dateF(), stIs('geolocated', 'agreed')]);
    map.setFilter('front-line-dash', ['all', dateF(), stIs('claimed')]);
    map.setFilter('front-line-dot', ['all', dateF(), stIs('disputed')]);
    const days = parseInt($('evWindow').value, 10) || 100000;
    const d = curDate();
    map.setFilter('events', ['all', ['<=', ['get', 'date'], d], ['>=', ['get', 'date'], windowStart(d, days)]]);
    const vis = (id, on) => map.setLayoutProperty(id, 'visibility', on ? 'visible' : 'none');
    ['front-fill', 'front-line-solid', 'front-line-dash', 'front-line-dot'].forEach(id => vis(id, $('chkFront').checked));
    vis('events', $('chkEvents').checked);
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

  function setBarH() { document.documentElement.style.setProperty('--bar-h', ($('bar').offsetHeight || 110) + 'px'); }
  function openSettings(open) {
    $('settings').hidden = !open;
    $('btnSettings').setAttribute('aria-expanded', String(open));
    if (open) { $('info').hidden = true; setBarH(); }
  }

  function setDate(i, fromUser, requested) {
    cur = Math.max(0, Math.min(dates.length - 1, i));
    $('slider').value = cur;
    if (isValidDate(curDate())) $('datePick').value = curDate();
    let hint = dates.length ? `снимок ${cur + 1} из ${dates.length}` : '';
    if (requested && requested !== curDate()) hint += `. На ${fmtDate(requested)} снимка нет, показан ближайший предыдущий`;
    $('dateHint').textContent = hint;
    $('prev').disabled = cur <= 0; $('next').disabled = cur >= dates.length - 1;
    if (curDate() && fromUser) history.replaceState(null, '', '#' + curDate());
    applyFilters(); renderStats(); $('info').hidden = true;
  }

  function showInfo(html) {
    openSettings(false);
    const i = $('info'); i.innerHTML = html + '<div class="row"><button id="infoClose">Закрыть</button></div>'; i.hidden = false;
    $('infoClose').onclick = () => { i.hidden = true; };
  }
  function srcList(text) { const l = safeLinks(text); return l.length ? '<ul>' + l.map(u => `<li><a href="${esc(u)}" target="_blank" rel="noopener noreferrer">${esc(u)}</a></li>`).join('') + '</ul>' : ''; }

  // слои добавляются при первой загрузке и после смены подложки (светлая/тёмная)
  function installLayers() {
    if (map.getSource('front')) return;
    const firstSymbol = (map.getStyle().layers || []).find(l => l.type === 'symbol');
    const before = firstSymbol ? firstSymbol.id : undefined;
    map.addSource('front', {type: 'geojson', data: {type: 'FeatureCollection', features: frontFeatures}});
    map.addSource('events', {type: 'geojson', data: {type: 'FeatureCollection', features: eventFeatures}});
    map.addSource('measure', {type: 'geojson', data: {type: 'FeatureCollection', features: []}});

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
    map.addLayer({id: 'measure-fill', type: 'fill', source: 'measure', filter: ['==', ['geometry-type'], 'Polygon'], paint: {'fill-color': '#f1c40f', 'fill-opacity': 0.25}});
    map.addLayer({id: 'measure-line', type: 'line', source: 'measure', paint: {'line-color': '#b7950b', 'line-width': 2.5}});
    map.addLayer({id: 'measure-pts', type: 'circle', source: 'measure', filter: ['==', ['geometry-type'], 'Point'], paint: {'circle-radius': 5, 'circle-color': '#f1c40f', 'circle-stroke-width': 2, 'circle-stroke-color': '#7d6608'}});
    applyFilters();
    if (measuring) drawMeasure();
  }

  // смена подложки при смене темы
  async function setBasemap(dark) {
    if (basemapDark === dark) return;
    const url = dark ? C.styleDark : C.styleLight;
    if (!(await styleOk(url))) { showError('Не удалось загрузить ' + (dark ? 'тёмную' : 'светлую') + ' подложку, оставляю прежнюю.'); return; }
    basemapDark = dark;
    map.setStyle(url);
    map.once('style.load', installLayers);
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
    if (bb) map.fitBounds([[bb[0], bb[1]], [bb[2], bb[3]]], {padding: {top: 80, bottom: 150, left: 40, right: 40}, maxZoom: 7, duration: 0});
    $('slider').max = Math.max(0, dates.length - 1);
    $('slider').disabled = dates.length < 2;
    setBarH();
    setDate(cur, false);
  });

  // ---- клики по карте
  let measuring = false, pts = [];
  map.on('click', e => {
    if (measuring) { pts.push([e.lngLat.lng, e.lngLat.lat]); drawMeasure(); return; }
    openSettings(false);
    const queryLayers = ['events', 'front-fill', 'front-line-solid', 'front-line-dash', 'front-line-dot']
      .filter(id => map.getLayer(id) && map.getLayoutProperty(id, 'visibility') !== 'none');
    const hits = map.queryRenderedFeatures(e.point, {layers: queryLayers});
    if (!hits.length) { $('info').hidden = true; return; }
    const h = hits[0], p = h.properties;
    if (h.layer.id === 'events') {
      const ev = eventById[p.eid] || {properties: p}, q = ev.properties;
      const st = STATUS[q.status] || STATUS.claimed || {label: ''};
      showInfo(`<h3>${esc(q.title || 'Событие')}</h3><div><span class="badge">${esc(st.label)}</span><span class="badge">${esc(fmtDate(q.date))}</span></div>` +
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
    $('measureChip').hidden = false; $('info').hidden = true; openSettings(false);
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

  // ---- управление
  $('slider').oninput = e => setDate(parseInt(e.target.value, 10), true);
  $('prev').onclick = () => setDate(cur - 1, true);
  $('next').onclick = () => setDate(cur + 1, true);
  $('datePick').onchange = e => {
    const v = e.target.value;
    if (!isValidDate(v)) return;
    setDate(indexForDate(dates, v), true, v);
  };
  $('chkFront').onchange = $('chkEvents').onchange = $('evWindow').onchange = applyFilters;
  $('btnSettings').onclick = () => openSettings($('settings').hidden);
  $('btnSettingsClose').onclick = () => openSettings(false);
  $('btnMethod').onclick = () => $('method').showModal();
  window.addEventListener('resize', setBarH);
  window.addEventListener('hashchange', () => { if (map.loaded()) setDate(pickDate(location.hash, dates), false); });
})();
