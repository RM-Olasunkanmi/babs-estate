/* BABS Estate · interactive masterplan (2D plan + 3D model), mobile first.
   Data: data/*.json exported from the Civil 3D masterplan and the Revit site model (04_work/web/export_web.py). */
{
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
const BASE = location.href.replace(/[#?].*$/, '').replace(/[^/]*$/, '');
const fmt = (n, d = 0) => Number(n).toLocaleString('en-GB', {minimumFractionDigits: d, maximumFractionDigits: d});
const desk = () => matchMedia('(min-width:960px)').matches;
const icon = (id, cls = 'ic') => `<svg class="${cls}"><use href="#i-${id}"/></svg>`;

const BRAND = {navy: '#082a66', teal: '#00b8a9', orange: '#ff8c00'};
const WA = '2348104891099';
const TYPES = [
  {id: 'Residential 300', label: '300 m² plots', sub: 'Residential', short: '300 m²', col: '#f7e7b4'},
  {id: 'Residential 500', label: '500 m² plots', sub: 'Residential', short: '500 m²', col: '#f2c37c'},
  {id: 'Residential 600', label: '600 m² plots', sub: 'Residential', short: '600 m²', col: '#e58f55'},
  {id: 'Premium', label: 'Premium plots', sub: 'Large residential, 582 – 2,329 m²', short: 'Premium', col: '#d8bde8'},
  {id: 'Commercial', label: 'Commercial plots', sub: '500 m², by the entrance', short: 'Commercial', col: '#d9534f'},
];
const TCOL = Object.fromEntries(TYPES.map(t => [t.id, t.col]));
const TMATCH = ['match', ['get', 'type'], ...TYPES.flatMap(t => [t.id, t.col]), '#ccc'];
const FAC_COL = {S1: '#4f86d9', EG: '#9aa3ad', SP: '#3fae5a'};
const CAT = {Roads: 'Roads', Hardscape: 'Hard landscaping', Site: 'Site', Walls: 'Boundary', GenericModel: 'Structure',
  Planting: 'Landscaping', SpecialityEquipment: 'Water feature', Topography: 'Ground', LightingFixtures: 'Lighting'};
const cap = s => String(s || '').replace(/_/g, ' ').replace(/^./, c => c.toUpperCase());

const S = {mode: '2d', base: 'sat', tab: 'explore', sel: null, hidden: [], filter: 'all',
  layers: {bldg: true, trees: true, lights: true, labels: true, beacons: false}};
let D = {}, map, satURL = '', live = {esri: false, osm: false}, hoverId = null;

/* ------------------------------------------------------------------ loading */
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
  const prog = n => { got += n; $('lbar').style.width = Math.min(97, got / 3.0e6 * 100) + '%'; $('ltxt').textContent = `Loading the estate… ${fmt(got / 1e6, 1)} MB`; };
  const [meta, plots, layers, model, ents, routes, sat] = await Promise.all([
    grab('data/meta.json', prog), grab('data/plots.geojson', prog), grab('data/layers.geojson', prog),
    grab('data/model.geojson', prog), grab('data/entities.json', prog), grab('data/routes.json', prog), grab('img/satellite.jpg', prog, 'blob')]);
  satURL = URL.createObjectURL(sat);
  D = {meta, plots, layers, model, ents, routes};
  D.plotBy = Object.fromEntries(plots.features.map(f => [f.properties.plot, f]));
  for (const f of model.features) {
    const k = f.properties.k;
    if (k.startsWith('BLDG-')) f.properties.pt = D.plotBy[k.slice(5)]?.properties.type || '';
  }
}

/* ------------------------------------------------------------------ helpers */
const R = 6371008.8, rad = d => d * Math.PI / 180;
const dist = (a, b) => R * Math.hypot(rad(b[0] - a[0]) * Math.cos(rad((a[1] + b[1]) / 2)), rad(b[1] - a[1]));
function area(pts) {
  const o = pts[0], k = Math.cos(rad(o[1]));
  const xy = pts.map(p => [rad(p[0] - o[0]) * k * R, rad(p[1] - o[1]) * R]);
  let s = 0;
  for (let i = 0; i < xy.length; i++) { const [x1, y1] = xy[i], [x2, y2] = xy[(i + 1) % xy.length]; s += x1 * y2 - x2 * y1; }
  return Math.abs(s / 2);
}
function bbox(coords) {
  const b = [180, 90, -180, -90];
  const walk = c => typeof c[0] === 'number' ? (b[0] = Math.min(b[0], c[0]), b[1] = Math.min(b[1], c[1]), b[2] = Math.max(b[2], c[0]), b[3] = Math.max(b[3], c[1])) : c.forEach(walk);
  walk(coords);
  return [[b[0], b[1]], [b[2], b[3]]];
}
const pxm = z => 512 * 2 ** z / (40075016.686 * Math.cos(rad(6.6652)));
const metres = prop => ['interpolate', ['exponential', 2], ['zoom'], 14, ['*', ['get', prop], pxm(14)], 22, ['*', ['get', prop], pxm(22)]];
const metresC = m => ['interpolate', ['exponential', 2], ['zoom'], 14, m * pxm(14), 22, m * pxm(22)];
function toast(t) { const e = $('toast'); e.textContent = t; e.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => { e.hidden = true; }, 2200); }
function pad() {
  if (desk()) return {top: 90, bottom: 40, left: 60, right: $('card').hidden ? 80 : 500};
  const under = !$('card').hidden ? $('card').offsetHeight : $('sheet').offsetHeight;
  return {top: 80, bottom: Math.min(innerHeight * 0.62, under) + 40, left: 30, right: 70};
}

/* ------------------------------------------------------------------ basemaps */
const BASEMAPS = () => [
  {id: 'sat', name: 'Satellite', thumb: `url(${satURL})`},
  {id: 'plan', name: 'Plan', thumb: 'linear-gradient(135deg,#eef0ea,#d5dacb)'},
  {id: 'dark', name: 'Night', thumb: 'linear-gradient(135deg,#0b1424,#22324d)'},
  ...(live.esri ? [{id: 'esri', name: 'Live satellite', thumb: `url(${satURL})`}] : []),
  ...(live.osm ? [{id: 'osm', name: 'Street map', thumb: 'linear-gradient(135deg,#f2efe9,#aad3df)'}] : []),
];
async function probe(u) {
  try { const c = new AbortController(); setTimeout(() => c.abort(), 3500); await fetch(u, {signal: c.signal, mode: 'no-cors'}); return true; }
  catch { return false; }
}

/* ------------------------------------------------------------------ map label font (JSON glyphs through a custom protocol) */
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

/* ------------------------------------------------------------------ map */
function buildMap() {
  map = new maplibregl.Map({
    container: 'map', maxZoom: 21.5, minZoom: 13, maxPitch: 78, attributionControl: false,
    bounds: D.meta.bounds, fitBoundsOptions: {padding: pad()},
    style: {version: 8, glyphs: 'scg://glyphs/{fontstack}/{range}', sources: {}, layers: [{id: 'bg', type: 'background', paint: {'background-color': '#24301f'}}]},
  });
  map.addControl(new maplibregl.ScaleControl({unit: 'metric', maxWidth: 110}), 'bottom-left');
  map.addControl(new maplibregl.AttributionControl({compact: true, customAttribution: 'Imagery © Esri, Maxar, Earthstar Geographics · Map © Spatial Crest Limited'}), 'bottom-right');
  map.on('load', addLayers);
  map.on('error', e => console.warn('map', e.error?.message || e));
}

function addLayers() {
  map.addSource('esri', {type: 'raster', tiles: ['https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'], tileSize: 256, maxzoom: 19});
  map.addSource('osm', {type: 'raster', tiles: ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'], tileSize: 256, maxzoom: 19, attribution: '© OpenStreetMap contributors'});
  map.addLayer({id: 'esri', type: 'raster', source: 'esri', layout: {visibility: 'none'}});
  map.addLayer({id: 'osm', type: 'raster', source: 'osm', layout: {visibility: 'none'}});
  const img = new Image();
  img.onload = () => {
    const cv = document.createElement('canvas'); cv.width = img.naturalWidth; cv.height = img.naturalHeight;
    cv.getContext('2d').drawImage(img, 0, 0);
    map.addSource('sat', {type: 'canvas', canvas: cv, animate: false, coordinates: D.meta.satellite_corners});
    map.addLayer({id: 'sat', type: 'raster', source: 'sat', paint: {'raster-fade-duration': 0}}, 'esri');
    setBase(S.base);
  };
  img.src = satURL;

  map.addSource('model', {type: 'geojson', data: D.model});
  map.addSource('plots', {type: 'geojson', data: D.plots, promoteId: 'plot'});
  map.addSource('lay', {type: 'geojson', data: D.layers});
  map.addSource('meas', {type: 'geojson', data: {type: 'FeatureCollection', features: []}});
  map.addSource('route', {type: 'geojson', data: {type: 'FeatureCollection', features: []}});

  const L = id => ['==', ['get', 'layer'], id];
  const hasK = s => ['in', s, ['get', 'k']];
  const none = ['==', ['get', 'plot'], ''];

  // ---- 2D plan
  map.addLayer({id: 'm-flat', type: 'fill', source: 'model', filter: flatFilter(), paint: {'fill-color': ['get', 'c']}});
  map.addLayer({id: 'fac-fill', type: 'fill', source: 'lay', filter: L('facility'),
    paint: {'fill-color': ['match', ['get', 'code'], 'S1', FAC_COL.S1, 'EG', FAC_COL.EG, FAC_COL.SP], 'fill-opacity': 0.92}});
  map.addLayer({id: 'fac-2d', type: 'fill', source: 'model', filter: ['all', hasK('FAC-'), ['>', ['get', 'h'], 0.05], ['!=', ['get', 'm'], 'court surround'], ['!=', ['get', 'm'], 'sports fence']],
    paint: {'fill-color': ['get', 'c'], 'fill-opacity': 0.95}});
  map.addLayer({id: 'plots-fill', type: 'fill', source: 'plots', paint: {'fill-color': TMATCH, 'fill-opacity': 0.94}});
  map.addLayer({id: 'bldg-2d', type: 'fill', source: 'lay', filter: L('footprint'),
    paint: {'fill-color': ['case', ['in', 'C0', ['get', 'key']], '#ebe6de', '#fdfbf7'], 'fill-opacity': 0.97}});
  map.addLayer({id: 'bldg-2d-line', type: 'line', source: 'lay', filter: L('footprint'),
    paint: {'line-color': '#5b6472', 'line-width': ['interpolate', ['linear'], ['zoom'], 15, 0.3, 19, 1.1]}});
  map.addLayer({id: 'plots-line', type: 'line', source: 'plots',
    paint: {'line-color': ['case', ['boolean', ['feature-state', 'hover'], false], BRAND.teal, '#0f1b33'],
      'line-width': ['interpolate', ['linear'], ['zoom'], 15, ['case', ['boolean', ['feature-state', 'hover'], false], 2.5, 0.4], 19, ['case', ['boolean', ['feature-state', 'hover'], false], 4, 1.2]], 'line-opacity': 0.9}});
  map.addLayer({id: 'trees-2d', type: 'fill', source: 'model', filter: ['all', ['==', ['get', 'k'], 'TREES'], ['==', ['get', 'm'], 'tree crown']],
    paint: {'fill-color': '#4f8f3c', 'fill-opacity': 0.8}});
  map.addLayer({id: 'wall', type: 'fill', source: 'model', filter: ['==', ['get', 'k'], 'BOUNDARY-WALL'], paint: {'fill-color': '#7a1f1f'}});
  map.addLayer({id: 'boundary', type: 'line', source: 'lay', filter: L('boundary'),
    paint: {'line-color': '#8b1e1e', 'line-width': ['interpolate', ['linear'], ['zoom'], 14, 1.5, 19, 3]}});

  // ---- 3D model
  map.addLayer({id: 'm-3d', type: 'fill-extrusion', source: 'model', layout: {visibility: 'none'},
    paint: {'fill-extrusion-color': ['case', ['all', hasK('PLOT-'), ['!=', ['coalesce', ['get', 'pt'], ''], '']],
        ['match', ['get', 'pt'], ...TYPES.flatMap(t => [t.id, t.col]), ['get', 'c']], ['get', 'c']],
      'fill-extrusion-base': ['get', 'b'], 'fill-extrusion-height': ['get', 'h'], 'fill-extrusion-vertical-gradient': true}});
  map.addLayer({id: 'sel-3d', type: 'fill-extrusion', source: 'plots', filter: none, layout: {visibility: 'none'},
    paint: {'fill-extrusion-color': BRAND.teal, 'fill-extrusion-base': 0.06, 'fill-extrusion-height': 0.4, 'fill-extrusion-opacity': 0.9}});

  // ---- selection (teal with a white casing) and route (orange)
  map.addLayer({id: 'sel-fill', type: 'fill', source: 'plots', filter: none, paint: {'fill-color': BRAND.teal, 'fill-opacity': 0.28}});
  map.addLayer({id: 'sel-case', type: 'line', source: 'plots', filter: none, paint: {'line-color': '#ffffff', 'line-width': ['interpolate', ['linear'], ['zoom'], 15, 5, 20, 11]}});
  map.addLayer({id: 'sel', type: 'line', source: 'plots', filter: none, paint: {'line-color': BRAND.teal, 'line-width': ['interpolate', ['linear'], ['zoom'], 15, 2.5, 20, 6]}});
  map.addLayer({id: 'route-case', type: 'line', source: 'route', filter: ['==', ['geometry-type'], 'LineString'], layout: {'line-cap': 'round', 'line-join': 'round'},
    paint: {'line-color': '#ffffff', 'line-width': ['interpolate', ['linear'], ['zoom'], 15, 6, 20, 16]}});
  map.addLayer({id: 'route-line', type: 'line', source: 'route', filter: ['==', ['geometry-type'], 'LineString'], layout: {'line-cap': 'round', 'line-join': 'round'},
    paint: {'line-color': BRAND.orange, 'line-width': ['interpolate', ['linear'], ['zoom'], 15, 3.5, 20, 10]}});
  map.addLayer({id: 'route-pts', type: 'circle', source: 'route', filter: ['==', ['geometry-type'], 'Point'],
    paint: {'circle-color': ['match', ['get', 'r'], 'start', BRAND.navy, BRAND.orange], 'circle-stroke-color': '#fff', 'circle-stroke-width': 3,
      'circle-radius': ['interpolate', ['linear'], ['zoom'], 15, 6, 20, 11]}});

  map.addLayer({id: 'road-hit', type: 'line', source: 'lay', filter: L('road'), paint: {'line-color': '#000', 'line-opacity': 0, 'line-width': metresC(7)}});
  map.addLayer({id: 'lights', type: 'circle', source: 'lay', filter: L('light'),
    paint: {'circle-color': '#ffd24a', 'circle-stroke-color': '#0f1b33', 'circle-stroke-width': 1.2, 'circle-radius': ['interpolate', ['linear'], ['zoom'], 15, 1.6, 18, 3.5, 21, 7]}});
  map.addLayer({id: 'beacons', type: 'circle', source: 'lay', filter: L('beacon'),
    paint: {'circle-color': '#fff', 'circle-stroke-color': '#8b1e1e', 'circle-stroke-width': 2, 'circle-radius': ['interpolate', ['linear'], ['zoom'], 14, 3, 19, 6]}});
  map.addLayer({id: 'meas-fill', type: 'fill', source: 'meas', filter: ['==', ['geometry-type'], 'Polygon'], paint: {'fill-color': BRAND.orange, 'fill-opacity': 0.18}});
  map.addLayer({id: 'meas-line', type: 'line', source: 'meas', filter: ['==', ['geometry-type'], 'LineString'], paint: {'line-color': BRAND.orange, 'line-width': 3, 'line-dasharray': [2, 1]}});
  map.addLayer({id: 'meas-pt', type: 'circle', source: 'meas', filter: ['==', ['geometry-type'], 'Point'], paint: {'circle-color': '#fff', 'circle-stroke-color': BRAND.orange, 'circle-stroke-width': 3, 'circle-radius': 5}});

  // ---- labels sized in metres so they stay inside their plot or carriageway
  map.addLayer({id: 'plot-lab', type: 'symbol', source: 'lay', minzoom: 16.6, filter: L('plotlabel'),
    layout: {'text-field': ['format', ['get', 't1'], {}, '\n', {}, ['get', 't2'], {'font-scale': 0.8}], 'text-font': ['sc'], 'text-size': metres('s'),
      'text-rotate': ['get', 'r'], 'text-rotation-alignment': 'map', 'text-pitch-alignment': 'map', 'text-allow-overlap': true, 'text-ignore-placement': true,
      'text-line-height': 1.15, 'text-padding': 0, 'text-max-width': 40},
    paint: {'text-color': ['match', ['get', 'type'], 'Commercial', '#ffffff', '#0f1b33']}});
  map.addLayer({id: 'road-lab', type: 'symbol', source: 'lay', minzoom: 16, filter: L('road'),
    layout: {'text-field': ['get', 'name'], 'text-font': ['sc'], 'text-size': metresC(2.6), 'symbol-placement': 'line',
      'symbol-spacing': ['interpolate', ['linear'], ['zoom'], 16, 220, 20, 700], 'text-rotation-alignment': 'map', 'text-pitch-alignment': 'map', 'text-keep-upright': true, 'text-letter-spacing': 0.04},
    paint: {'text-color': '#ffffff', 'text-halo-color': 'rgba(8,22,50,.55)', 'text-halo-width': 1}});
  map.addLayer({id: 'fac-lab', type: 'symbol', source: 'lay', minzoom: 16.2, filter: L('faclabel'),
    layout: {'text-field': ['get', 't1'], 'text-font': ['sc'], 'text-size': metres('s'), 'text-rotate': ['get', 'r'], 'text-rotation-alignment': 'map',
      'text-pitch-alignment': 'map', 'text-allow-overlap': true, 'text-ignore-placement': true},
    paint: {'text-color': '#0f1b33', 'text-halo-color': 'rgba(255,255,255,.85)', 'text-halo-width': 1.2}});
  map.addLayer({id: 'beacon-lab', type: 'symbol', source: 'lay', minzoom: 15.5, filter: L('beacon'),
    layout: {'text-field': ['get', 'name'], 'text-font': ['sc'], 'text-size': 12, 'text-offset': [0, -1.3], 'text-padding': 1},
    paint: {'text-color': '#8b1e1e', 'text-halo-color': '#fff', 'text-halo-width': 1.6}});
  map.addLayer({id: 'gate-lab', type: 'symbol', source: 'lay', filter: L('label'),
    layout: {'text-field': ['get', 'name'], 'text-font': ['sc'], 'text-size': 14, 'text-offset': [0, -2.2], 'text-allow-overlap': true},
    paint: {'text-color': '#ffffff', 'text-halo-color': BRAND.navy, 'text-halo-width': 2.2}});

  for (const id of ['lights', 'beacons', 'bldg-2d', 'fac-2d', 'fac-fill', 'plots-fill', 'road-hit', 'm-flat', 'wall', 'm-3d']) {
    map.on('mouseenter', id, () => { if (!measuring) map.getCanvas().style.cursor = 'pointer'; });
    map.on('mouseleave', id, () => { if (!measuring) map.getCanvas().style.cursor = ''; });
  }
  map.on('mousemove', 'plots-fill', e => {
    const id = e.features[0]?.id;
    if (id === hoverId) return;
    if (hoverId) map.setFeatureState({source: 'plots', id: hoverId}, {hover: false});
    hoverId = id; if (id) map.setFeatureState({source: 'plots', id}, {hover: true});
  });
  map.on('mouseleave', 'plots-fill', () => { if (hoverId) map.setFeatureState({source: 'plots', id: hoverId}, {hover: false}); hoverId = null; });
  map.on('click', onClick);
  map.on('dblclick', e => { if (measuring) { e.preventDefault(); finishMeasure(); } });
  map.once('idle', () => { $('load').classList.add('done'); document.querySelector('.maplibregl-ctrl-attrib')?.classList.remove('maplibregl-compact-show'); route(); });
  applyMode(false);
}

/* ------------------------------------------------------------------ basemap / mode / filters */
function flatFilter() {
  return ['all', ['<=', ['get', 'h'], 0.75], ...['PLOT-', 'BLDG-', 'TREES', 'LIGHT-', 'FAC-'].map(s => ['!', ['in', s, ['get', 'k']]]),
    ...(S.base === 'plan' ? [] : [['!=', ['get', 'k'], 'EX-GROUND']])];
}
function setBase(id) {
  S.base = id;
  const vis = (l, on) => map.getLayer(l) && map.setLayoutProperty(l, 'visibility', on ? 'visible' : 'none');
  vis('sat', id === 'sat'); vis('esri', id === 'esri'); vis('osm', id === 'osm');
  map.setPaintProperty('bg', 'background-color', {sat: '#24301f', esri: '#24301f', osm: '#f2efe9', plan: '#eef0ea', dark: '#0b1424'}[id]);
  map.setFilter('m-flat', flatFilter());
  renderBases(); applyFilters(); save();
}
function renderBases() {
  $('bases').innerHTML = BASEMAPS().map(b => `<button role="radio" aria-checked="${b.id === S.base}" data-b="${b.id}"><i style="background:${b.thumb};background-size:cover;background-position:center"></i>${esc(b.name)}</button>`).join('');
}
const V2 = ['m-flat', 'fac-fill', 'fac-2d', 'plots-fill', 'plots-line', 'bldg-2d', 'bldg-2d-line', 'trees-2d', 'wall', 'boundary', 'sel-fill', 'sel-case', 'sel', 'plot-lab', 'road-lab', 'fac-lab', 'lights', 'beacons', 'beacon-lab'];
function applyMode(animate = true) {
  const three = S.mode === '3d';
  for (const l of V2) map.setLayoutProperty(l, 'visibility', three ? 'none' : 'visible');
  for (const l of ['m-3d', 'sel-3d']) map.setLayoutProperty(l, 'visibility', three ? 'visible' : 'none');
  applyLayers();
  $('b3d').setAttribute('aria-pressed', three); $('b3dt').textContent = three ? '2D' : '3D';
  $('b3d').title = three ? 'Switch to the 2D plan' : 'Switch to the 3D model';
  if (animate) map.easeTo(three ? {pitch: 62, bearing: -28, zoom: Math.max(map.getZoom(), 17.2), duration: 1200} : {pitch: 0, bearing: 0, duration: 900});
}
function applyFilters() {
  if (!map?.getLayer('plots-fill')) return;
  const tf = S.hidden.length ? ['!', ['in', ['coalesce', ['get', 'type'], ''], ['literal', S.hidden]]] : null;
  map.setFilter('plots-fill', tf); map.setFilter('plots-line', tf);
  map.setFilter('plot-lab', tf ? ['all', ['==', ['get', 'layer'], 'plotlabel'], tf] : ['==', ['get', 'layer'], 'plotlabel']);
  const k = S.layers, h = [];
  if (!k.bldg) h.push(['!', ['in', 'BLDG-', ['get', 'k']]]);
  if (!k.trees) h.push(['!=', ['get', 'k'], 'TREES']);
  if (!k.lights) h.push(['!', ['in', 'LIGHT-', ['get', 'k']]]);
  if (S.hidden.length) h.push(['!', ['in', ['coalesce', ['get', 'pt'], ''], ['literal', S.hidden]]]);
  if (S.base !== 'plan') h.push(['!=', ['get', 'k'], 'EX-GROUND']);
  map.setFilter('m-3d', h.length ? ['all', ...h] : null);
  renderLegend();
}
function applyLayers() {
  if (!map?.getLayer('plots-fill')) return;
  const k = S.layers, two = S.mode === '2d';
  const vis = (l, on) => map.setLayoutProperty(l, 'visibility', on ? 'visible' : 'none');
  vis('bldg-2d', two && k.bldg); vis('bldg-2d-line', two && k.bldg); vis('trees-2d', two && k.trees); vis('lights', two && k.lights);
  for (const l of ['plot-lab', 'road-lab', 'fac-lab']) vis(l, two && k.labels);
  vis('gate-lab', k.labels);
  vis('beacons', two && k.beacons); vis('beacon-lab', two && k.beacons && k.labels);
  applyFilters(); save();
}

/* ------------------------------------------------------------------ panel content */
const counts = () => { const c = {}; for (const f of D.plots.features) c[f.properties.type] = (c[f.properties.type] || 0) + 1; return c; };
function renderLegend() {
  const c = counts();
  $('legend').innerHTML = TYPES.map(t => `<button data-t="${esc(t.id)}" aria-pressed="${!S.hidden.includes(t.id)}"><i style="background:${t.col}"></i><b>${esc(t.label)}<small>${esc(t.sub)}</small></b><em>${c[t.id] || 0}</em></button>`).join('');
}
const PLACES = () => {
  const p = D.meta.presets;
  return [
    {id: 'gate', name: 'Main gate', sub: 'Gatehouse, entry and exit barriers', col: BRAND.navy, ic: 'home', c: p.gate, z: 19, pitch: 60, bearing: 160},
    {id: 'roundabout', name: 'Roundabout and fountain', sub: 'First junction inside the gate', col: BRAND.teal, ic: 'pin', c: p.roundabout, z: 19.2, pitch: 58, bearing: 150},
    {id: 'office', name: 'Estate office', sub: 'Security and estate management', col: FAC_COL.S1, ic: 'home', c: p.office, z: 19.2, pitch: 58, bearing: 120},
    {id: 'sports', name: 'Sports zone', sub: '5-a-side turf and basketball court', col: FAC_COL.SP, ic: 'grid', c: p.sports, z: 18.9, pitch: 58, bearing: -30},
    {id: 'egate', name: 'Emergency gate', sub: 'Fire access and pedestrians', col: FAC_COL.EG, ic: 'route', c: p.egate, z: 19.2, pitch: 55, bearing: -20},
  ];
};
function renderPlaces() {
  $('places').innerHTML = PLACES().map(p => `<button data-p="${p.id}"><i style="background:${p.col}">${icon(p.ic)}</i><div><b>${esc(p.name)}</b><span>${esc(p.sub)}</span></div>${icon('chev', 'ic ch')}</button>`).join('');
}
function goPlace(id) {
  const p = PLACES().find(x => x.id === id); if (!p) return;
  closeCard(true);
  if (!desk()) setSheet('peek');
  requestAnimationFrame(() => map.flyTo({center: p.c, zoom: p.z, pitch: S.mode === '3d' ? p.pitch : 0, bearing: S.mode === '3d' ? p.bearing : 0, padding: pad(), duration: 1400, essential: true}));
}
function fitEstate() {
  map.fitBounds(D.meta.bounds, {padding: pad(), pitch: S.mode === '3d' ? 55 : 0, bearing: S.mode === '3d' ? -28 : 0, duration: 1100});
}
const LAYERS = [['bldg', 'Houses'], ['trees', 'Trees'], ['lights', 'Street lights'], ['labels', 'Labels'], ['beacons', 'Boundary beacons']];
function renderLayers() { $('layers').innerHTML = LAYERS.map(([k, n]) => `<label><input type="checkbox" id="ly-${k}" data-l="${k}" ${S.layers[k] ? 'checked' : ''}>${esc(n)}</label>`).join(''); }

const PF = [['all', 'All'], ...TYPES.map(t => [t.id, t.short])];
function renderPlots() {
  const rows = D.plots.features.map(f => f.properties).filter(p => S.filter === 'all' || p.type === S.filter);
  $('pfilter').innerHTML = PF.map(([id, n]) => `<button data-f="${esc(id)}" aria-pressed="${S.filter === id}">${esc(n)}</button>`).join('');
  $('pcount').textContent = `${rows.length} plots · ${fmt(rows.reduce((s, p) => s + p.area_m2, 0))} m²`;
  $('plist').innerHTML = rows.map(p => `<li><button data-plot="${esc(p.plot)}" class="${S.sel === p.plot ? 'on' : ''}"><i style="background:${TCOL[p.type]}"></i><b>${esc(p.plot)}</b><span>${esc(p.road)} · Block ${esc(p.block)}</span><em>${fmt(p.area_m2, p.area_m2 % 1 ? 1 : 0)} m²</em></button></li>`).join('');
  const c = counts(), max = Math.max(...Object.values(c));
  $('mix').innerHTML = TYPES.map(t => `<div><span>${esc(t.short)}</span><s style="width:${(c[t.id] || 0) / max * 100}%;background:${t.col}"></s><em>${c[t.id] || 0}</em></div>`).join('');
}

const blobs = {};
const blobImg = src => blobs[src] ||= fetch(BASE + src).then(r => r.blob()).then(b => URL.createObjectURL(b));
function renderGallery() {
  $('gal').innerHTML = D.meta.renders.map((r, i) => `<button data-g="${i}"><img alt="${esc(r.title)}" data-src="${esc(r.src)}"><div><b>${esc(r.title)}</b><span>${esc(r.caption)}</span></div></button>`).join('');
  for (const im of $('gal').querySelectorAll('img')) blobImg(im.dataset.src).then(u => { im.src = u; });
}
let lbI = 0;
function openLB(i) {
  const list = D.meta.renders; lbI = (i + list.length) % list.length;
  const r = list[lbI];
  $('lbt').textContent = r.title; $('lbs').classList.remove('zoom'); $('lbzoom').textContent = 'Zoom';
  $('lbi').alt = r.title; $('lbi').removeAttribute('src');
  blobImg(r.src).then(u => { $('lbi').src = u; });
  $('lb').hidden = false; $('lbx').focus();
}

const FEATS = [
  ['home', 'Fully gated, one controlled entrance', 'Central gatehouse with separate entry and exit barriers'],
  ['pin', 'Entrance roundabout with fountain', 'A landscaped arrival point just inside the gate'],
  ['route', 'Wide, well-planned roads', '10 m main boulevard and 8.5 m avenues, all T-junctions, no crossroads'],
  ['grid', 'Covered drains and walkways', '1.0 m covered drain used as a walkway on the boulevard; 0.6 m drains on the avenues'],
  ['web', '53 LED street lights', 'Every road lit from end to end'],
  ['grid', 'Sports zone', '5-a-side turf and half basketball court in one 1,000 m² fenced zone'],
  ['home', 'Estate office and security', 'On the inbound side, the first building inside the gate'],
  ['route', 'Emergency and pedestrian gate', 'Second, normally locked gate for fire access'],
];
function renderEstate() {
  const m = D.meta;
  blobImg('img/aerial_drone_sw.jpg').then(u => { $('heroimg').src = u; });
  $('kfigs').innerHTML = [[m.plots, 'plots for sale'], [fmt(m.area_acres, 1), 'acres in total'], ['300 – 600 m²', 'standard plot sizes'], ['0', 'four-way crossroads']]
    .map(([b, s]) => `<div><b>${esc(b)}</b><span>${esc(s)}</span></div>`).join('');
  $('feats').innerHTML = FEATS.map(([ic, b, s]) => `<li><i>${icon(ic)}</i><div><b>${esc(b)}</b><span>${esc(s)}</span></div></li>`).join('');
  const g = m.gate_ll;
  $('gmaps').href = `https://www.google.com/maps/dir/?api=1&destination=${g[1]},${g[0]}`;
}

/* ------------------------------------------------------------------ cards */
const kv = rows => rows.filter(r => r[1] !== '' && r[1] != null).map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('');
function openCard() { $('card').hidden = false; $('card').scrollTop = 0; }
function plain(head, rows) {
  S.sel = null; clearRoute(); setSel(null);
  $('chead').innerHTML = head; $('cacts').innerHTML = ''; $('cdir').hidden = true; $('cbody').innerHTML = kv(rows);
  openCard();
}
function showPlot(id, fly = true) {
  const f = D.plotBy[id]; if (!f) return;
  const p = f.properties, e = D.ents['BLDG-' + id], t = TYPES.find(x => x.id === p.type);
  S.sel = id;
  clearRoute();
  $('chead').innerHTML = `<span class="tag"><i style="background:${TCOL[p.type]}"></i>${esc(t?.label || p.type)}<span class="status">${esc(p.status)}</span></span>
    <h3>Plot ${esc(p.plot)}</h3><p>${esc(p.road)} · Block ${esc(p.block)}</p>
    <div class="nums"><div><b>${fmt(p.area_m2)} m²</b><span>area</span></div><div><b>${fmt(p.frontage_m, 1)} m</b><span>frontage</span></div><div><b>${fmt(p.depth_m, 1)} m</b><span>depth</span></div></div>`;
  const msg = encodeURIComponent(`Hello, I am interested in Plot ${p.plot} (${fmt(p.area_m2)} m²) on ${p.road}, BABS Estate, Epe. Please send me the price and details.`);
  $('cacts').innerHTML = `<button class="pbtn full" data-a="route">${icon('route')}Directions from the main gate</button>
    <a class="pbtn teal" href="https://wa.me/${WA}?text=${msg}" target="_blank" rel="noopener">${icon('chat')}Enquire</a>
    <button class="sbtn" data-a="share">${icon('share')}Share</button>`;
  $('cdir').hidden = true;
  $('cbody').innerHTML = kv([['Land use', p.use], ['Size in square feet', `${fmt(p.area_m2 * 10.7639)} sq ft`], ['Size in acres', fmt(p.area_m2 / 4046.856, 3)],
    ['Fronts onto', p.road], ['Block', p.block], ['Distance from the gate', `${fmt(D.routes[id]?.d || 0)} m by road`],
    ['Indicative building', e ? (e.params.SC_NOTE || p.house).replace(/concept massing/, 'house') : 'Design to suit the plot shape']]);
  openCard(); setSel(id);
  if (fly) flyToPlot(id);
  if (location.hash.slice(1) !== id.toLowerCase()) history.replaceState(null, '', '#' + id.toLowerCase());
  for (const b of $('plist').querySelectorAll('button')) b.classList.toggle('on', b.dataset.plot === id);
}
function flyToPlot(id) {
  const f = D.plotBy[id];
  requestAnimationFrame(() => map.fitBounds(bbox(f.geometry.coordinates), {padding: pad(), maxZoom: 19.4, pitch: S.mode === '3d' ? 55 : 0, bearing: map.getBearing(), duration: 1000}));
}
function showRoute() {
  const id = S.sel, r = D.routes[id]; if (!r) return;
  const pts = r.path;
  map.getSource('route').setData({type: 'FeatureCollection', features: [
    {type: 'Feature', properties: {}, geometry: {type: 'LineString', coordinates: pts}},
    {type: 'Feature', properties: {r: 'start'}, geometry: {type: 'Point', coordinates: pts[0]}},
    {type: 'Feature', properties: {r: 'end'}, geometry: {type: 'Point', coordinates: pts[pts.length - 1]}}]});
  $('cdir').innerHTML = `<h4>From the main gate <span>${fmt(r.d)} m · about ${Math.max(1, Math.round(r.d / 80))} min walk</span></h4><ol>${r.steps.map(s => `<li>${esc(s)}</li>`).join('')}</ol>`;
  $('cdir').hidden = false;
  const btn = $('cacts').querySelector('[data-a=route]');
  if (btn) { btn.innerHTML = `${icon('x')}Hide directions`; btn.dataset.a = 'unroute'; }
  const b = bbox([...pts, ...D.plotBy[id].geometry.coordinates[0]]);
  requestAnimationFrame(() => map.fitBounds(b, {padding: pad(), maxZoom: 19, pitch: S.mode === '3d' ? 50 : 0, bearing: map.getBearing(), duration: 1000}));
}
function clearRoute() {
  map?.getSource('route')?.setData({type: 'FeatureCollection', features: []});
  $('cdir').hidden = true;
  const btn = $('cacts').querySelector('[data-a=unroute]');
  if (btn) { btn.innerHTML = `${icon('route')}Directions from the main gate`; btn.dataset.a = 'route'; }
}
function setSel(id) {
  if (!map?.getLayer('sel')) return;
  const f = ['==', ['get', 'plot'], id || ''];
  for (const l of ['sel', 'sel-case', 'sel-fill', 'sel-3d']) map.setFilter(l, f);
}
function closeCard(keepHash) {
  $('card').hidden = true; S.sel = null; setSel(null); clearRoute();
  for (const b of $('plist').querySelectorAll('button.on')) b.classList.remove('on');
  if (!keepHash && /^#[pc]\d{3}$/.test(location.hash)) history.replaceState(null, '', location.pathname);
}
function showRoad(f) {
  const p = f.properties, main = p.kind === 'main';
  const n = D.plots.features.filter(x => x.properties.road === p.name).length;
  plain(`<span class="tag">Estate road</span><h3>${esc(p.name)}</h3><p>${main ? 'Main boulevard from the gate' : 'Residential avenue'}</p>
    <div class="nums"><div><b>${fmt(p.reserve_m, 1)} m</b><span>road width</span></div><div><b>${main ? '7.0' : '5.5'} m</b><span>carriageway</span></div><div><b>${fmt(p.length_m)} m</b><span>length</span></div></div>`,
    [['Drainage', main ? '1.0 m covered drain, used as a walkway' : '0.6 m drains on both sides'], ['Kerbs', 'Concrete, 150 mm'], ['Plots on this road', n], ['Street lights', 'LED, along the whole road']]);
}
function showFacility(p) {
  plain(`<span class="tag"><i style="background:${FAC_COL[p.code]}"></i>${esc(p.category)}</span><h3>${esc(p.name)}</h3><p>${esc(cap(p.basis))}</p>
    <div class="nums"><div><b>${fmt(p.area_m2)} m²</b><span>area</span></div></div>`, []);
}
function showLight(p) {
  plain(`<span class="tag">Lighting</span><h3>Street light ${esc(p.id)}</h3><p>${esc(p.road)}</p>`, [['Pole', '8 m steel with 1.5 m arm'], ['Lantern', 'LED road lantern'], ['Road', p.road]]);
}
function showBeacon(p) {
  plain(`<span class="tag">Boundary</span><h3>Beacon ${esc(p.name)}</h3><p>Corner pillar of the estate boundary</p>`, [['Easting', fmt(p.E_minna, 3)], ['Northing', fmt(p.N_minna, 3)]]);
}
function showEntity(k) {
  const e = D.ents[k]; if (!e) return;
  plain(`<span class="tag">${esc(CAT[e.cat] || e.cat)}${e.phase === 'existing' ? ' · existing' : ''}</span><h3>${esc(e.name.replace(/ m2\b/, ' m²'))}</h3>`, []);
}

function onClick(e) {
  if (measuring) return addMeasure([e.lngLat.lng, e.lngLat.lat]);
  $('results').hidden = true;
  const order = S.mode === '3d' ? ['road-hit', 'm-3d'] : ['lights', 'beacons', 'bldg-2d', 'fac-2d', 'fac-fill', 'plots-fill', 'road-hit', 'wall', 'm-flat'];
  const vis = order.filter(l => map.getLayer(l) && map.getLayoutProperty(l, 'visibility') !== 'none');
  const fs = map.queryRenderedFeatures(e.point, {layers: vis});
  if (!fs.length) return closeCard();
  let f = fs[0];
  if (S.mode === '3d') {
    const m = fs.find(x => x.layer.id === 'm-3d'), rd = fs.find(x => x.layer.id === 'road-hit');
    const k = m?.properties.k || '';
    f = m && !/^(ROAD-|DRAIN-)/.test(k) ? m : rd || m;
  }
  const id = f.layer.id, p = f.properties;
  if (id === 'lights') return showLight(p);
  if (id === 'beacons') return showBeacon(p);
  if (id === 'road-hit') return showRoad(f);
  if (id === 'plots-fill') return showPlot(p.plot, false);
  if (id === 'fac-fill') return showFacility(p);
  const k = p.k || p.key;
  if (/^(PLOT|BLDG)-[PC]\d{3}$/.test(k)) return showPlot(k.split('-')[1], false);
  if (k?.startsWith('LIGHT-')) { const l = D.layers.features.find(x => x.properties.key === k); if (l) return showLight(l.properties); }
  if (k?.startsWith('FAC-')) { const fc = D.layers.features.find(x => x.properties.layer === 'facility' && x.properties.code === k.slice(4)); if (fc) return showFacility(fc.properties); }
  showEntity(k);
}

/* ------------------------------------------------------------------ search */
function search(q) {
  q = q.trim().toLowerCase();
  if (!q) { $('results').hidden = true; return; }
  const hits = [];
  for (const f of D.plots.features) {
    const p = f.properties;
    if (p.plot.toLowerCase().includes(q) || p.road.toLowerCase().includes(q) || ('block ' + p.block).toLowerCase() === q || String(Math.round(p.area_m2)) === q)
      hits.push(`<li><button data-plot="${esc(p.plot)}"><i style="background:${TCOL[p.type]}"></i><b>${esc(p.plot)}</b><span>${esc(p.road)} · Block ${esc(p.block)}</span><em>${fmt(p.area_m2)} m²</em></button></li>`);
    if (hits.length > 40) break;
  }
  const pl = PLACES().filter(p => p.name.toLowerCase().includes(q)).map(p => `<li><button data-p="${p.id}"><i style="background:${p.col}"></i><b>${esc(p.name)}</b><span>${esc(p.sub)}</span><em></em></button></li>`);
  $('results').innerHTML = [...pl, ...hits].join('') || `<li><button disabled><i></i><b>No match</b><span>Try a plot number such as P120</span><em></em></button></li>`;
  $('results').hidden = false;
}

/* ------------------------------------------------------------------ measure */
let measuring = false, mpts = [];
function setMeasure(on) {
  measuring = on; mpts = []; drawMeasure();
  $('bmeasure').setAttribute('aria-pressed', on); $('mbox').hidden = !on;
  map.getCanvas().style.cursor = on ? 'crosshair' : '';
  on ? map.doubleClickZoom.disable() : map.doubleClickZoom.enable();
  if (on) closeCard();
}
function addMeasure(p) { mpts.push(p); drawMeasure(); }
function finishMeasure() { measuring = false; map.getCanvas().style.cursor = ''; map.doubleClickZoom.enable(); }
function drawMeasure() {
  const fs = mpts.map(c => ({type: 'Feature', geometry: {type: 'Point', coordinates: c}, properties: {}}));
  if (mpts.length > 1) fs.push({type: 'Feature', geometry: {type: 'LineString', coordinates: mpts}, properties: {}});
  if (mpts.length > 2) fs.push({type: 'Feature', geometry: {type: 'Polygon', coordinates: [[...mpts, mpts[0]]]}, properties: {}});
  map.getSource('meas')?.setData({type: 'FeatureCollection', features: fs});
  let d = 0; for (let i = 1; i < mpts.length; i++) d += dist(mpts[i - 1], mpts[i]);
  $('mdist').textContent = mpts.length < 2 ? 'Tap the map to measure' : `${fmt(d, d < 100 ? 1 : 0)} m`;
  $('marea').textContent = mpts.length > 2 ? `Area ${fmt(area(mpts))} m²` : '';
}

/* ------------------------------------------------------------------ sheet, tabs, routing */
function setSheet(st) {
  if (desk()) return;
  const sh = $('sheet'); sh.style.removeProperty('--h'); sh.dataset.state = st;
}
function setTab(t, open = true) {
  const same = S.tab === t;
  S.tab = t;
  for (const b of $('nav').querySelectorAll('button')) b.setAttribute('aria-selected', b.dataset.tab === t);
  for (const s of document.querySelectorAll('.tab')) s.hidden = s.id !== 't-' + t;
  if (t === 'gallery' && !$('gal').children.length) renderGallery();
  if (t === 'estate' && !$('heroimg').getAttribute('src')) renderEstate();
  if (open && !desk()) {
    closeCard(true);
    const st = $('sheet').dataset.state;
    setSheet(same && st !== 'peek' ? 'peek' : (st === 'full' ? 'full' : 'half'));
  }
  document.querySelector('.tabs-wrap').scrollTop = 0;
}
function dragSheet() {
  const sh = $('sheet');
  let y0 = 0, h0 = 0, moved = false;
  const down = e => {
    if (desk()) return;
    y0 = e.clientY; h0 = sh.offsetHeight; moved = false;
    sh.classList.add('drag');
    const mv = ev => { const dy = y0 - ev.clientY; if (Math.abs(dy) > 4) moved = true; sh.style.setProperty('--h', Math.max(100, Math.min(innerHeight - 140, h0 + dy)) + 'px'); };
    const up = () => {
      removeEventListener('pointermove', mv); removeEventListener('pointerup', up);
      sh.classList.remove('drag');
      if (!moved) { setSheet(sh.dataset.state === 'peek' ? 'half' : 'peek'); return; }
      const h = sh.offsetHeight, H = innerHeight;
      setSheet(h < H * 0.3 ? 'peek' : h < H * 0.68 ? 'half' : 'full');
    };
    addEventListener('pointermove', mv); addEventListener('pointerup', up);
  };
  $('handle').addEventListener('pointerdown', down);
  $('brand').addEventListener('pointerdown', down);
  $('handle').addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setSheet(sh.dataset.state === 'peek' ? 'half' : 'peek'); } });
}
function route() {
  const h = location.hash.slice(1).toLowerCase();
  if (h === 'model' || h === 'plan') { const m = h === 'model' ? '3d' : '2d'; if (m !== S.mode) { S.mode = m; applyMode(); } }
  else if (['explore', 'plots', 'gallery', 'estate'].includes(h)) setTab(h);
  else if (/^[pc]\d{3}$/.test(h)) { const id = h.toUpperCase(); if (D.plotBy[id] && S.sel !== id) { if (!desk()) setSheet('peek'); showPlot(id); } }
}
function save() { try { localStorage.setItem('babs-estate', JSON.stringify({base: S.base, layers: S.layers})); } catch {} }
function restore() { try { const v = JSON.parse(localStorage.getItem('babs-estate') || '{}'); if (v.base) S.base = v.base; if (v.layers) Object.assign(S.layers, v.layers); } catch {} }

function bind() {
  $('nav').addEventListener('click', e => { const b = e.target.closest('button'); if (b) { setTab(b.dataset.tab); history.replaceState(null, '', '#' + b.dataset.tab); } });
  $('b3d').addEventListener('click', () => { S.mode = S.mode === '3d' ? '2d' : '3d'; applyMode(); if (S.sel) flyToPlot(S.sel); });
  $('blayers').addEventListener('click', () => { setTab('explore'); if (!desk()) setSheet('full'); setTimeout(() => $('bases').scrollIntoView({block: 'center', behavior: 'smooth'}), 300); });
  $('bfit').addEventListener('click', () => { closeCard(); fitEstate(); });
  $('bmeasure').addEventListener('click', () => setMeasure(!measuring && $('mbox').hidden));
  $('mclear').addEventListener('click', () => setMeasure(false));
  $('bases').addEventListener('click', e => { const b = e.target.closest('button'); if (!b || (b.dataset.b === 'sat' && !map.getLayer('sat'))) return; setBase(b.dataset.b); });
  $('legend').addEventListener('click', e => { const b = e.target.closest('button[data-t]'); if (!b) return; const t = b.dataset.t; S.hidden = S.hidden.includes(t) ? S.hidden.filter(x => x !== t) : [...S.hidden, t]; applyFilters(); });
  $('layers').addEventListener('change', e => { const k = e.target.dataset.l; if (k) { S.layers[k] = e.target.checked; applyLayers(); } });
  $('places').addEventListener('click', e => { const b = e.target.closest('button'); if (b) goPlace(b.dataset.p); });
  $('pfilter').addEventListener('click', e => { const b = e.target.closest('button'); if (b) { S.filter = b.dataset.f; renderPlots(); } });
  $('plist').addEventListener('click', e => { const b = e.target.closest('button'); if (b) { if (!desk()) setSheet('peek'); showPlot(b.dataset.plot); } });
  $('find').addEventListener('input', e => search(e.target.value));
  $('find').addEventListener('focus', e => search(e.target.value));
  $('find').addEventListener('keydown', e => { if (e.key === 'Enter') { const b = $('results').querySelector('button:not([disabled])'); if (b) b.click(); } if (e.key === 'Escape') { $('results').hidden = true; e.target.blur(); } });
  $('results').addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b || b.disabled) return;
    $('results').hidden = true; $('find').blur(); $('find').value = b.dataset.plot || '';
    if (b.dataset.plot) { if (!desk()) setSheet('peek'); showPlot(b.dataset.plot); } else goPlace(b.dataset.p);
  });
  document.addEventListener('pointerdown', e => { if (!e.target.closest('#top')) $('results').hidden = true; });
  $('cclose').addEventListener('click', () => closeCard());
  $('cacts').addEventListener('click', async e => {
    const b = e.target.closest('button'); if (!b || !S.sel) return;
    if (b.dataset.a === 'route') showRoute();
    else if (b.dataset.a === 'unroute') { clearRoute(); flyToPlot(S.sel); }
    else if (b.dataset.a === 'share') {
      const url = location.href.replace(/#.*$/, '') + '#' + S.sel.toLowerCase();
      const p = D.plotBy[S.sel].properties;
      try { if (navigator.share) await navigator.share({title: `BABS Estate · Plot ${p.plot}`, text: `Plot ${p.plot}, ${fmt(p.area_m2)} m², BABS Estate, Epe`, url}); else { await navigator.clipboard.writeText(url); toast('Link copied'); } }
      catch (err) { if (err?.name !== 'AbortError') toast(url); }
    }
  });
  $('gal').addEventListener('click', e => { const b = e.target.closest('button'); if (b) openLB(+b.dataset.g); });
  $('lbx').addEventListener('click', () => { $('lb').hidden = true; });
  $('lbprev').addEventListener('click', () => openLB(lbI - 1));
  $('lbnext').addEventListener('click', () => openLB(lbI + 1));
  $('lbzoom').addEventListener('click', () => { const z = $('lbs').classList.toggle('zoom'); $('lbzoom').textContent = z ? 'Fit' : 'Zoom'; });
  addEventListener('keydown', e => {
    if (!$('lb').hidden) { if (e.key === 'Escape') $('lb').hidden = true; if (e.key === 'ArrowLeft') openLB(lbI - 1); if (e.key === 'ArrowRight') openLB(lbI + 1); return; }
    if (e.key === 'Escape' && document.activeElement !== $('find')) { if (!$('mbox').hidden) setMeasure(false); else closeCard(); }
  });
  addEventListener('hashchange', route);
  dragSheet();
}

