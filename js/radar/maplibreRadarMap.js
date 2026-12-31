import { AttributionControl, Map as MapLibreMap, NavigationControl, Popup, ScaleControl } from '../../assets/vendor/maplibre-gl.mjs';
import { CONFIG } from '../config.js?v=20261230-radar-cadence-1';

const ALERT_SOURCE_ID = 'snezweather-nws-alerts';
const ALERT_FILL_LAYER_ID = 'snezweather-nws-alert-fill';
const ALERT_LINE_LAYER_ID = 'snezweather-nws-alert-line';
const COASTLINE_LAYER_ID = 'snezweather-geography-coastlines';
const BOUNDARY_LAYER_ID = 'snezweather-geography-boundaries';
const READABLE_LABEL_LAYER_IDS = [
  'label_city',
  'label_city_capital',
  'label_town',
  'label_village',
  'label_state',
  'label_other',
  'label_country_1',
  'label_country_2',
  'label_country_3',
  'water_name_point_label',
  'water_name_line_label',
  'waterway_line_label',
  'highway-name-major',
  'highway-name-minor',
  'highway-shield-us-interstate',
  'road_shield_us'
];
const WMS_ENDPOINT = CONFIG.endpoints.radarWms;
const WMS_LAYER = 'conus_cref_qcd';
const WMS_TILE_SIZE = 512;

function mapBounds(bounds) {
  const [[south, west], [north, east]] = bounds;
  return [[west, south], [east, north]];
}

function radarRasterTileUrl(timeMs = 0) {
  const timeParam = timeMs ? `&TIME=${encodeURIComponent(new Date(timeMs).toISOString())}` : '';
  return `${WMS_ENDPOINT}?SERVICE=WMS&VERSION=1.3.0&REQUEST=GetMap&LAYERS=${WMS_LAYER}&STYLES=radar_reflectivity&FORMAT=image/png&TRANSPARENT=TRUE&CRS=EPSG:3857&BBOX={bbox-epsg-3857}&WIDTH=${WMS_TILE_SIZE}&HEIGHT=${WMS_TILE_SIZE}&TILED=TRUE${timeParam}`;
}

function frameKey(frame) {
  return String(Number(frame?.time) || '');
}

function frameSourceId(key) {
  return `snezweather-mrms-${key}`;
}

function frameLayerId(key) {
  return `snezweather-mrms-layer-${key}`;
}

function alertColor(severity = '') {
  const value = String(severity).toLowerCase();
  if (value.includes('extreme')) return '#ff4d6d';
  if (value.includes('severe')) return '#ff8c42';
  if (value.includes('moderate')) return '#ffd166';
  return '#70d6ff';
}

