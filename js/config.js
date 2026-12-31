export const CONFIG = {
    defaultLocation: { name: 'Hartford, CT', lat: 41.7658, lon: -72.6734 },
    map: {
      initialZoom: 7,
      // Contiguous United States extent used by the dedicated MRMS viewer.
      radarBounds: [[24.396308, -124.848974], [49.384358, -66.885444]],
      radarImageWidth: 1400,
      // The MRMS WMS advertises roughly two-minute observation epochs. Keep
      // enough of those epochs for a useful recent loop without mounting all
      // of them in MapLibre at once; radarCacheSize still bounds live layers.
      maxRadarFrames: 60,
      // Keep the observed echoes prominent without hiding the basemap.
      radarOpacity: 0.9,
      radarFps: 2.2,
      // Keep a little more of the timeline warm than the visible controls
      // need. This lets playback move into already-mounted WebGL sources
      // instead of creating a new source on every frame.
      radarPrefetchAhead: 3,
      radarPrefetchBehind: 2,
      radarCacheSize: 7,
      radarTileWaitMs: 4500,
      radarTransitionMs: 180,
      // OpenFreeMap supplies a labeled vector basemap without an API key.
      // Both styles use the same OpenStreetMap/OpenMapTiles geometry, so the
      // radar WMS and the geography remain in the same Web Mercator grid.
      darkStyle: 'https://tiles.openfreemap.org/styles/dark',
      lightStyle: 'https://tiles.openfreemap.org/styles/positron',
      attribution:
        '&copy; <a href="https://openfreemap.org/" target="_blank" rel="noopener">OpenFreeMap</a> &copy; OpenMapTiles &copy; OpenStreetMap contributors &copy; <a href="https://www.weather.gov/" target="_blank" rel="noopener">NOAA/NWS MRMS</a>'
    },
    endpoints: {
      geocode: 'https://nominatim.openstreetmap.org/search',
      reverseGeocode: 'https://nominatim.openstreetmap.org/reverse',
      forecast: 'https://api.open-meteo.com/v1/forecast',
      gfsForecast: 'https://api.open-meteo.com/v1/gfs',
      ecmwfForecast: 'https://api.open-meteo.com/v1/ecmwf',
      radarService: 'https://mapservices.weather.noaa.gov/eventdriven/rest/services/radar/radar_base_reflectivity_time/ImageServer',
      radarWms: 'https://opengeo.ncep.noaa.gov/geoserver/conus/conus_cref_qcd/ows',
      radarQuery: 'https://mapservices.weather.noaa.gov/eventdriven/rest/services/radar/radar_base_reflectivity_time/ImageServer/query',
      nwsPoint: 'https://api.weather.gov/points',
      nwsObservations: 'https://api.weather.gov/stations',
      nwsAlertsActive: 'https://api.weather.gov/alerts/active'
    },
    cacheTtlMs: {
      geocode: 1000 * 60 * 30,
      forecast: 1000 * 60 * 15,
      currentObservation: 1000 * 60 * 10,
      alerts: 1000 * 60 * 5,
      radar: 1000 * 60 * 4
    }
  };
  
