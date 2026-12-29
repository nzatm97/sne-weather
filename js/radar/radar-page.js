import { CONFIG } from '../config.js';
import { fetchRadarFrames, formatRadarAge, formatRadarDateTime, formatRadarFrameLabel } from './frameFetcher.js?v=20261229-science-2';
import { CanvasRadarLayerManager } from './canvasRadarLayerManager.js?v=20261229-science-1';
import { RadarController } from './radarController.js?v=20261225-snezweather-6';

const REGIONS = {
  conus: {
    label: 'Lower 48',
    bounds: CONFIG.map.radarBounds,
    alertsArea: null
  },
  'southern-new-england': {
    label: 'Southern New England',
    bounds: [[40.15, -74.55], [43.15, -69.15]],
    alertsArea: 'CT,MA,RI,VT,NH,ME,NY,NJ,PA'
  },
  northeast: {
    label: 'Northeast U.S.',
    bounds: CONFIG.map.radarBounds,
    alertsArea: 'CT,MA,RI,VT,NH,ME,NY,NJ,PA,OH,MD,DE,VA,WV'
  }
};

const elements = {
  status: document.getElementById('radarPageStatus'),
  map: document.getElementById('radarPageMap'),
  stage: document.getElementById('radarMapStage'),
  title: document.getElementById('radarViewerTitle'),
  frameLabel: document.getElementById('radarFrameLabel'),
  dataStatus: document.getElementById('radarDataStatus'),
  observation: document.getElementById('radarObservation'),
  age: document.getElementById('radarAge'),
  ingest: document.getElementById('radarIngest'),
  region: document.getElementById('radarRegion'),
  product: document.getElementById('radarProduct'),
  canvas: document.getElementById('radarPageCanvas'),
  range: document.getElementById('radarPageRange'),
  prev: document.getElementById('radarPagePrev'),
  play: document.getElementById('radarPagePlay'),
  next: document.getElementById('radarPageNext'),
  latest: document.getElementById('radarPageLatest'),
  speed: document.getElementById('radarPageSpeed'),
  opacity: document.getElementById('radarPageOpacity'),
  alertsToggle: document.getElementById('radarAlertsToggle'),
  fullscreen: document.getElementById('radarFullscreen')
};

let radarMap = null;
let alertLayer = null;
let radarManager = null;
let radarController = null;
let frames = [];
let refreshTimer = null;
let viewportRefreshTimer = null;
let viewportRefreshToken = 0;
let lastImageBounds = null;
let isLoadingRadar = false;
let activeRegion = 'conus';
let loadingToken = 0;

function escapeHtml(value = '') {
  return String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;');
}

function alertColor(severity = '') {
  const value = severity.toLowerCase();
  if (value.includes('extreme')) return '#ff4d6d';
  if (value.includes('severe')) return '#ff8c42';
  if (value.includes('moderate')) return '#ffd166';
  return '#70d6ff';
}

