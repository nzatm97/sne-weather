import { CONFIG } from '../config.js?v=20261231-radar-products-1';
import { getCached, setCached } from '../cache.js';
import { getRadarProduct } from './radarProducts.js?v=20261231-radar-products-1';

const STATION_CATALOG_CACHE_KEY = 'nexrad-station-catalog-v2';
const STATION_WFS_ENDPOINT = 'https://opengeo.ncep.noaa.gov/geoserver/nws/ows';
const FALLBACK_STATION_CATALOG = [
  { id: 'KBOX', name: 'Boston / Norton, MA', latitude: 41.955, longitude: -71.137, coverage: 'Southern New England' },
  { id: 'KOKX', name: 'New York / Upton, NY', latitude: 40.865, longitude: -72.864, coverage: 'New York / New Jersey' },
  { id: 'KGYX', name: 'Gray, ME', latitude: 43.891, longitude: -70.256, coverage: 'Northern New England' },
  { id: 'KDIX', name: 'Mount Holly / Philadelphia, NJ', latitude: 39.947, longitude: -74.411, coverage: 'Mid-Atlantic' },
  { id: 'KLWX', name: 'Sterling / Washington, VA', latitude: 38.976, longitude: -77.488, coverage: 'Mid-Atlantic' },
  { id: 'KMUX', name: 'San Francisco Bay Area, CA', latitude: 37.155, longitude: -121.898, coverage: 'San Francisco Bay Area' }
];

let stationCatalog = null;
let stationCatalogPromise = null;

function stationBounds(latitude, longitude) {
  const lat = Number(latitude);
  const lon = Number(longitude);
  const latRadius = 2.4;
  const lonRadius = Math.min(6, Math.max(3.4, 4.1 / Math.max(0.45, Math.cos((lat * Math.PI) / 180))));
  const [[south, west], [north, east]] = CONFIG.map.radarBounds;
  return [
    [Math.max(south, lat - latRadius), Math.max(west, lon - lonRadius)],
    [Math.min(north, lat + latRadius), Math.min(east, lon + lonRadius)]
  ];
}

function normalizeStation(properties = {}) {
  const id = String(properties.rda_id || '').trim().toUpperCase();
  const latitude = Number(properties.lat);
  const longitude = Number(properties.lon);
  if (!/^K[A-Z0-9]{3}$/.test(id) || !Number.isFinite(latitude) || !Number.isFinite(longitude)) return null;
  const name = String(properties.name || id).trim();
  return {
    id,
    name,
    label: `${id} · ${name}`,
    service: id.toLowerCase(),
    latitude,
    longitude,
    bounds: stationBounds(latitude, longitude),
    coverage: name
  };
}

function fallbackStations() {
  return FALLBACK_STATION_CATALOG.map((station) => normalizeStation({
    rda_id: station.id,
    name: station.name,
    lat: station.latitude,
    lon: station.longitude
  })).map((station, index) => ({ ...station, coverage: FALLBACK_STATION_CATALOG[index].coverage }));
}

function stationEndpoint(station) {
  return `https://opengeo.ncep.noaa.gov/geoserver/${station.service}/ows`;
}

function stationById(stationId) {
  const catalog = stationCatalog || fallbackStations();
  return catalog.find((station) => station.id === String(stationId).toUpperCase()) || catalog[0];
}

