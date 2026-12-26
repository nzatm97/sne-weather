export const CONFIG = {
    defaultLocation: { name: 'Hartford, CT', lat: 41.7658, lon: -72.6734 },
    map: {
      initialZoom: 7,
      maxRadarFrames: 20,
      radarOpacity: 0.72,
      radarFps: 1.6,
      radarPrefetchAhead: 4,
      radarCacheSize: 16,
      radarMaxNativeZoom: 7,
      radarColor: 2,
      radarOptions: '0_1',
      darkTiles: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
      attribution:
        '&copy; OpenStreetMap contributors &copy; <a href="https://www.rainviewer.com/" target="_blank" rel="noopener">RainViewer</a>'
    },
    endpoints: {
      geocode: 'https://nominatim.openstreetmap.org/search',
      reverseGeocode: 'https://nominatim.openstreetmap.org/reverse',
      forecast: 'https://api.open-meteo.com/v1/forecast',
      gfsForecast: 'https://api.open-meteo.com/v1/gfs',
      ecmwfForecast: 'https://api.open-meteo.com/v1/ecmwf',
      radarMeta: 'https://api.rainviewer.com/public/weather-maps.json',
      nwsPoint: 'https://api.weather.gov/points',
      nwsAlertsActive: 'https://api.weather.gov/alerts/active'
    },
    cacheTtlMs: {
      geocode: 1000 * 60 * 30,
      forecast: 1000 * 60 * 15,
      alerts: 1000 * 60 * 5,
      radar: 1000 * 60 * 4
    }
  };
  
