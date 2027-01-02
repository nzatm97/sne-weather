import { Map as MapLibreMap, Marker, NavigationControl } from '../assets/vendor/maplibre-gl.mjs';
import { MODEL_CATALOG } from './forecast/modelCatalog.js?v=20261229-science-3';
import {
  formatValidTime,
  getArtifactRuns,
  getArtifactTimeline,
  getArtifactRunTimeIssues,
  getLiveRunOption,
  getRunOptions,
  LIVE_MODEL_RUN_ID,
  nearestArtifactFrame,
  resolveArtifactUrl,
  validTimeFromLocations
} from './model-run.js?v=20261231-model-pipeline-1';

const NDFD_TEMP_SERVICE = 'https://mapservices.weather.noaa.gov/raster/rest/services/NDFD/NDFD_temp/MapServer/export';
const OPEN_METEO_ENDPOINT = 'https://api.open-meteo.com/v1/forecast';
const NDFD_IMAGE_LAYERS = new Map([[0, 8], [3, 12], [6, 16], [9, 20], [12, 24], [15, 28], [18, 32], [21, 36], [24, 40]]);
const GRID_BATCH_SIZE = 256;
const GRID_REQUEST_GAP_MS = 350;
const MODEL_FIELD_CACHE_TTL_MS = 15 * 60 * 1000;
const LIVE_MODEL_HORIZON_HOURS = 72;
const LIVE_MODEL_STEP_HOURS = 3;
const NDFD_SOURCE_ID = 'snezweather-ndfd-temperature';
const NDFD_LAYER_ID = 'snezweather-ndfd-temperature-layer';
const ARTIFACT_SOURCE_ID = 'snezweather-model-artifact';
const ARTIFACT_LAYER_ID = 'snezweather-model-artifact-layer';
const ARTIFACT_WIND_SOURCE_ID = 'snezweather-model-artifact-wind';
const ARTIFACT_WIND_LAYER_ID = 'snezweather-model-artifact-wind-layer';
const ARTIFACT_CONTOUR_SOURCE_ID = 'snezweather-model-artifact-contours';
const ARTIFACT_CONTOUR_LAYER_ID = 'snezweather-model-artifact-contours-layer';
const MODEL_DOMAIN_FILL_SOURCE_ID = 'snezweather-model-domain-fill';
const MODEL_DOMAIN_FILL_LAYER_ID = 'snezweather-model-domain-fill-layer';
const MODEL_DOMAIN_MASK_SOURCE_ID = 'snezweather-model-domain-mask';
const MODEL_DOMAIN_MASK_LAYER_ID = 'snezweather-model-domain-mask-layer';
const MODEL_BOUNDARIES_SOURCE_ID = 'snezweather-model-cartopy-boundaries';
const MODEL_BOUNDARY_LAYER_IDS = [
  'snezweather-model-cartopy-coastline',
  'snezweather-model-cartopy-state',
  'snezweather-model-cartopy-border'
];
const MODEL_ROAD_LAYER_IDS = [
  'snezweather-model-major-road-casing',
  'snezweather-model-major-road-line'
];
const MODEL_BASEMAP_STYLE = 'https://tiles.openfreemap.org/styles/dark';
const modelFieldCache = new Map();
let gridRequestTail = Promise.resolve();
let nextGridRequestAt = 0;

const REGIONS = {
  lower48: {
    label: 'Lower 48',
    bounds: [[24.396308, -124.848974], [49.384358, -66.885444]],
    // A national overview is intentionally lighter than a regional detail
    // field. It keeps the first load usable while preserving the geographic
    // context; regional presets provide denser samples when zoomed in.
    gridStep: 1.5
  },
  northeast: {
    label: 'Northeast U.S.',
    bounds: [[36.4, -82.5], [47.8, -64.2]],
    gridStep: .75
  },
  'southern-new-england': {
    label: 'Southern New England',
    bounds: [[40.6, -74.2], [43.2, -69.7]],
    gridStep: .5
  }
};

function currentLocationRegion(location = selectedLocation()) {
  const [[south, west], [north, east]] = REGIONS.lower48.bounds;
  const latPadding = 2.15;
  const lonPadding = 3.05;
  return {
    label: `Current location · ${location.name || 'selected location'}`,
    bounds: [
      [Math.max(south, Number(location.lat) - latPadding), Math.max(west, Number(location.lon) - lonPadding)],
      [Math.min(north, Number(location.lat) + latPadding), Math.min(east, Number(location.lon) + lonPadding)]
    ],
    gridStep: .4
  };
}

function getRegion(regionId = 'lower48', location = selectedLocation()) {
  if (regionId === 'current-location') return currentLocationRegion(location);
  return REGIONS[regionId] || REGIONS.lower48;
}

// A fixed temperature ramp with a deliberate neutral transition near 32°F.
// The numeric positions are shared by the map fill, probe colors, and legend
// so changing forecast hours cannot change the meaning of a color.
const TEMPERATURE_COLOR_STOPS = [
  [-10, '#7b1fa2'],
  [0, '#3949ab'],
  [10, '#1976d2'],
  [20, '#22a7d6'],
  [30, '#a7dce8'],
  [32, '#f4f5f1'],
  [40, '#b7d87a'],
  [50, '#f4d35e'],
  [60, '#f29f3d'],
  [70, '#e4572e'],
  [80, '#b71c1c']
];
const TEMPERATURE_COLORS = TEMPERATURE_COLOR_STOPS.map(([, color]) => color);

const FIELD_CONFIG = {
  temperature: {
    label: '2 m temperature', unit: '°F', apiFields: ['temperature_2m'], range: [-10, 80], decimals: 0,
    colorStops: TEMPERATURE_COLOR_STOPS, colors: TEMPERATURE_COLORS, legendValues: [-10, 0, 32, 80], contourInterval: 10, vector: ['wind_speed_10m', 'wind_direction_10m']
  },
  apparentTemp: {
    label: 'Feels like', unit: '°F', apiFields: ['apparent_temperature'], range: [-15, 80], decimals: 0,
    colors: ['#315d9b', '#71b5d5', '#f2f5f7', '#e3b878', '#d46750'], contourInterval: 10
  },
  dewPoint: {
    label: 'Dew point', unit: '°F', apiFields: ['dew_point_2m'], range: [-20, 70], decimals: 0,
    colors: ['#35548d', '#68a9c4', '#f2f5f7', '#8fbc9f', '#64988a'], contourInterval: 10
  },
  windSpeedMph: {
    label: 'Wind speed', unit: 'mph', apiFields: ['wind_speed_10m'], range: [0, 50], decimals: 0,
    colors: ['#183b5c', '#5398c6', '#f2f5f7', '#e3b878', '#d46750'], contourInterval: 10, vector: ['wind_speed_10m', 'wind_direction_10m']
  },
  windGustMph: {
    label: 'Wind gusts', unit: 'mph', apiFields: ['wind_gusts_10m'], range: [0, 70], decimals: 0,
    colors: ['#183b5c', '#5398c6', '#f2f5f7', '#e3b878', '#d46750'], contourInterval: 10
  },
  pressureMsl: {
    label: 'Mean sea-level pressure', unit: 'hPa', apiFields: ['pressure_msl'], range: [980, 1045], decimals: 0,
    colors: ['#6c4a9e', '#5398c6', '#f2f5f7', '#e3b878', '#c85c4b'], contourInterval: 4, vector: ['wind_speed_10m', 'wind_direction_10m']
  },
  precipAmountIn: {
    label: 'Hourly precipitation', unit: 'in', apiFields: ['precipitation'], range: [0, .5], decimals: 2,
    colors: ['#1b2b3e', '#5398c6', '#64988a', '#e3b878', '#d46750'], contourInterval: .1
  },
  snowAmountIn: {
    label: 'Snowfall', unit: 'in', apiFields: ['snowfall'], range: [0, 2], decimals: 2,
    colors: ['#1b2b3e', '#71b5d5', '#f2f5f7', '#a98cdb', '#ffffff'], contourInterval: .25
  },
  temperature500hPa: {
    label: '500-hPa temperature', unit: '°F', apiFields: ['temperature_500hPa', 'geopotential_height_500hPa'], range: [-70, 50], decimals: 0,
    colors: ['#315d9b', '#71b5d5', '#f2f5f7', '#e3b878', '#d46750'], contourInterval: 10, heightField: 'geopotential_height_500hPa', vector: ['wind_speed_500hPa', 'wind_direction_500hPa']
  },
  height500hPa: {
    label: '500-hPa geopotential height', unit: 'm', apiFields: ['geopotential_height_500hPa'], range: [4800, 6000], decimals: 0,
    colors: ['#35548d', '#68a9c4', '#f2f5f7', '#e3b878', '#d46750'], contourInterval: 60, vector: ['wind_speed_500hPa', 'wind_direction_500hPa']
  },
  temperature850hPa: {
    label: '850-hPa temperature', unit: '°F', apiFields: ['temperature_850hPa', 'geopotential_height_850hPa'], range: [-10, 80], decimals: 0,
    colorStops: TEMPERATURE_COLOR_STOPS, colors: TEMPERATURE_COLORS, legendValues: [-10, 0, 32, 80], contourInterval: 5, heightField: 'geopotential_height_850hPa', vector: ['wind_speed_850hPa', 'wind_direction_850hPa']
  },
  windSpeed300hPa: {
    label: '300-hPa wind speed', unit: 'mph', apiFields: ['wind_speed_300hPa', 'geopotential_height_300hPa'], range: [0, 180], decimals: 0,
    colors: ['#183b5c', '#5398c6', '#f2f5f7', '#e3b878', '#d46750'], contourInterval: 30, heightField: 'geopotential_height_300hPa', vector: ['wind_speed_300hPa', 'wind_direction_300hPa']
  },
  humidity700hPa: {
    label: '700-hPa relative humidity', unit: '%', apiFields: ['relative_humidity_700hPa', 'geopotential_height_700hPa'], range: [0, 100], decimals: 0,
    colors: ['#1b2b3e', '#5398c6', '#64988a', '#e3b878', '#f2f5f7'], contourInterval: 10, heightField: 'geopotential_height_700hPa', vector: ['wind_speed_700hPa', 'wind_direction_700hPa']
  },
  cape: {
    label: 'Surface CAPE', unit: 'J/kg', apiFields: ['cape'], range: [0, 4000], decimals: 0,
    colors: ['#1b2b3e', '#5398c6', '#64988a', '#e3b878', '#d46750'], contourInterval: 500
  }
};

const SUPPORTED_MAP_MODELS = [
  { id: 'ndfd', label: 'NWS / NDFD', kind: 'official', apiModel: null },
  ...MODEL_CATALOG.filter((model) => model.status === 'supported' && model.mapModel)
    .map((model) => ({ id: model.id, label: model.label, kind: 'open-meteo', apiModel: model.mapModel }))
];

function selectedLocation() {
  try {
    const value = JSON.parse(localStorage.getItem('sne-active-location') || 'null');
    if (value && Number.isFinite(Number(value.lat)) && Number.isFinite(Number(value.lon))) return value;
  } catch {
    // Fall through to the configured default.
  }
  return { name: 'Hartford, CT', lat: 41.7658, lon: -72.6734 };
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
  if (Array.isArray(field.colorStops) && field.colorStops.length >= 2) {
    const stops = field.colorStops;
    if (number <= stops[0][0]) return stops[0][1];
    if (number >= stops[stops.length - 1][0]) return stops[stops.length - 1][1];
    let index = 0;
    while (index < stops.length - 2 && number > stops[index + 1][0]) index += 1;
    const [startValue, startColor] = stops[index];
    const [endValue, endColor] = stops[index + 1];
    const mix = clamp((number - startValue) / (endValue - startValue), 0, 1);
    const start = hexToRgb(startColor);
    const end = hexToRgb(endColor);
    return rgbToHex(start.map((component, idx) => component + ((end[idx] - component) * mix)));
  }
  const ratio = clamp((number - field.range[0]) / (field.range[1] - field.range[0]), 0, 1);
  const scaled = ratio * (field.colors.length - 1);
  const index = Math.min(field.colors.length - 2, Math.floor(scaled));
  const mix = scaled - index;
  const start = hexToRgb(field.colors[index]);
  const end = hexToRgb(field.colors[index + 1]);
  return rgbToHex(start.map((component, idx) => component + ((end[idx] - component) * mix)));
}

