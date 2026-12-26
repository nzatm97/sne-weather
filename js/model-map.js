import { MODEL_CATALOG, getModelCatalogEntry } from './forecast/modelCatalog.js?v=20261225-snezweather-6';

const NDFD_TEMP_SERVICE = 'https://mapservices.weather.noaa.gov/raster/rest/services/NDFD/NDFD_temp/MapServer/export';
const OPEN_METEO_ENDPOINT = 'https://api.open-meteo.com/v1/forecast';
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

const REGIONS = {
  northeast: {
    label: 'Northeast U.S.',
    bounds: [[36.4, -82.5], [47.8, -64.2]],
    rows: 12,
    columns: 16
  },
  'southern-new-england': {
    label: 'Southern New England',
    bounds: [[40.6, -74.2], [43.2, -69.7]],
    rows: 10,
    columns: 14
  }
};

const FIELD_CONFIG = {
  temperature: {
    label: '2 m temperature',
    unit: '°F',
    apiField: 'temperature_2m',
    range: [-10, 80],
    decimals: 0,
    colors: ['#315d9b', '#71b5d5', '#f2f5f7', '#e3b878', '#d46750']
  },
  apparentTemp: {
    label: 'Feels like',
    unit: '°F',
    apiField: 'apparent_temperature',
    range: [-15, 80],
    decimals: 0,
    colors: ['#315d9b', '#71b5d5', '#f2f5f7', '#e3b878', '#d46750']
  },
  dewPoint: {
    label: 'Dew point',
    unit: '°F',
    apiField: 'dew_point_2m',
    range: [-20, 70],
    decimals: 0,
    colors: ['#35548d', '#68a9c4', '#f2f5f7', '#8fbc9f', '#64988a']
  },
  windSpeedMph: {
    label: 'Wind speed',
    unit: 'mph',
    apiField: 'wind_speed_10m',
    range: [0, 50],
    decimals: 0,
    colors: ['#183b5c', '#5398c6', '#f2f5f7', '#e3b878', '#d46750']
  },
  windGustMph: {
    label: 'Wind gusts',
    unit: 'mph',
    apiField: 'wind_gusts_10m',
    range: [0, 70],
    decimals: 0,
    colors: ['#183b5c', '#5398c6', '#f2f5f7', '#e3b878', '#d46750']
  },
  pressureMsl: {
    label: 'Sea-level pressure',
    unit: 'hPa',
    apiField: 'pressure_msl',
    range: [980, 1045],
    decimals: 0,
    colors: ['#6c4a9e', '#5398c6', '#f2f5f7', '#e3b878', '#c85c4b']
  },
  precipAmountIn: {
    label: 'Hourly precipitation',
    unit: 'in',
    apiField: 'precipitation',
    range: [0, .5],
    decimals: 2,
    colors: ['#1b2b3e', '#5398c6', '#64988a', '#e3b878', '#d46750']
  },
  snowAmountIn: {
    label: 'Snowfall',
    unit: 'in',
    apiField: 'snowfall',
    range: [0, 2],
    decimals: 2,
    colors: ['#1b2b3e', '#71b5d5', '#f2f5f7', '#a98cdb', '#ffffff']
  },
  temperature500hPa: {
    label: '500-hPa temperature',
    unit: '°F',
    apiField: 'temperature_500hPa',
    range: [-70, 50],
    decimals: 0,
    colors: ['#315d9b', '#71b5d5', '#f2f5f7', '#e3b878', '#d46750']
  },
  height500hPa: {
    label: '500-hPa geopotential height',
    unit: 'm',
    apiField: 'geopotential_height_500hPa',
    range: [4800, 6000],
    decimals: 0,
    colors: ['#35548d', '#68a9c4', '#f2f5f7', '#e3b878', '#d46750']
  },
  temperature850hPa: {
    label: '850-hPa temperature',
    unit: '°F',
    apiField: 'temperature_850hPa',
    range: [-10, 80],
    decimals: 0,
    colors: ['#315d9b', '#71b5d5', '#f2f5f7', '#e3b878', '#d46750']
  },
  windSpeed300hPa: {
    label: '300-hPa wind speed',
    unit: 'mph',
    apiField: 'wind_speed_300hPa',
    range: [0, 180],
    decimals: 0,
    colors: ['#183b5c', '#5398c6', '#f2f5f7', '#e3b878', '#d46750']
  },
  cape: {
    label: 'Surface CAPE',
    unit: 'J/kg',
    apiField: 'cape',
    range: [0, 4000],
    decimals: 0,
    colors: ['#1b2b3e', '#5398c6', '#64988a', '#e3b878', '#d46750']
  }
};

