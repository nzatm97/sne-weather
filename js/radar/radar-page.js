import { CONFIG } from '../config.js?v=20261230-radar-cadence-1';
import { normalizeStoredPlace } from '../search.js?v=20261229-location-cleanup-2';
import { fetchRadarFrames, formatRadarAge, formatRadarDateTime, formatRadarFrameLabel } from './frameFetcher.js?v=20261230-radar-cadence-1';
import { fetchRadarStationCatalog, fetchStationRadarFrames, getStationRadar, nearestStationForLocation } from './stationFrameFetcher.js?v=20261231-radar-products-1';
import { getRadarProduct, RADAR_PRODUCTS } from './radarProducts.js?v=20261231-radar-products-1';
import { createRadarMap } from './maplibreRadarMap.js?v=20261231-radar-products-1';
import { RadarController } from './radarController.js?v=20261225-snezweather-6';

const REGIONS = {
  conus: {
    label: 'Lower 48',
    bounds: CONFIG.map.radarBounds,
    alertsArea: null,
    maxZoom: 5
  },
  northeast: {
    label: 'Northeast U.S.',
    bounds: [[36.4, -82.5], [47.8, -64.2]],
    alertsArea: 'CT,MA,RI,VT,NH,ME,NY,NJ,PA,OH,MD,DE,VA,WV',
    maxZoom: 6
  },
  'southern-new-england': {
    label: 'Southern New England',
    bounds: [[40.15, -74.55], [43.15, -69.15]],
    alertsArea: 'CT,MA,RI,VT,NH,ME,NY,NJ,PA',
    maxZoom: 8
  }
};

const ACTIVE_LOCATION_STORAGE_KEY = 'sne-active-location';
const RADAR_URL_PARAMS = new URLSearchParams(window.location.search);
const INITIAL_PRODUCT_ID = RADAR_URL_PARAMS.get('product');
const INITIAL_STATION_ID = RADAR_URL_PARAMS.get('station')?.toUpperCase() || '';
const INITIAL_REGION_ID = RADAR_URL_PARAMS.get('region');

function readActiveLocation() {
  try {
    const saved = JSON.parse(localStorage.getItem(ACTIVE_LOCATION_STORAGE_KEY) || 'null');
    if (saved && Number.isFinite(Number(saved.lat)) && Number.isFinite(Number(saved.lon))) {
      return normalizeStoredPlace({
        name: saved.name || 'Current location',
        stateCode: saved.stateCode || '',
        lat: Number(saved.lat),
        lon: Number(saved.lon)
      });
    }
  } catch {
    // Use the national view if the forecast page has no saved location.
  }
  return null;
}

function currentLocationRegion() {
  const location = readActiveLocation();
  if (!location) return null;
  const [[south, west], [north, east]] = CONFIG.map.radarBounds;
  const latPadding = 2.15;
  const lonPadding = 3.05;
  return {
    label: `Current location · ${location.name}`,
    bounds: [
      [Math.max(south, location.lat - latPadding), Math.max(west, location.lon - lonPadding)],
      [Math.min(north, location.lat + latPadding), Math.min(east, location.lon + lonPadding)]
    ],
    alertsArea: location.stateCode || null,
    maxZoom: 8
  };
}

