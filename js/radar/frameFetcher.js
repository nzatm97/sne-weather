import { CONFIG } from '../config.js?v=20261230-radar-cadence-1';
import { getCached, setCached } from '../cache.js';
import { getRadarProduct } from './radarProducts.js?v=20261231-radar-products-1';

const QUERY_FIELDS = ['idp_validtime', 'idp_validendtime', 'idp_filedate', 'idp_ingestdate'];
const WMS_TIME_CACHE_KEY = 'mrms-wms-times-v3';
const FRAME_CATALOG_CACHE_KEY = 'mrms-frame-catalog-v3';

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function toMercatorX(lon) {
  return (Number(lon) * 20037508.34) / 180;
}

function toMercatorY(lat) {
  const latitude = clamp(Number(lat), -85.05112878, 85.05112878);
  return (Math.log(Math.tan(((90 + latitude) * Math.PI) / 360)) / (Math.PI / 180)) * (20037508.34 / 180);
}

function boundsToMercator(bounds) {
  const [[south, west], [north, east]] = bounds;
  return [toMercatorX(west), toMercatorY(south), toMercatorX(east), toMercatorY(north)];
}

function imageSize(bounds, width = CONFIG.map.radarImageWidth) {
  const [xmin, ymin, xmax, ymax] = boundsToMercator(bounds);
  const aspect = Math.max((xmax - xmin) / (ymax - ymin), 0.8);
  const imageWidth = clamp(Math.round(Number(width) || CONFIG.map.radarImageWidth), 720, 1600);
  return { width: imageWidth, height: clamp(Math.round(imageWidth / aspect), 360, 1000) };
}

function buildImageUrl(frameTime, bounds, width) {
  const [xmin, ymin, xmax, ymax] = boundsToMercator(bounds);
  const size = imageSize(bounds, width);
  const params = new URLSearchParams({
    bbox: `${xmin},${ymin},${xmax},${ymax}`,
    bboxSR: '3857',
    imageSR: '3857',
    size: `${size.width},${size.height}`,
    imageDpi: '96',
    format: 'png32',
    transparent: 'true',
    time: String(frameTime),
    interpolation: 'RSP_NearestNeighbor',
    f: 'image'
  });
  return `${CONFIG.endpoints.radarService}/exportImage?${params.toString()}`;
}

async function fetchJson(url, options = {}) {
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 12000);
  try {
    const response = await fetch(url, { ...options, signal: controller.signal });
    const data = await response.json();
    if (!response.ok || data.error) throw new Error(data.error?.message || `Request failed (${response.status})`);
    return data;
  } catch (error) {
    if (error.name === 'AbortError') throw new Error('NOAA radar request timed out.');
    throw error;
  } finally {
    window.clearTimeout(timeout);
  }
}

async function fetchText(url, options = {}) {
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 12000);
  try {
    const response = await fetch(url, { ...options, signal: controller.signal });
    const text = await response.text();
    if (!response.ok) throw new Error(`Request failed (${response.status})`);
    return text;
  } catch (error) {
    if (error.name === 'AbortError') throw new Error('NOAA radar capabilities request timed out.');
    throw error;
  } finally {
    window.clearTimeout(timeout);
  }
}

function normalizeFeatures(features, product) {
  const byTime = new Map();
  const retrievedAt = Date.now();
  (features || []).forEach((feature) => {
    const attributes = feature.attributes || {};
    const time = Number(attributes.idp_validtime);
    if (!Number.isFinite(time)) return;
    const prior = byTime.get(time) || {
      time: time / 1000,
      endTime: Number(attributes.idp_validendtime) / 1000,
      fileTime: Number(attributes.idp_filedate) / 1000,
      ingestTime: Number(attributes.idp_ingestdate) / 1000
    };
    prior.endTime = Math.max(prior.endTime || 0, Number(attributes.idp_validendtime) / 1000 || 0);
    prior.fileTime = Math.max(prior.fileTime || 0, Number(attributes.idp_filedate) / 1000 || 0);
    prior.ingestTime = Math.max(prior.ingestTime || 0, Number(attributes.idp_ingestdate) / 1000 || 0);
    byTime.set(time, prior);
  });

  return [...byTime.values()]
    .sort((a, b) => a.time - b.time)
    .slice(-CONFIG.map.maxRadarFrames)
    .map((frame) => ({
      ...frame,
      provider: 'NOAA/NWS MRMS',
      product: product.description,
      sourceKey: `mrms-${product.id}`,
      source: product.source,
      retrievedAt
    }));
}

