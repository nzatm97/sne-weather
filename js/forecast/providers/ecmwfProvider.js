import { CONFIG } from '../../config.js';
import { getOpenMeteoModelForecast } from './openMeteoModelProvider.js';

export async function getEcmwfForecast(location) {
  return getOpenMeteoModelForecast({
    endpoint: CONFIG.endpoints.forecast,
    model: 'ecmwf_ifs025',
    cacheNamespace: 'forecast-source-ecmwf',
    sourceId: 'ecmwf',
    sourceLabel: 'ECMWF',
    location
  });
}