const elements = {
  status: document.getElementById('radarPageStatus'),
  viewer: document.getElementById('radarViewer'),
  map: document.getElementById('radarPageMap'),
  stage: document.getElementById('radarMapStage'),
  title: document.getElementById('radarViewerTitle'),
  viewerEyebrow: document.getElementById('radarViewerEyebrow'),
  frameLabel: document.getElementById('radarFrameLabel'),
  dataStatus: document.getElementById('radarDataStatus'),
  observation: document.getElementById('radarObservation'),
  age: document.getElementById('radarAge'),
  ingest: document.getElementById('radarIngest'),
  region: document.getElementById('radarRegion'),
  product: document.getElementById('radarProduct'),
  stationControl: document.getElementById('radarStationControl'),
  station: document.getElementById('radarStation'),
  range: document.getElementById('radarPageRange'),
  prev: document.getElementById('radarPagePrev'),
  play: document.getElementById('radarPagePlay'),
  stop: document.getElementById('radarPageStop'),
  next: document.getElementById('radarPageNext'),
  latest: document.getElementById('radarPageLatest'),
  speed: document.getElementById('radarPageSpeed'),
  opacity: document.getElementById('radarPageOpacity'),
  timelineSummary: document.getElementById('radarTimelineSummary'),
  basemap: document.getElementById('radarBasemap'),
  legendTitle: document.getElementById('radarLegendTitle'),
  legendBar: document.getElementById('radarLegendBar'),
  legendLabels: document.getElementById('radarLegendLabels'),
  alertsToggle: document.getElementById('radarAlertsToggle'),
  fullscreen: document.getElementById('radarFullscreen'),
  currentLocation: document.getElementById('radarCurrentLocation'),
  pseudoExit: document.getElementById('radarPseudoExit'),
  resolution: document.getElementById('radarResolution')
};

let radarMap = null;
let radarController = null;
let frames = [];
let refreshTimer = null;
let isLoadingRadar = false;
let activeRegion = 'conus';
let loadingToken = 0;
let pseudoFullscreen = false;
let activeAlertCount = null;
let lastDataStatus = '';
const alertCache = new Map();

function getActiveRegion() {
  return activeRegion === 'current-location' ? (currentLocationRegion() || REGIONS.conus) : REGIONS[activeRegion];
}

function isStationProduct() {
  return activeProduct().scope === 'station';
}

function activeProduct() {
  return getRadarProduct(elements.product.value);
}

function activeStation() {
  return getStationRadar(elements.station.value);
}

function getActiveView(station = activeStation()) {
  if (!isStationProduct()) return getActiveRegion();
  return {
    label: station.label,
    bounds: station.bounds,
    alertsArea: null,
    maxZoom: 9
  };
}

function radarSourceLabel(product = activeProduct(), station = activeStation()) {
  return product.scope === 'station'
    ? `NOAA/NWS ${station.id} ${product.shortLabel}`
    : `NOAA/NWS ${product.shortLabel}`;
}

function renderProductOptions() {
  const selected = INITIAL_PRODUCT_ID || elements.product.value || 'mrms-reflectivity';
  elements.product.replaceChildren();
  const groups = [
    { label: 'National MRMS mosaics', products: RADAR_PRODUCTS.filter((product) => product.scope === 'national') },
    { label: 'NEXRAD station products', products: RADAR_PRODUCTS.filter((product) => product.scope === 'station') }
  ];
  groups.forEach((group) => {
    const optgroup = document.createElement('optgroup');
    optgroup.label = group.label;
    group.products.forEach((product) => {
      const option = document.createElement('option');
      option.value = product.id;
      option.textContent = product.label;
      optgroup.append(option);
    });
    elements.product.append(optgroup);
  });
  elements.product.value = RADAR_PRODUCTS.some((product) => product.id === selected) ? selected : 'mrms-reflectivity';
}

function renderStationOptions(stations, selectedId = elements.station.value) {
  const selected = stations.some((station) => station.id === selectedId) ? selectedId : stations[0]?.id;
  elements.station.replaceChildren();
  stations.forEach((station) => {
    const option = document.createElement('option');
    option.value = station.id;
    option.textContent = station.label;
    elements.station.append(option);
  });
  if (selected) elements.station.value = selected;
}

let stationCatalogLoading = false;
async function ensureStationCatalog() {
  if (stationCatalogLoading) return;
  stationCatalogLoading = true;
  try {
    const stations = await fetchRadarStationCatalog();
    renderStationOptions(stations, INITIAL_STATION_ID || elements.station.value);
    if (!INITIAL_STATION_ID && !elements.station.dataset.userSelected) {
      const nearest = nearestStationForLocation(readActiveLocation());
      if (nearest) elements.station.value = nearest.id;
    }
  } catch (error) {
    setStatus(`Nationwide radar catalog unavailable: ${error.message}`, true);
  } finally {
    stationCatalogLoading = false;
  }
}

