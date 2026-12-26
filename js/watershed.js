const base = 'https://services1.arcgis.com/FjPcSmEFuDYlIdKC/ArcGIS/rest/services/';
const urls = {
  major: `${base}Major_Drainage_Basin_Set/FeatureServer/1`,
  sub: `${base}Connecticut_Subregional_Drainage_Basin/FeatureServer/1`,
  vic: `${base}Connecticut_and_Vicinity_Town_Boundary_Set/FeatureServer/1`,
  line: `${base}Named_Waterbody_Set/FeatureServer/0`,
  poly: `${base}Named_Waterbody_Set/FeatureServer/1`
};
const names = ['Pawcatuck River', 'Southeast Coast', 'Thames River', 'Connecticut River', 'South Central Coast', 'Housatonic River', 'Southwest Coast', 'Hudson River'];
const colors = ['#e3cf86', '#e9b996', '#a9c8b2', '#b8cce5', '#d8c1df', '#e5b9b4', '#c8d398', '#c5b6a4'];
const additionalMajorNames = [
  'CONNECTICUT RIVER', 'HOUSATONIC RIVER', 'THAMES RIVER', 'PAWCATUCK RIVER', 'FARMINGTON RIVER',
  'WEST BRANCH FARMINGTON RIVER', 'EAST BRANCH FARMINGTON RIVER', 'FARMINGTON RIVER WEST BRANCH', 'FARMINGTON RIVER EAST BRANCH',
  'NAUGATUCK RIVER', 'EAST BRANCH NAUGATUCK RIVER', 'WEST BRANCH NAUGATUCK RIVER', 'NAUGATUCK RIVER EAST BRANCH', 'NAUGATUCK RIVER WEST BRANCH',
  'QUINEBAUG RIVER', 'SHETUCKET RIVER', 'WILLIMANTIC RIVER', 'NATCHAUG RIVER', 'YANTIC RIVER', 'SCANTIC RIVER',
  'SHEPAUG RIVER', 'POMPERAUG RIVER', 'TEN MILE RIVER', 'TENMILE RIVER', 'PEQUABUCK RIVER', 'SALMON RIVER',
  'QUINNIPIAC RIVER', 'NORWALK RIVER', 'SAUGATUCK RIVER', 'PEQUONNOCK RIVER', 'MIANUS RIVER', 'ASPETUCK RIVER',
  'HAMMONASSET RIVER', 'MENUNKETESUCK RIVER', 'NIANTIC RIVER', 'MYSTIC RIVER', 'POQUONNOCK RIVER', 'WEST RIVER',
  'FIVE MILE RIVER', 'FIVEMILE RIVER', 'FRENCH RIVER', 'MOOSUP RIVER', 'PACHAUG RIVER', 'PAWCATUCK RIVER',
  'HOP RIVER', 'FENTON RIVER', 'MOUNT HOPE RIVER', 'EIGHTMILE RIVER', 'EIGHT MILE RIVER'
];
const majorWhere = `(SCALELEVEL IN (1,2) OR UPPER(STREAM) IN (${[...new Set(additionalMajorNames)].map((name) => `'${name}'`).join(',')}))`;
const lineWhere = "STREAM_NO > 0 AND NAMEDA_COD IN (2,6) AND AV_LEGEND <> 'Dam'";
const polyWhere = 'STREAM_NO > 0 AND NAMEDP_COD = 2';
const minorWhere = `NOT ${majorWhere}`;
const fill = (color, outlineColor = '#526a63', width = 0.5) => ({ type: 'simple-fill', color, outline: { color: outlineColor, width } });
const simple = (symbol) => ({ type: 'simple', symbol });
const label = (expression, color = '#263f36', size = 11, placement = 'always-horizontal', minScale = 0, weight = 'bold') => ({
  labelExpressionInfo: { expression }, labelPlacement: placement, minScale,
  symbol: { type: 'text', color, haloColor: '#ffffff', haloSize: 1.3, font: { family: 'Arial', size, weight } }
});
const majorRenderer = (width) => ({
  type: 'unique-value', field: 'MBAS_NO',
  uniqueValueInfos: names.map((name, index) => ({ value: index + 1, label: name, symbol: fill(colors[index], '#526a63', width) })),
  defaultSymbol: fill('#dddddd')
});
const extent = { xmin: -73.85, ymin: 40.88, xmax: -71.63, ymax: 42.22, spatialReference: { wkid: 4326 } };
const status = document.getElementById('watershedStatus');
document.getElementById('legend').innerHTML = names.map((name, index) => `<div class="watershed-key"><span class="watershed-swatch" style="background:${colors[index]}"></span>${index + 1} · ${name}</div>`).join('');

