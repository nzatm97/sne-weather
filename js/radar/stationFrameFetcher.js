import { CONFIG } from '../config.js?v=20261231-radar-stations-1';
import { getCached, setCached } from '../cache.js';

const STATION_CATALOG_CACHE_KEY = 'nexrad-station-catalog-v1';

// These stations provide useful overlap across Southern New England, the
// Mid-Atlantic, and the San Francisco Bay Area while keeping the station
// phase intentionally bounded.
// The WMS products are NWS SR_BREF station products, not a cosmetic zoom of
// the national MRMS composite.
export const STATION_RADARS = [
  {
    id: 'KBOX',
    label: 'KBOX · Boston / Norton, MA',
    service: 'kbox',
    layer: 'kbox_sr_bref',
    latitude: 41.955, longitude: -71.137,
    bounds: [[39.55, -75.1], [44.35, -67.15]],
    coverage: 'Southern New England'
  },
  {
    id: 'KOKX',
    label: 'KOKX · New York / Upton, NY',
    service: 'kokx',
    layer: 'kokx_sr_bref',
    latitude: 40.865, longitude: -72.864,
    bounds: [[38.45, -76.85], [43.25, -68.85]],
    coverage: 'New York / New Jersey'
  },
  {
    id: 'KGYX',
    label: 'KGYX · Gray, ME',
    service: 'kgyx',
    layer: 'kgyx_sr_bref',
    latitude: 43.891, longitude: -70.256,
    bounds: [[41.45, -74.25], [46.25, -66.25]],
    coverage: 'Northern New England'
  },
  {
    id: 'KDIX',
    label: 'KDIX · Mount Holly / Philadelphia, NJ',
    service: 'kdix',
    layer: 'kdix_sr_bref',
    latitude: 39.947, longitude: -74.411,
    bounds: [[37.55, -78.35], [42.35, -70.35]],
    coverage: 'Mid-Atlantic'
  },
  {
    id: 'KLWX',
    label: 'KLWX · Sterling / Washington, VA',
    service: 'klwx',
    layer: 'klwx_sr_bref',
    latitude: 38.976, longitude: -77.488,
    bounds: [[36.55, -81.45], [41.35, -73.45]],
    coverage: 'Mid-Atlantic'
  },
  {
    id: 'KMUX',
    label: 'KMUX · San Francisco Bay Area, CA',
    service: 'kmux',
    layer: 'kmux_sr_bref',
    latitude: 37.155, longitude: -121.898,
    bounds: [[34.75, -125.65], [40.05, -117.75]],
    coverage: 'San Francisco Bay Area'
  }
];

function stationById(stationId) {
  return STATION_RADARS.find((station) => station.id === String(stationId).toUpperCase()) || STATION_RADARS[0];
}

function stationEndpoint(station) {
  return `https://opengeo.ncep.noaa.gov/geoserver/${station.service}/ows`;
}

function parseWmsTimeDimension(capabilitiesText) {
  const match = String(capabilitiesText || '').match(/<Dimension[^>]+name=["']time["'][^>]*>([\s\S]*?)<\/Dimension>/i);
  if (!match) return [];
  return [...new Set(match[1]
    .split(',')
    .map((value) => Date.parse(value.trim()))
    .filter((value) => Number.isFinite(value))
    .map((value) => value / 1000))]
    .sort((a, b) => a - b);
}

async function fetchCapabilities(station) {
  const params = new URLSearchParams({
    SERVICE: 'WMS',
    VERSION: '1.3.0',
    REQUEST: 'GetCapabilities'
  });
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 15000);
  try {
    const response = await fetch(`${stationEndpoint(station)}?${params.toString()}`, {
      signal: controller.signal,
      headers: { Accept: 'text/xml, application/xml' }
    });
    const text = await response.text();
    if (!response.ok) throw new Error(`NWS ${station.id} radar capabilities failed (${response.status})`);
    return text;
  } catch (error) {
    if (error.name === 'AbortError') throw new Error(`NWS ${station.id} radar capabilities timed out.`);
    throw error;
  } finally {
    window.clearTimeout(timeout);
  }
}

function buildFrames(station, times) {
  const sourceKey = `nexrad-${station.id.toLowerCase()}-sr-bref`;
  return times.map((time) => ({
    time,
    provider: 'NOAA/NWS NEXRAD',
    product: 'Super-resolution base reflectivity',
    stationId: station.id,
    stationName: station.label,
    coverage: station.coverage,
    timeSource: 'NWS station WMS time dimension',
    sourceKey,
    source: {
      endpoint: stationEndpoint(station),
      layer: station.layer,
      style: 'radar_reflectivity',
      attribution: `NOAA/NWS ${station.id} SR_BREF`
    },
    bounds: station.bounds,
    retrievedAt: Date.now()
  }));
}

export function getStationRadar(stationId) {
  return stationById(stationId);
}

export function nearestStationForLocation(location) {
  if (!location || !Number.isFinite(Number(location.lat)) || !Number.isFinite(Number(location.lon))) return STATION_RADARS[0];
  return STATION_RADARS.reduce((nearest, station) => {
    const latDistance = Number(location.lat) - station.latitude;
    const lonDistance = (Number(location.lon) - station.longitude) * Math.cos((Number(location.lat) * Math.PI) / 180);
    const distance = (latDistance ** 2) + (lonDistance ** 2);
    if (!nearest || distance < nearest.distance) return { station, distance };
    return nearest;
  }, null).station;
}

export async function fetchStationRadarFrames(stationId, { force = false } = {}) {
  const station = stationById(stationId);
  const cacheKey = `${STATION_CATALOG_CACHE_KEY}-${station.id}`;
  const cached = !force ? getCached('radar', cacheKey, CONFIG.cacheTtlMs.radar) : null;
  if (cached?.length >= 2) return cached;

  const times = parseWmsTimeDimension(await fetchCapabilities(station));
  if (times.length < 2) throw new Error(`NWS ${station.id} did not publish enough station radar frames.`);
  const frames = buildFrames(station, times.slice(-CONFIG.map.maxRadarFrames));
  setCached('radar', cacheKey, frames);
  console.info('[radar] NWS station timeline loaded', {
    station: station.id,
    count: frames.length,
    first: frames[0].time,
    last: frames.at(-1).time,
    cadenceSeconds: frames.length > 1 ? frames[1].time - frames[0].time : null
  });
  return frames;
}