/* ------------------------------------------------------------------ boot */
async function start() {
  restore(); bind();
  try { await loadAll(); }
  catch (err) { $('ltxt').textContent = 'Could not load the estate. Check your connection and reload.'; console.error(err); return; }
  $('ltxt').textContent = 'Drawing the estate…'; $('lbar').style.width = '100%';
  $('f-plots').textContent = D.meta.plots; $('f-acres').textContent = fmt(D.meta.area_acres, 0);
  renderLegend(); renderPlaces(); renderLayers(); renderPlots();
  if (!['sat', 'plan', 'dark'].includes(S.base)) S.base = 'sat';
  renderBases();
  buildMap();
  const [a, b] = await Promise.all([probe('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/18/126205/133960'), probe('https://tile.openstreetmap.org/18/133960/126205.png')]);
  live = {esri: a, osm: b};
  renderBases();
  window.claude?.hot?.snapshot?.(() => ({mode: S.mode, sel: S.sel, tab: S.tab}));
}
window.estate = {get map() { return map; }, get data() { return D; }, showPlot, showRoute, setTab};
const boot = d => { if (d?.mode) S.mode = d.mode; start().then(() => { if (d?.tab) setTab(d.tab, false); if (d?.sel && map) map.once('idle', () => showPlot(d.sel)); }); };
window.claude?.hot?.ready ? window.claude.hot.ready(boot) : boot(window.claude?.hot?.data ?? {});
}