const SUPPORTED_MAP_MODELS = [
  { id: 'ndfd', label: 'NWS / NDFD', kind: 'official', apiModel: null },
  ...MODEL_CATALOG
    .filter((model) => model.status === 'supported' && model.mapModel)
    .map((model) => ({ id: model.id, label: model.label, kind: 'open-meteo', apiModel: model.mapModel }))
];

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

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function hexToRgb(hex) {
  const value = hex.replace('#', '');
  return [0, 2, 4].map((offset) => Number.parseInt(value.slice(offset, offset + 2), 16));
}

function rgbToHex(rgb) {
  return `#${rgb.map((value) => Math.round(value).toString(16).padStart(2, '0')).join('')}`;
}

function colorFor(value, field) {
  const number = Number(value);
  if (!Number.isFinite(number)) return '#51697b';
  const ratio = clamp((number - field.range[0]) / (field.range[1] - field.range[0]), 0, 1);
  const scaled = ratio * (field.colors.length - 1);
  const index = Math.min(field.colors.length - 2, Math.floor(scaled));
  const mix = scaled - index;
  const start = hexToRgb(field.colors[index]);
  const end = hexToRgb(field.colors[index + 1]);
  return rgbToHex(start.map((component, idx) => component + ((end[idx] - component) * mix)));
}

function formatValue(value, field) {
  if (!Number.isFinite(Number(value))) return 'Unavailable';
  return `${Number(value).toFixed(field.decimals)} ${field.unit}`;
}

function createGrid(regionId, modelId = '') {
  const constrainedRegion = regionId === 'northeast' && ['rrfs', 'nbm'].includes(modelId)
    ? 'southern-new-england'
    : regionId;
  const region = REGIONS[constrainedRegion] || REGIONS.northeast;
  const [[south, west], [north, east]] = region.bounds;
  const latStep = (north - south) / region.rows;
  const lonStep = (east - west) / region.columns;
  const points = [];
  const cells = [];

  for (let row = 0; row < region.rows; row += 1) {
    for (let column = 0; column < region.columns; column += 1) {
      const cellSouth = south + (row * latStep);
      const cellNorth = cellSouth + latStep;
      const cellWest = west + (column * lonStep);
      const cellEast = cellWest + lonStep;
      points.push({ lat: (cellSouth + cellNorth) / 2, lon: (cellWest + cellEast) / 2 });
      cells.push({ bounds: [[cellSouth, cellWest], [cellNorth, cellEast]] });
    }
  }

  return { region, regionId: constrainedRegion, points, cells };
}

function buildGridUrl(modelId, field, grid) {
  const params = new URLSearchParams({
    latitude: grid.points.map((point) => point.lat.toFixed(4)).join(','),
    longitude: grid.points.map((point) => point.lon.toFixed(4)).join(','),
    models: modelId,
    hourly: field.apiField,
    forecast_hours: '25',
    timezone: 'America/New_York',
    timeformat: 'unixtime',
    temperature_unit: 'fahrenheit',
    wind_speed_unit: 'mph',
    precipitation_unit: 'inch',
    cell_selection: 'nearest'
  });
  return `${OPEN_METEO_ENDPOINT}?${params.toString()}`;
}

function responseLocations(data) {
  return Array.isArray(data) ? data : [data];
}

function valueAtHour(location, field, hour) {
  const values = location?.hourly?.[field.apiField] || [];
  const index = clamp(Math.round(Number(hour)), 0, Math.max(values.length - 1, 0));
  return Number(values[index]);
}

function modelLabel(modelId) {
  return SUPPORTED_MAP_MODELS.find((model) => model.id === modelId)?.label || modelId;
}

export function getModelMapOptions() {
  return SUPPORTED_MAP_MODELS.map(({ id, label }) => ({ id, label }));
}