function parseWmsTimeDimension(capabilitiesText) {
  // The capability document is XML, but this narrow extraction keeps the
  // viewer compatible with Safari builds that may not expose DOMParser in a
  // worker-like preview context. Only the named time dimension is consumed.
  const match = String(capabilitiesText || '').match(/<Dimension[^>]+name=["']time["'][^>]*>([\s\S]*?)<\/Dimension>/i);
  if (!match) return [];
  return [...new Set(match[1]
    .split(',')
    .map((value) => Date.parse(value.trim()))
    .filter((value) => Number.isFinite(value))
    .map((value) => value / 1000))]
    .sort((a, b) => a - b);
}

async function fetchImageServerFrames(force, product) {
  if (product.id !== 'mrms-reflectivity') return [];
  const cached = !force ? getCached('radar', 'mrms-metadata', CONFIG.cacheTtlMs.radar) : null;
  if (cached) return cached;

  const params = new URLSearchParams({
    where: '1=1',
    outFields: QUERY_FIELDS.join(','),
    returnGeometry: 'false',
    orderByFields: 'idp_validtime ASC',
    resultRecordCount: '250',
    f: 'json'
  });
  const data = await fetchJson(`${CONFIG.endpoints.radarQuery}?${params.toString()}`);
  const frames = normalizeFeatures(data.features, product);
  if (frames.length < 2) throw new Error('NOAA radar returned fewer than two usable observation frames.');
  setCached('radar', 'mrms-metadata', frames);
  return frames;
}

async function fetchWmsTimes(force, product) {
  const cacheKey = `${WMS_TIME_CACHE_KEY}-${product.id}`;
  const cached = !force ? getCached('radar', cacheKey, CONFIG.cacheTtlMs.radar) : null;
  if (cached?.length >= 2) return cached;

  const params = new URLSearchParams({
    service: 'WMS',
    version: '1.3.0',
    request: 'GetCapabilities'
  });
  const capabilitiesText = await fetchText(`${product.source.endpoint}?${params.toString()}`);
  const times = parseWmsTimeDimension(capabilitiesText);
  if (times.length < 2) throw new Error('NOAA radar WMS did not publish enough time steps.');
  const recentTimes = times.slice(-CONFIG.map.maxRadarFrames);
  setCached('radar', cacheKey, recentTimes);
  return recentTimes;
}

function nearestMetadataFrame(time, metadataFrames) {
  return (metadataFrames || []).reduce((nearest, candidate) => {
    if (!nearest) return candidate;
    return Math.abs(candidate.time - time) < Math.abs(nearest.time - time) ? candidate : nearest;
  }, null);
}

function mergeWmsTimesWithMetadata(times, metadataFrames, product) {
  return times.map((time) => {
    const metadata = nearestMetadataFrame(time, metadataFrames);
    return {
      ...(metadata || {}),
      time,
      provider: 'NOAA/NWS MRMS',
      product: product.description,
      sourceKey: `mrms-${product.id}`,
      source: product.source,
      timeSource: 'NOAA WMS time dimension'
    };
  });
}

function frameImages(frames, bounds, width) {
  return frames.map((frame) => ({
    ...frame,
    imageUrl: buildImageUrl(frame.time * 1000, bounds, width),
    bounds
  }));
}

export function formatRadarTimestamp(rawTime) {
  return new Date(Number(rawTime) * 1000).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

export function formatRadarDateTime(rawTime) {
  return new Date(Number(rawTime) * 1000).toLocaleString([], {
    month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit'
  });
}

export function formatRadarAge(rawTime, now = Date.now()) {
  const ageMinutes = Math.max(0, (now - (Number(rawTime) * 1000)) / 60000);
  if (ageMinutes < 1) return 'just now';
  if (ageMinutes < 60) return `${Math.round(ageMinutes)} min old`;
  return `${Math.floor(ageMinutes / 60)}h ${Math.round(ageMinutes % 60)}m old`;
}

export function formatRadarFrameLabel(frame) {
  if (!frame) return 'No radar frame selected';
  return `Observation ${formatRadarDateTime(frame.time)} · ${formatRadarAge(frame.time)}`;
}

export async function fetchRadarFrames(options = {}) {
  const {
    force = false,
    productId = 'mrms-reflectivity',
    bounds = CONFIG.map.radarBounds,
    width = CONFIG.map.radarImageWidth
  } = options;
  const product = getRadarProduct(productId);
  if (product.scope !== 'national') throw new Error(`${product.label} is not a national MRMS product.`);
  const catalogCacheKey = `${FRAME_CATALOG_CACHE_KEY}-${product.id}`;
  const cached = !force ? getCached('radar', catalogCacheKey, CONFIG.cacheTtlMs.radar) : null;
  if (cached?.length >= 2) return frameImages(cached, bounds, width);

  const [metadataResult, wmsResult] = await Promise.allSettled([
    fetchImageServerFrames(force, product),
    fetchWmsTimes(force, product)
  ]);
  const metadataFrames = metadataResult.status === 'fulfilled' ? metadataResult.value : [];
  const wmsTimes = wmsResult.status === 'fulfilled' ? wmsResult.value : [];
  const frames = wmsTimes.length >= 2
    ? mergeWmsTimesWithMetadata(wmsTimes, metadataFrames, product)
    : metadataFrames;

  if (frames.length < 2) {
    const error = wmsResult.status === 'rejected' ? wmsResult.reason : metadataResult.reason;
    throw error instanceof Error ? error : new Error('NOAA radar returned fewer than two usable observation frames.');
  }

  setCached('radar', catalogCacheKey, frames);
  console.info('[radar] NOAA MRMS WMS timeline loaded', {
    product: product.id,
    count: frames.length,
    first: frames[0].time,
    last: frames.at(-1).time,
    cadenceSeconds: frames.length > 1 ? frames[1].time - frames[0].time : null,
    source: wmsTimes.length >= 2 ? 'WMS time dimension' : 'ImageServer fallback'
  });
  return frameImages(frames, bounds, width);
}
