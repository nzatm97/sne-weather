import { Map as MapLibreMap, NavigationControl, Popup, ScaleControl } from '../../assets/vendor/maplibre-gl.mjs';
import { CONFIG } from '../config.js?v=20261229-radar-gl-2';

const RADAR_SOURCE_ID = 'snezweather-mrms';
const RADAR_LAYER_ID = 'snezweather-mrms-layer';
const ALERT_SOURCE_ID = 'snezweather-nws-alerts';
const ALERT_FILL_LAYER_ID = 'snezweather-nws-alert-fill';
const ALERT_LINE_LAYER_ID = 'snezweather-nws-alert-line';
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

function mapStyle() {
  return {
    version: 8,
    sources: {
      osm: {
        type: 'raster',
        tiles: [CONFIG.map.darkTiles],
        tileSize: 256,
        maxzoom: 19,
        attribution: CONFIG.map.attribution
      },
      [ALERT_SOURCE_ID]: {
        type: 'geojson',
        data: emptyFeatureCollection()
      }
    },
    layers: [
      {
        id: 'snezweather-basemap',
        type: 'raster',
        source: 'osm',
        paint: {
          'raster-saturation': -0.72,
          'raster-brightness-min': 0.04,
          'raster-brightness-max': 0.72,
          'raster-contrast': 0.08
        }
      },
      {
        id: ALERT_FILL_LAYER_ID,
        type: 'fill',
        source: ALERT_SOURCE_ID,
        paint: {
          'fill-color': ['coalesce', ['get', '_snezColor'], '#70d6ff'],
          'fill-opacity': 0.16
        }
      },
      {
        id: ALERT_LINE_LAYER_ID,
        type: 'line',
        source: ALERT_SOURCE_ID,
        paint: {
          'line-color': ['coalesce', ['get', '_snezColor'], '#70d6ff'],
          'line-width': 2,
          'line-opacity': 0.92
        }
      }
    ]
  };
}

export function createRadarMap({ container, bounds = CONFIG.map.radarBounds, onMoveEnd, onError, onFrameIdle } = {}) {
  const map = new MapLibreMap({
    container,
    style: mapStyle(),
    center: [-96, 38],
    zoom: 3.8,
    minZoom: 2.7,
    maxZoom: 12,
    maxBounds: mapBounds(bounds),
    attributionControl: true,
    cooperativeGestures: false,
    dragRotate: false,
    pitchWithRotate: false
  });

  map.addControl(new NavigationControl({ showCompass: false }), 'top-right');
  map.addControl(new ScaleControl({ maxWidth: 120, unit: 'imperial' }), 'bottom-left');

  let readyResolve;
  const ready = new Promise((resolve) => { readyResolve = resolve; });
  let isReady = false;

  map.on('load', () => {
    isReady = true;
    map.addSource(RADAR_SOURCE_ID, {
      type: 'raster',
      tiles: [radarRasterTileUrl()],
      tileSize: WMS_TILE_SIZE,
      minzoom: 0,
      maxzoom: 12,
      attribution: 'NOAA/NWS MRMS'
    });
    map.addLayer({
      id: RADAR_LAYER_ID,
      type: 'raster',
      source: RADAR_SOURCE_ID,
      paint: {
        'raster-opacity': CONFIG.map.radarOpacity,
        'raster-fade-duration': 0,
        'raster-resampling': 'nearest'
      }
    }, ALERT_FILL_LAYER_ID);
    map.fitBounds(mapBounds(bounds), { padding: 20, maxZoom: 5, duration: 0 });
    readyResolve(map);
  });
  map.on('moveend', () => onMoveEnd?.());
  map.on('idle', () => onFrameIdle?.());
  map.on('error', (event) => {
    if (event?.sourceId === RADAR_SOURCE_ID || event?.source?.id === RADAR_SOURCE_ID) {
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
    async setFrame(frame) {
      await waitUntilReady();
      const source = map.getSource(RADAR_SOURCE_ID);
      if (!source || !frame?.time) return false;
      source.setTiles([radarRasterTileUrl(frame.time * 1000)]);
      map.triggerRepaint();
      return true;
    },
    setOpacity(value) {
      map.setPaintProperty(RADAR_LAYER_ID, 'raster-opacity', Math.min(1, Math.max(0, Number(value) || 0)));
    },
    setAlerts(data) {
      const source = map.getSource(ALERT_SOURCE_ID);
      if (!source) return;
      const features = (data?.features || []).map((feature) => ({
        ...feature,
        properties: { ...(feature.properties || {}), _snezColor: alertColor(feature.properties?.severity) }
      }));
      source.setData({ type: 'FeatureCollection', features });
    },
    setAlertsVisible(visible) {
      const visibility = visible ? 'visible' : 'none';
      map.setLayoutProperty(ALERT_FILL_LAYER_ID, 'visibility', visibility);
      map.setLayoutProperty(ALERT_LINE_LAYER_ID, 'visibility', visibility);
    },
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
