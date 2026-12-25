/* BABS Estate web platform: 2D plan + 3D model on MapLibre GL.
   Data: data/*.geojson exported from the Civil 3D masterplan and the Revit site model (04_work/web/export_web.py). */
{
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const BASE = location.href.replace(/[#?].*$/, '').replace(/[^/]*$/, '');
const fmt = (n, d = 0) => Number(n).toLocaleString('en-GB', {minimumFractionDigits: d, maximumFractionDigits: d});
const isMobile = () => matchMedia('(max-width:860px)').matches;

const TYPES = [
  {id: 'Residential 300', label: '300 m² residential', short: '300 m²', col: '#f7e7b4'},
  {id: 'Residential 500', label: '500 m² residential', short: '500 m²', col: '#f2c37c'},
  {id: 'Residential 600', label: '600 m² residential', short: '600 m²', col: '#e58f55'},
  {id: 'Premium', label: 'Premium plots', short: 'Premium', col: '#d8bde8'},
  {id: 'Commercial', label: 'Commercial 500 m²', short: 'Commercial', col: '#d9534f'},
];
const TCOL = Object.fromEntries(TYPES.map(t => [t.id, t.col]));
const FAC_COL = {S1: '#6e9fdb', EG: '#bdbdbd', SP: '#79c27a'};
const PARAM = {SC_PLOT_NO: 'Plot', SC_USE: 'Use', SC_AREA_M2: 'Area', SC_FRONTAGE_M: 'Frontage', SC_DEPTH_M: 'Depth',
  SC_ROAD: 'Road', SC_BLOCK: 'Block', SC_STATUS: 'Status', SC_NOTE: 'Note'};
const CAT = {Roads: 'Road works', Hardscape: 'Hardscape', Site: 'Site', Walls: 'Walls', GenericModel: 'Structure',
  Planting: 'Landscape', SpecialityEquipment: 'Water feature', Topography: 'Ground', LightingFixtures: 'Lighting'};
const cap = s => String(s || '').replace(/_/g, ' ').replace(/^./, c => c.toUpperCase());

const S = {mode: '2d', base: 'sat', tab: 'explore', sel: null, hidden: [], layers: {bldg: true, trees: true, lights: true, labels: true, beacons: true, typecol: true}, filter: 'all', q: ''};
let D = {}, map, satURL = '', live = {esri: false, osm: false};

/* ------------------------------------------------------------------ loading with real progress */
async function grab(url, prog, kind) {
  const r = await fetch(BASE + url);
  if (!r.ok) throw new Error(url + ' ' + r.status);
  const rd = r.body.getReader(), parts = [];
  for (;;) { const {done, value} = await rd.read(); if (done) break; parts.push(value); prog(value.length); }
  const b = new Blob(parts);
  return kind === 'blob' ? b : JSON.parse(await b.text());
}
async function loadAll() {
  let got = 0;
  const total = 4.9e6;
  const prog = n => { got += n; $('lbar').style.width = Math.min(98, got / total * 100) + '%'; $('ltxt').textContent = `Loading estate data… ${fmt(got / 1e6, 1)} MB`; };
  const [meta, plots, layers, model, ents, sat] = await Promise.all([
    grab('data/meta.json', prog), grab('data/plots.geojson', prog), grab('data/layers.geojson', prog),
    grab('data/model.geojson', prog), grab('data/entities.json', prog), grab('img/satellite.jpg', prog, 'blob')]);
  satURL = URL.createObjectURL(sat);
  D = {meta, plots, layers, model, ents};
  D.plotBy = Object.fromEntries(plots.features.map(f => [f.properties.plot, f]));
  D.lightsBy = {};
  for (const f of layers.features) if (f.properties.layer === 'light') (D.lightsBy[f.properties.road] ||= []).push(f);
  for (const f of model.features) {           // building pieces carry their plot type too
    const k = f.properties.k;
    if (k.startsWith('BLDG-')) f.properties.pt = D.plotBy[k.slice(5)]?.properties.type || '';
  }
}

/* ------------------------------------------------------------------ geometry helpers */
const R = 6371008.8, rad = d => d * Math.PI / 180;
function dist(a, b) {
  const dy = rad(b[1] - a[1]), dx = rad(b[0] - a[0]) * Math.cos(rad((a[1] + b[1]) / 2));
  return R * Math.hypot(dx, dy);
}
function area(pts) {
  const o = pts[0], k = Math.cos(rad(o[1]));
  const xy = pts.map(p => [rad(p[0] - o[0]) * k * R, rad(p[1] - o[1]) * R]);
  let s = 0;
  for (let i = 0; i < xy.length; i++) { const [x1, y1] = xy[i], [x2, y2] = xy[(i + 1) % xy.length]; s += x1 * y2 - x2 * y1; }
  return Math.abs(s / 2);
}
function bbox(geom) {
  const b = [180, 90, -180, -90];
  const walk = c => typeof c[0] === 'number' ? (b[0] = Math.min(b[0], c[0]), b[1] = Math.min(b[1], c[1]), b[2] = Math.max(b[2], c[0]), b[3] = Math.max(b[3], c[1])) : c.forEach(walk);
  walk(geom.coordinates);
  return [[b[0], b[1]], [b[2], b[3]]];
}
const pxm = z => 512 * 2 ** z / (40075016.686 * Math.cos(rad(6.6652)));      // screen px per metre at zoom z
const metres = (prop, k = 1) => ['interpolate', ['exponential', 2], ['zoom'], 14, ['*', ['get', prop], pxm(14) * k], 22, ['*', ['get', prop], pxm(22) * k]];
const metresC = m => ['interpolate', ['exponential', 2], ['zoom'], 14, m * pxm(14), 22, m * pxm(22)];

/* ------------------------------------------------------------------ basemaps */
const BASEMAPS = () => [
  {id: 'sat', name: 'Satellite', sub: 'Packaged Esri imagery', thumb: `url(${satURL})`},
  {id: 'plan', name: 'Plan', sub: 'Clean drawing ground', thumb: 'linear-gradient(135deg,#eef0ea,#d8dccf)'},
  {id: 'dark', name: 'Night', sub: 'Dark ground for presenting', thumb: 'linear-gradient(135deg,#0e1826,#22324d)'},
  ...(live.esri ? [{id: 'esri', name: 'Live satellite', sub: 'Esri World Imagery', thumb: `url(${satURL})`}] : []),
  ...(live.osm ? [{id: 'osm', name: 'Street map', sub: 'OpenStreetMap', thumb: 'linear-gradient(135deg,#f2efe9,#aad3df)'}] : []),
];
async function probe(u) {
  try { const c = new AbortController(); setTimeout(() => c.abort(), 3500); await fetch(u, {signal: c.signal, mode: 'no-cors'}); return true; }
  catch { return false; }
}

/* ------------------------------------------------------------------ map */
// map label font served as JSON (base64 glyph PBF) through a custom protocol, so it loads on every host and share link
let glyphBuf = null;
maplibregl.addProtocol('scg', async params => {
  if (!/\/0-255$/.test(params.url)) return {data: new ArrayBuffer(0)};
  glyphBuf ||= fetch(BASE + 'glyphs/sc-0-255.json').then(r => r.json()).then(j => {
    const bin = atob(j.b64), u = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
    return u.buffer;
  });
  return {data: (await glyphBuf).slice(0)};
});
function buildMap() {
  map = new maplibregl.Map({
    container: 'map', maxZoom: 21.5, minZoom: 13, maxPitch: 78, attributionControl: false, dragRotate: true,
    bounds: D.meta.bounds, fitBoundsOptions: {padding: isMobile() ? {top: 70, bottom: innerHeight * 0.47, left: 20, right: 20} : 60},
    style: {version: 8, glyphs: 'scg://glyphs/{fontstack}/{range}', sources: {}, layers: [{id: 'bg', type: 'background', paint: {'background-color': '#24301f'}}]},
  });
  map.addControl(new maplibregl.NavigationControl({visualizePitch: true}), 'top-right');
  map.addControl(new maplibregl.ScaleControl({unit: 'metric', maxWidth: 140}), 'bottom-left');
  map.addControl(new maplibregl.AttributionControl({compact: true, customAttribution: 'Imagery © Esri, Maxar, Earthstar Geographics · Design © Spatial Crest Limited'}), 'bottom-right');
  map.on('load', addLayers);
  map.on('error', e => console.warn('map', e.error?.message || e));
}

function addLayers() {
  // satellite (packaged) drawn through a canvas source: no network request needed
  const img = new Image();
  img.onload = () => {
    const cv = document.createElement('canvas'); cv.width = img.naturalWidth; cv.height = img.naturalHeight;
    cv.getContext('2d').drawImage(img, 0, 0);
    map.addSource('sat', {type: 'canvas', canvas: cv, animate: false, coordinates: D.meta.satellite_corners});
    map.addLayer({id: 'sat', type: 'raster', source: 'sat', paint: {'raster-opacity': 1, 'raster-fade-duration': 0}}, 'm-flat');
    setBase(S.base);
  };
  img.src = satURL;

  map.addSource('esri', {type: 'raster', tiles: ['https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'], tileSize: 256, maxzoom: 19});
  map.addSource('osm', {type: 'raster', tiles: ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'], tileSize: 256, maxzoom: 19, attribution: '© OpenStreetMap contributors'});
  map.addLayer({id: 'esri', type: 'raster', source: 'esri', layout: {visibility: 'none'}});
  map.addLayer({id: 'osm', type: 'raster', source: 'osm', layout: {visibility: 'none'}});

  map.addSource('model', {type: 'geojson', data: D.model});
  map.addSource('plots', {type: 'geojson', data: D.plots, promoteId: 'plot'});
  map.addSource('lay', {type: 'geojson', data: D.layers});
  map.addSource('meas', {type: 'geojson', data: {type: 'FeatureCollection', features: []}});

  const L = (id, f) => ['==', ['get', 'layer'], id];
  const notk = s => ['!', ['in', s, ['get', 'k']]];
  const hasK = s => ['in', s, ['get', 'k']];

  // ---- 2D
  map.addLayer({id: 'm-flat', type: 'fill', source: 'model',
    filter: ['all', ['<=', ['get', 'h'], 0.75], notk('PLOT-'), notk('BLDG-'), notk('TREES'), notk('LIGHT-'), notk('FAC-')],
    paint: {'fill-color': ['get', 'c'], 'fill-antialias': true}});
  map.addLayer({id: 'fac-fill', type: 'fill', source: 'lay', filter: L('facility'),
    paint: {'fill-color': ['match', ['get', 'code'], 'S1', FAC_COL.S1, 'EG', FAC_COL.EG, FAC_COL.SP], 'fill-opacity': 0.9}});
  map.addLayer({id: 'fac-2d', type: 'fill', source: 'model', filter: ['all', hasK('FAC-'), ['>', ['get', 'h'], 0.05], ['!=', ['get', 'm'], 'court surround'], ['!=', ['get', 'm'], 'sports fence']],
    paint: {'fill-color': ['get', 'c'], 'fill-opacity': 0.95}});
  map.addLayer({id: 'plots-fill', type: 'fill', source: 'plots',
    paint: {'fill-color': ['match', ['get', 'type'], ...TYPES.flatMap(t => [t.id, t.col]), '#ccc'], 'fill-opacity': 0.93}});
  map.addLayer({id: 'plots-line', type: 'line', source: 'plots',
    paint: {'line-color': '#14233c', 'line-width': ['interpolate', ['linear'], ['zoom'], 15, 0.4, 19, 1.2], 'line-opacity': 0.85}});
  map.addLayer({id: 'bldg-2d', type: 'fill', source: 'lay', filter: L('footprint'),
    paint: {'fill-color': ['case', ['in', 'C0', ['get', 'key']], '#e9e4dc', '#fbf9f4'], 'fill-opacity': 0.96}});
  map.addLayer({id: 'bldg-2d-line', type: 'line', source: 'lay', filter: L('footprint'),
    paint: {'line-color': '#59606b', 'line-width': ['interpolate', ['linear'], ['zoom'], 15, 0.3, 19, 1.1]}});
  map.addLayer({id: 'trees-2d', type: 'fill', source: 'model', filter: ['all', ['==', ['get', 'k'], 'TREES'], ['==', ['get', 'm'], 'tree crown']],
    paint: {'fill-color': '#4f8f3c', 'fill-opacity': 0.75}});
  map.addLayer({id: 'wall', type: 'fill', source: 'model', filter: ['==', ['get', 'k'], 'BOUNDARY-WALL'], paint: {'fill-color': '#8b1e1e'}});
  map.addLayer({id: 'boundary', type: 'line', source: 'lay', filter: L('boundary'),
    paint: {'line-color': '#8b1e1e', 'line-width': ['interpolate', ['linear'], ['zoom'], 14, 1.5, 19, 3], 'line-dasharray': [4, 2]}});

  // ---- 3D
  map.addLayer({id: 'm-3d', type: 'fill-extrusion', source: 'model', layout: {visibility: 'none'},
    paint: {
      'fill-extrusion-color': ['case', ['all', ['in', 'PLOT-', ['get', 'k']], ['!=', ['coalesce', ['get', 'pt'], ''], '']],
        ['match', ['get', 'pt'], ...TYPES.flatMap(t => [t.id, t.col]), ['get', 'c']], ['get', 'c']],
      'fill-extrusion-base': ['get', 'b'], 'fill-extrusion-height': ['get', 'h'], 'fill-extrusion-vertical-gradient': true}});
  map.addLayer({id: 'sel-3d', type: 'fill-extrusion', source: 'plots', filter: ['==', ['get', 'plot'], ''], layout: {visibility: 'none'},
    paint: {'fill-extrusion-color': '#c8a24a', 'fill-extrusion-base': 0.06, 'fill-extrusion-height': 0.35, 'fill-extrusion-opacity': 0.85}});

  // ---- shared overlays
  map.addLayer({id: 'sel', type: 'line', source: 'plots', filter: ['==', ['get', 'plot'], ''],
    paint: {'line-color': '#c8a24a', 'line-width': ['interpolate', ['linear'], ['zoom'], 15, 2.5, 20, 6]}});
  map.addLayer({id: 'road-hit', type: 'line', source: 'lay', filter: L('road'),
    paint: {'line-color': '#000', 'line-opacity': 0, 'line-width': metresC(7)}});
  map.addLayer({id: 'lights', type: 'circle', source: 'lay', filter: L('light'),
    paint: {'circle-color': '#ffd24a', 'circle-stroke-color': '#14233c', 'circle-stroke-width': 1.2,
      'circle-radius': ['interpolate', ['linear'], ['zoom'], 15, 1.8, 18, 3.5, 21, 7]}});
  map.addLayer({id: 'beacons', type: 'circle', source: 'lay', filter: L('beacon'),
    paint: {'circle-color': '#fff', 'circle-stroke-color': '#8b1e1e', 'circle-stroke-width': 2, 'circle-radius': ['interpolate', ['linear'], ['zoom'], 14, 3, 19, 6]}});
  map.addLayer({id: 'meas-fill', type: 'fill', source: 'meas', filter: ['==', ['geometry-type'], 'Polygon'], paint: {'fill-color': '#c8a24a', 'fill-opacity': 0.2}});
  map.addLayer({id: 'meas-line', type: 'line', source: 'meas', filter: ['==', ['geometry-type'], 'LineString'], paint: {'line-color': '#c8a24a', 'line-width': 3, 'line-dasharray': [2, 1]}});
  map.addLayer({id: 'meas-pt', type: 'circle', source: 'meas', filter: ['==', ['geometry-type'], 'Point'], paint: {'circle-color': '#fff', 'circle-stroke-color': '#c8a24a', 'circle-stroke-width': 3, 'circle-radius': 5}});

  // ---- labels (sized in metres so they always sit inside their plot / carriageway)
  map.addLayer({id: 'plot-lab', type: 'symbol', source: 'lay', minzoom: 16.6, filter: L('plotlabel'),
    layout: {'text-field': ['format', ['get', 't1'], {}, '\n', {}, ['get', 't2'], {'font-scale': 0.8}],
      'text-font': ['sc'], 'text-size': metres('s'), 'text-rotate': ['get', 'r'], 'text-rotation-alignment': 'map', 'text-pitch-alignment': 'map',
      'text-allow-overlap': true, 'text-ignore-placement': true, 'text-line-height': 1.15, 'text-padding': 0, 'text-max-width': 40},
    paint: {'text-color': ['match', ['get', 'type'], 'Commercial', '#ffffff', '#14233c']}});
  map.addLayer({id: 'road-lab', type: 'symbol', source: 'lay', minzoom: 16, filter: L('road'),
    layout: {'text-field': ['get', 'name'], 'text-font': ['sc'], 'text-size': metresC(2.6), 'symbol-placement': 'line', 'symbol-spacing': ['interpolate', ['linear'], ['zoom'], 16, 220, 20, 700],
      'text-rotation-alignment': 'map', 'text-pitch-alignment': 'map', 'text-keep-upright': true, 'text-letter-spacing': 0.04},
    paint: {'text-color': '#ffffff', 'text-halo-color': 'rgba(20,35,60,.55)', 'text-halo-width': 1}});
  map.addLayer({id: 'fac-lab', type: 'symbol', source: 'lay', minzoom: 16.2, filter: L('faclabel'),
    layout: {'text-field': ['get', 't1'], 'text-font': ['sc'], 'text-size': metres('s'), 'text-rotate': ['get', 'r'], 'text-rotation-alignment': 'map',
      'text-pitch-alignment': 'map', 'text-allow-overlap': true, 'text-ignore-placement': true, 'text-max-width': 40},
    paint: {'text-color': '#14233c', 'text-halo-color': 'rgba(255,255,255,.85)', 'text-halo-width': 1.2}});
  map.addLayer({id: 'beacon-lab', type: 'symbol', source: 'lay', minzoom: 15.5, filter: L('beacon'),
    layout: {'text-field': ['get', 'name'], 'text-font': ['sc'], 'text-size': 12, 'text-offset': [0, -1.3], 'text-allow-overlap': false, 'text-padding': 1},
    paint: {'text-color': '#8b1e1e', 'text-halo-color': '#fff', 'text-halo-width': 1.6}});
  map.addLayer({id: 'gate-lab', type: 'symbol', source: 'lay', filter: L('label'),
    layout: {'text-field': ['get', 'name'], 'text-font': ['sc'], 'text-size': 14, 'text-offset': [0, -2.2], 'text-allow-overlap': true},
    paint: {'text-color': '#ffffff', 'text-halo-color': '#14233c', 'text-halo-width': 2}});

  const clickable = ['lights', 'beacons', 'bldg-2d', 'fac-2d', 'fac-fill', 'plots-fill', 'road-hit', 'm-flat', 'wall', 'm-3d'];
  for (const id of clickable) {
    map.on('mouseenter', id, () => { if (!measuring) map.getCanvas().style.cursor = 'pointer'; });
    map.on('mouseleave', id, () => { if (!measuring) map.getCanvas().style.cursor = ''; });
  }
  map.on('click', onClick);
  map.on('dblclick', e => { if (measuring) { e.preventDefault(); finishMeasure(); } });
  map.once('idle', () => { $('load').classList.add('done'); setTimeout(() => $('hint').classList.add('off'), 6000); });
  applyMode(false); applyFilters(); applyLayers();
  map.once('idle', route);
}

/* ------------------------------------------------------------------ basemap / mode / filters */
function setBase(id) {
  S.base = id;
  const has = l => map.getLayer(l);
  const vis = (l, on) => has(l) && map.setLayoutProperty(l, 'visibility', on ? 'visible' : 'none');
  vis('sat', id === 'sat'); vis('esri', id === 'esri'); vis('osm', id === 'osm');
  map.setPaintProperty('bg', 'background-color', {sat: '#24301f', esri: '#24301f', osm: '#f2efe9', plan: '#eef0ea', dark: '#0e1826'}[id]);
  // the modelled existing ground hides imagery: show it only on the drawing grounds
  map.setFilter('m-flat', ['all', ['<=', ['get', 'h'], 0.75], ...['PLOT-', 'BLDG-', 'TREES', 'LIGHT-', 'FAC-'].map(s => ['!', ['in', s, ['get', 'k']]]),
    ...(id === 'plan' ? [] : [['!=', ['get', 'k'], 'EX-GROUND']])]);
  const b = BASEMAPS().find(x => x.id === id);
  $('bmname').textContent = b ? b.name : '';
  renderBaseMenu(); applyFilters();
}
function renderBaseMenu() {
  $('bmmenu').innerHTML = BASEMAPS().map(b => `<button role="menuitemradio" aria-checked="${b.id === S.base}" data-b="${b.id}">
    <i style="background:${b.thumb};background-size:cover;background-position:center"></i><div><b>${esc(b.name)}</b><span>${esc(b.sub)}</span></div></button>`).join('') +
    `<p class="muted small" style="margin:6px 8px 4px;max-width:240px">${esc(D.meta.position_note)}</p>`;
}
const V2 = ['m-flat', 'fac-fill', 'fac-2d', 'plots-fill', 'plots-line', 'bldg-2d', 'bldg-2d-line', 'trees-2d', 'wall', 'boundary', 'sel'];
const V3 = ['m-3d', 'sel-3d'];
function applyMode(animate = true) {
  const three = S.mode === '3d';
  for (const l of V2) map.getLayer(l) && map.setLayoutProperty(l, 'visibility', three ? 'none' : 'visible');
  for (const l of V3) map.setLayoutProperty(l, 'visibility', three ? 'visible' : 'none');
  applyLayers();
  $('v2d').setAttribute('aria-pressed', !three); $('v3d').setAttribute('aria-pressed', three);
  if (animate) map.easeTo(three ? {pitch: 62, bearing: -28, zoom: Math.max(map.getZoom(), 17.2), duration: 1200} : {pitch: 0, bearing: 0, duration: 900});
  save();
}
function typeFilter() {
  return S.hidden.length ? ['!', ['in', ['coalesce', ['get', 'type'], ''], ['literal', S.hidden]]] : null;
}
function applyFilters() {
  const tf = typeFilter();
  map.setFilter('plots-fill', tf); map.setFilter('plots-line', tf);
  map.setFilter('plot-lab', tf ? ['all', ['==', ['get', 'layer'], 'plotlabel'], tf] : ['==', ['get', 'layer'], 'plotlabel']);
  const k = S.layers;
  const hide3 = [];
  if (!k.bldg) hide3.push(['!', ['in', 'BLDG-', ['get', 'k']]]);
  if (!k.trees) hide3.push(['!=', ['get', 'k'], 'TREES']);
  if (!k.lights) hide3.push(['!', ['in', 'LIGHT-', ['get', 'k']]]);
  if (S.hidden.length) hide3.push(['!', ['in', ['coalesce', ['get', 'pt'], ''], ['literal', S.hidden]]]);
  if (S.base !== 'plan') hide3.push(['!=', ['get', 'k'], 'EX-GROUND']);
  map.setFilter('m-3d', hide3.length ? ['all', ...hide3] : null);
  map.setPaintProperty('m-3d', 'fill-extrusion-color', k.typecol
    ? ['case', ['all', ['in', 'PLOT-', ['get', 'k']], ['!=', ['coalesce', ['get', 'pt'], ''], '']], ['match', ['get', 'pt'], ...TYPES.flatMap(t => [t.id, t.col]), ['get', 'c']], ['get', 'c']]
    : ['get', 'c']);
  renderLegend(); save();
}
function applyLayers() {
  const k = S.layers, two = S.mode === '2d';
  const vis = (l, on) => map.getLayer(l) && map.setLayoutProperty(l, 'visibility', on ? 'visible' : 'none');
  vis('bldg-2d', two && k.bldg); vis('bldg-2d-line', two && k.bldg); vis('trees-2d', two && k.trees); vis('lights', two && k.lights);
  map.setPaintProperty('plots-fill', 'fill-color', k.typecol ? ['match', ['get', 'type'], ...TYPES.flatMap(t => [t.id, t.col]), '#ccc'] : '#a9c98b');
  for (const l of ['plot-lab', 'road-lab', 'fac-lab']) vis(l, two && k.labels);
  vis('gate-lab', k.labels);
  vis('beacons', two && k.beacons); vis('beacon-lab', two && k.beacons && k.labels);
  applyFilters();
}

/* ------------------------------------------------------------------ side panel */
function counts() {
  const c = {}; for (const f of D.plots.features) c[f.properties.type] = (c[f.properties.type] || 0) + 1; return c;
}
function renderLegend() {
  const c = counts();
  $('legend').innerHTML = TYPES.map(t => `<button data-t="${esc(t.id)}" aria-pressed="${!S.hidden.includes(t.id)}"><i style="background:${t.col}"></i><b>${esc(t.label)}</b><em>${c[t.id] || 0}</em></button>`).join('') +
    Object.entries({S1: 'Estate office and security', SP: 'Sports zone (1,000 m²)', EG: 'Emergency and pedestrian gate'}).map(([k, v]) =>
      `<div class="legend-row" style="display:grid;grid-template-columns:22px 1fr;gap:12px;align-items:center;padding:6px 12px;font-size:14px;font-weight:600"><i style="width:22px;height:22px;border-radius:5px;background:${FAC_COL[k]}"></i>${esc(v)}</div>`).join('');
}
const LAYERS = [['bldg', 'Buildings'], ['trees', 'Trees'], ['lights', 'Street lights'], ['labels', 'Labels'], ['beacons', 'Beacons'], ['typecol', 'Plot colours']];
function renderLayers() {
  $('layers').innerHTML = LAYERS.map(([k, n]) => `<label><input type="checkbox" id="ly-${k}" data-l="${k}" ${S.layers[k] ? 'checked' : ''}>${esc(n)}</label>`).join('');
}
const PRESETS = () => {
  const p = D.meta.presets;
  return [
    {id: 'all', name: 'Whole estate'},
    {id: 'gate', name: 'Main gate', c: p.gate, z: 19, pitch: 60, bearing: 160},
    {id: 'office', name: 'Estate office', c: p.office, z: 19.2, pitch: 58, bearing: 120},
    {id: 'sports', name: 'Sports zone', c: p.sports, z: 18.9, pitch: 58, bearing: -30},
    {id: 'egate', name: 'Emergency gate', c: p.egate, z: 19.2, pitch: 55, bearing: -20},
  ];
};
function goPreset(id) {
  const p = PRESETS().find(x => x.id === id);
  if (!p) return;
  if (id === 'all') return map.fitBounds(D.meta.bounds, {padding: pad(), pitch: S.mode === '3d' ? 55 : 0, bearing: S.mode === '3d' ? -28 : 0, duration: 1200});
  map.flyTo({center: p.c, zoom: p.z, pitch: S.mode === '3d' ? p.pitch : 0, bearing: S.mode === '3d' ? p.bearing : 0, duration: 1400, essential: true});
}
const pad = () => isMobile() ? {top: 80, bottom: $('panel').offsetHeight + 20, left: 20, right: 20} : {top: 80, bottom: 40, left: 40, right: 40};
function renderPresets() { $('presets').innerHTML = PRESETS().map(p => `<button data-p="${p.id}">${esc(p.name)}</button>`).join(''); }

const PF = [['all', 'All'], ...TYPES.map(t => [t.id, t.short])];
function renderPlots() {
  const q = S.q.trim().toLowerCase();
  const rows = D.plots.features.map(f => f.properties).filter(p =>
    (S.filter === 'all' || p.type === S.filter) &&
    (!q || p.plot.toLowerCase().includes(q) || p.road.toLowerCase().includes(q) || ('block ' + p.block).toLowerCase().includes(q)));
  $('pfilter').innerHTML = PF.map(([id, n]) => `<button data-f="${esc(id)}" aria-pressed="${S.filter === id}">${esc(n)}</button>`).join('');
  $('pcount').textContent = `${rows.length} of ${D.plots.features.length} plots · ${fmt(rows.reduce((s, p) => s + p.area_m2, 0))} m²`;
  $('plist').innerHTML = rows.map(p => `<li><button data-plot="${esc(p.plot)}" class="${S.sel === p.plot ? 'on' : ''}"><i style="background:${TCOL[p.type]}"></i><b>${esc(p.plot)}</b><span>${esc(p.road)} · Block ${esc(p.block)}</span><em>${fmt(p.area_m2, p.area_m2 % 1 ? 1 : 0)} m²</em></button></li>`).join('');
  const c = counts(), max = Math.max(...Object.values(c));
  $('mix').innerHTML = TYPES.map(t => `<div><span>${esc(t.short)}</span><s style="width:${(c[t.id] || 0) / max * 100}%;background:${t.col}"></s><em>${c[t.id] || 0}</em></div>`).join('');
}
function csv() {
  const head = ['Plot', 'Type', 'Use', 'Area_m2', 'Frontage_m', 'Depth_m', 'Road', 'Block', 'Status'];
  return [head.join(','), ...D.plots.features.map(f => { const p = f.properties; return [p.plot, p.type, p.use, p.area_m2, p.frontage_m, p.depth_m, p.road, p.block, p.status].map(v => /[,"]/.test(v) ? `"${String(v).replace(/"/g, '""')}"` : v).join(','); })].join('\n');
}

function renderGallery() {
  $('gal').innerHTML = D.meta.renders.map((r, i) => `<button data-g="${i}"><img data-src="${esc(r.src)}" alt="${esc(r.title)}"><div><b>${esc(r.title)}</b><span>${esc(r.caption)}</span></div></button>`).join('');
  for (const im of $('gal').querySelectorAll('img')) blobImg(im.dataset.src).then(u => { im.src = u; });
}
const blobs = {};
function blobImg(src) { return blobs[src] ||= fetch(BASE + src).then(r => r.blob()).then(b => URL.createObjectURL(b)); }
let lbI = 0;
function openLB(i) {
  lbI = (i + D.meta.renders.length) % D.meta.renders.length;
  const r = D.meta.renders[lbI];
  $('lbt').textContent = r.title; $('lbs').classList.remove('zoom'); $('lbzoom').textContent = 'Actual size';
  $('lbi').alt = r.title; $('lbi').removeAttribute('src');
  blobImg(r.src).then(u => { $('lbi').src = u; });
  $('lb').hidden = false; $('lbx').focus();
}

function renderAbout() {
  const m = D.meta;
  const rows = [['Estate', m.estate], ['Client', m.client], ['Consultant', m.consultant], ['Location', m.location], ['Survey plan', m.survey],
    ['Site area', `${fmt(m.site_m2)} m² (${m.area_acres} acres)`], ['Saleable plots', `${m.plots}`], ['Saleable land', `${fmt(m.saleable_m2)} m² (${m.saleable_pct}%)`],
    ['Roads', `${fmt(m.road_m2)} m² (${m.road_pct}%)`], ['Road length', `${fmt(m.road_length_m)} m`], ['Main road reserve', '10.0 m (Avenue 1)'], ['Secondary roads', '8.5 m reserve'],
    ['Junctions', `${m.t_junctions} T-junctions, ${m.four_way} four-way`], ['Street lights', `${m.lights}`], ['Coordinate system', 'Minna / UTM zone 31N (EPSG:26331)']];
  $('about').innerHTML = rows.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('');
  $('posnote').textContent = m.position_note;
}

/* ------------------------------------------------------------------ attribute card */
function kv(rows) { return rows.filter(r => r[1] !== '' && r[1] != null).map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join(''); }
function showPlot(id, fly = true) {
  const f = D.plotBy[id]; if (!f) return;
  const p = f.properties, e = D.ents['BLDG-' + id];
  S.sel = id;
  $('ihead').innerHTML = `<span class="tag"><i style="background:${TCOL[p.type]}"></i>${esc(TYPES.find(t => t.id === p.type)?.label || p.type)}</span>
    <h3>Plot ${esc(p.plot)}</h3><p>${esc(p.road)} · Block ${esc(p.block)}</p>
    <div class="big"><div><b>${fmt(p.area_m2, p.area_m2 % 1 ? 1 : 0)} m²</b><span>area</span></div><div><b>${fmt(p.frontage_m, 1)} m</b><span>frontage</span></div><div><b>${fmt(p.depth_m, 1)} m</b><span>depth</span></div></div>`;
  $('ibody').innerHTML = kv([['Plot number', p.plot], ['Land use', p.use], ['Status', p.status], ['Fronts onto', p.road], ['Block', p.block],
    ['Perimeter', fmt(p.perimeter_m, 1) + ' m'], ['Area (acres)', fmt(p.area_m2 / 4046.856, 3)],
    ['Building (concept)', e ? (e.params.SC_NOTE || p.house) : 'Not modelled (irregular plot)']]);
  $('iacts').innerHTML = `<button class="ghost" data-a="zoom">Zoom to plot</button><button class="ghost" data-a="copy">Copy details</button>`;
  openInfo();
  setSel(id);
  if (fly) {
    const b = bbox(f.geometry);
    map.fitBounds(b, {padding: isMobile() ? {top: $('info').offsetHeight + 90, bottom: $('panel').offsetHeight + 30, left: 40, right: 40} : {top: 120, bottom: 120, left: 120, right: 420},
      maxZoom: 19.6, pitch: S.mode === '3d' ? 55 : 0, bearing: map.getBearing(), duration: 1000});
  }
  if (location.hash.slice(1) !== id.toLowerCase()) history.replaceState(null, '', '#' + id.toLowerCase());
  renderPlots();
}
function setSel(id) {
  const f = ['==', ['get', 'plot'], id || ''];
  map.setFilter('sel', f); map.setFilter('sel-3d', f); save();
}
function showEntity(k, lngLat) {
  const e = D.ents[k];
  if (!e) return;
  clearSel();
  const p = e.params;
  $('ihead').innerHTML = `<span class="tag">${esc(CAT[e.cat] || e.cat)} · ${e.phase === 'existing' ? 'Existing' : 'Proposed'}</span><h3>${esc(e.name.replace(/ m2\b/, ' m²'))}</h3><p>${esc(cap(p.SC_ROLE))}</p>`;
  $('ibody').innerHTML = kv([...Object.entries(PARAM).filter(([key]) => p[key] != null).map(([key, n]) => [n, key === 'SC_AREA_M2' ? fmt(p[key], 1) + ' m²' : /_M$/.test(key) ? fmt(p[key], 2) + ' m' : cap(p[key])]),
    ['Element key', k], ['Revit category', e.cat]]);
  $('iacts').innerHTML = '';
  openInfo();
}
function showRoad(f) {
  const p = f.properties, main = p.kind === 'main';
  clearSel();
  const n = (D.lightsBy[p.code] || D.lightsBy[p.name] || []).length;
  $('ihead').innerHTML = `<span class="tag">Estate road · Proposed</span><h3>${esc(p.name)}</h3><p>${main ? 'Main estate boulevard' : 'Secondary access road'}</p>
    <div class="big"><div><b>${fmt(p.reserve_m, 1)} m</b><span>reserve</span></div><div><b>${main ? '7.0' : '5.5'} m</b><span>carriageway</span></div><div><b>${fmt(p.length_m)} m</b><span>length</span></div></div>`;
  const pl = D.plots.features.filter(x => x.properties.road === p.name).length;
  $('ibody').innerHTML = kv([['Road code', p.code], ['Drainage', main ? '1.0 m covered drain, used as walkway' : '0.6 m open drains both sides'],
    ['Kerbs', '150 mm concrete'], ['Plots fronting', pl], ['Street lights', n || '']]);
  $('iacts').innerHTML = '';
  openInfo();
}
function showFacility(p) {
  clearSel();
  $('ihead').innerHTML = `<span class="tag"><i style="background:${FAC_COL[p.code]}"></i>${esc(p.category)} · Proposed</span><h3>${esc(p.name)}</h3><p>${esc(cap(p.basis))}</p>
    <div class="big"><div><b>${fmt(p.area_m2, 1)} m²</b><span>area</span></div></div>`;
  $('ibody').innerHTML = kv([['Code', p.code], ['Category', p.category]]);
  $('iacts').innerHTML = '';
  openInfo();
}
function showLight(p) {
  clearSel();
  $('ihead').innerHTML = `<span class="tag">Lighting · Proposed</span><h3>Street light ${esc(p.id)}</h3><p>${esc(p.road)}</p>`;
  $('ibody').innerHTML = kv([['Light number', p.id], ['Road', p.road], ['Pole', '8.0 m steel, 1.5 m outreach arm'], ['Lantern', 'LED road lantern']]);
  $('iacts').innerHTML = '';
  openInfo();
}
function showBeacon(p) {
  clearSel();
  $('ihead').innerHTML = `<span class="tag">Survey · Existing</span><h3>Beacon ${esc(p.name)}</h3><p>Boundary beacon on the survey plan</p>`;
  $('ibody').innerHTML = kv([['Easting (Minna UTM 31N)', fmt(p.E_minna, 3)], ['Northing (Minna UTM 31N)', fmt(p.N_minna, 3)], ['Survey plan', D.meta.survey], ['Position', 'Provisional, awaiting GNSS check']]);
  $('iacts').innerHTML = '';
  openInfo();
}
function openInfo() { $('info').hidden = false; $('hint').classList.add('off'); }
function clearSel() { S.sel = null; setSel(null); if (/^#[pc]\d{3}$/.test(location.hash)) history.replaceState(null, '', '#' + (S.mode === '3d' ? 'model' : 'plan')); }
function closeInfo() { $('info').hidden = true; clearSel(); renderPlots(); }

function onClick(e) {
  if (measuring) return addMeasure([e.lngLat.lng, e.lngLat.lat]);
  const order = S.mode === '3d' ? ['lights', 'beacons', 'road-hit', 'm-3d'] : ['lights', 'beacons', 'bldg-2d', 'fac-2d', 'fac-fill', 'plots-fill', 'road-hit', 'wall', 'm-flat'];
  const live = order.filter(l => map.getLayer(l) && map.getLayoutProperty(l, 'visibility') !== 'none');
  const fs = map.queryRenderedFeatures(e.point, {layers: live});
  if (!fs.length) return closeInfo();
  let f = fs[0];
  if (S.mode === '3d') {              // prefer the element under the cursor that is not the road reserve line
    const m = fs.find(x => x.layer.id === 'm-3d');
    const rd = fs.find(x => x.layer.id === 'road-hit');
    const k = m?.properties.k || '';
    if (fs[0].layer.id === 'lights' || fs[0].layer.id === 'beacons') f = fs[0];
    else if (m && !/^(ROAD-|DRAIN-)/.test(k)) f = m;
    else if (rd) f = rd;
    else if (m) f = m;
  }
  const id = f.layer.id, p = f.properties;
  if (id === 'lights') return showLight(p);
  if (id === 'beacons') return showBeacon(p);
  if (id === 'road-hit') return showRoad(f);
  if (id === 'plots-fill') return showPlot(p.plot, false);
  if (id === 'fac-fill') return showFacility(p);
  const k = p.k || p.key;
  if (/^(PLOT|BLDG)-[PC]\d{3}$/.test(k)) return showPlot(k.split('-')[1], false);
  if (k?.startsWith('LIGHT-')) { const l = D.layers.features.find(x => x.properties.key === k); return l ? showLight(l.properties) : showEntity(k); }
  if (k?.startsWith('FAC-')) { const fc = D.layers.features.find(x => x.properties.layer === 'facility' && x.properties.code === k.slice(4)); if (fc) return showFacility(fc.properties); }
  if (/^(ROAD-CARRIAGEWAY|ROAD-MARKINGS)$/.test(k)) { const rd = fs.find(x => x.layer.id === 'road-hit'); if (rd) return showRoad(rd); }
  showEntity(k, e.lngLat);
}

/* ------------------------------------------------------------------ measure */
let measuring = false, mpts = [];
function setMeasure(on) {
  measuring = on; mpts = []; drawMeasure();
  $('measure').setAttribute('aria-pressed', on); $('mbox').hidden = !on;
  map.getCanvas().style.cursor = on ? 'crosshair' : '';
  on ? map.doubleClickZoom.disable() : map.doubleClickZoom.enable();
  if (on) $('info').hidden = true;
}
function addMeasure(p) { mpts.push(p); drawMeasure(); }
function finishMeasure() { measuring = false; map.getCanvas().style.cursor = ''; map.doubleClickZoom.enable(); $('measure').setAttribute('aria-pressed', false); }
function drawMeasure() {
  const fs = mpts.map(c => ({type: 'Feature', geometry: {type: 'Point', coordinates: c}, properties: {}}));
  if (mpts.length > 1) fs.push({type: 'Feature', geometry: {type: 'LineString', coordinates: mpts}, properties: {}});
  if (mpts.length > 2) fs.push({type: 'Feature', geometry: {type: 'Polygon', coordinates: [[...mpts, mpts[0]]]}, properties: {}});
  map.getSource('meas')?.setData({type: 'FeatureCollection', features: fs});
  let d = 0; for (let i = 1; i < mpts.length; i++) d += dist(mpts[i - 1], mpts[i]);
  $('mdist').textContent = `${fmt(d, d < 100 ? 2 : 1)} m`;
  $('marea').textContent = mpts.length > 2 ? `Area ${fmt(area(mpts), 1)} m² (${fmt(area(mpts) / 4046.856, 3)} acres)` : mpts.length ? `${mpts.length} point${mpts.length > 1 ? 's' : ''}` : '';
}

/* ------------------------------------------------------------------ tabs, routing, state */
function setTab(t) {
  S.tab = t;
  for (const b of document.querySelectorAll('#tabs button')) b.setAttribute('aria-selected', b.dataset.tab === t);
  for (const p of document.querySelectorAll('.tab')) p.hidden = p.id !== 'tab-' + t;
  if (t === 'gallery' && !$('gal').children.length) renderGallery();
  if (isMobile() && $('panel').classList.contains('min')) setSheet('');
  save();
}
function route() {
  const h = location.hash.slice(1).toLowerCase();
  if (h === 'model' || h === 'plan') { const m = h === 'model' ? '3d' : '2d'; if (m !== S.mode) { S.mode = m; applyMode(); } }
  else if (['plots', 'gallery', 'about', 'explore'].includes(h)) setTab(h);
  else if (/^[pc]\d{3}$/.test(h)) { const id = h.toUpperCase(); if (D.plotBy[id] && S.sel !== id) showPlot(id); }
}
function setSheet(c) { $('panel').className = c; setTimeout(() => map && map.resize(), 260); }
function save() { try { localStorage.setItem('sc-est01-web', JSON.stringify({base: S.base, layers: S.layers})); } catch {} }
function restore() { try { const v = JSON.parse(localStorage.getItem('sc-est01-web') || '{}'); if (v.base) S.base = v.base; if (v.layers) Object.assign(S.layers, v.layers); } catch {} }

function bind() {
  $('tabs').addEventListener('click', e => { const b = e.target.closest('button'); if (b) setTab(b.dataset.tab); });
  $('v2d').addEventListener('click', () => { S.mode = '2d'; applyMode(); history.replaceState(null, '', S.sel ? location.hash : '#plan'); });
  $('v3d').addEventListener('click', () => { S.mode = '3d'; applyMode(); history.replaceState(null, '', S.sel ? location.hash : '#model'); });
  $('bmbtn').addEventListener('click', () => { const m = $('bmmenu'); m.hidden = !m.hidden; $('bmbtn').setAttribute('aria-expanded', !m.hidden); });
  $('bmmenu').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; if ((b.dataset.b === 'sat') && !map.getLayer('sat')) return; setBase(b.dataset.b); $('bmmenu').hidden = true; $('bmbtn').setAttribute('aria-expanded', false); });
  document.addEventListener('click', e => { if (!e.target.closest('.bm')) { $('bmmenu').hidden = true; $('bmbtn').setAttribute('aria-expanded', false); } });
  $('legend').addEventListener('click', e => { const b = e.target.closest('button[data-t]'); if (!b) return; const t = b.dataset.t; S.hidden = S.hidden.includes(t) ? S.hidden.filter(x => x !== t) : [...S.hidden, t]; applyFilters(); });
  $('layers').addEventListener('change', e => { const k = e.target.dataset.l; if (!k) return; S.layers[k] = e.target.checked; applyLayers(); });
  $('presets').addEventListener('click', e => { const b = e.target.closest('button'); if (b) goPreset(b.dataset.p); });
  $('q').addEventListener('input', e => { S.q = e.target.value; renderPlots(); });
  $('q').addEventListener('keydown', e => { if (e.key === 'Enter') { const b = $('plist').querySelector('button'); if (b) showPlot(b.dataset.plot); } });
  $('pfilter').addEventListener('click', e => { const b = e.target.closest('button'); if (b) { S.filter = b.dataset.f; renderPlots(); } });
  $('plist').addEventListener('click', e => { const b = e.target.closest('button'); if (b) { showPlot(b.dataset.plot); if (isMobile()) setSheet('min'); } });
  $('copycsv').addEventListener('click', async () => { try { await navigator.clipboard.writeText(csv()); $('copycsv').textContent = 'Copied'; } catch { $('copycsv').textContent = 'Copy not allowed here'; } setTimeout(() => { $('copycsv').textContent = 'Copy schedule (CSV)'; }, 2200); });
  $('iclose').addEventListener('click', closeInfo);
  $('iacts').addEventListener('click', async e => {
    const b = e.target.closest('button'); if (!b || !S.sel) return;
    if (b.dataset.a === 'zoom') showPlot(S.sel);
    if (b.dataset.a === 'copy') {
      const p = D.plotBy[S.sel].properties;
      const t = `BABS Estate · Plot ${p.plot}\n${p.type} · ${p.area_m2} m²\nFrontage ${p.frontage_m} m · Depth ${p.depth_m} m\n${p.road} · Block ${p.block} · ${p.status}`;
      try { await navigator.clipboard.writeText(t); b.textContent = 'Copied'; } catch { b.textContent = 'Copy not allowed here'; }
    }
  });
  $('measure').addEventListener('click', () => setMeasure($('mbox').hidden));
  $('mclear').addEventListener('click', () => setMeasure(false));
  $('gal').addEventListener('click', e => { const b = e.target.closest('button'); if (b) openLB(+b.dataset.g); });
  $('lbx').addEventListener('click', () => { $('lb').hidden = true; });
  $('lbprev').addEventListener('click', () => openLB(lbI - 1));
  $('lbnext').addEventListener('click', () => openLB(lbI + 1));
  $('lbzoom').addEventListener('click', () => { const z = $('lbs').classList.toggle('zoom'); $('lbzoom').textContent = z ? 'Fit to screen' : 'Actual size'; });
  addEventListener('keydown', e => {
    if (!$('lb').hidden) { if (e.key === 'Escape') $('lb').hidden = true; if (e.key === 'ArrowLeft') openLB(lbI - 1); if (e.key === 'ArrowRight') openLB(lbI + 1); return; }
    if (e.key === 'Escape') { if (measuring || !$('mbox').hidden) setMeasure(false); else closeInfo(); }
  });
  $('grab').addEventListener('click', () => { const c = $('panel').className; setSheet(c === 'min' ? '' : c === '' ? 'max' : 'min'); });
  addEventListener('hashchange', route);
}

/* ------------------------------------------------------------------ boot */

async function start() {
  restore();
  bind();
  try { await loadAll(); }
  catch (err) { $('ltxt').textContent = 'Could not load the estate data. Reload the page to try again.'; console.error(err); return; }
  $('ltxt').textContent = 'Drawing the estate…'; $('lbar').style.width = '100%';
  const m = D.meta;
  $('f-plots').textContent = m.plots; $('f-area').textContent = m.area_acres; $('f-sale').textContent = Math.round(m.saleable_pct) + '%'; $('f-tj').textContent = m.four_way;
  renderLegend(); renderLayers(); renderPresets(); renderPlots(); renderAbout();
  if (!['sat', 'plan', 'dark'].includes(S.base)) S.base = 'sat';
  buildMap();
  if (isMobile()) setSheet('min');
  // live tiles only where the host allows them (blocked inside the claude.ai frame)
  const [a, b] = await Promise.all([probe('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/18/126205/133960'), probe('https://tile.openstreetmap.org/18/133960/126205.png')]);
  live = {esri: a, osm: b};
  renderBaseMenu();
  window.claude?.hot?.snapshot?.(() => ({mode: S.mode, base: S.base, sel: S.sel, tab: S.tab}));
}
window.estate = {get map() { return map; }, get data() { return D; }, showPlot};
const boot = d => { if (d && d.mode) { S.mode = d.mode; S.tab = d.tab || 'explore'; } start().then(() => { if (d?.tab) setTab(d.tab); if (d?.sel && map) map.once('idle', () => showPlot(d.sel)); }); };
window.claude?.hot?.ready ? window.claude.hot.ready(boot) : boot(window.claude?.hot?.data ?? {});
}