function updateLegend(product) {
  if (!product.legend) return;
  elements.legendTitle.textContent = product.legend.title;
  elements.legendBar.style.background = product.legend.gradient;
  elements.legendLabels.replaceChildren();
  product.legend.labels.forEach((label) => {
    const span = document.createElement('span');
    span.textContent = label;
    elements.legendLabels.append(span);
  });
  elements.legendLabels.style.gridTemplateColumns = `repeat(${product.legend.labels.length}, minmax(0, 1fr))`;
}

function updateProductControls() {
  const stationMode = isStationProduct();
  const product = activeProduct();
  elements.stationControl.hidden = !stationMode;
  elements.region.disabled = stationMode;
  elements.viewerEyebrow.textContent = `${product.scope === 'station' ? 'NEXRAD station' : 'MRMS national mosaic'} · ${product.shortLabel}`;
  updateLegend(product);
  if (stationMode) {
    ensureStationCatalog();
    const nearest = nearestStationForLocation(readActiveLocation());
    if (nearest && elements.station.value !== nearest.id && !elements.station.dataset.userSelected) {
      elements.station.value = nearest.id;
    }
  }
}

function setStatus(message, isError = false) {
  elements.status.textContent = message;
  elements.status.classList.toggle('error', isError);
}

function setDataStatus(message) {
  if (message === lastDataStatus) return;
  lastDataStatus = message;
  elements.dataStatus.textContent = message;
}

function updateDataStatus() {
  const ageNote = elements.age.dataset.stale === 'true'
    ? 'Observation is older than 15 minutes'
    : 'Observation is current';
  const alertNote = Number.isFinite(activeAlertCount)
    ? ` · ${activeAlertCount} active NWS alert${activeAlertCount === 1 ? '' : 's'}`
    : '';
  setDataStatus(`${ageNote}${alertNote}`);
}

function frameIndexForTime(time) {
  return frames.findIndex((frame) => frame.time === time);
}

function prefetchFrames(index) {
  const preload = [];
  const ahead = Math.max(0, Number(CONFIG.map.radarPrefetchAhead) || 0);
  const behind = Math.max(0, Number(CONFIG.map.radarPrefetchBehind) || 0);
  for (let offset = 1; offset <= ahead; offset += 1) {
    if (frames.length) preload.push(frames[(index + offset) % frames.length]);
  }
  for (let offset = 1; offset <= behind; offset += 1) {
    if (frames.length) preload.push(frames[(index - offset + frames.length) % frames.length]);
  }
  return preload;
}

function radarCadenceLabel() {
  if (frames.length < 2) return 'cadence unavailable';
  const gaps = frames.slice(1).map((frame, index) => frame.time - frames[index].time).filter((gap) => gap > 0);
  if (!gaps.length) return 'cadence unavailable';
  const sorted = [...gaps].sort((a, b) => a - b);
  const medianSeconds = sorted[Math.floor(sorted.length / 2)];
  if (medianSeconds < 90) return `about ${Math.round(medianSeconds)} sec cadence`;
  return `about ${Math.round(medianSeconds / 60)} min cadence`;
}

function radarCatalogLabel() {
  return frames[0]?.timeSource?.includes('WMS time dimension') ? 'WMS observation frames' : 'observation frames';
}

function updateTimelineSummary(index) {
  if (!elements.timelineSummary) return;
  elements.timelineSummary.textContent = frames.length
    ? `Observation ${index + 1} of ${frames.length} · ${radarCadenceLabel()}`
    : 'Loading observation cadence…';
}

function updateFrameReadout(index) {
  const frame = frames[index];
  if (!frame) return;
  elements.range.value = String(index);
  elements.frameLabel.textContent = formatRadarFrameLabel(frame);
  elements.observation.textContent = formatRadarDateTime(frame.time);
  elements.age.textContent = formatRadarAge(frame.time);
  elements.age.dataset.stale = ((Date.now() - (frame.time * 1000)) / 60000) > 15 ? 'true' : 'false';
  elements.ingest.textContent = frame.ingestTime ? formatRadarDateTime(frame.ingestTime) : 'Not reported';
  updateTimelineSummary(index);
  updateDataStatus();
}