function formatAlertTime(value) {
  if (!value) return 'time unavailable';
  return new Date(value).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

function buildAlertPopup(feature) {
  const properties = feature.properties || {};
  const wrapper = document.createElement('div');
  wrapper.className = 'radar-alert-popup';
  wrapper.innerHTML = `<strong>${escapeHtml(properties.event || properties.headline || 'NWS alert')}</strong><p>${escapeHtml(properties.headline || properties.description || 'Official National Weather Service alert.')}</p><small>Effective ${escapeHtml(formatAlertTime(properties.effective))}${properties.expires ? ` · Expires ${escapeHtml(formatAlertTime(properties.expires))}` : ''}</small>`;
  return wrapper;
}

function setStatus(message, isError = false) {
  elements.status.textContent = message;
  elements.status.classList.toggle('error', isError);
}

function frameIndexForTime(time) {
  return frames.findIndex((frame) => frame.time === time);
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
  elements.dataStatus.textContent = elements.age.dataset.stale === 'true' ? 'Observation is older than 15 minutes' : 'Freshest available provider frame';
}

async function fetchAlerts(region) {
  try {
    const endpoint = region.alertsArea
      ? `https://api.weather.gov/alerts/active?area=${encodeURIComponent(region.alertsArea)}`
      : 'https://api.weather.gov/alerts/active';
    const response = await fetch(endpoint, { headers: { Accept: 'application/geo+json, application/json' } });
    if (!response.ok) throw new Error(`NWS alerts request failed (${response.status})`);
    const data = await response.json();
    alertLayer.clearLayers();
    alertLayer.addData(data.features || []);
    const count = (data.features || []).length;
    return count;
  } catch (error) {
    elements.dataStatus.textContent = `Radar loaded; NWS alerts unavailable (${error.message})`;
    return null;
  }
}

function boundsArray(bounds) {
  return [[bounds.getSouth(), bounds.getWest()], [bounds.getNorth(), bounds.getEast()]];
}

function viewportBounds() {
  if (!radarMap) return CONFIG.map.radarBounds;
  const view = radarMap.getBounds();
  const [[south, west], [north, east]] = CONFIG.map.radarBounds;
  const bounded = [[
    Math.max(south, view.getSouth()),
    Math.max(west, view.getWest())
  ], [
    Math.min(north, view.getNorth()),
    Math.min(east, view.getEast())
  ]];
  return bounded[0][0] < bounded[1][0] && bounded[0][1] < bounded[1][1]
    ? bounded
    : CONFIG.map.radarBounds;
}

function shouldRefreshViewport(bounds) {
  if (!lastImageBounds) return true;
  const [[south, west], [north, east]] = bounds;
  const [[oldSouth, oldWest], [oldNorth, oldEast]] = lastImageBounds;
  const height = Math.max(oldNorth - oldSouth, .1);
  const width = Math.max(oldEast - oldWest, .1);
  const centerShift = Math.max(
    Math.abs(((south + north) / 2) - ((oldSouth + oldNorth) / 2)) / height,
    Math.abs(((west + east) / 2) - ((oldWest + oldEast) / 2)) / width
  );
  const scaleChange = Math.max(
    Math.abs((north - south) / height - 1),
    Math.abs((east - west) / width - 1)
  );
  return centerShift > .22 || scaleChange > .2;
}

function ensureMap() {
  if (radarMap) return true;
  if (!elements.map || typeof L === 'undefined') {
    setStatus('Leaflet could not be loaded, so radar is unavailable.', true);
    return false;
  }
  radarMap = L.map(elements.map, {
    zoomControl: true,
    minZoom: 4,
    maxZoom: 10,
    maxBounds: L.latLngBounds(CONFIG.map.radarBounds),
    maxBoundsViscosity: .85,
    preferCanvas: true
  });
  L.tileLayer(CONFIG.map.darkTiles, { maxZoom: 19, attribution: CONFIG.map.attribution }).addTo(radarMap);
  radarMap.on('moveend', scheduleViewportRefresh);
  alertLayer = L.geoJSON([], {
    style: (feature) => {
      const color = alertColor(feature.properties?.severity);
      return { color, weight: 2, fillColor: color, fillOpacity: .16 };
    },
    onEachFeature: (feature, layer) => layer.bindPopup(buildAlertPopup(feature))
  }).addTo(radarMap);
  fitMapToRegion(REGIONS[activeRegion]);
  return true;
}

function fitMapToRegion(region) {
  if (!radarMap || !region?.bounds) return;
  radarMap.fitBounds(region.bounds, {
    padding: [20, 20],
    maxZoom: activeRegion === 'southern-new-england' ? 8 : activeRegion === 'northeast' ? 6 : 5
  });
}

function imageWidth() {
  const width = elements.map?.clientWidth || CONFIG.map.radarImageWidth;
  return Math.min(1600, Math.max(900, Math.round(width * Math.min(window.devicePixelRatio || 1, 1.5))));
}

async function loadRadar({ force = false, preserveTime = false, fit = false } = {}) {
  if (!ensureMap()) return;
  const token = ++loadingToken;
  const region = REGIONS[activeRegion];
  if (fit) fitMapToRegion(region);
  const imageBounds = fit ? region.bounds : viewportBounds();
  const previousTime = frames[Number(elements.range.value)]?.time;
  radarController?.pause();
  isLoadingRadar = true;
  setStatus(`Loading ${region.label} NOAA MRMS radar…`);
  elements.dataStatus.textContent = 'Requesting observation metadata…';

  try {
    const [nextFrames, alertCount] = await Promise.all([
      fetchRadarFrames({ force, bounds: imageBounds, width: imageWidth() }),
      fetchAlerts(region)
    ]);
    if (token !== loadingToken) return;
    frames = nextFrames;
    lastImageBounds = imageBounds;
    elements.title.textContent = region.label;
    elements.range.max = String(frames.length - 1);
    const previousIndex = previousTime ? frameIndexForTime(previousTime) : -1;
    const targetIndex = preserveTime && previousIndex >= 0 ? previousIndex : frames.length - 1;

    radarManager?.clear();
    radarManager = new CanvasRadarLayerManager(radarMap, elements.canvas, {
      opacity: Number(elements.opacity.value),
      maxCachedFrames: CONFIG.map.radarCacheSize,
      prefetchAhead: CONFIG.map.radarPrefetchAhead,
      onStateChange: ({ error }) => {
        if (error) elements.dataStatus.textContent = error;
      }
    });
    radarManager.setFrames(frames);
    const readyIndex = await radarManager.setFrame(targetIndex, { animate: false });
    if (readyIndex === null) {
      throw new Error('NOAA returned radar metadata, but the observation image could not be rendered.');
    }
    radarController = new RadarController({
      getFrameCount: () => frames.length,
      onFrame: (index, options) => radarManager.setFrame(index, options),
      onTick: updateFrameReadout,
      onState: ({ playing }) => { elements.play.textContent = playing ? 'Pause' : 'Play'; }
    });
    radarController.baseFps = CONFIG.map.radarFps;
    radarController.setSpeed(Number(elements.speed.value));
    radarController.currentIndex = targetIndex;
    updateFrameReadout(targetIndex);
    radarManager.prefetchFrom(targetIndex, CONFIG.map.radarPrefetchAhead);
    setStatus(`Updated ${region.label} radar · ${frames.length} observation frames`);
    if (alertCount !== null) elements.dataStatus.textContent = `${elements.dataStatus.textContent} · ${alertCount} active NWS alert${alertCount === 1 ? '' : 's'}`;
  } catch (error) {
    if (token !== loadingToken) return;
    setStatus(`Radar unavailable: ${error.message}`, true);
    elements.dataStatus.textContent = 'The previous radar frame, if present, remains on screen.';
  } finally {
    if (token === loadingToken) isLoadingRadar = false;
  }
}

async function refreshViewportRadar() {
  if (isLoadingRadar || !radarMap || !radarManager || !frames.length) return;
  const imageBounds = viewportBounds();
  if (!shouldRefreshViewport(imageBounds)) return;
  const token = ++viewportRefreshToken;
  const previousTime = frames[Number(elements.range.value)]?.time;
  elements.dataStatus.textContent = 'Updating MRMS detail for the current map view…';
  try {
    const nextFrames = await fetchRadarFrames({ bounds: imageBounds, width: imageWidth() });
    if (token !== viewportRefreshToken) return;
    frames = nextFrames;
    lastImageBounds = imageBounds;
    radarManager.setFrames(frames);
    const previousIndex = previousTime ? frameIndexForTime(previousTime) : -1;
    const targetIndex = previousIndex >= 0 ? previousIndex : frames.length - 1;
    const readyIndex = await radarManager.setFrame(targetIndex, { animate: false });
    if (readyIndex === null) throw new Error('The zoomed MRMS image could not be rendered.');
    radarController.currentIndex = targetIndex;
    elements.range.max = String(frames.length - 1);
    updateFrameReadout(targetIndex);
    elements.dataStatus.textContent = 'Fresh MRMS detail loaded for the current map view';
  } catch (error) {
    if (token === viewportRefreshToken) elements.dataStatus.textContent = `Radar detail update unavailable (${error.message})`;
  }
}

function scheduleViewportRefresh() {
  window.clearTimeout(viewportRefreshTimer);
  viewportRefreshTimer = window.setTimeout(() => refreshViewportRadar(), 700);
}

elements.region.addEventListener('change', () => {
  activeRegion = elements.region.value;
  loadRadar({ force: true, fit: true });
});
elements.prev.addEventListener('click', async () => { radarController?.pause(); await radarController?.step(-1); });
elements.next.addEventListener('click', async () => { radarController?.pause(); await radarController?.step(1); });
elements.latest.addEventListener('click', async () => { await loadRadar({ force: true }); });
elements.range.addEventListener('input', async (event) => { radarController?.pause(); await radarController?.setIndex(Number(event.target.value), false); });
elements.play.addEventListener('click', () => {
  if (!radarController) return;
  if (!radarController.playing) radarManager.prefetchAll();
  radarController.toggle();
});
elements.speed.addEventListener('change', () => radarController?.setSpeed(Number(elements.speed.value)));
elements.opacity.addEventListener('input', () => radarManager?.setOpacity(Number(elements.opacity.value)));
elements.alertsToggle.addEventListener('change', () => {
  if (elements.alertsToggle.checked) alertLayer.addTo(radarMap);
  else radarMap.removeLayer(alertLayer);
});
elements.fullscreen.addEventListener('click', async () => {
  if (document.fullscreenElement) await document.exitFullscreen();
  else if (elements.stage.requestFullscreen) await elements.stage.requestFullscreen();
  radarMap?.invalidateSize();
});
document.addEventListener('fullscreenchange', () => {
  elements.fullscreen.textContent = document.fullscreenElement ? 'Exit full screen' : 'Full screen';
  window.setTimeout(() => radarMap?.invalidateSize(), 80);
});
window.addEventListener('resize', () => {
  radarMap?.invalidateSize();
  scheduleViewportRefresh();
});
document.addEventListener('visibilitychange', () => { if (document.hidden) radarController?.pause(); });

refreshTimer = window.setInterval(() => loadRadar({ force: true, preserveTime: true }), 5 * 60 * 1000);
loadRadar({ fit: true });
