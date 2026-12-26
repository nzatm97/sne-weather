import { CONFIG } from '../../config.js';
import { getOpenMeteoModelForecast } from './openMeteoModelProvider.js';

export async function getGfsForecast(location) {
  return getOpenMeteoModelForecast({
    endpoint: CONFIG.endpoints.forecast,
    model: 'ncep_gfs_seamless',
    cacheNamespace: 'forecast-source-gfs',
    sourceId: 'gfs',
    sourceLabel: 'GFS',
    location
  });
}

export async function getRrfsForecast(location) {
  return getOpenMeteoModelForecast({
    endpoint: CONFIG.endpoints.forecast,
    model: 'ncep_rrfs_conus',
    cacheNamespace: 'forecast-source-rrfs',
    sourceId: 'rrfs',
    sourceLabel: 'RRFS',
    location
  });
}

export async function getAifsForecast(location) {
  return getOpenMeteoModelForecast({
    endpoint: CONFIG.endpoints.forecast,
    model: 'ecmwf_aifs025_single',
    cacheNamespace: 'forecast-source-aifs',
    sourceId: 'aifs',
    sourceLabel: 'ECMWF AIFS',
    location
  });
}

export async function getAigfsForecast(location) {
  return getOpenMeteoModelForecast({
    endpoint: CONFIG.endpoints.forecast,
    model: 'ncep_aigfs025',
    cacheNamespace: 'forecast-source-aigfs',
    sourceId: 'aigfs',
    sourceLabel: 'NOAA AIGFS',
    location
  });
}

export async function getNbmForecast(location) {
  return getOpenMeteoModelForecast({
    endpoint: CONFIG.endpoints.forecast,
    model: 'ncep_nbm_conus',
    cacheNamespace: 'forecast-source-nbm',
    sourceId: 'nbm',
    sourceLabel: 'NBM',
    location
  });
}
