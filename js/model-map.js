const NDFD_TEMP_SERVICE = 'https://mapservices.weather.noaa.gov/raster/rest/services/NDFD/NDFD_temp/MapServer/export';
const NDFD_IMAGE_LAYERS = new Map([
  [0, 8],
  [3, 12],
  [6, 16],
  [9, 20],
  [12, 24],
  [15, 28],
  [18, 32],
  [21, 36],
  [24, 40]
]);
const NORTHEAST_BOUNDS = [[36.4, -82.5], [47.8, -64.2]];
const SOUTHERN_NEW_ENGLAND_BOUNDS = [[40.6, -74.2], [43.2, -69.7]];

function selectedLocation() {
  try {
    const value = JSON.parse(localStorage.getItem('sne-active-location') || 'null');
    if (value && Number.isFinite(Number(value.lat)) && Number.isFinite(Number(value.lon))) return value;
  } catch {
    // Use the default map view when the saved location is malformed.
  }
  return { name: 'Hartford, CT', lat: 41.7658, lon: -72.6734 };
}

function buildExportUrl(bounds, imageLayerId, width, height) {
  const southWest = bounds.getSouthWest();
  const northEast = bounds.getNorthEast();
  const params = new URLSearchParams({
    bbox: `${southWest.lng},${southWest.lat},${northEast.lng},${northEast.lat}`,
    bboxSR: '4326',
    imageSR: '4326',
    size: `${Math.max(640, Math.min(width, 1600))},${Math.max(320, Math.min(height, 1000))}`,
    imageDpi: '96',
    format: 'png32',
    transparent: 'true',
    layers: `show:${imageLayerId}`,
    time: `${Date.now()}`,
    f: 'image'
  });
  return `${NDFD_TEMP_SERVICE}?${params.toString()}`;
}

export function createNdfdViewer({ mapElement, statusElement, timeElement, locationElement }) {
  if (!mapElement || typeof L === 'undefined') {
    statusElement.textContent = 'Spatial map unavailable in this browser.';
    return null;
  }

  const map = L.map(mapElement, { zoomControl: false, minZoom: 4, maxZoom: 10 }).fitBounds(NORTHEAST_BOUNDS);
  L.control.zoom({ position: 'topright' }).addTo(map);
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    attribution: '&copy; OpenStreetMap contributors'
  }).addTo(map);

  let overlay = null;
  let marker = null;
  let currentHour = 3;
  let pendingUpdate = 0;

  function updateMarker(location = selectedLocation()) {
    if (!Number.isFinite(Number(location.lat)) || !Number.isFinite(Number(location.lon))) return;
    marker?.remove();
    marker = L.circleMarker([Number(location.lat), Number(location.lon)], {
      radius: 7,
      color: '#101c2b',
      weight: 3,
      fillColor: '#e3b878',
      fillOpacity: 1
    }).addTo(map);
    marker.bindTooltip(location.name || 'Selected location', { direction: 'top', offset: [0, -6] });
  }

  async function updateOverlay(hour = currentHour) {
    currentHour = Number(hour);
    const layerId = NDFD_IMAGE_LAYERS.get(currentHour) || NDFD_IMAGE_LAYERS.get(3);
    const bounds = map.getBounds();
    const url = buildExportUrl(bounds, layerId, mapElement.clientWidth, mapElement.clientHeight);
    const nextOverlay = L.imageOverlay(url, bounds, { opacity: .82, interactive: false, crossOrigin: true });
    nextOverlay.addTo(map);
    overlay?.remove();
    overlay = nextOverlay;
    timeElement.textContent = `Forecast hour +${currentHour}`;
    statusElement.textContent = `NWS / NDFD · 2 m temperature · +${currentHour}h`;
  }

  function scheduleUpdate() {
    window.clearTimeout(pendingUpdate);
    pendingUpdate = window.setTimeout(() => updateOverlay(currentHour), 260);
  }

  updateMarker();
  updateOverlay();
  map.on('moveend', scheduleUpdate);
  window.addEventListener('resize', () => map.invalidateSize());

  return {
    setHour: updateOverlay,
    setLocation(location) {
      updateMarker(location);
      map.setView([Number(location.lat), Number(location.lon)], Math.max(map.getZoom(), 6));
    },
    setRegion(region) {
      map.fitBounds(region === 'southern-new-england' ? SOUTHERN_NEW_ENGLAND_BOUNDS : NORTHEAST_BOUNDS);
    },
    setOpacity(value) {
      overlay?.setOpacity(Number(value));
    },
    play({ onFrame } = {}) {
      let frame = currentHour;
      const timer = window.setInterval(() => {
        frame = frame >= 24 ? 0 : frame + 3;
        updateOverlay(frame);
        onFrame?.(frame);
        if (frame === 0) window.clearInterval(timer);
      }, 1500);
      return () => window.clearInterval(timer);
    },
    resize() {
      map.invalidateSize();
      scheduleUpdate();
    }
  };
}