function colorRgbFor(value, field) {
  return hexToRgb(colorFor(value, field));
}

function formatValue(value, field) {
  if (!Number.isFinite(value)) return 'Unavailable';
  return `${value.toFixed(field.decimals)} ${field.unit}`;
}

function axisBracket(axis, coordinate) {
  if (!Array.isArray(axis) || axis.length < 2 || !Number.isFinite(Number(coordinate))) return null;
  const values = axis.map(Number);
  if (values.some((value) => !Number.isFinite(value))) return null;
  const target = Number(coordinate);
  const ascending = values[values.length - 1] >= values[0];
  const lowValue = ascending ? values[0] : values[values.length - 1];
  const highValue = ascending ? values[values.length - 1] : values[0];
  if (target < lowValue || target > highValue) return null;

  let low = 0;
  let high = values.length - 1;
  while (high - low > 1) {
    const middle = Math.floor((low + high) / 2);
    const beforeTarget = ascending ? values[middle] <= target : values[middle] >= target;
    if (beforeTarget) low = middle;
    else high = middle;
  }
  const denominator = values[high] - values[low];
  const fraction = denominator === 0 ? 0 : clamp((target - values[low]) / denominator, 0, 1);
  return { low, high, fraction };
}

function scalarGridValue(grid, index) {
  const raw = Number(grid?.values?.[index]);
  const missing = Number(grid?.missingValue);
  if (!Number.isFinite(raw) || (Number.isFinite(missing) && raw === missing)) return null;
  const scale = Number.isFinite(Number(grid?.scale)) ? Number(grid.scale) : 1;
  const offset = Number.isFinite(Number(grid?.offset)) ? Number(grid.offset) : 0;
  const value = (raw * scale) + offset;
  return Number.isFinite(value) ? value : null;
}

function interpolateScalarGrid(payload, latitude, longitude) {
  const grid = payload?.fields?.scalarGrid;
  const rows = Number(grid?.rows);
  const columns = Number(grid?.columns);
  if (!Number.isInteger(rows) || !Number.isInteger(columns) || rows < 2 || columns < 2) return null;
  if (!Array.isArray(grid.values) || grid.values.length < rows * columns) return null;
  const row = axisBracket(grid.latitudes, latitude);
  const column = axisBracket(grid.longitudes, longitude);
  if (!row || !column) return null;
  const index = (row.low * columns) + column.low;
  const values = [
    scalarGridValue(grid, index),
    scalarGridValue(grid, (row.low * columns) + column.high),
    scalarGridValue(grid, (row.high * columns) + column.low),
    scalarGridValue(grid, (row.high * columns) + column.high)
  ];
  if (values.some((value) => !Number.isFinite(value))) return null;
  const top = values[0] + ((values[1] - values[0]) * column.fraction);
  const bottom = values[2] + ((values[3] - values[2]) * column.fraction);
  return top + ((bottom - top) * row.fraction);
}

function contourLevelRange(grid) {
  const interval = Number(grid?.contourInterval);
  if (!Number.isFinite(interval) || interval <= 0) return [];
  const rows = Number(grid?.rows);
  const columns = Number(grid?.columns);
  if (!Number.isInteger(rows) || !Number.isInteger(columns) || rows < 2 || columns < 2) return [];
  const values = [];
  for (let index = 0; index < rows * columns; index += 1) {
    const value = scalarGridValue(grid, index);
    if (Number.isFinite(value)) values.push(value);
  }
  if (!values.length) return [];
  const minimum = Math.min(...values);
  const maximum = Math.max(...values);
  const first = Math.ceil((minimum - 1e-9) / interval) * interval;
  const last = Math.floor((maximum + 1e-9) / interval) * interval;
  const levels = [];
  for (let level = first; level <= last + (interval * .001) && levels.length < 160; level += interval) {
    levels.push(Number(level.toFixed(6)));
  }
  return levels;
}

function contourIntersection(first, second, level) {
  if (!Number.isFinite(first.value) || !Number.isFinite(second.value)) return null;
  const crosses = (first.value < level && second.value >= level)
    || (second.value < level && first.value >= level);
  if (!crosses || first.value === second.value) return null;
  const fraction = clamp((level - first.value) / (second.value - first.value), 0, 1);
  return [
    first.lon + ((second.lon - first.lon) * fraction),
    first.lat + ((second.lat - first.lat) * fraction)
  ];
}

function contourGridFeatures(grid) {
  const rows = Number(grid?.rows);
  const columns = Number(grid?.columns);
  if (!Number.isInteger(rows) || !Number.isInteger(columns) || rows < 2 || columns < 2) return [];
  if (!Array.isArray(grid.values) || grid.values.length < rows * columns) return [];
  if (!Array.isArray(grid.latitudes) || grid.latitudes.length !== rows) return [];
  if (!Array.isArray(grid.longitudes) || grid.longitudes.length !== columns) return [];
  const levels = contourLevelRange(grid);
  const features = [];
  levels.forEach((level) => {
    for (let row = 0; row < rows - 1; row += 1) {
      const north = Number(grid.latitudes[row]);
      const south = Number(grid.latitudes[row + 1]);
      if (!Number.isFinite(north) || !Number.isFinite(south)) continue;
      for (let column = 0; column < columns - 1; column += 1) {
        const west = Number(grid.longitudes[column]);
        const east = Number(grid.longitudes[column + 1]);
        if (!Number.isFinite(west) || !Number.isFinite(east)) continue;
        const corners = [
          { value: scalarGridValue(grid, (row * columns) + column), lon: west, lat: north },
          { value: scalarGridValue(grid, (row * columns) + column + 1), lon: east, lat: north },
          { value: scalarGridValue(grid, ((row + 1) * columns) + column + 1), lon: east, lat: south },
          { value: scalarGridValue(grid, ((row + 1) * columns) + column), lon: west, lat: south }
        ];
        const intersections = [
          contourIntersection(corners[0], corners[1], level),
          contourIntersection(corners[1], corners[2], level),
          contourIntersection(corners[2], corners[3], level),
          contourIntersection(corners[3], corners[0], level)
        ].map((point, index) => point ? { point, index } : null).filter(Boolean);
        if (intersections.length < 2) continue;
        const pairs = intersections.length === 4
          ? ((corners.reduce((sum, corner) => sum + (Number(corner.value) || 0), 0) / 4) >= level)
            ? [[0, 1], [2, 3]]
            : [[0, 3], [1, 2]]
          : [[0, 1]];
        pairs.forEach(([firstIndex, secondIndex]) => {
          const first = intersections[firstIndex];
          const second = intersections[secondIndex];
          if (!first || !second) return;
          features.push({
            type: 'Feature',
            properties: {
              grid: grid.name || 'scalar',
              label: grid.contourLabel || 'contour',
              level,
              unit: grid.unit || ''
            },
            geometry: { type: 'LineString', coordinates: [first.point, second.point] }
          });
        });
      }
    }
  });
  return features;
}

function contourFeatureCollection(payload, field) {
  const scalar = payload?.fields?.scalarGrid;
  const auxiliary = Array.isArray(payload?.fields?.contourGrids) ? payload.fields.contourGrids : [];
  const grids = [scalar, ...auxiliary].filter((grid) => grid && Number.isFinite(Number(grid.contourInterval)));
  if (scalar && !Number.isFinite(Number(scalar.contourInterval)) && field?.contourInterval) {
    grids[0] = { ...scalar, contourInterval: field.contourInterval, contourLabel: `${field.label} contours` };
  }
  return {
    type: 'FeatureCollection',
    features: grids.flatMap((grid) => contourGridFeatures(grid))
  };
}

function modelLabel(modelId) {
  return SUPPORTED_MAP_MODELS.find((model) => model.id === modelId)?.label || modelId;
}

function createGrid(regionId, location = selectedLocation()) {
  const constrainedRegion = regionId === 'current-location' || REGIONS[regionId] ? regionId : 'lower48';
  const region = getRegion(constrainedRegion, location);
  const [[south, west], [north, east]] = region.bounds;
  const rows = Math.round((north - south) / region.gridStep) + 1;
  const columns = Math.round((east - west) / region.gridStep) + 1;
  const points = [];
  for (let row = 0; row < rows; row += 1) {
    for (let column = 0; column < columns; column += 1) {
      points.push({
        lat: south + (row * (north - south) / (rows - 1)),
        lon: west + (column * (east - west) / (columns - 1))
      });
    }
  }
  return { region, regionId: constrainedRegion, points, rows, columns };
}

function buildExportUrl(bounds, imageLayerId, width, height) {
  const [[south, west], [north, east]] = bounds;
  const params = new URLSearchParams({
    bbox: `${west},${south},${east},${north}`,
    bboxSR: '4326', imageSR: '4326',
    size: `${Math.max(640, Math.min(width, 1600))},${Math.max(320, Math.min(height, 1000))}`,
    imageDpi: '96', format: 'png32', transparent: 'true', layers: `show:${imageLayerId}`,
    time: `${Date.now()}`, f: 'image'
  });
  return `${NDFD_TEMP_SERVICE}?${params.toString()}`;
}

function mapBounds(bounds) {
  const [[south, west], [north, east]] = bounds;
  return [[west, south], [east, north]];
}

function imageCoordinates(bounds) {
  const [[south, west], [north, east]] = bounds;
  return [[west, north], [east, north], [east, south], [west, south]];
}

function normalizeArtifactBounds(bounds) {
  if (!Array.isArray(bounds) || bounds.length !== 4) return null;
  const values = bounds.map(Number);
  if (values.some((value) => !Number.isFinite(value))) return null;
  const [west, south, east, north] = values;
  if (west >= east || south >= north || south < -85.05112878 || north > 85.05112878) return null;
  return [west, south, east, north];
}

function artifactGeometryIssue(frame, run, manifest) {
  const sourceProjection = frame?.crs || run?.crs || manifest?.crs;
  const renderProjection = frame?.renderProjection || run?.renderProjection || manifest?.renderProjection;
  if (sourceProjection !== 'EPSG:4326') return `source coordinates are ${sourceProjection || 'unspecified'}, not EPSG:4326`;
  if (renderProjection !== 'EPSG:3857') return `render projection is ${renderProjection || 'unspecified'}, not EPSG:3857`;
  if (!normalizeArtifactBounds(frame?.bbox || run?.bounds || manifest?.bounds)) return 'the frame has no valid geographic bounds';
  return '';
}

function domainFillData(bounds) {
  const [[south, west], [north, east]] = bounds;
  return {
    type: 'Feature',
    properties: {},
    geometry: {
      type: 'Polygon',
      coordinates: [[[west, south], [west, north], [east, north], [east, south], [west, south]]]
    }
  };
}

function domainMaskData(bounds) {
  const [[south, west], [north, east]] = bounds;
  const outer = [[-180, -85], [180, -85], [180, 85], [-180, 85], [-180, -85]];
  // Reverse the inner ring so GeoJSON treats the model domain as a hole.
  const inner = [[west, south], [west, north], [east, north], [east, south], [west, south]];
  return {
    type: 'Feature',
    properties: {},
    geometry: { type: 'Polygon', coordinates: [outer, inner] }
  };
}