function parseWmsTimeDimension(capabilitiesText, layerName) {
  const nameIndex = String(capabilitiesText || '').indexOf(`<Name>${layerName}</Name>`);
  const layerText = nameIndex >= 0 ? String(capabilitiesText).slice(nameIndex) : String(capabilitiesText || '');
  const match = layerText.match(/<Dimension[^>]+name=["']time["'][^>]*>([\s\S]*?)<\/Dimension>/i);
  if (!match) return [];
  return [...new Set(match[1]
    .split(',')
    .map((value) => Date.parse(value.trim()))
    .filter((value) => Number.isFinite(value))
    .map((value) => value / 1000))]
    .sort((a, b) => a - b);
}

async function fetchText(url, options = {}) {
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 15000);
  try {
    const response = await fetch(url, { ...options, signal: controller.signal });
    const text = await response.text();
    if (!response.ok) throw new Error(`NOAA request failed (${response.status})`);
    return text;
  } catch (error) {
    if (error.name === 'AbortError') throw new Error('NOAA radar catalog request timed out.');
    throw error;
  } finally {
    window.clearTimeout(timeout);
  }
}

export async function fetchRadarStationCatalog({ force = false } = {}) {
  if (stationCatalog?.length && !force) return stationCatalog;
  const cached = !force ? getCached('radar', STATION_CATALOG_CACHE_KEY, 1000 * 60 * 60 * 24) : null;
  if (cached?.length) {
    stationCatalog = cached;
    return stationCatalog;
  }
  if (stationCatalogPromise && !force) return stationCatalogPromise;

  const params = new URLSearchParams({
    request: 'GetFeature',
    service: 'WFS',
    typeName: 'nws:radar_sites',
    version: '1.0.0',
    outputFormat: 'application/json'
  });
  stationCatalogPromise = fetch(`${STATION_WFS_ENDPOINT}?${params.toString()}`, {
    headers: { Accept: 'application/json' }
  }).then(async (response) => {
    const data = await response.json();
    if (!response.ok || !Array.isArray(data.features)) throw new Error(`NOAA radar-site catalog failed (${response.status})`);
    const stations = data.features.map((feature) => normalizeStation(feature.properties)).filter(Boolean).sort((a, b) => a.id.localeCompare(b.id));
    if (stations.length < 100) throw new Error('NOAA radar-site catalog returned too few stations.');
    stationCatalog = stations;
    setCached('radar', STATION_CATALOG_CACHE_KEY, stations);
    return stationCatalog;
  }).catch((error) => {
    stationCatalog = fallbackStations();
    console.warn('[radar] nationwide station catalog unavailable; using verified fallback stations', error);
    return stationCatalog;
  }).finally(() => {
    stationCatalogPromise = null;
  });
  return stationCatalogPromise;
}

export function getStationRadar(stationId) {
  return stationById(stationId);
}

export function getStationCatalog() {
  return stationCatalog || fallbackStations();
}

export function nearestStationForLocation(location) {
  const catalog = getStationCatalog();
  if (!location || !Number.isFinite(Number(location.lat)) || !Number.isFinite(Number(location.lon))) {
    return catalog.find((station) => station.id === 'KBOX') || catalog[0];
  }
  return catalog.reduce((nearest, station) => {
    const latDistance = Number(location.lat) - station.latitude;
    const lonDistance = (Number(location.lon) - station.longitude) * Math.cos((Number(location.lat) * Math.PI) / 180);
    const distance = (latDistance ** 2) + (lonDistance ** 2);
    if (!nearest || distance < nearest.distance) return { station, distance };
    return nearest;
  }, null).station;
}

function buildFrames(station, times, product) {
  const layer = `${station.service}_${product.layerSuffix}`;
  const sourceKey = `nexrad-${station.id.toLowerCase()}-${product.id}`;
  return times.map((time) => ({
    time,
    provider: 'NOAA/NWS NEXRAD',
    product: product.description,
    stationId: station.id,
    stationName: station.label,
    coverage: station.coverage,
    timeSource: 'NWS station WMS time dimension',
    sourceKey,
    source: {
      endpoint: stationEndpoint(station),
      layer,
      style: product.style,
      attribution: `NOAA/NWS ${station.id} ${product.shortLabel}`
    },
    bounds: station.bounds,
    retrievedAt: Date.now()
  }));
}

export async function fetchStationRadarFrames(stationId, productId = 'station-reflectivity', { force = false } = {}) {
  const station = stationById(stationId);
  const product = getRadarProduct(productId);
  if (product.scope !== 'station') throw new Error(`${product.label} is not a station product.`);
  const cacheKey = `nexrad-timeline-${station.id}-${product.id}`;
  const cached = !force ? getCached('radar', cacheKey, CONFIG.cacheTtlMs.radar) : null;
  if (cached?.length >= 2) return cached;

  const params = new URLSearchParams({ SERVICE: 'WMS', VERSION: '1.3.0', REQUEST: 'GetCapabilities' });
  const capabilities = await fetchText(`${stationEndpoint(station)}?${params.toString()}`, {
    headers: { Accept: 'text/xml, application/xml' }
  });
  const layer = `${station.service}_${product.layerSuffix}`;
  const times = parseWmsTimeDimension(capabilities, layer);
  if (times.length < 2) throw new Error(`NWS ${station.id} did not publish enough ${product.shortLabel} frames.`);
  const frames = buildFrames(station, times.slice(-CONFIG.map.maxRadarFrames), product);
  setCached('radar', cacheKey, frames);
  console.info('[radar] NWS station timeline loaded', {
    station: station.id,
    product: product.id,
    count: frames.length,
    first: frames[0].time,
    last: frames.at(-1).time,
    cadenceSeconds: frames.length > 1 ? frames[1].time - frames[0].time : null
  });
  return frames;
}

export { STATION_WFS_ENDPOINT };