function escapeHtml(value = '') {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function formatAlertTime(value) {
  if (!value) return 'time unavailable';
  return new Date(value).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

function alertPopupHtml(feature) {
  const properties = feature.properties || {};
  return `<strong>${escapeHtml(properties.event || properties.headline || 'NWS alert')}</strong><p>${escapeHtml(properties.headline || properties.description || 'Official National Weather Service alert.')}</p><small>Effective ${escapeHtml(formatAlertTime(properties.effective))}${properties.expires ? ` · Expires ${escapeHtml(formatAlertTime(properties.expires))}` : ''}</small>`;
}

function emptyFeatureCollection() {
  return { type: 'FeatureCollection', features: [] };
}

function styleUrl(theme) {
  return theme === 'light' ? CONFIG.map.lightStyle : CONFIG.map.darkStyle;
}

function geographyPalette(theme) {
  if (theme === 'light') {
    return {
      label: '#263746',
      halo: '#f7fafc',
      waterLabel: '#35657d',
      coastline: '#536f82',
      boundary: '#607887'
    };
  }
  return {
    label: '#d8edf9',
    halo: '#07131e',
    waterLabel: '#a8d9ef',
    coastline: '#82b9d5',
    boundary: '#7da2b8'
  };
}

export function createRadarMap({ container, bounds = CONFIG.map.radarBounds, basemap = 'dark', onMoveEnd, onError, onFrameIdle } = {}) {
  const map = new MapLibreMap({
    container,
    style: styleUrl(basemap),
    center: [-96, 38],
    zoom: 3.8,
    minZoom: 2.7,
    maxZoom: 12,
    maxBounds: mapBounds(bounds),
    attributionControl: false,
    cooperativeGestures: false,
    dragRotate: false,
    pitchWithRotate: false
  });

  map.addControl(new AttributionControl({ customAttribution: CONFIG.map.attribution }), 'bottom-right');
  map.addControl(new NavigationControl({ showCompass: false }), 'top-right');
  map.addControl(new ScaleControl({ maxWidth: 120, unit: 'imperial' }), 'bottom-left');

  let readyResolve;
  const ready = new Promise((resolve) => { readyResolve = resolve; });
  let isReady = false;
  let isMoving = false;
  let activeFrameKey = '';
  let desiredOpacity = CONFIG.map.radarOpacity;
  let currentBasemap = basemap === 'light' ? 'light' : 'dark';
  let cacheClock = 0;
  let frameRequestToken = 0;
  let alertData = emptyFeatureCollection();
  let alertsVisible = true;
  const frameLayers = new Map();
  const sourceWaiters = new Map();

  function setFrameLayerVisible(entry, visible) {
    if (!map.getLayer(entry.layerId)) return;
    map.setLayoutProperty(entry.layerId, 'visibility', visible ? 'visible' : 'none');
  }

  function setFrameLayerOpacity(entry, active, transitionMs = CONFIG.map.radarTransitionMs) {
    if (!map.getLayer(entry.layerId)) return;
    map.setPaintProperty(entry.layerId, 'raster-opacity-transition', {
      duration: Math.max(0, Number(transitionMs) || 0),
      delay: 0
    });
    map.setPaintProperty(entry.layerId, 'raster-opacity', active ? desiredOpacity : 0.001);
  }

  function sourceIsLoaded(sourceId) {
    return typeof map.isSourceLoaded === 'function' && map.isSourceLoaded(sourceId);
  }

  function waitForSourceReady(sourceId, timeoutMs = CONFIG.map.radarTileWaitMs) {
    if (!sourceId || sourceIsLoaded(sourceId)) return Promise.resolve(true);
    const existing = sourceWaiters.get(sourceId);
    if (existing) return existing;

    const promise = new Promise((resolve) => {
      let settled = false;
      let timer = null;
      const finish = (ready) => {
        if (settled) return;
        settled = true;
        if (timer) window.clearTimeout(timer);
        map.off('sourcedata', onSourceData);
        sourceWaiters.delete(sourceId);
        resolve(Boolean(ready));
      };
      const onSourceData = (event) => {
        if (event?.sourceId !== sourceId) return;
        if (event.isSourceLoaded || sourceIsLoaded(sourceId)) finish(true);
      };
      map.on('sourcedata', onSourceData);
      timer = window.setTimeout(() => finish(sourceIsLoaded(sourceId)), Math.max(500, Number(timeoutMs) || 4500));
    });
    sourceWaiters.set(sourceId, promise);
    return promise;
  }

  function ensureAlertLayers() {
    if (!map.getSource(ALERT_SOURCE_ID)) {
      map.addSource(ALERT_SOURCE_ID, { type: 'geojson', data: alertData });
    }
    if (!map.getLayer(ALERT_FILL_LAYER_ID)) {
      map.addLayer({
        id: ALERT_FILL_LAYER_ID,
        type: 'fill',
        source: ALERT_SOURCE_ID,
        paint: {
          'fill-color': ['coalesce', ['get', '_snezColor'], '#70d6ff'],
          'fill-opacity': 0.16
        }
      });
    }
    if (!map.getLayer(ALERT_LINE_LAYER_ID)) {
      map.addLayer({
        id: ALERT_LINE_LAYER_ID,
        type: 'line',
        source: ALERT_SOURCE_ID,
        paint: {
          'line-color': ['coalesce', ['get', '_snezColor'], '#70d6ff'],
          'line-width': 2,
          'line-opacity': 0.92
        }
      });
    }
    map.setLayoutProperty(ALERT_FILL_LAYER_ID, 'visibility', alertsVisible ? 'visible' : 'none');
    map.setLayoutProperty(ALERT_LINE_LAYER_ID, 'visibility', alertsVisible ? 'visible' : 'none');
    map.getSource(ALERT_SOURCE_ID).setData(alertData);
  }

  function mountFrameLayer(entry) {
    if (!map.getSource(entry.sourceId)) {
      map.addSource(entry.sourceId, {
        type: 'raster',
        tiles: [radarRasterTileUrl(entry.time * 1000)],
        tileSize: WMS_TILE_SIZE,
        minzoom: 0,
        maxzoom: 12,
        attribution: 'NOAA/NWS MRMS'
      });
    }
    if (!map.getLayer(entry.layerId)) {
      map.addLayer({
        id: entry.layerId,
        type: 'raster',
        source: entry.sourceId,
        paint: {
          'raster-opacity': 0.001,
          'raster-fade-duration': 0,
          'raster-opacity-transition': { duration: CONFIG.map.radarTransitionMs, delay: 0 },
          'raster-resampling': 'nearest'
        }
      }, map.getLayer(ALERT_FILL_LAYER_ID) ? ALERT_FILL_LAYER_ID : undefined);
    }
  }

  function ensureGeographyOverlays() {
    const styleLayers = map.getStyle()?.layers || [];
    const source = map.getSource('openmaptiles');
    if (!source) return;
    const palette = geographyPalette(currentBasemap);

    READABLE_LABEL_LAYER_IDS.forEach((baseId) => {
      const baseLayer = styleLayers.find((layer) => layer.id === baseId);
      const overlayId = `snezweather-geography-${baseId.replaceAll('_', '-')}`;
      if (!baseLayer || !baseLayer.source || !map.getSource(baseLayer.source)) return;
      if (!map.getLayer(overlayId)) {
        map.addLayer({
          ...baseLayer,
          id: overlayId,
          layout: baseLayer.layout ? { ...baseLayer.layout } : undefined,
          paint: baseLayer.paint ? { ...baseLayer.paint } : undefined
        });
      }
      if (baseId.includes('water')) {
        if (map.getLayer(overlayId)) {
          map.setPaintProperty(overlayId, 'text-color', palette.waterLabel);
          map.setPaintProperty(overlayId, 'text-halo-color', palette.halo);
          map.setPaintProperty(overlayId, 'text-halo-width', 1.5);
        }
      } else if (map.getLayer(overlayId)) {
        map.setPaintProperty(overlayId, 'text-color', palette.label);
        map.setPaintProperty(overlayId, 'text-halo-color', palette.halo);
        map.setPaintProperty(overlayId, 'text-halo-width', 1.5);
      }
    });

    if (!map.getLayer(COASTLINE_LAYER_ID)) {
      map.addLayer({
        id: COASTLINE_LAYER_ID,
        type: 'line',
        source: 'openmaptiles',
        'source-layer': 'water',
        filter: ['match', ['geometry-type'], ['Polygon', 'MultiPolygon'], true, false],
        minzoom: 2,
        paint: {
          'line-color': palette.coastline,
          'line-opacity': 0.72,
          'line-width': ['interpolate', ['linear'], ['zoom'], 2, 0.7, 8, 1.2, 12, 1.8]
        }
      });
    }

    if (!map.getLayer(BOUNDARY_LAYER_ID)) {
      map.addLayer({
        id: BOUNDARY_LAYER_ID,
        type: 'line',
        source: 'openmaptiles',
        'source-layer': 'boundary',
        filter: ['all', ['==', ['get', 'admin_level'], 2], ['!=', ['get', 'maritime'], 1], ['!=', ['get', 'disputed'], 1]],
        paint: {
          'line-color': palette.boundary,
          'line-opacity': 0.68,
          'line-width': ['interpolate', ['linear'], ['zoom'], 3, 0.8, 6, 1.4, 12, 2]
        }
      });
    }
  }

  function addFrameLayer(frame) {
    const key = frameKey(frame);
    if (!key) return null;
    const existing = frameLayers.get(key);
    if (existing) {
      existing.lastUsed = ++cacheClock;
      mountFrameLayer(existing);
      return existing;
    }
    const sourceId = frameSourceId(key);
    const layerId = frameLayerId(key);
    const entry = { key, sourceId, layerId, time: Number(frame.time), lastUsed: ++cacheClock };
    frameLayers.set(key, entry);
    mountFrameLayer(entry);
    return entry;
  }

  function refreshStyleOverlays() {
    ensureAlertLayers();
    frameLayers.forEach((entry) => mountFrameLayer(entry));
    ensureGeographyOverlays();
    frameLayers.forEach((entry) => {
      setFrameLayerVisible(entry, !isMoving || entry.key === activeFrameKey);
      setFrameLayerOpacity(entry, entry.key === activeFrameKey);
    });
  }

  function trimFrameCache(keepKeys = new Set()) {
    const limit = Math.max(3, Number(CONFIG.map.radarCacheSize) || 5);
    if (frameLayers.size <= limit) return;
    const candidates = [...frameLayers.values()]
      .filter((entry) => entry.key !== activeFrameKey && !keepKeys.has(entry.key))
      .sort((a, b) => a.lastUsed - b.lastUsed);
    while (frameLayers.size > limit && candidates.length) {
      const entry = candidates.shift();
      if (map.getLayer(entry.layerId)) map.removeLayer(entry.layerId);
      if (map.getSource(entry.sourceId)) map.removeSource(entry.sourceId);
      frameLayers.delete(entry.key);
    }
  }

  function restorePrefetchLayers() {
    frameLayers.forEach((entry) => {
      setFrameLayerVisible(entry, true);
      setFrameLayerOpacity(entry, entry.key === activeFrameKey);
    });
  }

  function setBasemap(theme = 'dark') {
    const nextBasemap = theme === 'light' ? 'light' : 'dark';
    if (nextBasemap === currentBasemap) return;
    currentBasemap = nextBasemap;
    if (isReady) map.setStyle(styleUrl(currentBasemap), { diff: false });
  }

  map.on('style.load', refreshStyleOverlays);
  map.on('load', () => {
    isReady = true;
    refreshStyleOverlays();
    map.fitBounds(mapBounds(bounds), { padding: 20, maxZoom: 5, duration: 0 });
    readyResolve(map);
  });
  map.on('movestart', () => {
    isMoving = true;
    frameLayers.forEach((entry) => {
      if (entry.key !== activeFrameKey) setFrameLayerVisible(entry, false);
    });
  });
  map.on('moveend', () => {
    isMoving = false;
    restorePrefetchLayers();
    onMoveEnd?.();
  });
  map.on('idle', () => onFrameIdle?.());
  map.on('error', (event) => {
    if (event?.sourceId?.startsWith('snezweather-mrms-') || event?.source?.id?.startsWith('snezweather-mrms-')) {
      onError?.(event.error || new Error('NOAA radar tile request failed.'));
    }
  });

  map.on('click', ALERT_FILL_LAYER_ID, (event) => {
    const feature = event.features?.[0];
    if (!feature) return;
    new Popup({ closeButton: true, closeOnClick: true })
      .setLngLat(event.lngLat)
      .setHTML(`<div class="radar-alert-popup">${alertPopupHtml(feature)}</div>`)
      .addTo(map);
  });
  map.on('mouseenter', ALERT_FILL_LAYER_ID, () => { map.getCanvas().style.cursor = 'pointer'; });
  map.on('mouseleave', ALERT_FILL_LAYER_ID, () => { map.getCanvas().style.cursor = ''; });

  const waitUntilReady = async () => {
    if (!isReady) await ready;
    return map;
  };

  return {
    map,
    ready: waitUntilReady,
    async setFrame(frame, { preload = [], animate = true, transitionMs = CONFIG.map.radarTransitionMs, waitForTiles = true } = {}) {
      await waitUntilReady();
      const requestToken = ++frameRequestToken;
      const active = addFrameLayer(frame);
      if (!active) return false;
      const previousKey = activeFrameKey;
      const hadPreviousFrame = Boolean(previousKey && frameLayers.has(previousKey));
      const keepKeys = new Set([active.key]);
      preload.forEach((nextFrame) => {
        const entry = addFrameLayer(nextFrame);
        if (entry) keepKeys.add(entry.key);
      });

      // Keep the current observation visible while the requested frame's
      // tiles arrive. A new layer is mounted and warmed at low opacity, but
      // it does not replace the current layer until its source is ready.
      if (!hadPreviousFrame) activeFrameKey = active.key;
      frameLayers.forEach((entry) => {
        const shouldWarm = !isMoving || entry.key === active.key || entry.key === previousKey;
        setFrameLayerVisible(entry, shouldWarm);
        setFrameLayerOpacity(entry, entry.key === activeFrameKey, animate ? transitionMs : 0);
      });

      if (waitForTiles && hadPreviousFrame && active.key !== previousKey) {
        const ready = await waitForSourceReady(active.sourceId);
        if (requestToken !== frameRequestToken) return false;
        if (!ready) {
          frameLayers.forEach((entry) => {
            setFrameLayerVisible(entry, !isMoving || entry.key === previousKey);
            setFrameLayerOpacity(entry, entry.key === previousKey, 0);
          });
          return false;
        }
      }
      if (requestToken !== frameRequestToken) return false;

      activeFrameKey = active.key;
      frameLayers.forEach((entry) => {
        setFrameLayerVisible(entry, !isMoving || entry.key === activeFrameKey);
        setFrameLayerOpacity(entry, entry.key === activeFrameKey, animate ? transitionMs : 0);
      });
      trimFrameCache(keepKeys);
      map.triggerRepaint();
      return true;
    },
    setOpacity(value) {
      desiredOpacity = Math.min(1, Math.max(0, Number(value) || 0));
      const active = frameLayers.get(activeFrameKey);
      if (active) setFrameLayerOpacity(active, true);
    },
    setAlerts(data) {
      const features = (data?.features || []).map((feature) => ({
        ...feature,
        properties: { ...(feature.properties || {}), _snezColor: alertColor(feature.properties?.severity) }
      }));
      alertData = { type: 'FeatureCollection', features };
      map.getSource(ALERT_SOURCE_ID)?.setData(alertData);
    },
    setAlertsVisible(visible) {
      alertsVisible = Boolean(visible);
      const visibility = visible ? 'visible' : 'none';
      if (map.getLayer(ALERT_FILL_LAYER_ID)) map.setLayoutProperty(ALERT_FILL_LAYER_ID, 'visibility', visibility);
      if (map.getLayer(ALERT_LINE_LAYER_ID)) map.setLayoutProperty(ALERT_LINE_LAYER_ID, 'visibility', visibility);
    },
    setBasemap,
    fitBounds(nextBounds, options = {}) {
      map.fitBounds(mapBounds(nextBounds), { padding: 20, duration: 0, ...options });
    },
    resize() {
      map.resize();
    },
    destroy() {
      map.remove();
    }
  };
}
