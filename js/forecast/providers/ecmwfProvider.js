import { CONFIG } from '../../config.js';
import { getOpenMeteoModelForecast } from './openMeteoModelProvider.js';

export async function getEcmwfForecast(location) {
  return getOpenMeteoModelForecast({
    endpoint: CONFIG.endpoints.forecast,
    model: 'ecmwf_ifs',
    cacheNamespace: 'forecast-source-ecmwf-v2',
    sourceId: 'ecmwf',
    sourceLabel: 'ECMWF IFS',
    location
  });
}