async function fetchJson(url, { signal } = {}) {
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 25000);
  const abortRequest = () => controller.abort();
  if (signal) signal.addEventListener('abort', abortRequest, { once: true });
  try {
    const response = await fetch(url, { signal: controller.signal });
    const data = await response.json();
    if (!response.ok) {
      const reason = data.reason || data.message || `Request failed (${response.status})`;
      const error = new Error(reason);
      error.code = response.status === 429 || /limit reached|rate limit/i.test(reason) ? 'RATE_LIMIT' : 'REQUEST_FAILED';
      throw error;
    }
    return data;
  } catch (error) {
    if (signal?.aborted) {
      const cancelled = new Error('Model grid request cancelled.');
      cancelled.name = 'AbortError';
      throw cancelled;
    }
    if (error.name === 'AbortError') throw new Error('Model grid request timed out.');
    throw error;
  } finally {
    signal?.removeEventListener('abort', abortRequest);
    window.clearTimeout(timeout);
  }
}

function responseLocations(data) {
  return Array.isArray(data) ? data : [data];
}

function valueAtHour(location, fieldName, hour) {
  const values = location?.hourly?.[fieldName] || [];
  const index = clamp(Math.round(Number(hour)), 0, Math.max(values.length - 1, 0));
  const value = Number(values[index]);
  return Number.isFinite(value) ? value : null;
}

function requestUrl(model, fields, points) {
  const params = new URLSearchParams({
    latitude: points.map((point) => point.lat.toFixed(4)).join(','),
    longitude: points.map((point) => point.lon.toFixed(4)).join(','),
    models: model.apiModel,
    hourly: fields.join(','),
    forecast_hours: String(LIVE_MODEL_HORIZON_HOURS + 1),
    timezone: 'America/New_York',
    timeformat: 'unixtime',
    temperature_unit: 'fahrenheit',
    wind_speed_unit: 'mph',
    precipitation_unit: 'inch',
    cell_selection: 'nearest'
  });
  return `${OPEN_METEO_ENDPOINT}?${params.toString()}`;
}

function abortError() {
  const error = new Error('Model grid request cancelled.');
  error.name = 'AbortError';
  return error;
}

function waitWithSignal(duration, signal) {
  if (signal?.aborted) return Promise.reject(abortError());
  return new Promise((resolve, reject) => {
    const timer = window.setTimeout(() => {
      signal?.removeEventListener('abort', cancel);
      resolve();
    }, duration);
    const cancel = () => {
      window.clearTimeout(timer);
      signal?.removeEventListener('abort', cancel);
      reject(abortError());
    };
    signal?.addEventListener('abort', cancel, { once: true });
  });
}

function queueGridRequest(url, signal) {
  const run = gridRequestTail.then(async () => {
    if (signal?.aborted) throw abortError();
    const wait = Math.max(0, nextGridRequestAt - Date.now());
    if (wait) await waitWithSignal(wait, signal);
    if (signal?.aborted) throw abortError();
    nextGridRequestAt = Date.now() + GRID_REQUEST_GAP_MS;
    return fetchJson(url, { signal });
  });
  gridRequestTail = run.catch(() => {});
  return run;
}

function fieldCacheKey(model, field, grid) {
  const boundsKey = grid.region.bounds.flat().map((value) => Number(value).toFixed(4)).join(',');
  return `${model.id}|${field.label}|${grid.regionId}|${boundsKey}|${grid.rows}x${grid.columns}`;
}

function getCachedModelField(key) {
  const entry = modelFieldCache.get(key);
  if (!entry || Date.now() - entry.timestamp >= MODEL_FIELD_CACHE_TTL_MS) {
    modelFieldCache.delete(key);
    return null;
  }
  return entry.value;
}

function setCachedModelField(key, value) {
  modelFieldCache.set(key, { value, timestamp: Date.now() });
}

async function fetchGridData(model, field, grid, signal, onProgress) {
  const fields = [...new Set([...(field.apiFields || []), ...(field.vector || []), field.heightField].filter(Boolean))];
  const batches = [];
  for (let index = 0; index < grid.points.length; index += GRID_BATCH_SIZE) batches.push(grid.points.slice(index, index + GRID_BATCH_SIZE));
  const locations = [];
  for (let index = 0; index < batches.length; index += 1) {
    if (signal?.aborted) throw abortError();
    onProgress?.(index + 1, batches.length);
    const data = await queueGridRequest(requestUrl(model, fields, batches[index]), signal);
    locations.push(...responseLocations(data));
  }
  if (locations.length < Math.max(2, grid.points.length * .75)) {
    throw new Error(`The provider returned ${locations.length} of ${grid.points.length} requested grid points.`);
  }
  return locations;
}

class ScientificCanvasRenderer {
  constructor(map) {
    this.map = map;
    this.container = map.getContainer();
    this.container.style.position = 'relative';
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'model-science-canvas';
    this.canvas.style.zIndex = '1';
    this.canvas.setAttribute('aria-hidden', 'true');
    this.container.append(this.canvas);
    this.context = this.canvas.getContext('2d', { alpha: true });
    this.data = null;
    this.opacity = .82;
    this.drawQueued = false;
  }

  setData(grid, locations, field, hour) {
    this.data = { grid, locations, field, hour: Number(hour) };
    this.draw();
  }

  setArtifactData(payload, field) {
    const scalarGrid = payload?.fields?.scalarGrid;
    const latitudes = scalarGrid?.latitudes?.map(Number).filter(Number.isFinite) || [];
    const longitudes = scalarGrid?.longitudes?.map(Number).filter(Number.isFinite) || [];
    if (!scalarGrid || latitudes.length < 2 || longitudes.length < 2) {
      this.clear();
      return;
    }
    this.data = {
      scalarPayload: payload,
      grid: {
        rows: Number(scalarGrid.rows),
        columns: Number(scalarGrid.columns),
        region: {
          bounds: [[Math.min(...latitudes), Math.min(...longitudes)], [Math.max(...latitudes), Math.max(...longitudes)]]
        }
      },
      field,
      hour: 0
    };
    this.draw();
  }

  setHour(hour) {
    if (!this.data) return;
    this.data.hour = Number(hour);
    this.draw();
  }

  setOpacity(value) {
    this.opacity = clamp(Number(value), 0, 1);
    this.draw();
  }

  clear() {
    this.data = null;
    if (this.context) this.context.clearRect(0, 0, this.canvas.width, this.canvas.height);
  }

  queueDraw() {
    if (this.drawQueued) return;
    this.drawQueued = true;
    requestAnimationFrame(() => {
      this.drawQueued = false;
      this.draw();
    });
  }

  valueAt(index, fieldName = this.data?.field?.apiFields?.[0]) {
    if (!this.data) return null;
    if (this.data.scalarPayload) return scalarGridValue(this.data.scalarPayload.fields?.scalarGrid, index);
    return valueAtHour(this.data.locations[index], fieldName, this.data.hour);
  }

  gridValue(x, y) {
    const { grid } = this.data;
    const clampedX = clamp(x, 0, grid.columns - 1);
    const clampedY = clamp(y, 0, grid.rows - 1);
    const x0 = Math.floor(clampedX);
    const y0 = Math.floor(clampedY);
    const x1 = Math.min(grid.columns - 1, x0 + 1);
    const y1 = Math.min(grid.rows - 1, y0 + 1);
    const tx = clampedX - x0;
    const ty = clampedY - y0;
    const v00 = this.valueAt((y0 * grid.columns) + x0);
    const v10 = this.valueAt((y0 * grid.columns) + x1);
    const v01 = this.valueAt((y1 * grid.columns) + x0);
    const v11 = this.valueAt((y1 * grid.columns) + x1);
    const values = [v00, v10, v01, v11];
    if (values.some((value) => !Number.isFinite(value))) return null;
    const top = v00 + ((v10 - v00) * tx);
    const bottom = v01 + ((v11 - v01) * tx);
    return top + ((bottom - top) * ty);
  }

  resize() {
    this.draw();
  }

  draw() {
    if (!this.context || !this.data) return;
    const { grid, field } = this.data;
    const size = { x: this.container.clientWidth, y: this.container.clientHeight };
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    const width = Math.max(1, Math.round(size.x * ratio));
    const height = Math.max(1, Math.round(size.y * ratio));
    if (this.canvas.width !== width || this.canvas.height !== height) {
      this.canvas.width = width;
      this.canvas.height = height;
      this.canvas.style.width = `${size.x}px`;
      this.canvas.style.height = `${size.y}px`;
    }
    this.context.clearRect(0, 0, width, height);
    const [[south, west], [north, east]] = grid.region.bounds;
    const topLeft = this.map.project([west, north]);
    const bottomRight = this.map.project([east, south]);
    const left = Math.min(topLeft.x, bottomRight.x);
    const top = Math.min(topLeft.y, bottomRight.y);
    const fieldWidth = Math.abs(bottomRight.x - topLeft.x);
    const fieldHeight = Math.abs(bottomRight.y - topLeft.y);
    if (fieldWidth < 1 || fieldHeight < 1) return;

    const rasterWidth = Math.max(160, Math.min(520, Math.round(fieldWidth)));
    const rasterHeight = Math.max(120, Math.min(360, Math.round(fieldHeight)));
    const raster = document.createElement('canvas');
    raster.width = rasterWidth;
    raster.height = rasterHeight;
    const rasterContext = raster.getContext('2d');
    const pixels = rasterContext.createImageData(rasterWidth, rasterHeight);
    for (let y = 0; y < rasterHeight; y += 1) {
      const gridY = ((rasterHeight - 1 - y) / (rasterHeight - 1)) * (grid.rows - 1);
      for (let x = 0; x < rasterWidth; x += 1) {
        const gridX = (x / (rasterWidth - 1)) * (grid.columns - 1);
        const value = this.gridValue(gridX, gridY);
        const offset = ((y * rasterWidth) + x) * 4;
        if (!Number.isFinite(value)) {
          pixels.data[offset + 3] = 0;
          continue;
        }
        const [red, green, blue] = colorRgbFor(value, field);
        pixels.data[offset] = red;
        pixels.data[offset + 1] = green;
        pixels.data[offset + 2] = blue;
        pixels.data[offset + 3] = 224;
      }
    }
    rasterContext.putImageData(pixels, 0, 0);
    this.context.globalAlpha = this.opacity;
    this.context.imageSmoothingEnabled = true;
    this.context.drawImage(raster, left * ratio, top * ratio, fieldWidth * ratio, fieldHeight * ratio);
    this.context.globalAlpha = 1;
    if (!this.data.scalarPayload) {
      this.drawContours(grid, field, ratio);
      this.drawVectors(grid, field, ratio);
    }
  }

  project(lat, lon) {
    const point = this.map.project([lon, lat]);
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    return { x: point.x * ratio, y: point.y * ratio };
  }