export function createModelViewer({
  mapElement,
  statusElement,
  timeElement,
  titleElement,
  sourceNoteElement,
  legendUnitElement,
  legendLabelsElement,
  locationElement,
  initialModel = 'ndfd'
}) {
  if (!mapElement || typeof L === 'undefined') {
    statusElement.textContent = 'Interactive map library could not be loaded.';
    return null;
  }

  const map = L.map(mapElement, { zoomControl: false, minZoom: 4, maxZoom: 10 }).fitBounds(REGIONS.northeast.bounds);
  L.control.zoom({ position: 'topright' }).addTo(map);
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    attribution: '&copy; OpenStreetMap contributors'
  }).addTo(map);

  let overlay = null;
  let fieldLayer = L.layerGroup().addTo(map);
  let marker = null;
  let currentHour = 3;
  let currentRegion = 'northeast';
  let currentModel = SUPPORTED_MAP_MODELS.some((model) => model.id === initialModel) ? initialModel : 'ndfd';
  let currentProduct = 'temperature';
  let pendingUpdate = 0;
  let requestToken = 0;
  let fieldDataKey = '';
  let fieldData = null;

  function updateTitle() {
    const field = FIELD_CONFIG[currentProduct] || FIELD_CONFIG.temperature;
    const label = modelLabel(currentModel);
    titleElement.textContent = `${label} ${field.label}`;
    legendUnitElement.textContent = field.unit;
    const labels = [field.range[0], field.range[0] + ((field.range[1] - field.range[0]) * .33), field.range[0] + ((field.range[1] - field.range[0]) * .66), field.range[1]];
    legendLabelsElement.innerHTML = labels.map((value) => `<span>${field.decimals ? Number(value).toFixed(field.decimals) : Math.round(value)}</span>`).join('');
    legendLabelsElement.previousElementSibling.style.background = `linear-gradient(90deg, ${field.colors.join(', ')})`;
    if (sourceNoteElement) {
      sourceNoteElement.innerHTML = currentModel === 'ndfd'
        ? 'Source: <a href="https://www.weather.gov/gis/ndfd_metadata.html" target="_blank" rel="noopener">National Weather Service NDFD</a>. The NDFD spatial layer currently provides 2 m temperature guidance.'
        : `Source: <a href="https://open-meteo.com/en/docs" target="_blank" rel="noopener">Open-Meteo</a> ${label} model output. Each colored cell represents the selected variable from the nearest provider grid cell sampled at a regional coordinate. No values are interpolated between cells.`;
    }
    mapElement.classList.toggle('model-map--sampled-grid', currentModel !== 'ndfd');
  }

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

  function clearLayers() {
    overlay?.remove();
    overlay = null;
    fieldLayer.clearLayers();
  }

  function setReadout(field, hour, label = modelLabel(currentModel)) {
    timeElement.textContent = `Forecast hour +${hour}`;
    statusElement.textContent = `${label} · ${field.label} · +${hour}h`;
  }

  async function updateNdfd(hour = currentHour) {
    requestToken += 1;
    currentHour = Number(hour);
    const field = FIELD_CONFIG[currentProduct] || FIELD_CONFIG.temperature;
    updateTitle();
    clearLayers();
    if (currentProduct !== 'temperature') {
      statusElement.textContent = 'NWS / NDFD currently provides only the 2 m temperature map. Select another model for this product.';
      timeElement.textContent = `Forecast hour +${currentHour}`;
      return;
    }
    const layerId = NDFD_IMAGE_LAYERS.get(currentHour) || NDFD_IMAGE_LAYERS.get(3);
    const bounds = map.getBounds();
    const url = buildExportUrl(bounds, layerId, mapElement.clientWidth, mapElement.clientHeight);
    const nextOverlay = L.imageOverlay(url, bounds, { opacity: .82, interactive: false });
    nextOverlay.on('error', () => {
      statusElement.textContent = 'NWS / NDFD image service is unavailable right now.';
    });
    nextOverlay.addTo(map);
    overlay = nextOverlay;
    setReadout(field, currentHour, 'NWS / NDFD');
  }

  function renderModelField(grid, locations, field, model, hour) {
    fieldLayer.clearLayers();
    grid.cells.forEach((cell, index) => {
      const location = locations[index];
      const value = valueAtHour(location, field, hour);
      const rectangle = L.rectangle(cell.bounds, {
        stroke: false,
        fillColor: colorFor(value, field),
        fillOpacity: Number.isFinite(value) ? .72 : 0
      });
      if (Number.isFinite(value)) {
        const coordinate = location?.latitude && location?.longitude
          ? `${Number(location.latitude).toFixed(2)}°, ${Number(location.longitude).toFixed(2)}°`
          : 'model grid cell';
        rectangle.bindTooltip(`${model.label}<br>${field.label}: <strong>${formatValue(value, field)}</strong><br><small>${coordinate}</small>`, { sticky: true });
      }
      rectangle.addTo(fieldLayer);
    });
    const coverageNote = grid.regionId === currentRegion ? '' : ` · ${grid.region.label} coverage`;
    setReadout(field, hour, `${model.label}${coverageNote} · ${grid.points.length} sampled cells`);
  }

  async function updateModelField(hour = currentHour) {
    currentHour = Number(hour);
    const field = FIELD_CONFIG[currentProduct] || FIELD_CONFIG.temperature;
    const model = SUPPORTED_MAP_MODELS.find((item) => item.id === currentModel);
    if (!model?.apiModel) return updateNdfd(currentHour);

    const dataKey = `${currentModel}|${currentProduct}|${currentRegion}`;
    if (fieldData && fieldDataKey === dataKey) {
      renderModelField(fieldData.grid, fieldData.locations, field, model, currentHour);
      return;
    }

    const token = ++requestToken;
    const grid = createGrid(currentRegion, currentModel);
    if (grid.regionId !== currentRegion) map.fitBounds(grid.region.bounds);
    updateTitle();
    clearLayers();
    statusElement.textContent = `Loading ${model.label} ${field.label} grid…`;
    try {
      const response = await fetch(buildGridUrl(model.apiModel, field, grid));
      const data = await response.json();
      if (!response.ok) throw new Error(data.reason || `Request failed (${response.status})`);
      if (token !== requestToken) return;

      const locations = responseLocations(data);
      fieldDataKey = dataKey;
      fieldData = { grid, locations };
      renderModelField(grid, locations, field, model, currentHour);
    } catch (error) {
      if (token !== requestToken) return;
      statusElement.textContent = `${model.label} field unavailable: ${error.message}`;
    }
  }

  function updateField(hour = currentHour) {
    return currentModel === 'ndfd' ? updateNdfd(hour) : updateModelField(hour);
  }

  function scheduleNdfdUpdate() {
    window.clearTimeout(pendingUpdate);
    if (currentModel !== 'ndfd') return;
    pendingUpdate = window.setTimeout(() => updateNdfd(currentHour), 260);
  }

  updateMarker();
  updateTitle();
  updateField();
  map.on('moveend', scheduleNdfdUpdate);
  window.addEventListener('resize', () => map.invalidateSize());

  return {
    setHour(hour) {
      updateField(hour);
    },
    setLocation(location) {
      updateMarker(location);
      map.setView([Number(location.lat), Number(location.lon)], Math.max(map.getZoom(), 6));
    },
    setModel(modelId) {
      if (!SUPPORTED_MAP_MODELS.some((model) => model.id === modelId)) return;
      currentModel = modelId;
      fieldData = null;
      updateField(currentHour);
    },
    setProduct(productId) {
      if (!FIELD_CONFIG[productId]) return;
      currentProduct = productId;
      fieldData = null;
      updateField(currentHour);
    },
    setRegion(regionId) {
      currentRegion = REGIONS[regionId] ? regionId : 'northeast';
      fieldData = null;
      map.fitBounds(REGIONS[currentRegion].bounds);
      if (currentModel !== 'ndfd') updateField(currentHour);
    },
    setOpacity(value) {
      overlay?.setOpacity(Number(value));
      fieldLayer.eachLayer((layer) => layer.setStyle?.({ fillOpacity: Number(value) * .88 }));
    },
    play({ onFrame } = {}) {
      let frame = currentHour;
      const timer = window.setInterval(() => {
        frame = frame >= 24 ? 0 : frame + 3;
        updateField(frame);
        onFrame?.(frame);
        if (frame === 0) window.clearInterval(timer);
      }, 1500);
      return () => window.clearInterval(timer);
    },
    resize() {
      map.invalidateSize();
      if (currentModel === 'ndfd') scheduleNdfdUpdate();
    }
  };
}
