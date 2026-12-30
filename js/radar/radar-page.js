import { CONFIG } from '../config.js?v=20261229-radar-gl-3';
import { fetchRadarFrames, formatRadarAge, formatRadarDateTime, formatRadarFrameLabel } from './frameFetcher.js?v=20261229-radar-gl-3';
import { createRadarMap } from './maplibreRadarMap.js?v=20261229-radar-gl-3';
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
let radarController = null;
let frames = [];
let refreshTimer = null;
let isLoadingRadar = false;
let activeRegion = 'conus';
let loadingToken = 0;
const alertCache = new Map();

function setStatus(message, isError = false) {
  elements.status.textContent = message;
  elements.status.classList.toggle('error', isError);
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

function updateFrameReadout(index) {
  const frame = frames[index];
  if (!frame) return;
  elements.range.value = String(index);
  elements.frameLabel.textContent = formatRadarFrameLabel(frame);
  elements.observation.textContent = formatRadarDateTime(frame.time);
  elements.age.textContent = formatRadarAge(frame.time);
  elements.age.dataset.stale = ((Date.now() - (frame.time * 1000)) / 60000) > 15 ? 'true' : 'false';
  elements.ingest.textContent = frame.ingestTime ? formatRadarDateTime(frame.ingestTime) : 'Not reported';
  elements.dataStatus.textContent = elements.age.dataset.stale === 'true'
    ? 'Observation is older than 15 minutes'
    : 'NOAA MRMS tiles follow the current map view';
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
    elements.dataStatus.textContent = `Radar loaded; NWS alerts unavailable (${error.message})`;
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
    onError: () => {
      elements.dataStatus.textContent = 'NOAA MRMS tile warning: some map tiles could not load; pan or zoom to retry.';
    },
    onFrameIdle: () => {
      if (isLoadingRadar) return;
      elements.dataStatus.textContent = 'NOAA MRMS WMS tiles follow the current map view';
    }
  });
  await radarMap.ready();
  // Keep the visible control and renderer synchronized when the default changes.
  radarMap.setOpacity(Number(elements.opacity.value));
  return true;
}

function fitMapToRegion(region) {
  radarMap?.fitBounds(region.bounds, { maxZoom: region.maxZoom });
}

async function loadRadar({ force = false, preserveTime = false, fit = false } = {}) {
  if (!(await ensureMap())) return;
  const token = ++loadingToken;
  const region = REGIONS[activeRegion];
  if (fit) fitMapToRegion(region);
  const previousTime = frames[Number(elements.range.value)]?.time;
  radarController?.pause();
  isLoadingRadar = true;
  setStatus(`Loading ${region.label} NOAA MRMS radar…`);
  elements.dataStatus.textContent = 'Loading NOAA MRMS frame catalog and map tiles…';

  try {
    const nextFrames = await fetchRadarFrames({ force });
    if (token !== loadingToken) return;
    frames = nextFrames;
    elements.title.textContent = region.label;
    elements.range.max = String(frames.length - 1);
    const previousIndex = previousTime ? frameIndexForTime(previousTime) : -1;
    const targetIndex = preserveTime && previousIndex >= 0 ? previousIndex : frames.length - 1;
    const ready = await radarMap.setFrame(frames[targetIndex], { preload: prefetchFrames(targetIndex) });
    if (!ready) throw new Error('NOAA returned radar metadata, but the MRMS map source could not be mounted.');

    radarController = new RadarController({
      getFrameCount: () => frames.length,
      onFrame: async (index) => {
        const ready = await radarMap.setFrame(frames[index], { preload: prefetchFrames(index) });
        return ready ? index : radarController?.currentIndex ?? index;
      },
      onTick: updateFrameReadout,
      onState: ({ playing }) => { elements.play.textContent = playing ? 'Pause' : 'Play'; }
    });
    radarController.baseFps = CONFIG.map.radarFps;
    radarController.setSpeed(Number(elements.speed.value));
    radarController.currentIndex = targetIndex;
    updateFrameReadout(targetIndex);
    setStatus(`Updated ${region.label} radar · ${frames.length} observation frames`);
    elements.dataStatus.textContent = 'NOAA MRMS WMS tiles follow the current map view';
    fetchAlerts(region).then((alertCount) => {
      if (token !== loadingToken || alertCount === null) return;
      elements.dataStatus.textContent = `${elements.dataStatus.textContent} · ${alertCount} active NWS alert${alertCount === 1 ? '' : 's'}`;
    });
  } catch (error) {
    if (token !== loadingToken) return;
    setStatus(`Radar unavailable: ${error.message}`, true);
    elements.dataStatus.textContent = 'The previous radar frame, if present, remains on screen.';
  } finally {
    if (token === loadingToken) isLoadingRadar = false;
  }
}

elements.region.addEventListener('change', () => {
  activeRegion = elements.region.value;
  loadRadar({ preserveTime: true, fit: true });
});
elements.prev.addEventListener('click', async () => { radarController?.pause(); await radarController?.step(-1); });
elements.next.addEventListener('click', async () => { radarController?.pause(); await radarController?.step(1); });
elements.latest.addEventListener('click', async () => { await loadRadar({ force: true }); });
elements.range.addEventListener('input', async (event) => { radarController?.pause(); await radarController?.setIndex(Number(event.target.value), false); });
elements.play.addEventListener('click', () => {
  if (!radarController) return;
  radarController.toggle();
});
elements.speed.addEventListener('change', () => radarController?.setSpeed(Number(elements.speed.value)));
elements.opacity.addEventListener('input', () => radarMap?.setOpacity(Number(elements.opacity.value)));
elements.alertsToggle.addEventListener('change', () => radarMap?.setAlertsVisible(elements.alertsToggle.checked));
elements.fullscreen.addEventListener('click', async () => {
  if (document.fullscreenElement) await document.exitFullscreen();
  else if (elements.stage.requestFullscreen) await elements.stage.requestFullscreen();
  radarMap?.resize();
});
document.addEventListener('fullscreenchange', () => {
  elements.fullscreen.textContent = document.fullscreenElement ? 'Exit full screen' : 'Full screen';
  window.setTimeout(() => radarMap?.resize(), 80);
});
window.addEventListener('resize', () => radarMap?.resize());
document.addEventListener('visibilitychange', () => { if (document.hidden) radarController?.pause(); });

refreshTimer = window.setInterval(() => loadRadar({ force: true, preserveTime: true }), 5 * 60 * 1000);
loadRadar({ fit: true });