  drawContours(grid, field, ratio) {
    if (!field.contourInterval) return;
    const values = grid.points.map((_, index) => this.valueAt(index));
    const finite = values.filter(Number.isFinite);
    if (!finite.length) return;
    const low = Math.floor(Math.min(...finite) / field.contourInterval) * field.contourInterval;
    const high = Math.ceil(Math.max(...finite) / field.contourInterval) * field.contourInterval;
    this.context.save();
    this.context.strokeStyle = 'rgba(16, 28, 43, .62)';
    this.context.fillStyle = 'rgba(242, 245, 247, .9)';
    this.context.lineWidth = Math.max(1, ratio);
    this.context.font = `${Math.max(10, Math.round(11 * ratio))}px Manrope, sans-serif`;
    let labelCount = 0;
    for (let threshold = low; threshold <= high && threshold <= field.range[1] + field.contourInterval; threshold += field.contourInterval) {
      for (let row = 0; row < grid.rows - 1; row += 1) {
        for (let column = 0; column < grid.columns - 1; column += 1) {
          const index = (row * grid.columns) + column;
          const corners = [values[index], values[index + 1], values[index + grid.columns + 1], values[index + grid.columns]];
          if (corners.some((value) => !Number.isFinite(value))) continue;
          const edges = [[0, 1], [1, 2], [2, 3], [3, 0]];
          const points = [];
          edges.forEach(([a, b]) => {
            const va = corners[a];
            const vb = corners[b];
            if ((va < threshold && vb >= threshold) || (va >= threshold && vb < threshold)) {
              const ratioAlong = (threshold - va) / (vb - va);
              const coords = [
                [row, column], [row, column + 1], [row + 1, column + 1], [row + 1, column]
              ];
              const [latA, lonA] = [
                grid.region.bounds[0][0] + (coords[a][0] / (grid.rows - 1)) * (grid.region.bounds[1][0] - grid.region.bounds[0][0]),
                grid.region.bounds[0][1] + (coords[a][1] / (grid.columns - 1)) * (grid.region.bounds[1][1] - grid.region.bounds[0][1])
              ];
              const [latB, lonB] = [
                grid.region.bounds[0][0] + (coords[b][0] / (grid.rows - 1)) * (grid.region.bounds[1][0] - grid.region.bounds[0][0]),
                grid.region.bounds[0][1] + (coords[b][1] / (grid.columns - 1)) * (grid.region.bounds[1][1] - grid.region.bounds[0][1])
              ];
              points.push(this.project(latA + ((latB - latA) * ratioAlong), lonA + ((lonB - lonA) * ratioAlong)));
            }
          });
          if (points.length !== 2) continue;
          this.context.beginPath();
          this.context.moveTo(points[0].x, points[0].y);
          this.context.lineTo(points[1].x, points[1].y);
          this.context.stroke();
          if (labelCount < 16 && row % 3 === 0 && column % 4 === 0) {
            const label = field.decimals ? threshold.toFixed(field.decimals) : Math.round(threshold);
            this.context.fillText(label, points[0].x + (4 * ratio), points[0].y - (4 * ratio));
            labelCount += 1;
          }
        }
      }
    }
    this.context.restore();
  }

  drawVectors(grid, field, ratio) {
    if (!field.vector) return;
    const [speedField, directionField] = field.vector;
    const zoom = Number(this.map.getZoom?.()) || 5;
    const stride = Math.max(2, Math.round(Math.min(grid.rows, grid.columns) / 8) + (zoom >= 8 ? 1 : 0));
    // Keep wind barbs legible at the national scale, but reduce their screen
    // footprint as a user zooms into a coarse public-browser grid. This is a
    // presentation adjustment only; it does not alter the underlying values.
    const markerScale = clamp(1.12 - ((zoom - 4.5) * .16), .56, 1.12);
    this.context.save();
    this.context.strokeStyle = 'rgba(16, 28, 43, .86)';
    this.context.fillStyle = 'rgba(16, 28, 43, .86)';
    this.context.lineWidth = Math.max(.85, ratio * markerScale);
    for (let row = 1; row < grid.rows - 1; row += stride) {
      for (let column = 1; column < grid.columns - 1; column += stride) {
        const index = (row * grid.columns) + column;
        const speed = this.valueAt(index, speedField);
        const direction = this.valueAt(index, directionField);
        if (!Number.isFinite(speed) || !Number.isFinite(direction)) continue;
        const lat = grid.region.bounds[0][0] + (row / (grid.rows - 1)) * (grid.region.bounds[1][0] - grid.region.bounds[0][0]);
        const lon = grid.region.bounds[0][1] + (column / (grid.columns - 1)) * (grid.region.bounds[1][1] - grid.region.bounds[0][1]);
        const start = this.project(lat, lon);
        const length = Math.max(8, Math.min(22, 9 + speed * .22)) * markerScale * ratio;
        const radians = ((direction + 180) * Math.PI) / 180;
        const end = { x: start.x + (Math.sin(radians) * length), y: start.y - (Math.cos(radians) * length) };
        this.context.beginPath();
        this.context.moveTo(start.x, start.y);
        this.context.lineTo(end.x, end.y);
        this.context.stroke();
        const barbCount = Math.min(3, Math.floor(speed / 15));
        for (let barb = 0; barb < barbCount; barb += 1) {
          const fraction = .46 + (barb * .18);
          const bx = start.x + ((end.x - start.x) * fraction);
          const by = start.y + ((end.y - start.y) * fraction);
          const tickAngle = radians + (Math.PI / 2.5);
          this.context.beginPath();
          this.context.moveTo(bx, by);
          const barbLength = 6 * markerScale * ratio;
          this.context.lineTo(bx + (Math.sin(tickAngle) * barbLength), by - (Math.cos(tickAngle) * barbLength));
          this.context.stroke();
        }
      }
    }
    this.context.restore();
  }
}

export function getModelMapOptions() {
  return SUPPORTED_MAP_MODELS.map(({ id, label }) => ({ id, label }));
}

export function getModelRunOptions(modelId = '', manifest = null) {
  return getRunOptions(modelId, manifest);
}

const LIVE_PRODUCT_OPTIONS = [
  ['temperature', '2 m temperature + wind'],
  ['pressureMsl', 'MSLP + surface wind'],
  ['precipAmountIn', 'Hourly precipitation'],
  ['snowAmountIn', 'Snowfall'],
  ['temperature850hPa', '850-hPa temperature + heights'],
  ['height500hPa', '500-hPa heights + wind'],
  ['temperature500hPa', '500-hPa temperature + heights'],
  ['humidity700hPa', '700-hPa relative humidity + wind'],
  ['windSpeed300hPa', '300-hPa jet wind + heights'],
  ['apparentTemp', 'Feels like'],
  ['dewPoint', 'Dew point'],
  ['windSpeedMph', '10-m wind speed'],
  ['windGustMph', 'Wind gusts'],
  ['cape', 'Surface CAPE']
];

export function getModelProductOptions(modelId = 'gfs', runId = LIVE_MODEL_RUN_ID, manifest = null) {
  if (runId !== LIVE_MODEL_RUN_ID) {
    const run = getArtifactRuns(manifest, modelId).find((item) => item.id === runId);
    const products = Array.isArray(run?.products) ? run.products : [];
    return products
      .filter((product) => FIELD_CONFIG[product.id] && Array.isArray(product.frames) && product.frames.length)
      .map((product) => ({
        id: product.id,
        label: product.title || FIELD_CONFIG[product.id].label,
        unit: product.unit || FIELD_CONFIG[product.id].unit,
        sourceMode: 'artifact'
      }));
  }
  if (modelId === 'ndfd') return [{ id: 'temperature', label: '2 m temperature', unit: '°F', sourceMode: 'live-grid' }];
  return LIVE_PRODUCT_OPTIONS
    .filter(([id]) => FIELD_CONFIG[id])
    .map(([id, label]) => ({ id, label, unit: FIELD_CONFIG[id].unit, sourceMode: 'live-grid' }));
}

