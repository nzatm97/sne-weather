import { AttributionControl, Map as MapLibreMap, NavigationControl, Popup, ScaleControl } from '../../assets/vendor/maplibre-gl.mjs';
import { CONFIG } from '../config.js?v=20261231-radar-stations-1';

const ALERT_SOURCE_ID = 'snezweather-nws-alerts';
const ALERT_FILL_LAYER_ID = 'snezweather-nws-alert-fill';
const ALERT_LINE_LAYER_ID = 'snezweather-nws-alert-line';
const COASTLINE_LAYER_ID = 'snezweather-geography-coastlines';
const BOUNDARY_LAYER_ID = 'snezweather-geography-boundaries';
const WMS_TILE_SIZE = 512;
const DEFAULT_SOURCE = {
  endpoint: CONFIG.endpoints.radarWms,
  layer: 'conus_cref_qcd',
  style: 'radar_reflectivity',
  attribution: 'NOAA/NWS MRMS'
};

function mapBounds(bounds) {
  const [[south, west], [north, east]] = bounds;
  return [[west, south], [east, north]];
}

function radarRasterTileUrl(timeMs = 0, source = DEFAULT_SOURCE) {
  const timeParam = timeMs ? `&TIME=${encodeURIComponent(new Date(timeMs).toISOString())}` : '';
  const endpoint = source?.endpoint || DEFAULT_SOURCE.endpoint;
  const layer = source?.layer || DEFAULT_SOURCE.layer;
  const style = source?.style || DEFAULT_SOURCE.style;
  return `${endpoint}?SERVICE=WMS&VERSION=1.3.0&REQUEST=GetMap&LAYERS=${encodeURIComponent(layer)}&STYLES=${encodeURIComponent(style)}&FORMAT=image/png&TRANSPARENT=TRUE&CRS=EPSG:3857&BBOX={bbox-epsg-3857}&WIDTH=${WMS_TILE_SIZE}&HEIGHT=${WMS_TILE_SIZE}&TILED=TRUE${timeParam}`;
}

function frameKey(frame) {
  const sourceKey = frame?.sourceKey || 'mrms-conus-cref';
  const time = String(Number(frame?.time) || '');
  return `${sourceKey}-${time}`;
}

function frameSourceId(key) {
  return `snezweather-radar-${key}`;
}