async function fetchAlerts(region) {
  const cacheKey = region.alertsArea || 'conus';
  const cached = alertCache.get(cacheKey);
  if (cached && (Date.now() - cached.retrievedAt) < CONFIG.cacheTtlMs.alerts) {
    radarMap?.setAlerts(cached.data);
    return cached.count;
  }
  try {
    const endpoint = region.alertsArea
      ? `https://api.weather.gov/alerts/active?area=${encodeURIComponent(region.alertsArea)}`
      : 'https://api.weather.gov/alerts/active';
    const response = await fetch(endpoint, { headers: { Accept: 'application/geo+json, application/json' } });
    if (!response.ok) throw new Error(`NWS alerts request failed (${response.status})`);
    const data = await response.json();
    radarMap?.setAlerts(data);
    const count = (data.features || []).length;
    alertCache.set(cacheKey, { data, count, retrievedAt: Date.now() });
    return count;
  } catch (error) {
    activeAlertCount = null;
    setDataStatus(`Radar loaded; NWS alerts unavailable (${error.message})`);
    return null;
  }
}

async function ensureMap() {
  if (radarMap) return true;
  if (!elements.map) {
    setStatus('The radar map container is unavailable.', true);
    return false;
  }
  radarMap = createRadarMap({
    container: elements.map,
    bounds: CONFIG.map.radarBounds,
    basemap: elements.basemap.value,
    onError: () => {
      elements.dataStatus.textContent = 'NOAA radar tile warning: some tiles could not load; pan or zoom to retry.';
    },
    // MapLibre can emit several idle events while a WMS frame is being
    // mounted. Do not rewrite the status on those events: the data-age
    // message should remain stable while the map settles.
  });
  await radarMap.ready();
  // Keep the visible control and renderer synchronized when the default changes.
  radarMap.setOpacity(Number(elements.opacity.value));
  radarMap.setBasemap(elements.basemap.value);
  return true;
}

function fitMapToRegion(region) {
  radarMap?.fitBounds(region.bounds, { maxZoom: region.maxZoom });
}

function nativeFullscreenElement() {
  return document.fullscreenElement || document.webkitFullscreenElement || null;
}

function updateFullscreenControls() {
  const active = Boolean(nativeFullscreenElement()) || pseudoFullscreen;
  elements.fullscreen.textContent = active ? 'Exit full screen' : 'Full screen';
  elements.pseudoExit.hidden = !pseudoFullscreen;
}

async function exitFullscreen() {
  if (nativeFullscreenElement()) {
    if (document.exitFullscreen) await document.exitFullscreen();
    else if (document.webkitExitFullscreen) document.webkitExitFullscreen();
    return;
  }
  pseudoFullscreen = false;
  elements.viewer.classList.remove('is-pseudo-fullscreen');
  document.documentElement.classList.remove('snez-pseudo-fullscreen');
  document.body.classList.remove('snez-pseudo-fullscreen');
  updateFullscreenControls();
  window.setTimeout(() => radarMap?.resize(), 80);
}

async function enterFullscreen() {
  if (nativeFullscreenElement() || pseudoFullscreen) return exitFullscreen();
  try {
    if (elements.viewer.requestFullscreen) {
      await elements.viewer.requestFullscreen();
    } else if (elements.viewer.webkitRequestFullscreen) {
      elements.viewer.webkitRequestFullscreen();
    } else {
      throw new Error('Native fullscreen is unavailable.');
    }
    // Some mobile Safari builds expose the method but do not actually enter
    // element fullscreen. Give the browser one event turn, then use the fixed
    // viewport fallback if no fullscreen element exists.
    await new Promise((resolve) => window.setTimeout(resolve, 60));
    if (!nativeFullscreenElement()) throw new Error('Native fullscreen did not activate.');
    updateFullscreenControls();
  } catch {
    // iOS Safari often exposes no usable element fullscreen API. The fixed
    // layout fallback still gives the map and animation controls a viewport-sized workspace.
    pseudoFullscreen = true;
    elements.viewer.classList.add('is-pseudo-fullscreen');
    document.documentElement.classList.add('snez-pseudo-fullscreen');
    document.body.classList.add('snez-pseudo-fullscreen');
    updateFullscreenControls();
    window.setTimeout(() => radarMap?.resize(), 80);
  }
}

