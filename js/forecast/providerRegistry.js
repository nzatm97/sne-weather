import { getNoaaNwsForecast } from './providers/noaaNwsProvider.js';
import { getAifsForecast, getGfsForecast, getNbmForecast, getRrfsForecast } from './providers/gfsProvider.js';
import { getEcmwfForecast } from './providers/ecmwfProvider.js';

export const FORECAST_SOURCES = {
  noaa: { id: 'noaa', label: 'National Weather Service (NOAA/NWS)', load: getNoaaNwsForecast },
  gfs: { id: 'gfs', label: 'GFS', load: getGfsForecast },
  rrfs: { id: 'rrfs', label: 'RRFS', load: getRrfsForecast },
  ecmwf: { id: 'ecmwf', label: 'ECMWF IFS', load: getEcmwfForecast },
  aifs: { id: 'aifs', label: 'ECMWF AIFS', load: getAifsForecast },
  nbm: { id: 'nbm', label: 'National Blend of Models (NBM)', load: getNbmForecast }
};

export function getForecastSource(id) {
  return FORECAST_SOURCES[id] ?? FORECAST_SOURCES.noaa;
}

export function getForecastSourceOptions() {
  return Object.values(FORECAST_SOURCES);
}