function frameLayerId(key) {
  return `snezweather-radar-layer-${key}`;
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
      boundary: '#607887',
      road: '#4b687d',
      roadLabel: '#274357'
    };
  }
  return {
    label: '#d8edf9',
    halo: '#07131e',
    waterLabel: '#a8d9ef',
    coastline: '#b7e6ff',
    boundary: '#9ccde6',
    road: '#b9dced',
    roadLabel: '#e6f5ff'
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
        tiles: [radarRasterTileUrl(entry.time * 1000, entry.source)],
        tileSize: WMS_TILE_SIZE,
        minzoom: 0,
        maxzoom: 12,
        attribution: entry.source?.attribution || DEFAULT_SOURCE.attribution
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

  function addGeographyClone(baseLayer, overlayId, overrides = {}) {
    if (!baseLayer || !baseLayer.source || !map.getSource(baseLayer.source) || map.getLayer(overlayId)) return;
    const layout = baseLayer.layout ? { ...baseLayer.layout } : undefined;
    if (overrides.removeIconImage && layout) {
      delete layout['icon-image'];
      delete layout['icon-size'];
    }
    const changesType = overrides.type && overrides.type !== baseLayer.type;
    const layer = {
      ...baseLayer,
      id: overlayId,
      layout,
      paint: { ...(changesType ? {} : (baseLayer.paint || {})), ...(overrides.paint || {}) }
    };
    Object.entries(overrides).forEach(([key, value]) => {
      if (!['paint', 'removeIconImage'].includes(key)) layer[key] = value;
    });
    map.addLayer(layer);
  }

  function ensureGeographyOverlays() {
    const styleLayers = map.getStyle()?.layers || [];
    const source = map.getSource('openmaptiles');
    if (!source) return;
    const palette = geographyPalette(currentBasemap);

    const baseLayer = (id) => styleLayers.find((layer) => layer.id === id);
    const readableTextPaint = {
      'text-color': palette.label,
      'text-halo-color': palette.halo,
      'text-halo-width': 1.6,
      'text-halo-blur': 0.15
    };

    // Add overlays in a deliberate order. The raster frame is mounted below
    // the alerts and these layers, so geography stays legible without using a
    // second basemap or a separate coordinate transform.
    const waterLayer = baseLayer('water');
    if (waterLayer) {
      addGeographyClone(waterLayer, COASTLINE_LAYER_ID, {
        type: 'line',
        minzoom: 2,
        paint: {
          'line-color': palette.coastline,
          'line-opacity': 0.78,
          'line-width': ['interpolate', ['linear'], ['zoom'], 2, 0.65, 6, 1, 10, 1.55, 12, 2]
        }
      });
    }

    addGeographyClone(baseLayer('boundary_state'), BOUNDARY_LAYER_ID, {
      paint: {
        'line-color': palette.boundary,
        'line-opacity': 0.82,
        'line-width': ['interpolate', ['linear'], ['zoom'], 3, 0.8, 6, 1.35, 10, 1.9, 12, 2.4]
      }
    });

    addGeographyClone(baseLayer('waterway'), 'snezweather-geography-waterways', {
      paint: {
        'line-color': palette.waterLabel,
        'line-opacity': 0.58,
        'line-width': ['interpolate', ['linear'], ['zoom'], 5, 0.45, 9, 1, 12, 1.35]
      }
    });

    const motorwayLinePaint = {
      'line-color': palette.road,
      'line-opacity': 0.88,
      'line-width': ['interpolate', ['linear'], ['zoom'], 3, 0.7, 6, 1.15, 10, 1.8, 12, 2.5]
    };
    const motorwayCasingPaint = {
      'line-color': palette.halo,
      'line-opacity': 0.92,
      'line-width': ['interpolate', ['linear'], ['zoom'], 3, 1.6, 6, 2.3, 10, 3.5, 12, 4.5]
    };
    const majorRoadPaint = {
      'line-color': palette.road,
      'line-opacity': 0.74,
      'line-width': ['interpolate', ['linear'], ['zoom'], 6, 0.65, 9, 1.15, 12, 1.8]
    };
    const majorRoadCasingPaint = {
      'line-color': palette.halo,
      'line-opacity': 0.74,
      'line-width': ['interpolate', ['linear'], ['zoom'], 6, 1.3, 9, 2, 12, 3]
    };
    addGeographyClone(baseLayer('highway_motorway_subtle'), 'snezweather-geography-motorway-subtle', { paint: motorwayLinePaint });
    addGeographyClone(baseLayer('highway_motorway_casing'), 'snezweather-geography-motorway-casing', { paint: motorwayCasingPaint });
    addGeographyClone(baseLayer('highway_motorway_inner'), 'snezweather-geography-motorway-inner', { paint: motorwayLinePaint });
    addGeographyClone(baseLayer('highway_major_subtle'), 'snezweather-geography-major-road-subtle', { paint: majorRoadPaint });
    addGeographyClone(baseLayer('highway_major_casing'), 'snezweather-geography-major-road-casing', { paint: majorRoadCasingPaint });
    addGeographyClone(baseLayer('highway_major_inner'), 'snezweather-geography-major-road-inner', { paint: majorRoadPaint });

    addGeographyClone(baseLayer('highway_name_motorway'), 'snezweather-geography-motorway-labels', {
      paint: {
        'text-color': palette.roadLabel,
        'text-halo-color': palette.halo,
        'text-halo-width': 1.8,
        'text-halo-blur': 0.1
      },
      layout: { ...(baseLayer('highway_name_motorway')?.layout || {}), 'text-size': 11 }
    });

    ['place_city_large', 'place_city', 'place_town'].forEach((baseId, index) => {
      const labels = baseLayer(baseId);
      if (!labels) return;
      addGeographyClone(labels, `snezweather-geography-${['city-labels-large', 'city-labels', 'town-labels'][index]}`, {
        removeIconImage: true,
        paint: readableTextPaint
      });
    });
    addGeographyClone(baseLayer('place_state'), 'snezweather-geography-state-labels', {
      removeIconImage: true,
      paint: readableTextPaint
    });
    addGeographyClone(baseLayer('water_name'), 'snezweather-geography-water-labels', {
      paint: {
        'text-color': palette.waterLabel,
        'text-halo-color': palette.halo,
        'text-halo-width': 1.6,
        'text-halo-blur': 0.1
      }
    });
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
    const entry = {
      key,
      sourceId,
      layerId,
      time: Number(frame.time),
      source: frame.source || DEFAULT_SOURCE,
      lastUsed: ++cacheClock
    };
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
    if (event?.sourceId?.startsWith('snezweather-radar-') || event?.source?.id?.startsWith('snezweather-radar-')) {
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
