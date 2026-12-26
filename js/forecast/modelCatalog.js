export const MODEL_CATALOG = [
  {
    id: 'noaa',
    label: 'NOAA / NWS',
    group: 'Official forecast',
    kind: 'Official point forecast',
    status: 'supported',
    provider: 'National Weather Service',
    coverage: 'United States',
    resolution: 'Point / local office guidance',
    cadence: 'Forecast periods and hourly guidance',
    horizon: 'Typically 7 days',
    products: ['Temperature', 'Wind', 'Precipitation chance'],
    note: 'Official public forecast guidance. It is not displayed as a raw model run.'
  },
  {
    id: 'gfs',
    label: 'GFS',
    group: 'Physics-based',
    kind: 'Global numerical model',
    status: 'supported',
    provider: 'NOAA / Open-Meteo',
    coverage: 'Global',
    resolution: 'About 13–25 km',
    cadence: 'Hourly, then 3-hourly after 120 hours',
    horizon: 'Up to 16 days',
    products: ['Temperature', 'Pressure', 'Wind', 'Precipitation', 'Snowfall'],
    note: 'Requested as GFS-only guidance through the Open-Meteo model selector.'
  },
  {
    id: 'rrfs',
    label: 'RRFS',
    group: 'Regional high resolution',
    kind: 'Regional numerical model',
    status: 'supported',
    provider: 'NOAA / Open-Meteo',
    coverage: 'North America / CONUS',
    resolution: 'About 3 km over CONUS',
    cadence: 'Hourly',
    horizon: 'About 84 hours',
    products: ['Temperature', 'Pressure', 'Wind', 'Precipitation'],
    note: 'The current endpoint may return a coarser fallback outside the RRFS domain; the interface reports provider failures rather than silently substituting another source.'
  },
  {
    id: 'ecmwf',
    label: 'ECMWF IFS',
    group: 'Physics-based',
    kind: 'Global numerical model',
    status: 'supported',
    provider: 'ECMWF / Open-Meteo',
    coverage: 'Global',
    resolution: '9 km HRES pathway',
    cadence: 'Hourly initially; coarser later in range',
    horizon: 'Up to 15 days',
    products: ['Temperature', 'Pressure', 'Wind', 'Precipitation', 'Snowfall'],
    note: 'Open-Meteo normalizes the returned time series to the selected local time zone.'
  },
  {
    id: 'aifs',
    label: 'ECMWF AIFS',
    group: 'AI-based',
    kind: 'AI weather model',
    status: 'supported',
    provider: 'ECMWF / Open-Meteo',
    coverage: 'Global',
    resolution: 'About 25–28 km',
    cadence: '6-hourly native guidance',
    horizon: 'Up to 15 days',
    products: ['Temperature', 'Pressure', 'Wind', 'Precipitation'],
    note: 'The point-comparison adapter preserves the provider’s available cadence; it does not imply native hourly AIFS output.'
  },
  {
    id: 'nbm',
    label: 'NBM',
    group: 'Official and blended',
    kind: 'Blended guidance',
    status: 'supported',
    provider: 'NOAA / Open-Meteo',
    coverage: 'CONUS / North America',
    resolution: 'About 2.5 km',
    cadence: 'Hourly, coarser later in range',
    horizon: 'About 11 days',
    products: ['Temperature', 'Wind', 'Precipitation', 'Snowfall', 'Precipitation type'],
    note: 'NBM is blended guidance, not an individual deterministic physics model.'
  },
  {
    id: 'icon',
    label: 'ICON',
    group: 'Physics-based',
    kind: 'Global numerical model',
    status: 'planned',
    provider: 'DWD',
    coverage: 'Global and Europe',
    resolution: 'About 2.1–13 km',
    cadence: 'Provider dependent',
    horizon: 'Provider dependent',
    products: ['Temperature', 'Pressure', 'Wind', 'Precipitation'],
    note: 'Public endpoint and regional coverage still need a dedicated validation pass for this site.'
  },
  {
    id: 'gem',
    label: 'GEM / GDPS',
    group: 'Physics-based',
    kind: 'Global numerical model',
    status: 'planned',
    provider: 'Environment and Climate Change Canada',
    coverage: 'Global and Canada',
    resolution: 'Provider dependent',
    cadence: 'Provider dependent',
    horizon: 'Provider dependent',
    products: ['Temperature', 'Pressure', 'Wind', 'Precipitation'],
    note: 'Candidate for the next provider-validation pass.'
  },
  {
    id: 'ensembles',
    label: 'Ensemble guidance',
    group: 'Ensemble and hybrid',
    kind: 'Probabilistic guidance',
    status: 'planned',
    provider: 'NOAA / ECMWF / Open-Meteo',
    coverage: 'Model dependent',
    resolution: 'Member dependent',
    cadence: 'Member dependent',
    horizon: 'Member dependent',
    products: ['Mean', 'Spread', 'Members', 'Threshold probabilities'],
    note: 'The data pathway is documented, but ensemble distributions are not yet wired into the interface.'
  }
];

export const SUPPORTED_MODEL_CATALOG = MODEL_CATALOG.filter((model) => model.status === 'supported');

export function getModelCatalogEntry(id) {
  return MODEL_CATALOG.find((model) => model.id === id) || null;
}