async function loadRadar({ force = false, preserveTime = false, fit = false } = {}) {
  if (!(await ensureMap())) return;
  const token = ++loadingToken;
  const product = activeProduct();
  const station = product.scope === 'station' ? activeStation() : null;
  const view = getActiveView(station || undefined);
  const sourceLabel = radarSourceLabel(product, station || undefined);
  if (fit) fitMapToRegion(view);
  const previousTime = frames[Number(elements.range.value)]?.time;
  radarController?.pause();
  isLoadingRadar = true;
  activeAlertCount = null;
  setStatus(`Loading ${view.label} ${sourceLabel}…`);
  setDataStatus(`Loading ${sourceLabel} frame catalog and map tiles…`);

  try {
    const nextFrames = isStationProduct()
      ? await fetchStationRadarFrames(station.id, product.id, { force })
      : await fetchRadarFrames({ force, productId: product.id });
    if (token !== loadingToken) return;
    frames = nextFrames;
    elements.title.textContent = view.label;
    elements.resolution.textContent = product.resolution;
    updateLegend(product);
    elements.range.max = String(frames.length - 1);
    const previousIndex = previousTime ? frameIndexForTime(previousTime) : -1;
    const targetIndex = preserveTime && previousIndex >= 0 ? previousIndex : frames.length - 1;
    const ready = await radarMap.setFrame(frames[targetIndex], { preload: prefetchFrames(targetIndex) });
    if (!ready) throw new Error('NOAA returned radar metadata, but the selected radar map source could not be mounted.');

    radarController = new RadarController({
      getFrameCount: () => frames.length,
      transitionMs: CONFIG.map.radarTransitionMs,
      onFrame: async (index, options = {}) => {
        const ready = await radarMap.setFrame(frames[index], {
          preload: prefetchFrames(index),
          animate: options.animate,
          transitionMs: options.transitionMs,
          waitForTiles: options.waitForTiles
        });
        return ready ? index : radarController?.currentIndex ?? index;
      },
      onTick: updateFrameReadout,
      onState: ({ playing }) => { elements.play.textContent = playing ? 'Pause' : 'Play'; }
    });
    radarController.baseFps = CONFIG.map.radarFps;
    radarController.setSpeed(Number(elements.speed.value));
    radarController.currentIndex = targetIndex;
    updateFrameReadout(targetIndex);
    setStatus(`Updated ${view.label} · ${sourceLabel} · ${frames.length} ${radarCatalogLabel()} · ${radarCadenceLabel()}`);
    fetchAlerts(view).then((alertCount) => {
      if (token !== loadingToken || alertCount === null) return;
      activeAlertCount = alertCount;
      updateDataStatus();
    });
  } catch (error) {
    if (token !== loadingToken) return;
    setStatus(`Radar unavailable: ${error.message}`, true);
    setDataStatus('The previous radar frame, if present, remains on screen.');
  } finally {
    if (token === loadingToken) isLoadingRadar = false;
  }
}