export function createModelViewer({
  mapElement, statusElement, timeElement, titleElement, sourceNoteElement,
  legendUnitElement, legendLabelsElement, runLabelElement, validTimeElement,
  coverageElement, resolutionElement, runNoteElement, timelineScaleElement,
  timelineValueElement, hourInputElement, probeTitleElement, probeValueElement,
  probeMetaElement, contourNoteElement, mapProbePanelElement, mapProbeTitleElement,
  mapProbeValueElement, mapProbeMetaElement, mapProbeCoordinatesElement,
  mapProbeUseButton, mapProbeCopyButton, mapProbeDownloadButton,
  onProbeLocationSelect = null, initialModel = 'ndfd', artifactManifest = null
}) {
  if (!mapElement) {
    statusElement.textContent = 'Interactive map library could not be loaded.';
    return null;
  }

  const map = new MapLibreMap({
    container: mapElement,
    // Use the same labeled vector basemap as Radar. Scientific frames are
    // inserted below its symbols so roads, cities, coastlines, and state
    // labels remain readable and are not duplicated by the field image.
    style: MODEL_BASEMAP_STYLE,
    center: [-96, 38],
    zoom: 3.65,
    minZoom: 3,
    maxZoom: 10,
    maxBounds: mapBounds(REGIONS.lower48.bounds),
    maxBoundsViscosity: 1,
    dragRotate: false,
    pitchWithRotate: false,
    attributionControl: true
  });
  map.addControl(new NavigationControl({ showCompass: false }), 'top-right');
  const renderer = new ScientificCanvasRenderer(map);
  let marker = null;
  let mapProbeMarker = null;
  let mapProbe = null;
  let viewerLocation = selectedLocation();
  let currentHour = 0;
  let currentRegion = 'current-location';
  let currentModel = SUPPORTED_MAP_MODELS.some((model) => model.id === initialModel) ? initialModel : 'ndfd';
  let currentProduct = 'temperature';
  let requestToken = 0;
  let activeRequestController = null;
  let fieldDataKey = '';
  let fieldData = null;
  let currentRun = getRunOptions(currentModel, artifactManifest)[1] || getLiveRunOption(currentModel);
  let currentOpacity = .82;
  let currentValidTime = null;
  const artifactImageCache = new Map();
  const artifactWindCache = new Map();
  const artifactScalarCache = new Map();
  const artifactContourCache = new Map();
  let artifactWindPayload = null;
  let artifactScalarPayload = null;
  let artifactContourPayload = null;
  let artifactWindToken = 0;
  let artifactScalarToken = 0;
  let artifactContourToken = 0;
  let artifactWindDrawQueued = false;
  let probeModeActive = false;
  let resolveMapReady;
  const mapReady = new Promise((resolve) => { resolveMapReady = resolve; });

  function firstSymbolLayerId() {
    return map.getStyle()?.layers?.find((layer) => layer.type === 'symbol')?.id;
  }

  function artifactUrl(src) {
    const url = resolveArtifactUrl(src, artifactManifest?.manifestUrl);
    const version = artifactManifest?.generatedAt;
    if (!url || !version) return url;
    return `${url}${url.includes('?') ? '&' : '?'}v=${encodeURIComponent(version)}`;
  }

  function addLayerBelowLabels(layer) {
    const beforeId = firstSymbolLayerId();
    map.addLayer(layer, beforeId);
  }

  function hideCompetingBasemapGeometry() {
    const geometryTypes = new Set(['fill', 'fill-extrusion', 'heatmap', 'hillshade', 'line', 'raster']);
    map.getStyle()?.layers?.forEach((layer) => {
      if (!geometryTypes.has(layer.type)) return;
      map.setLayoutProperty(layer.id, 'visibility', 'none');
    });
  }

  function ensureMajorRoadLayers() {
    const source = map.getSource('openmaptiles');
    if (!source) return;
    const beforeId = firstSymbolLayerId();
    // Keep the national view readable: interstate/freeway, trunk, and primary
    // routes are enough to give the shield labels a visible road underneath
    // without drawing the entire secondary-road network over the field.
    const majorRoadFilter = ['match', ['get', 'class'], ['motorway', 'trunk', 'primary'], true, false];
    if (!map.getLayer(MODEL_ROAD_LAYER_IDS[0])) {
      map.addLayer({
        id: MODEL_ROAD_LAYER_IDS[0],
        type: 'line',
        source: 'openmaptiles',
        'source-layer': 'transportation',
        filter: majorRoadFilter,
        minzoom: 3,
        paint: {
          'line-color': '#071522',
          'line-opacity': .9,
          'line-width': ['interpolate', ['linear'], ['zoom'], 3, .9, 5, 1.5, 8, 3.1, 10, 4.5]
        }
      }, beforeId);
    }
    if (!map.getLayer(MODEL_ROAD_LAYER_IDS[1])) {
      map.addLayer({
        id: MODEL_ROAD_LAYER_IDS[1],
        type: 'line',
        source: 'openmaptiles',
        'source-layer': 'transportation',
        filter: majorRoadFilter,
        minzoom: 3,
        paint: {
          'line-color': '#527b91',
          'line-opacity': .82,
          'line-width': ['interpolate', ['linear'], ['zoom'], 3, .35, 5, .6, 8, 1.1, 10, 1.7]
        }
      }, beforeId);
    }
  }

  function moveRoadLayersAboveScientificField() {
    const beforeId = firstSymbolLayerId();
    MODEL_ROAD_LAYER_IDS.forEach((layerId) => {
      if (map.getLayer(layerId) && beforeId) map.moveLayer(layerId, beforeId);
    });
  }

  function refineBasemapLabels() {
    // The scientific frame supplies authoritative coastlines, states, and
    // borders. Keep the vector basemap only for readable place labels, using a
    // light neutral treatment that remains legible over both warm and cool
    // model fields. The source style's font stack is preserved for glyph
    // compatibility; only the casing and contrast are normalized here.
    map.getStyle()?.layers?.forEach((layer) => {
      if (layer.type !== 'symbol' || !layer.layout?.['text-field']) return;
      try {
        map.setLayoutProperty(layer.id, 'text-transform', 'none');
        map.setPaintProperty(layer.id, 'text-color', '#e3edf5');
        map.setPaintProperty(layer.id, 'text-halo-color', '#102337');
        map.setPaintProperty(layer.id, 'text-halo-width', 1.35);
        map.setPaintProperty(layer.id, 'text-halo-blur', .15);
      } catch {
        // A third-party style may expose a symbol layer without all optional
        // text properties. Leave that layer at its source-style defaults.
      }
    });
  }

  function ensureModelDomainLayers(bounds = REGIONS.lower48.bounds) {
    if (!map.getSource(MODEL_DOMAIN_FILL_SOURCE_ID)) {
      map.addSource(MODEL_DOMAIN_FILL_SOURCE_ID, {
        type: 'geojson',
        data: domainFillData(bounds)
      });
      addLayerBelowLabels({
        id: MODEL_DOMAIN_FILL_LAYER_ID,
        type: 'fill',
        source: MODEL_DOMAIN_FILL_SOURCE_ID,
        paint: { 'fill-color': '#101c2b', 'fill-opacity': 1 }
      });
    }
    if (!map.getSource(MODEL_DOMAIN_MASK_SOURCE_ID)) {
      map.addSource(MODEL_DOMAIN_MASK_SOURCE_ID, {
        type: 'geojson',
        data: domainMaskData(bounds)
      });
      addLayerBelowLabels({
        id: MODEL_DOMAIN_MASK_LAYER_ID,
        type: 'fill',
        source: MODEL_DOMAIN_MASK_SOURCE_ID,
        paint: { 'fill-color': '#101c2b', 'fill-opacity': .82 }
      });
    }
  }

  function vectorContextActive() {
    return currentRun?.sourceMode === 'artifact'
      && (currentRun?.renderContext === 'scientific-only' || artifactManifest?.renderContext === 'scientific-only');
  }

  function updateBoundaryVisibility() {
    const visibility = vectorContextActive() ? 'visible' : 'none';
    MODEL_BOUNDARY_LAYER_IDS.forEach((layerId) => {
      if (map.getLayer(layerId)) map.setLayoutProperty(layerId, 'visibility', visibility);
    });
  }

  function ensureCartopyBoundaryLayers() {
    if (!vectorContextActive() || map.getSource(MODEL_BOUNDARIES_SOURCE_ID)) {
      updateBoundaryVisibility();
      return;
    }
    const asset = artifactManifest?.boundaryAsset;
    if (!asset) return;
    const url = artifactUrl(asset);
    map.addSource(MODEL_BOUNDARIES_SOURCE_ID, { type: 'geojson', data: url });
    const commonPaint = {
      'line-color': '#173047',
      'line-opacity': .88,
      'line-width': ['interpolate', ['linear'], ['zoom'], 3, .55, 5, .9, 8, 1.5, 10, 2.1]
    };
    [
      ['snezweather-model-cartopy-coastline', 'coastline', {
        ...commonPaint,
        'line-width': ['interpolate', ['linear'], ['zoom'], 3, .8, 5, 1.25, 8, 2, 10, 2.7]
      }],
      ['snezweather-model-cartopy-state', 'state', commonPaint],
      ['snezweather-model-cartopy-border', 'border', { ...commonPaint, 'line-dasharray': [2, 1] }]
    ].forEach(([id, kind, paint]) => {
      addLayerBelowLabels({
        id,
        type: 'line',
        source: MODEL_BOUNDARIES_SOURCE_ID,
        filter: ['==', ['get', 'kind'], kind],
        paint
      });
    });
    updateBoundaryVisibility();
  }

  function currentDomainBounds() {
    if (currentRun?.sourceMode === 'artifact' && Array.isArray(currentRun.bounds)) {
      const [west, south, east, north] = currentRun.bounds.map(Number);
      return [[south, west], [north, east]];
    }
    return getRegion(currentRegion, viewerLocation).bounds;
  }

  function updateDomainMask() {
    const bounds = currentDomainBounds();
    ensureModelDomainLayers(bounds);
    map.getSource(MODEL_DOMAIN_FILL_SOURCE_ID)?.setData(domainFillData(bounds));
    map.getSource(MODEL_DOMAIN_MASK_SOURCE_ID)?.setData(domainMaskData(bounds));
  }

  function updateTitle() {
    const field = FIELD_CONFIG[currentProduct] || FIELD_CONFIG.temperature;
    const label = currentRun.modelLabel || modelLabel(currentModel);
    titleElement.textContent = `${label} ${field.label}${field.heightField ? ' + heights / wind' : ''}`;
    legendUnitElement.textContent = field.unit;
    const labels = field.legendValues || [field.range[0], field.range[0] + ((field.range[1] - field.range[0]) * .33), field.range[0] + ((field.range[1] - field.range[0]) * .66), field.range[1]];
    legendLabelsElement.innerHTML = labels.map((value) => `<span>${field.decimals ? Number(value).toFixed(field.decimals) : Math.round(value)}</span>`).join('');
    const legendStops = Array.isArray(field.colorStops)
      ? field.colorStops.map(([value, color]) => `${color} ${clamp(((value - field.range[0]) / (field.range[1] - field.range[0])) * 100, 0, 100)}%`).join(', ')
      : field.colors.join(', ');
    legendLabelsElement.previousElementSibling.style.background = `linear-gradient(90deg, ${legendStops})`;
    const contourInterval = Number(field?.contourInterval);
    if (contourNoteElement) contourNoteElement.textContent = Number.isFinite(contourInterval)
      ? `Contours: ${contourInterval} ${field.unit}`
      : 'Contours: native grid overlay';
    if (runLabelElement) runLabelElement.textContent = currentRun.issueLabel || currentRun.label;
    if (runNoteElement) {
      if (currentRun.sourceMode === 'artifact') {
        const issues = getArtifactRunTimeIssues(currentRun);
        const generated = artifactManifest?.generatedAt ? ` Catalog generated ${formatValidTime(artifactManifest.generatedAt)}.` : '';
        runNoteElement.textContent = issues.length
          ? `Catalog integrity check skipped ${issues.length} frame${issues.length === 1 ? '' : 's'} with inconsistent valid times.${generated}`
          : `Reviewed fixed cycle issued ${formatValidTime(currentRun.issueTime)}.${generated} Newer runs appear when the reviewed local catalog is regenerated.`;
      } else {
        runNoteElement.textContent = currentRun.note;
      }
    }
    if (coverageElement) coverageElement.textContent = currentRun.sourceMode === 'artifact'
      ? (currentRun.coverage || 'Lower 48')
      : getRegion(currentRegion, viewerLocation).label;
    if (resolutionElement) resolutionElement.textContent = currentRun.sourceMode === 'artifact'
      ? (currentRun.resolution || 'Native GRIB2 grid')
      : `${getRegion(currentRegion, viewerLocation).gridStep}° browser field`;
    if (sourceNoteElement) {
      if (currentRun.sourceMode === 'artifact') {
        sourceNoteElement.textContent = `Source: ${currentRun.source || 'Local reviewed model artifact'}. This fixed-cycle frame was generated from a local GRIB2 pipeline and is displayed at its published geographic extent.`;
      } else if (currentModel === 'ndfd') {
        sourceNoteElement.innerHTML = 'Source: <a href="https://www.weather.gov/gis/ndfd_metadata.html" target="_blank" rel="noopener">National Weather Service NDFD</a>. This official raster path is available for 2 m temperature; the NDFD service does not expose a fixed cycle manifest to this browser viewer.';
      } else {
        sourceNoteElement.innerHTML = `Source: <a href="https://open-meteo.com/en/docs" target="_blank" rel="noopener">Open-Meteo</a> ${label}. The browser requests a regular ${getRegion(currentRegion, viewerLocation).gridStep}° field for the selected geographic preset and renders the returned model-grid samples. This is a live provider pathway, not a raw GRIB2 download; fixed run selection arrives with the reviewed artifact manifest.`;
      }
    }
    mapElement.classList.remove('model-map--sampled-grid');
  }

  function updateMarker(location = selectedLocation()) {
    if (!Number.isFinite(Number(location.lat)) || !Number.isFinite(Number(location.lon))) return;
    mapReady.then(() => {
      marker?.remove();
      marker = new Marker({ color: '#e3b878', scale: .78 })
        .setLngLat([Number(location.lon), Number(location.lat)])
        .addTo(map);
    });
  }

  function selectedLocationLabel() {
    return viewerLocation.name || 'Selected location';
  }

  function formatCoordinate(value, positive, negative) {
    const number = Number(value);
    if (!Number.isFinite(number)) return '—';
    return `${Math.abs(number).toFixed(4)}°${number >= 0 ? positive : negative}`;
  }

  function mapProbeCoordinatesLabel(latitude, longitude) {
    return `WGS84 ${formatCoordinate(latitude, 'N', 'S')}, ${formatCoordinate(longitude, 'E', 'W')}`;
  }

  function mapProbeDisplayField(field = FIELD_CONFIG[currentProduct] || FIELD_CONFIG.temperature) {
    const unit = artifactScalarPayload?.fields?.scalarGrid?.unit || field.unit;
    return unit === field.unit ? field : { ...field, unit };
  }

  function mapProbeValidTimeLabel() {
    return currentValidTime == null
      ? `Forecast hour +${currentHour} · valid time not published by this source`
      : `Valid ${formatValidTime(currentValidTime)} · +${currentHour}h`;
  }

  function setMapProbePanelState({ value = null, meta = 'Click the map to inspect the selected model field.', enabled = false } = {}) {
    if (!mapProbePanelElement) return;
    const field = mapProbeDisplayField();
    if (mapProbeValueElement) mapProbeValueElement.textContent = Number.isFinite(value) ? formatValue(value, field) : 'Unavailable';
    if (mapProbeMetaElement) mapProbeMetaElement.textContent = meta;
    if (mapProbeCoordinatesElement && mapProbe) mapProbeCoordinatesElement.textContent = mapProbeCoordinatesLabel(mapProbe.lat, mapProbe.lon);
    if (mapProbeCopyButton) mapProbeCopyButton.disabled = !enabled;
    if (mapProbeDownloadButton) mapProbeDownloadButton.disabled = !enabled;
  }

  function mapProbeReport() {
    if (!mapProbe) return '';
    const field = mapProbeDisplayField();
    const value = mapProbeValueElement?.textContent || 'Unavailable';
    const runLabel = currentRun?.issueLabel || currentRun?.label || modelLabel(currentModel);
    return [
      'SnezWeather Model Lab',
      `${runLabel} · ${field.label} · ${mapProbeValidTimeLabel()}`,
      `Value: ${value}`,
      `Location: ${mapProbeCoordinatesLabel(mapProbe.lat, mapProbe.lon)}`,
      `Method: ${mapProbeMetaElement?.textContent || 'Model field probe'}`
    ].join('\n');
  }

  function copyTextFallback(text) {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    document.body.append(textarea);
    try {
      textarea.select();
      if (!document.execCommand('copy')) throw new Error('Clipboard copy was rejected.');
    } finally {
      textarea.remove();
    }
  }

  async function copyMapProbeReport() {
    const report = mapProbeReport();
    if (!report) return;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(report);
      } else {
        copyTextFallback(report);
      }
      if (mapProbeCopyButton) {
        const original = mapProbeCopyButton.textContent;
        mapProbeCopyButton.textContent = 'Copied';
        window.setTimeout(() => { mapProbeCopyButton.textContent = original; }, 1200);
      }
    } catch {
      try {
        copyTextFallback(report);
        if (mapProbeCopyButton) {
          const original = mapProbeCopyButton.textContent;
          mapProbeCopyButton.textContent = 'Copied';
          window.setTimeout(() => { mapProbeCopyButton.textContent = original; }, 1200);
        }
      } catch {
        if (mapProbeMetaElement) mapProbeMetaElement.textContent = 'Copy is unavailable in this browser; use Download report instead.';
      }
    }
  }

  function downloadMapProbeReport() {
    const report = mapProbeReport();
    if (!report) return;
    const blob = new Blob([`${report}\n`], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `snezweather-model-probe-${mapProbe.lat.toFixed(3)}-${mapProbe.lon.toFixed(3)}.txt`;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 0);
  }

  function nearestLiveLocationSample(locations, field, hour, latitude, longitude) {
    let nearest = null;
    let nearestDistance = Infinity;
    locations?.forEach((location) => {
      const sampleLatitude = Number(location?.latitude);
      const sampleLongitude = Number(location?.longitude);
      if (!Number.isFinite(sampleLatitude) || !Number.isFinite(sampleLongitude)) return;
      const distance = ((sampleLatitude - latitude) ** 2) + ((sampleLongitude - longitude) ** 2);
      if (distance >= nearestDistance) return;
      const value = valueAtHour(location, field.apiFields?.[0], hour);
      if (!Number.isFinite(value)) return;
      nearest = { value, latitude: sampleLatitude, longitude: sampleLongitude, distance };
      nearestDistance = distance;
    });
    return nearest;
  }

  function updateMapProbeValue() {
    if (!mapProbe || !mapProbePanelElement) return;
    const field = FIELD_CONFIG[currentProduct] || FIELD_CONFIG.temperature;
    let value = null;
    let meta = `${field.label} · waiting for the selected model field`;
    let enabled = false;
    if (currentRun.sourceMode === 'artifact') {
      value = interpolateScalarGrid(artifactScalarPayload, mapProbe.lat, mapProbe.lon);
      if (Number.isFinite(value)) {
        meta = `${mapProbeDisplayField(field).label} · native grid · bilinear interpolation · ${mapProbeValidTimeLabel()}`;
        enabled = true;
      } else if (artifactScalarPayload) {
        meta = `${mapProbeDisplayField(field).label} · point is outside this published model grid`;
      }
    } else if (currentModel === 'ndfd') {
      meta = `${field.label} · NDFD raster values are not published as a browser-readable point grid`;
    } else if (fieldData?.locations) {
      const sample = nearestLiveLocationSample(fieldData.locations, field, currentHour, mapProbe.lat, mapProbe.lon);
      if (sample) {
        value = sample.value;
        meta = `${field.label} · nearest ${fieldData.grid.region.gridStep}° browser-grid sample at ${formatCoordinate(sample.latitude, 'N', 'S')}, ${formatCoordinate(sample.longitude, 'E', 'W')} · ${mapProbeValidTimeLabel()}`;
        enabled = true;
      } else {
        meta = `${field.label} · no returned browser-grid sample at this point`;
      }
    }
    setMapProbePanelState({ value, meta, enabled });
  }

  function inspectMapPoint(latitude, longitude) {
    if (!probeModeActive) return;
    if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return;
    mapProbe = { lat: latitude, lon: longitude };
    mapProbeMarker?.remove();
    mapProbeMarker = new Marker({ color: '#71b5d5', scale: .62 })
      .setLngLat([longitude, latitude])
      .addTo(map);
    if (mapProbePanelElement) mapProbePanelElement.hidden = false;
    if (mapProbeTitleElement) mapProbeTitleElement.textContent = 'Map point';
    if (mapProbeCoordinatesElement) mapProbeCoordinatesElement.textContent = mapProbeCoordinatesLabel(latitude, longitude);
    setMapProbePanelState({ meta: 'Reading the selected model grid…' });
    updateMapProbeValue();
  }

  function hideMapProbe() {
    mapProbeMarker?.remove();
    mapProbeMarker = null;
    mapProbe = null;
    if (mapProbePanelElement) mapProbePanelElement.hidden = true;
    if (mapProbeCopyButton) mapProbeCopyButton.disabled = true;
    if (mapProbeDownloadButton) mapProbeDownloadButton.disabled = true;
  }

  function setProbeMode(active = false) {
    probeModeActive = Boolean(active);
    mapElement.classList.toggle('model-map--probe-mode', probeModeActive);
    if (!probeModeActive) hideMapProbe();
    return probeModeActive;
  }

  function useMapProbeLocation() {
    if (!mapProbe || typeof onProbeLocationSelect !== 'function') return;
    onProbeLocationSelect({
      name: 'Pinned model point',
      lat: mapProbe.lat,
      lon: mapProbe.lon
    });
  }

  function setLocationProbe(field, value, note = '') {
    if (probeTitleElement) probeTitleElement.textContent = selectedLocationLabel();
    if (probeValueElement) probeValueElement.textContent = Number.isFinite(value) ? formatValue(value, field) : 'Unavailable';
    if (probeMetaElement) probeMetaElement.textContent = note || `${field.label} · select a reviewed fixed run for a native-grid value`;
  }

  function updateLocationProbeFromScalar(field = FIELD_CONFIG[currentProduct]) {
    if (!artifactScalarPayload) {
      setLocationProbe(field, null, `${field.label} · waiting for the published scalar grid`);
      return;
    }
    const value = interpolateScalarGrid(artifactScalarPayload, viewerLocation.lat, viewerLocation.lon);
    const unit = artifactScalarPayload?.fields?.scalarGrid?.unit || field.unit;
    const displayField = unit === field.unit ? field : { ...field, unit };
    setLocationProbe(displayField, value, Number.isFinite(value)
      ? `${displayField.label} · native grid · bilinear interpolation`
      : `${displayField.label} · selected location is outside this model grid`);
    updateMapProbeValue();
  }

  function nearestLiveLocationValue(locations, field, hour) {
    return nearestLiveLocationSample(locations, field, hour, viewerLocation.lat, viewerLocation.lon)?.value;
  }

  function clearLayers() {
    if (map.getLayer(NDFD_LAYER_ID)) map.setLayoutProperty(NDFD_LAYER_ID, 'visibility', 'none');
    if (map.getLayer(ARTIFACT_LAYER_ID)) map.setLayoutProperty(ARTIFACT_LAYER_ID, 'visibility', 'none');
    clearArtifactWindOverlay();
    artifactScalarToken += 1;
    artifactContourToken += 1;
    artifactScalarPayload = null;
    artifactContourPayload = null;
    const contourSource = map.getSource(ARTIFACT_CONTOUR_SOURCE_ID);
    contourSource?.setData({ type: 'FeatureCollection', features: [] });
    if (map.getLayer(ARTIFACT_CONTOUR_LAYER_ID)) map.setLayoutProperty(ARTIFACT_CONTOUR_LAYER_ID, 'visibility', 'none');
    if (contourNoteElement) contourNoteElement.textContent = 'Contours: loading native grid';
    setLocationProbe(FIELD_CONFIG[currentProduct] || FIELD_CONFIG.temperature, null, 'Loading the selected location value…');
    updateBoundaryVisibility();
    renderer.clear();
  }

  function windUnitFactor(unit) {
    const text = String(unit || '').toLowerCase();
    if (text.includes('m s') || text.includes('m/s') || text.includes('m s-1')) return 2.236936;
    if (text.includes('kt') || text.includes('knot')) return 1.150779;
    return 1;
  }

  function emptyWindFeatureCollection() {
    return { type: 'FeatureCollection', features: [] };
  }

  function ensureArtifactWindLayer() {
    if (!map.getSource(ARTIFACT_WIND_SOURCE_ID)) {
      map.addSource(ARTIFACT_WIND_SOURCE_ID, { type: 'geojson', data: emptyWindFeatureCollection() });
    }
    if (!map.getLayer(ARTIFACT_WIND_LAYER_ID)) {
      addLayerBelowLabels({
        id: ARTIFACT_WIND_LAYER_ID,
        type: 'line',
        source: ARTIFACT_WIND_SOURCE_ID,
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': '#101c2b',
          'line-opacity': .9,
          'line-width': ['interpolate', ['linear'], ['zoom'], 3, .7, 5, .9, 8, 1.25, 10, 1.6]
        }
      });
    }
  }

  function windMarkerScale() {
    const zoom = Number(map.getZoom?.()) || 5;
    return clamp(1.12 - ((zoom - 4.5) * .16), .56, 1.12);
  }

  function screenToLngLat(point) {
    return map.unproject([point.x, point.y]).toArray();
  }

  function addWindSegment(features, start, end) {
    features.push({
      type: 'Feature',
      properties: {},
      geometry: { type: 'LineString', coordinates: [screenToLngLat(start), screenToLngLat(end)] }
    });
  }

  function drawArtifactWindOverlay() {
    const source = map.getSource(ARTIFACT_WIND_SOURCE_ID);
    if (!source) return;
    if (!artifactWindPayload?.vectors?.length) {
      source.setData(emptyWindFeatureCollection());
      if (map.getLayer(ARTIFACT_WIND_LAYER_ID)) map.setLayoutProperty(ARTIFACT_WIND_LAYER_ID, 'visibility', 'none');
      return;
    }
    const uFactor = windUnitFactor(artifactWindPayload.uUnit);
    const vFactor = windUnitFactor(artifactWindPayload.vUnit);
    const markerScale = windMarkerScale();
    const features = [];
    artifactWindPayload.vectors.forEach((vector) => {
      const lon = Number(vector.lon);
      const lat = Number(vector.lat);
      const u = Number(vector.u) * uFactor;
      const v = Number(vector.v) * vFactor;
      if (![lon, lat, u, v].every(Number.isFinite)) return;
      const start = map.project([lon, lat]);
      const speed = Math.hypot(u, v);
      const length = Math.max(8, Math.min(22, 9 + (speed * .22))) * markerScale;
      // u/v are eastward/northward components. The extra half-turn makes the
      // barb staff point into the meteorological wind direction, matching the
      // convention used by the original Cartopy rendering.
      const radians = Math.atan2(u, v) + Math.PI;
      const end = {
        x: start.x + (Math.sin(radians) * length),
        y: start.y - (Math.cos(radians) * length)
      };
      addWindSegment(features, start, end);
      const barbCount = Math.min(3, Math.floor(speed / 15));
      for (let barb = 0; barb < barbCount; barb += 1) {
        const fraction = .46 + (barb * .18);
        const bx = start.x + ((end.x - start.x) * fraction);
        const by = start.y + ((end.y - start.y) * fraction);
        const tickAngle = radians + (Math.PI / 2.5);
        const barbLength = 6 * markerScale;
        addWindSegment(features, { x: bx, y: by }, {
          x: bx + (Math.sin(tickAngle) * barbLength),
          y: by - (Math.cos(tickAngle) * barbLength)
        });
      }
    });
    source.setData({ type: 'FeatureCollection', features });
    if (map.getLayer(ARTIFACT_WIND_LAYER_ID)) map.setLayoutProperty(ARTIFACT_WIND_LAYER_ID, 'visibility', 'visible');
  }

  function queueArtifactWindDraw() {
    if (!artifactWindPayload || artifactWindDrawQueued) return;
    artifactWindDrawQueued = true;
    requestAnimationFrame(() => {
      artifactWindDrawQueued = false;
      drawArtifactWindOverlay();
    });
  }

  function clearArtifactWindOverlay() {
    artifactWindToken += 1;
    artifactWindPayload = null;
    const source = map.getSource(ARTIFACT_WIND_SOURCE_ID);
    source?.setData(emptyWindFeatureCollection());
    if (map.getLayer(ARTIFACT_WIND_LAYER_ID)) map.setLayoutProperty(ARTIFACT_WIND_LAYER_ID, 'visibility', 'none');
  }

  function emptyContourFeatureCollection() {
    return { type: 'FeatureCollection', features: [] };
  }

  function ensureArtifactContourLayer() {
    if (!map.getSource(ARTIFACT_CONTOUR_SOURCE_ID)) {
      map.addSource(ARTIFACT_CONTOUR_SOURCE_ID, { type: 'geojson', data: emptyContourFeatureCollection() });
    }
    if (!map.getLayer(ARTIFACT_CONTOUR_LAYER_ID)) {
      addLayerBelowLabels({
        id: ARTIFACT_CONTOUR_LAYER_ID,
        type: 'line',
        source: ARTIFACT_CONTOUR_SOURCE_ID,
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': [
            'match', ['get', 'grid'],
            'geopotentialHeight', '#f2f5f7',
            'precipitation', '#f2f5f7',
            '#102337'
          ],
          'line-opacity': [
            'match', ['get', 'grid'],
            'geopotentialHeight', .72,
            'precipitation', .78,
            .76
          ],
          'line-width': ['interpolate', ['linear'], ['zoom'], 3, .45, 5, .7, 8, 1, 10, 1.3, 12, 1.6]
        }
      });
    }
    const contextLayer = MODEL_BOUNDARY_LAYER_IDS.map((id) => map.getLayer(id) ? id : null).find(Boolean)
      || MODEL_ROAD_LAYER_IDS.map((id) => map.getLayer(id) ? id : null).find(Boolean);
    if (contextLayer) map.moveLayer(ARTIFACT_CONTOUR_LAYER_ID, contextLayer);
  }

  function updateArtifactContours(payload, field) {
    ensureArtifactContourLayer();
    const source = map.getSource(ARTIFACT_CONTOUR_SOURCE_ID);
    if (!source || !payload) return;
    const cacheKey = payload;
    let featureCollection = artifactContourCache.get(cacheKey);
    if (!featureCollection) {
      featureCollection = contourFeatureCollection(payload, field);
      artifactContourCache.set(cacheKey, featureCollection);
    }
    artifactContourPayload = featureCollection;
    source.setData(featureCollection);
    if (map.getLayer(ARTIFACT_CONTOUR_LAYER_ID)) {
      map.setLayoutProperty(ARTIFACT_CONTOUR_LAYER_ID, 'visibility', featureCollection.features.length ? 'visible' : 'none');
    }
    const grids = [payload?.fields?.scalarGrid, ...(payload?.fields?.contourGrids || [])].filter(Boolean);
    const intervals = grids
      .map((grid) => `${grid.contourInterval} ${grid.unit || ''}`.trim())
      .filter(Boolean);
    if (contourNoteElement) contourNoteElement.textContent = intervals.length
      ? `Contours: ${intervals.join(' · ')}`
      : 'Contours: native grid overlay';
  }

  async function loadArtifactWindData(frame) {
    const token = ++artifactWindToken;
    const url = frame?.data ? artifactUrl(frame.data) : null;
    if (!url) {
      artifactWindPayload = null;
      const source = map.getSource(ARTIFACT_WIND_SOURCE_ID);
      source?.setData(emptyWindFeatureCollection());
      if (map.getLayer(ARTIFACT_WIND_LAYER_ID)) map.setLayoutProperty(ARTIFACT_WIND_LAYER_ID, 'visibility', 'none');
      return;
    }
    try {
      let payload = artifactWindCache.get(url);
      if (!payload) {
        const response = await fetch(url, { cache: 'force-cache' });
        if (!response.ok) throw new Error(`Frame data request failed (${response.status})`);
        payload = await response.json();
        artifactWindCache.set(url, payload);
      }
      if (token !== artifactWindToken) return;
      artifactWindPayload = payload?.fields?.wind || null;
      ensureArtifactWindLayer();
      drawArtifactWindOverlay();
    } catch (error) {
      if (token !== artifactWindToken) return;
      artifactWindPayload = null;
      const source = map.getSource(ARTIFACT_WIND_SOURCE_ID);
      source?.setData(emptyWindFeatureCollection());
      if (map.getLayer(ARTIFACT_WIND_LAYER_ID)) map.setLayoutProperty(ARTIFACT_WIND_LAYER_ID, 'visibility', 'none');
      console.warn('Optional model frame data unavailable:', error);
    }
  }

  async function loadArtifactScalarData(frame, field) {
    const token = ++artifactScalarToken;
    const url = frame?.scalarData ? artifactUrl(frame.scalarData) : null;
    if (!url) {
      artifactScalarPayload = null;
      const contourSource = map.getSource(ARTIFACT_CONTOUR_SOURCE_ID);
      contourSource?.setData(emptyContourFeatureCollection());
      if (map.getLayer(ARTIFACT_CONTOUR_LAYER_ID)) map.setLayoutProperty(ARTIFACT_CONTOUR_LAYER_ID, 'visibility', 'none');
      if (contourNoteElement) contourNoteElement.textContent = 'Contours: not published for this frame';
      setLocationProbe(field, null, `${field.label} · this frame does not publish a scalar grid`);
      return;
    }
    try {
      let payload = artifactScalarCache.get(url);
      if (!payload) {
        const response = await fetch(url, { cache: 'force-cache' });
        if (!response.ok) throw new Error(`Scalar grid request failed (${response.status})`);
        payload = await response.json();
        artifactScalarCache.set(url, payload);
      }
      if (token !== artifactScalarToken) return;
      artifactScalarPayload = payload;
      // Keep the Cartopy-generated PNG as the visible scientific plot. The
      // scalar sidecar is still authoritative for the selected-location and
      // map-probe values, while the PNG preserves the projection and visual
      // treatment that was already validated against the basemap.
      renderer.clear();
      if (map.getLayer(ARTIFACT_LAYER_ID)) {
        map.setLayoutProperty(ARTIFACT_LAYER_ID, 'visibility', 'visible');
      }
      updateLocationProbeFromScalar(field);
      updateArtifactContours(payload, field);
    } catch (error) {
      if (token !== artifactScalarToken) return;
      artifactScalarPayload = null;
      renderer.clear();
      if (map.getLayer(ARTIFACT_LAYER_ID)) map.setLayoutProperty(ARTIFACT_LAYER_ID, 'visibility', 'visible');
      const contourSource = map.getSource(ARTIFACT_CONTOUR_SOURCE_ID);
      contourSource?.setData(emptyContourFeatureCollection());
      if (map.getLayer(ARTIFACT_CONTOUR_LAYER_ID)) map.setLayoutProperty(ARTIFACT_CONTOUR_LAYER_ID, 'visibility', 'none');
      if (contourNoteElement) contourNoteElement.textContent = 'Contours: native grid unavailable';
      setLocationProbe(field, null, `${field.label} · scalar grid unavailable`);
      console.warn('Optional model scalar grid unavailable:', error);
    }
  }

  function setTimeline(maxHour = LIVE_MODEL_HORIZON_HOURS, step = LIVE_MODEL_STEP_HOURS) {
    if (hourInputElement) {
      hourInputElement.min = '0';
      hourInputElement.max = String(maxHour);
      hourInputElement.step = String(step);
      hourInputElement.value = String(Math.min(currentHour, maxHour));
    }
    if (timelineScaleElement) {
      const marks = maxHour <= 24 ? [0, 6, 12, 18, 24] : [0, 24, 48, 72];
      timelineScaleElement.innerHTML = marks.map((value) => `<span>+${value}h</span>`).join('');
    }
    currentHour = Math.min(currentHour, maxHour);
    if (timelineValueElement) timelineValueElement.textContent = `+${currentHour} hours`;
  }

  function setReadout(field, hour, label = modelLabel(currentModel), validTime = null) {
    currentValidTime = validTime;
    timeElement.textContent = validTime == null ? `Forecast hour +${hour}` : `Valid ${formatValidTime(validTime)} · +${hour}h`;
    if (validTimeElement) validTimeElement.textContent = validTime == null ? `Forecast hour +${hour}` : formatValidTime(validTime);
    statusElement.textContent = `${label} · ${field.label} · +${hour}h`;
    updateMapProbeValue();
  }

  function artifactCoordinates(frame) {
    // Artifact pixels are rendered in Web Mercator (EPSG:3857) and the source
    // bbox is expressed in WGS84. MapLibre can then map the four WGS84 corners
    // into its own Web Mercator camera without the Plate Carrée vertical drift
    // that previously put Hartford south of its Cartopy location.
    const bounds = normalizeArtifactBounds(frame?.bbox || currentRun?.bounds || artifactManifest?.bounds);
    if (!bounds) throw new Error('The selected model frame has invalid geographic bounds.');
    const [west, south, east, north] = bounds;
    return imageCoordinates([[south, west], [north, east]]);
  }

  function preloadArtifactFrames(frames, selectedFrame) {
    const selectedIndex = frames.findIndex((frame) => frame.forecastHour === selectedFrame.forecastHour);
    const adjacent = frames.slice(Math.max(0, selectedIndex - 1), selectedIndex + 2);
    adjacent.forEach((frame) => {
      const url = artifactUrl(frame.src);
      if (!url || artifactImageCache.has(url)) return;
      const image = new Image();
      image.decoding = 'async';
      image.src = url;
      artifactImageCache.set(url, image);
    });
    while (artifactImageCache.size > 12) artifactImageCache.delete(artifactImageCache.keys().next().value);
  }

  async function updateArtifactField(hour = currentHour) {
    await mapReady;
    currentHour = Number(hour);
    const field = FIELD_CONFIG[currentProduct] || FIELD_CONFIG.temperature;
    const timeline = getArtifactTimeline(currentRun, currentProduct);
    updateTitle();
    clearLayers();
    if (!timeline.product || !timeline.frames.length) {
      setTimeline(0, 1);
      statusElement.textContent = timeline.invalidFrames?.length
        ? `The selected fixed run failed its valid-time consistency check for every ${field.label} frame. The viewer refused to display stale or mismatched frames.`
        : `The selected fixed run does not publish a ${field.label} artifact yet. Select another product or Latest available.`;
      setReadout(field, 0, `${currentRun.modelLabel || modelLabel(currentModel)} · fixed run`);
      return;
    }
    const frame = nearestArtifactFrame(timeline.frames, currentHour);
    currentHour = frame.forecastHour;
    setTimeline(timeline.maxHour, timeline.step);
    const geometryIssue = artifactGeometryIssue(frame, currentRun, artifactManifest);
    if (geometryIssue) {
      statusElement.textContent = `The selected model frame failed the projection check: ${geometryIssue}.`;
      setReadout(field, frame.forecastHour, `${currentRun.modelLabel || modelLabel(currentModel)} · fixed run`, frame.validTime);
      return;
    }
    const url = artifactUrl(frame.src);
    if (!url) {
      statusElement.textContent = 'The selected model artifact has no usable frame URL.';
      return;
    }
    const coordinates = artifactCoordinates(frame);
    const source = map.getSource(ARTIFACT_SOURCE_ID);
    if (!source) {
      map.addSource(ARTIFACT_SOURCE_ID, { type: 'image', url, coordinates });
      addLayerBelowLabels({
        id: ARTIFACT_LAYER_ID,
        type: 'raster',
        source: ARTIFACT_SOURCE_ID,
        paint: { 'raster-opacity': currentOpacity, 'raster-fade-duration': 0, 'raster-resampling': 'linear' }
      });
    } else {
      source.updateImage({ url, coordinates });
      map.setLayoutProperty(ARTIFACT_LAYER_ID, 'visibility', 'visible');
      map.setPaintProperty(ARTIFACT_LAYER_ID, 'raster-opacity', currentOpacity);
    }
    preloadArtifactFrames(timeline.frames, frame);
    // Add after the image layer so authoritative WGS84 geography sits above
    // the scientific raster but remains below the basemap's place labels.
    ensureCartopyBoundaryLayers();
    ensureArtifactWindLayer();
    ensureMajorRoadLayers();
    ensureArtifactContourLayer();
    moveRoadLayersAboveScientificField();
    await Promise.all([loadArtifactWindData(frame), loadArtifactScalarData(frame, field)]);
    setReadout(
      field,
      frame.forecastHour,
      `${currentRun.modelLabel || modelLabel(currentModel)} · fixed run`,
      frame.validTime
    );
  }

  async function updateNdfd(hour = currentHour) {
    await mapReady;
    const field = FIELD_CONFIG[currentProduct] || FIELD_CONFIG.temperature;
    currentHour = Number(hour);
    setTimeline(24, 3);
    updateTitle();
    clearLayers();
    if (currentProduct !== 'temperature') {
      statusElement.textContent = 'NWS / NDFD currently provides only the 2 m temperature map. Select a numerical model for this product.';
      setReadout(field, currentHour, 'NWS / NDFD');
      return;
    }
    const layerId = NDFD_IMAGE_LAYERS.get(currentHour) || NDFD_IMAGE_LAYERS.get(3);
    const currentBounds = map.getBounds();
    const bounds = [[currentBounds.getSouth(), currentBounds.getWest()], [currentBounds.getNorth(), currentBounds.getEast()]];
    const url = buildExportUrl(bounds, layerId, mapElement.clientWidth, mapElement.clientHeight);
    const source = map.getSource(NDFD_SOURCE_ID);
    if (!source) {
      map.addSource(NDFD_SOURCE_ID, { type: 'image', url, coordinates: imageCoordinates(bounds) });
      map.addLayer({
        id: NDFD_LAYER_ID,
        type: 'raster',
        source: NDFD_SOURCE_ID,
        paint: { 'raster-opacity': .9, 'raster-fade-duration': 0, 'raster-resampling': 'nearest' }
      });
    } else {
      source.updateImage({ url, coordinates: imageCoordinates(bounds) });
      map.setLayoutProperty(NDFD_LAYER_ID, 'visibility', 'visible');
    }
    setReadout(field, currentHour, 'NWS / NDFD');
  }

  function renderModelField(grid, locations, field, model, hour) {
    renderer.setData(grid, locations, field, hour);
    const coverageNote = grid.regionId === currentRegion ? '' : ` · ${grid.region.label} coverage`;
    setTimeline(LIVE_MODEL_HORIZON_HOURS, LIVE_MODEL_STEP_HOURS);
    const value = nearestLiveLocationValue(locations, field, hour);
    setLocationProbe(field, value, Number.isFinite(value)
      ? `${field.label} · nearest ${grid.region.gridStep}° browser grid point`
      : `${field.label} · no value returned at the selected location`);
    setReadout(field, hour, `${model.label}${coverageNote} · ${grid.points.length}-point field`, validTimeFromLocations(locations, hour));
  }

  async function updateModelField(hour = currentHour) {
    await mapReady;
    currentHour = Number(hour);
    const field = FIELD_CONFIG[currentProduct] || FIELD_CONFIG.temperature;
    const model = SUPPORTED_MAP_MODELS.find((item) => item.id === currentModel);
    if (!model?.apiModel) return updateNdfd(currentHour);
    const locationKey = currentRegion === 'current-location'
      ? `${Number(viewerLocation.lat).toFixed(4)},${Number(viewerLocation.lon).toFixed(4)}`
      : '';
    const dataKey = `${currentModel}|${currentProduct}|${currentRegion}|${locationKey}`;
    if (fieldData && fieldDataKey === dataKey) {
      renderModelField(fieldData.grid, fieldData.locations, field, model, currentHour);
      return;
    }
    const token = ++requestToken;
    activeRequestController?.abort();
    const controller = new AbortController();
    activeRequestController = controller;
    const grid = createGrid(currentRegion, viewerLocation);
    const cacheKey = fieldCacheKey(model, field, grid);
    const cached = getCachedModelField(cacheKey);
    if (grid.regionId !== currentRegion) map.fitBounds(mapBounds(grid.region.bounds), { padding: 20, duration: 0 });
    updateTitle();
    clearLayers();
    if (cached) {
      fieldDataKey = dataKey;
      fieldData = { grid, locations: cached };
      renderModelField(grid, cached, field, model, currentHour);
      if (activeRequestController === controller) activeRequestController = null;
      return;
    }
    statusElement.textContent = `Loading ${model.label} ${field.label} on the ${grid.region.label} ${grid.points.length}-point field…`;
    try {
      const locations = await fetchGridData(model, field, grid, controller.signal, (batch, total) => {
        if (token === requestToken) statusElement.textContent = `Loading ${model.label} ${field.label} · request ${batch} of ${total}…`;
      });
      if (token !== requestToken || controller.signal.aborted) return;
      setCachedModelField(cacheKey, locations);
      fieldDataKey = dataKey;
      fieldData = { grid, locations };
      renderModelField(grid, locations, field, model, currentHour);
    } catch (error) {
      if (token !== requestToken || controller.signal.aborted || error.name === 'AbortError') return;
      const message = error.code === 'RATE_LIMIT'
        ? 'Open-Meteo is rate-limiting this field. Please wait about a minute, then try again; the viewer now queues and caches requests.'
        : `${model.label} field unavailable: ${error.message}`;
      statusElement.textContent = message;
    } finally {
      if (activeRequestController === controller) activeRequestController = null;
    }
  }

  function updateField(hour = currentHour) {
    if (currentRun.sourceMode === 'artifact') {
      activeRequestController?.abort();
      activeRequestController = null;
      return updateArtifactField(hour);
    }
    if (currentModel === 'ndfd') {
      activeRequestController?.abort();
      activeRequestController = null;
      return updateNdfd(hour);
    }
    return updateModelField(hour);
  }

  function scheduleNdfdUpdate() {
    if (currentModel !== 'ndfd') return;
    window.setTimeout(() => updateNdfd(currentHour), 260);
  }

  map.on('load', () => {
    hideCompetingBasemapGeometry();
    refineBasemapLabels();
    ensureModelDomainLayers(currentDomainBounds());
    ensureMajorRoadLayers();
    map.fitBounds(mapBounds(getRegion(currentRegion, viewerLocation).bounds), { padding: 20, maxZoom: 8, duration: 0 });
    // Keep the Lower 48 as the minimum camera extent. The initial camera is
    // location-focused, but users can zoom back out to the full model domain.
    map.setMinZoom(3);
    updateDomainMask();
    resolveMapReady(map);
    updateMarker(viewerLocation);
    updateTitle();
    updateField();
  });
  map.on('move', () => {
    renderer.queueDraw();
    queueArtifactWindDraw();
  });
  map.on('moveend', scheduleNdfdUpdate);
  map.on('click', (event) => inspectMapPoint(Number(event?.lngLat?.lat), Number(event?.lngLat?.lng)));
  map.on('error', (event) => {
    if (event?.sourceId === 'osm') statusElement.textContent = 'Model basemap tiles are unavailable; the scientific field can still be inspected.';
    if (event?.sourceId === ARTIFACT_SOURCE_ID) statusElement.textContent = 'The selected fixed model frame could not be loaded.';
  });
  window.addEventListener('resize', () => { map.resize(); renderer.resize(); queueArtifactWindDraw(); });
  mapProbeUseButton?.addEventListener('click', useMapProbeLocation);
  mapProbeCopyButton?.addEventListener('click', copyMapProbeReport);
  mapProbeDownloadButton?.addEventListener('click', downloadMapProbeReport);

  return {
    setHour(hour) { updateField(hour); },
    setProbeMode,
    setLocation(location) {
      const latitude = Number(location?.lat);
      const longitude = Number(location?.lon);
      if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return;
      viewerLocation = { ...viewerLocation, ...location, lat: latitude, lon: longitude };
      updateMarker(viewerLocation);
      const locationChanged = currentRegion === 'current-location';
      if (locationChanged) {
        fieldData = null;
        fieldDataKey = '';
        activeRequestController?.abort();
        activeRequestController = null;
      }
      if (currentRegion === 'current-location') {
        map.fitBounds(mapBounds(currentLocationRegion(viewerLocation).bounds), { padding: 20, maxZoom: 8, duration: 0 });
      } else {
        map.setCenter([longitude, latitude]);
        map.setZoom(Math.max(map.getZoom(), 6));
      }
      if (map.isStyleLoaded?.()) updateDomainMask();
      if (currentRun.sourceMode === 'artifact') updateLocationProbeFromScalar(FIELD_CONFIG[currentProduct] || FIELD_CONFIG.temperature);
      updateTitle();
      if (locationChanged && currentRun.sourceMode !== 'artifact') updateField(currentHour);
    },
    setModel(modelId) {
      if (!SUPPORTED_MAP_MODELS.some((model) => model.id === modelId)) return;
      currentModel = modelId;
      currentRun = getRunOptions(currentModel, artifactManifest)[1] || getLiveRunOption(currentModel);
      fieldData = null;
      updateDomainMask();
      map.fitBounds(mapBounds(getRegion(currentRegion, viewerLocation).bounds), { padding: 20, maxZoom: 8, duration: 0 });
      updateField(currentHour);
      return currentRun.id;
    },
    setProduct(productId) {
      if (!FIELD_CONFIG[productId]) return;
      currentProduct = productId;
      fieldData = null;
      updateField(currentHour);
    },
    setRegion(regionId) {
      currentRegion = regionId === 'current-location' || REGIONS[regionId] ? regionId : 'lower48';
      updateDomainMask();
      map.fitBounds(mapBounds(getRegion(currentRegion, viewerLocation).bounds), { padding: 20, maxZoom: 8, duration: 0 });
      if (currentRun.sourceMode !== 'artifact') fieldData = null;
      updateField(currentHour);
    },
    setOpacity(value) {
      currentOpacity = clamp(Number(value), 0, 1);
      renderer.setOpacity(currentOpacity);
      if (map.getLayer(NDFD_LAYER_ID)) map.setPaintProperty(NDFD_LAYER_ID, 'raster-opacity', Number(value));
      if (map.getLayer(ARTIFACT_LAYER_ID)) map.setPaintProperty(ARTIFACT_LAYER_ID, 'raster-opacity', currentOpacity);
    },
    play({ onFrame } = {}) {
      let frame = currentHour;
      const timeline = currentRun.sourceMode === 'artifact'
        ? getArtifactTimeline(currentRun, currentProduct)
        : { maxHour: currentModel === 'ndfd' ? 24 : LIVE_MODEL_HORIZON_HOURS, step: LIVE_MODEL_STEP_HOURS };
      const maxHour = timeline.maxHour;
      const step = timeline.step || LIVE_MODEL_STEP_HOURS;
      const timer = window.setInterval(() => {
        frame = frame >= maxHour ? 0 : frame + step;
        updateField(frame);
        onFrame?.(frame);
      }, 1300);
      return () => window.clearInterval(timer);
    },
    setRun(runId) {
      if (runId === LIVE_MODEL_RUN_ID) currentRun = getLiveRunOption(currentModel);
      else currentRun = getArtifactRuns(artifactManifest, currentModel).find((run) => run.id === runId) || currentRun;
      updateDomainMask();
      updateTitle();
      updateField(currentHour);
      return currentRun.id;
    },
    getTimeline() {
      if (currentRun.sourceMode === 'artifact') {
        const timeline = getArtifactTimeline(currentRun, currentProduct);
        return { maxHour: timeline.maxHour, step: timeline.step };
      }
      return { maxHour: currentModel === 'ndfd' ? 24 : LIVE_MODEL_HORIZON_HOURS, step: LIVE_MODEL_STEP_HOURS };
    },
    resize() {
      map.resize();
      renderer.resize();
      if (currentModel === 'ndfd') scheduleNdfdUpdate();
    }
  };
}