if (typeof require !== 'function') {
  status.textContent = 'Could not load ArcGIS JavaScript. Check internet access and reopen this page.';
} else {
  require(['esri/Map', 'esri/views/MapView', 'esri/layers/FeatureLayer', 'esri/widgets/ScaleBar', 'esri/layers/GraphicsLayer', 'esri/Graphic', 'esri/geometry/Point', 'esri/geometry/geometryEngine'], function (EsriMap, MapView, FeatureLayer, ScaleBar, GraphicsLayer, Graphic, Point, geometryEngine) {
    const mk = (url, title, options) => new FeatureLayer({ url, title, outFields: ['*'], ...options });
    const pop = (title, fields) => ({ title, content: [{ type: 'fields', fieldInfos: fields.map(([fieldName, fieldLabel]) => ({ fieldName, label: fieldLabel })) }] });
    const context = mk(urls.vic, 'Neighboring states', { definitionExpression: "CT_LEGEND = 'Other States'", renderer: simple(fill('#f0eee6', '#c9c6bd', 0.35)), labelsVisible: false, popupEnabled: false });
    const major = mk(urls.major, 'Major watersheds', { renderer: majorRenderer(1.1), labelingInfo: [label('$feature.MAJOR')], popupTemplate: pop('{MAJOR}', [['MBAS_NO', 'Major basin ID'], ['AREA_SQMI', 'Area (sq mi)']]) });
    const sub = mk(urls.sub, 'Subregional watersheds', { visible: false, minScale: 0, maxScale: 0, renderer: majorRenderer(0.6), labelingInfo: [label('$feature.SUBREGION', '#263f36', 9, 'always-horizontal', 450000)], popupTemplate: pop('{SUBREGION}', [['SBAS_NO', 'Subregional ID'], ['REGIONAL', 'Regional basin'], ['MAJOR', 'Major basin'], ['AREA_SQMI', 'Area (sq mi)']]) });
    const majorOutline = mk(urls.major, 'Major divides', { visible: false, renderer: simple(fill([0, 0, 0, 0], '#374e46', 1.5)), labelsVisible: false, popupEnabled: false });
    const towns = mk(urls.vic, 'CT municipalities', { definitionExpression: "CT_LEGEND = 'Connecticut'", renderer: simple(fill([0, 0, 0, 0], [95, 67, 51, 0.82], 0.65)), labelsVisible: false, labelingInfo: [label('Upper($feature.TOWN_NAME)', '#684333', 8.5, 'always-horizontal', 300000, 'normal')], popupTemplate: pop('{TOWN_NAME}', [['STATE_NAME', 'State']]) });
    const riverPopup = pop('{STREAM}', [['STREAM', 'Waterway'], ['STREAM_NO', 'Waterway ID'], ['SCALELEVEL', 'CT DEEP scale level']]);
    const hydro = (kind, isMajor) => {
      const polygon = kind === 'poly';
      return mk(urls[kind], `${isMajor ? 'Major' : 'Minor'} ${polygon ? 'river surfaces' : 'river channels'}`, {
        definitionExpression: `(${polygon ? polyWhere : lineWhere}) AND ${isMajor ? majorWhere : minorWhere}`,
        visible: isMajor, labelsVisible: false,
        renderer: simple(polygon ? fill(isMajor ? '#438fbd' : '#a5c9db', isMajor ? '#438fbd' : '#a5c9db', 0) : { type: 'simple-line', color: isMajor ? '#216b9e' : '#7daac2', width: isMajor ? 1.65 : 0.65 }),
        popupTemplate: riverPopup
      });
    };
    const majorPoly = hydro('poly', true), majorLine = hydro('line', true), minorPoly = hydro('poly', false), minorLine = hydro('line', false);
    const riverNames = new GraphicsLayer({ title: 'Unique river names', listMode: 'hide', popupEnabled: false });
    const selectedLocationLayer = new GraphicsLayer({ title: 'Selected weather location', listMode: 'hide', popupEnabled: false });
    const map = new EsriMap({ layers: [context, major, sub, majorOutline, towns, minorPoly, minorLine, majorPoly, majorLine, riverNames, selectedLocationLayer] });
    const view = new MapView({ container: 'watershedView', map, extent, background: { color: '#e4f0f4' }, constraints: { snapToZoom: false }, popup: { dockEnabled: true, dockOptions: { position: 'bottom-right', breakpoint: false } } });
    view.ui.add(new ScaleBar({ view, unit: 'dual' }), 'bottom-left');
    async function focusSavedWeatherLocation() {
      let place;
      try { place = JSON.parse(localStorage.getItem('sne-active-location') || 'null'); } catch (error) { place = null; }
      const lat = Number(place?.lat), lon = Number(place?.lon);
      if (!place || !Number.isFinite(lat) || !Number.isFinite(lon) || lat < extent.ymin || lat > extent.ymax || lon < extent.xmin || lon > extent.xmax) return;
      const point = new Point({ longitude: lon, latitude: lat, spatialReference: { wkid: 4326 } });
      selectedLocationLayer.removeAll();
      selectedLocationLayer.add(new Graphic({
        geometry: point,
        attributes: { name: place.name },
        symbol: { type: 'simple-marker', style: 'circle', color: '#f5a623', size: 12, outline: { color: '#ffffff', width: 2 } },
        popupTemplate: { title: 'Selected forecast location', content: place.name }
      }));
      await view.goTo({ target: point, zoom: 10 }, { duration: 700 });
      try {
        const query = major.createQuery(); query.geometry = point; query.spatialRelationship = 'intersects'; query.returnGeometry = false; query.outFields = ['MAJOR', 'MBAS_NO'];
        const result = await major.queryFeatures(query); const basin = result.features?.[0]?.attributes?.MAJOR;
        status.textContent = basin ? `Selected location: ${place.name} · ${basin} basin.` : `Selected location: ${place.name}.`;
      } catch (error) {
        status.textContent = `Selected location: ${place.name}. Basin lookup unavailable.`;
      }
    }
    const on = (id, fn) => document.getElementById(id).addEventListener('change', (event) => fn(event.target.checked));
    on('town', (visible) => { towns.visible = visible; }); on('townlabels', (visible) => { towns.labelsVisible = visible; }); on('context', (visible) => { context.visible = visible; }); on('basinlabels', (visible) => { major.labelsVisible = visible; sub.labelsVisible = visible; });
    let riverMode = 'major', revision = 0, labelsTimer;
    const scheduleLabels = () => { revision += 1; clearTimeout(labelsTimer); riverNames.removeAll(); if (riverMode !== 'none' && document.getElementById('riverlabels').checked && view.stationary) { const token = revision; labelsTimer = setTimeout(() => refreshRiverLabels(token), 200); } };
    document.querySelectorAll('[name=riverMode]').forEach((element) => element.addEventListener('change', () => { if (!element.checked) return; riverMode = element.value; majorLine.visible = majorPoly.visible = riverMode !== 'none'; minorLine.visible = minorPoly.visible = riverMode === 'all'; scheduleLabels(); }));
    on('riverlabels', scheduleLabels);
    async function candidates(layer, isMajor, currentExtent, scale) {
      const query = layer.createQuery(); query.geometry = currentExtent; query.spatialRelationship = 'intersects'; query.outSpatialReference = view.spatialReference;
      if (!isMajor) { const maxLevel = scale > 350000 ? 2 : scale > 150000 ? 3 : scale > 75000 ? 4 : scale > 35000 ? 5 : 6; if (maxLevel === 2) return []; query.where = `(${layer.definitionExpression}) AND SCALELEVEL BETWEEN 1 AND ${maxLevel}`; }
      const ids = await layer.queryObjectIds(query); if (!ids || !ids.length) return [];
      const jobs = []; for (let index = 0; index < ids.length; index += 500) { const page = layer.createQuery(); page.objectIds = ids.slice(index, index + 500); page.where = query.where; page.outFields = ['STREAM_NO', 'STREAM', 'SCALELEVEL']; page.returnGeometry = true; page.outSpatialReference = view.spatialReference; jobs.push(layer.queryFeatures(page)); }
      return (await Promise.all(jobs)).flatMap((result) => result.features.map((feature) => ({ feature, isMajor })));
    }
    function midpoint(path, spatialReference) {
      const lengths = []; let total = 0; for (let index = 1; index < path.length; index += 1) { const distance = Math.hypot(path[index][0] - path[index - 1][0], path[index][1] - path[index - 1][1]); lengths.push(distance); total += distance; } if (!total) return null;
      let half = total / 2; for (let index = 0; index < lengths.length; index += 1) { if (half <= lengths[index] && lengths[index] > 0) { const t = half / lengths[index]; return { point: new Point({ x: path[index][0] + t * (path[index + 1][0] - path[index][0]), y: path[index][1] + t * (path[index + 1][1] - path[index][1]), spatialReference }), score: total }; } half -= lengths[index]; } return null;
    }
    function anchor(feature, currentExtent) {
      let geometry; try { geometry = geometryEngine.clip(feature.geometry, currentExtent); } catch (error) { geometry = feature.geometry; } if (!geometry) return null;
      if (geometry.type === 'polyline') return geometry.paths.map((path) => midpoint(path, geometry.spatialReference)).filter(Boolean).sort((a, b) => b.score - a.score)[0] || null;
      if (geometry.type === 'polygon') { const ex = geometry.extent, point = geometry.centroid || ex.center; return point ? { point, score: Math.hypot(ex.width, ex.height) } : null; } return null;
    }
    async function refreshRiverLabels(token) {
      if (token !== revision || !view.extent || riverMode === 'none' || !document.getElementById('riverlabels').checked) return;
      const currentExtent = view.extent.clone(), scale = view.scale; const active = [[majorLine, true], [majorPoly, true], ...(riverMode === 'all' ? [[minorLine, false], [minorPoly, false]] : [])];
      try {
        const results = await Promise.allSettled(active.map(([layer, isMajor]) => candidates(layer, isMajor, currentExtent, scale))); if (token !== revision) return; const byId = new globalThis.Map();
        for (const { feature, isMajor } of results.flatMap((result) => result.status === 'fulfilled' ? result.value : [])) { const id = feature.attributes.STREAM_NO, name = String(feature.attributes.STREAM || '').trim(); if (!id || !name || !feature.geometry) continue; const position = anchor(feature, currentExtent); if (!position) continue; const screen = view.toScreen(position.point); if (!screen || screen.x < 15 || screen.y < 12 || screen.x > view.width - 15 || screen.y > view.height - 15) continue; const candidate = { ...position, screen, name, isMajor, level: Number(feature.attributes.SCALELEVEL) || 6 }; const old = byId.get(id); if (!old || (candidate.isMajor && !old.isMajor) || (candidate.isMajor === old.isMajor && candidate.score > old.score)) byId.set(id, candidate); }
        const sorted = [...byId.values()].sort((a, b) => Number(b.isMajor) - Number(a.isMajor) || a.level - b.level || b.score - a.score); const occupied = [], graphics = [];
        for (const candidate of sorted) { const size = candidate.isMajor ? 10 : 8.5, width = candidate.name.length * (candidate.isMajor ? 6.5 : 5.4) + 16, height = 22; const box = { l: candidate.screen.x - width / 2, r: candidate.screen.x + width / 2, t: candidate.screen.y - height - 2, b: candidate.screen.y + 2 }; if (box.l < 3 || box.r > view.width - 3 || box.t < 3 || box.b > view.height - 3 || occupied.some((other) => !(box.r < other.l || box.l > other.r || box.b < other.t || box.t > other.b))) continue; occupied.push(box); graphics.push(new Graphic({ geometry: candidate.point, symbol: { type: 'text', text: candidate.name, color: candidate.isMajor ? '#154f7c' : '#466c82', haloColor: '#fff', haloSize: 1.5, yoffset: 5, font: { family: 'Arial', size, weight: candidate.isMajor ? 'bold' : 'normal' } } })); }
        riverNames.removeAll(); riverNames.addMany(graphics); status.textContent = results.some((result) => result.status === 'rejected') ? 'Some river labels could not load. Pan or zoom to retry.' : `${riverMode === 'major' ? 'Major rivers' : 'All named waterways'} · ${graphics.length} distinct labels visible. Zoom for detail.`;
      } catch (error) { if (token === revision) status.textContent = `River names unavailable: ${error.message}`; }
    }
    view.watch('stationary', scheduleLabels);
    document.querySelectorAll('[name=mode]').forEach((element) => element.addEventListener('change', () => { const isMajor = element.value === 'major'; major.visible = isMajor; sub.visible = !isMajor; majorOutline.visible = !isMajor; }));
    document.getElementById('home').onclick = () => view.goTo(extent);
    document.getElementById('export').onclick = async () => { try { const shot = await view.takeScreenshot(); const link = document.createElement('a'); link.href = shot.dataUrl; link.download = 'CT_watersheds.png'; link.click(); } catch (error) { status.textContent = `PNG export failed: ${error.message}`; } };
    view.when(async () => { const layers = [major, sub, towns, context, majorLine, majorPoly, minorLine, minorPoly, majorOutline]; const results = await Promise.allSettled(layers.map((layer) => layer.load())); const failures = results.map((result, index) => result.status === 'rejected' ? layers[index].title : null).filter(Boolean); status.textContent = failures.length ? `Could not load: ${failures.join(', ')}` : 'Live data connected. Zoom for detail.'; scheduleLabels(); if (!failures.length) await focusSavedWeatherLocation(); }).catch((error) => { status.textContent = `Map could not initialize: ${error.message}`; });
  }, (error) => { status.textContent = `ArcGIS library failed to load. Check your internet connection. ${error?.message || ''}`; });
}