elements.region.addEventListener('change', () => {
  if (isStationProduct()) return;
  activeRegion = elements.region.value;
  if (activeRegion === 'current-location' && !currentLocationRegion()) {
    activeRegion = 'conus';
    elements.region.value = 'conus';
    setStatus('Choose a location on the Forecast page first, then return to use Current location.', true);
    return;
  }
  loadRadar({ preserveTime: true, fit: true });
});
elements.currentLocation.addEventListener('click', () => {
  if (isStationProduct()) {
    const nearest = nearestStationForLocation(readActiveLocation());
    if (!nearest) {
      setStatus('Choose a location on the Forecast page first, then return to use the nearest station.', true);
      return;
    }
    elements.station.value = nearest.id;
    elements.station.dataset.userSelected = '';
    loadRadar({ force: true, preserveTime: false, fit: true });
    return;
  }
  if (!currentLocationRegion()) {
    setStatus('Choose a location on the Forecast page first, then return to use Current location.', true);
    return;
  }
  activeRegion = 'current-location';
  elements.region.value = activeRegion;
  loadRadar({ preserveTime: true, fit: true });
});
elements.product.addEventListener('change', () => {
  updateProductControls();
  loadRadar({ force: true, preserveTime: false, fit: true });
});
elements.station.addEventListener('change', () => {
  elements.station.dataset.userSelected = 'true';
  loadRadar({ force: true, preserveTime: false, fit: true });
});
elements.prev.addEventListener('click', async () => { radarController?.pause(); await radarController?.step(-1); });
elements.next.addEventListener('click', async () => { radarController?.pause(); await radarController?.step(1); });
elements.latest.addEventListener('click', async () => { await loadRadar({ force: true }); });
elements.range.addEventListener('input', async (event) => { radarController?.pause(); await radarController?.setIndex(Number(event.target.value), false); });
elements.play.addEventListener('click', () => {
  if (!radarController) return;
  radarController.toggle();
});
elements.stop.addEventListener('click', () => radarController?.pause());
elements.speed.addEventListener('change', () => radarController?.setSpeed(Number(elements.speed.value)));
elements.opacity.addEventListener('input', () => radarMap?.setOpacity(Number(elements.opacity.value)));
elements.basemap.addEventListener('change', () => radarMap?.setBasemap(elements.basemap.value));
elements.alertsToggle.addEventListener('change', () => radarMap?.setAlertsVisible(elements.alertsToggle.checked));
elements.fullscreen.addEventListener('click', enterFullscreen);
elements.pseudoExit.addEventListener('click', exitFullscreen);
document.addEventListener('fullscreenchange', () => {
  updateFullscreenControls();
  window.setTimeout(() => radarMap?.resize(), 80);
});
document.addEventListener('webkitfullscreenchange', () => {
  updateFullscreenControls();
  window.setTimeout(() => radarMap?.resize(), 80);
});
window.addEventListener('resize', () => radarMap?.resize());
document.addEventListener('visibilitychange', () => { if (document.hidden) radarController?.pause(); });
document.addEventListener('keydown', (event) => {
  if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return;
  const target = event.target;
  if (target instanceof HTMLInputElement || target instanceof HTMLSelectElement || target instanceof HTMLTextAreaElement || target instanceof HTMLButtonElement || target?.isContentEditable) return;
  if (event.key === 'ArrowLeft') {
    event.preventDefault();
    radarController?.pause();
    radarController?.step(-1);
  } else if (event.key === 'ArrowRight') {
    event.preventDefault();
    radarController?.pause();
    radarController?.step(1);
  }
});

refreshTimer = window.setInterval(() => loadRadar({ force: true, preserveTime: true }), 5 * 60 * 1000);
if (INITIAL_REGION_ID && REGIONS[INITIAL_REGION_ID]) {
  activeRegion = INITIAL_REGION_ID;
  elements.region.value = activeRegion;
} else if (currentLocationRegion()) {
  activeRegion = 'current-location';
  elements.region.value = activeRegion;
}
renderProductOptions();
if (INITIAL_PRODUCT_ID && RADAR_PRODUCTS.some((product) => product.id === INITIAL_PRODUCT_ID)) {
  elements.product.value = INITIAL_PRODUCT_ID;
}
if (INITIAL_STATION_ID) {
  elements.station.value = INITIAL_STATION_ID;
  elements.station.dataset.userSelected = 'true';
}
updateProductControls();
updateFullscreenControls();
loadRadar({ fit: true });
