export const CONFIG = {
    defaultLocation: { name: 'Hartford, CT', lat: 41.7658, lon: -72.6734 },
    map: {
      initialZoom: 7,
      // Contiguous United States extent used by the dedicated MRMS viewer.
      radarBounds: [[24.396308, -124.848974], [49.384358, -66.885444]],
      radarImageWidth: 1400,
      maxRadarFrames: 20,
      // Keep the observed echoes prominent without hiding the basemap.
      radarOpacity: 0.9,
      radarFps: 2.2,
      radarPrefetchAhead: 2,
      radarPrefetchBehind: 1,
      radarCacheSize: 5,
      // CARTO's no-key dark raster keeps geography legible under the MRMS
      // overlay. The standard OSM layer remains available as a user choice.
      // The rastertiles path is required for CARTO's labeled Dark Matter
      // tiles; the shorter path returns no usable map tiles.
      darkTiles: 'https://{a-d}.basemaps.cartocdn.com/rastertiles/dark_all/{z}/{x}/{y}.png',
      lightTiles: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
      attribution:
        '&copy; OpenStreetMap contributors &copy; CARTO &copy; <a href="https://www.weather.gov/" target="_blank" rel="noopener">NOAA/NWS MRMS</a>'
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
  
