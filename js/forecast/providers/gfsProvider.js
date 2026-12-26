import { CONFIG } from '../../config.js';
import { getOpenMeteoModelForecast } from './openMeteoModelProvider.js';

export async function getGfsForecast(location) {
  return getOpenMeteoModelForecast({
    endpoint: CONFIG.endpoints.forecast,
    model: 'gfs_seamless',
    cacheNamespace: 'forecast-source-gfs',
    sourceId: 'gfs',
    sourceLabel: 'GFS',
    location
  });
}

export async function getRrfsForecast(location) {
  return getOpenMeteoModelForecast({
    endpoint: CONFIG.endpoints.forecast,
    model: 'rrfs_conus',
    cacheNamespace: 'forecast-source-rrfs',
    sourceId: 'rrfs',
    sourceLabel: 'RRFS',
    location
  });
}

export async function getAifsForecast(location) {
  return getOpenMeteoModelForecast({
    endpoint: CONFIG.endpoints.forecast,
    model: 'ecmwf_aifs025',
    cacheNamespace: 'forecast-source-aifs',
    sourceId: 'aifs',
    sourceLabel: 'ECMWF AIFS',
    location
  });
}

export async function getNbmForecast(location) {
  return getOpenMeteoModelForecast({
    endpoint: CONFIG.endpoints.forecast,
    model: 'nbm_conus',
    cacheNamespace: 'forecast-source-nbm',
    sourceId: 'nbm',
    sourceLabel: 'NBM',
    location
  });
}
