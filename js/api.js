import { CONFIG } from './config.js';
import { getCached, setCached } from './cache.js';

async function fetchJson(url, options = {}) {
  const response = await fetch(url, options);
  if (!response.ok) {
    throw new Error(`Request failed (${response.status}) for ${url}`);
  }
  return response.json();
}

function celsiusToFahrenheit(value) {
  const number = Number(value);
  return Number.isFinite(number) ? (number * 9) / 5 + 32 : null;
}

function metersToMiles(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number / 1609.344 : null;
}

function windSpeedToMph(measurement) {
  const value = Number(measurement?.value);
  if (!Number.isFinite(value)) return null;
  const unit = String(measurement?.unitCode || measurement?.uom || '').toLowerCase();
  if (unit.includes('km_h') || unit.includes('kmh')) return value * 0.621371;
  if (unit.includes('m_s') || unit.includes('m/s')) return value * 2.23694;
  if (unit.includes('knot') || unit === 'kn') return value * 1.15078;
  return value;
}

function cardinalDirection(degrees) {
  const value = Number(degrees);
  if (!Number.isFinite(value)) return '';
  const directions = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
  return directions[Math.round(((value % 360) + 360) % 360 / 45) % directions.length];
}

function normalizeObservation(observation, station) {
  const properties = observation?.properties || {};
  const stationProperties = station?.properties || {};
  const temperatureC = properties.temperature?.value;
  const heatIndexF = celsiusToFahrenheit(properties.heatIndex?.value);
  const windChillF = celsiusToFahrenheit(properties.windChill?.value);

  return {
    sourceLabel: 'NOAA / NWS observation',
    stationName: stationProperties.name || stationProperties.stationIdentifier || 'Nearby NWS station',
    stationId: stationProperties.stationIdentifier || '',
    timestamp: properties.timestamp || null,
    temperatureF: celsiusToFahrenheit(temperatureC),
    apparentF: heatIndexF ?? windChillF,
    windSpeedMph: windSpeedToMph(properties.windSpeed),
    windDirection: cardinalDirection(properties.windDirection?.value),
    textDescription: properties.textDescription || '',
    iconUrl: properties.icon || '',
    visibilityMiles: metersToMiles(properties.visibility?.value),
    humidity: Number.isFinite(Number(properties.relativeHumidity?.value)) ? Number(properties.relativeHumidity.value) : null
  };
}

export async function geocodePlaces(query) {
  const normalized = query.trim().toLowerCase();
  if (normalized.length < 2) return [];

  const cached = getCached('geocode-v2', normalized, CONFIG.cacheTtlMs.geocode);
  if (cached) return cached;

  const params = new URLSearchParams({
    q: query,
    format: 'jsonv2',
    addressdetails: '1',
    countrycodes: 'us',
    limit: '6'
  });

  const url = `${CONFIG.endpoints.geocode}?${params.toString()}`;
  const data = await fetchJson(url, {
    headers: { 'Accept-Language': 'en', 'User-Agent': 'sne-weather-dashboard' }
  });

  const places = data.map((entry) => {
    const address = entry.address || {};
    const rawStateCode = address.state_code || address['ISO3166-2-lvl4'] || address['ISO3166-2-lvl3'] || '';
    const stateCodeMatch = String(rawStateCode).match(/(?:US[-_])?([A-Z]{2})$/i);
    const stateCode = stateCodeMatch?.[1]?.toUpperCase() || stateAbbreviation(address.state);
    const locality = address.city
      || address.town
      || address.village
      || address.municipality
      || address.hamlet
      || address.locality
      || String(entry.display_name || '').split(',')[0].trim();
    const cleanLocality = String(locality || '').replace(/\s+County$/i, '').trim();
    const name = cleanLocality && stateCode
      ? `${cleanLocality}, ${stateCode}`
      : cleanLocality || stateCode || String(entry.display_name || '').split(',').slice(0, 2).join(',').trim();
    return {
      name,
      stateCode,
      lat: Number(entry.lat),
      lon: Number(entry.lon)
    };
  });

  setCached('geocode-v2', normalized, places);
  return places;
}

export async function reverseGeocodePlace(lat, lon) {
  const latitude = Number(lat);
  const longitude = Number(lon);
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return null;

  const key = `${latitude.toFixed(3)},${longitude.toFixed(3)}`;
  const cached = getCached('reverse-geocode-v1', key, CONFIG.cacheTtlMs.geocode);
  if (cached) return cached;

  const params = new URLSearchParams({
    lat: String(latitude),
    lon: String(longitude),
    format: 'jsonv2',
    addressdetails: '1',
    zoom: '10'
  });

  const data = await fetchJson(`${CONFIG.endpoints.reverseGeocode}?${params.toString()}`, {
    headers: { 'Accept-Language': 'en', 'User-Agent': 'sne-weather-dashboard' }
  });
  const address = data.address || {};
  const rawStateCode = address.state_code || address['ISO3166-2-lvl4'] || address['ISO3166-2-lvl3'] || '';
  const stateCodeMatch = String(rawStateCode).match(/(?:US[-_])?([A-Z]{2})$/i);
  const stateCode = stateCodeMatch?.[1]?.toUpperCase() || stateAbbreviation(address.state);
  const locality = address.city
    || address.town
    || address.village
    || address.municipality
    || address.borough
    || address.hamlet
    || address.locality
    || address.city_district
    || address.county?.replace(/\s+County$/i, '');
  const cleanLocality = String(locality || '').replace(/\s+County$/i, '').trim();
  if (!cleanLocality) return null;

  const place = {
    name: stateCode ? `${cleanLocality}, ${stateCode}` : cleanLocality,
    stateCode,
    lat: latitude,
    lon: longitude
  };
  setCached('reverse-geocode-v1', key, place);
  return place;
}

function stateAbbreviation(state = '') {
  const abbreviations = {
    alabama: 'AL', alaska: 'AK', arizona: 'AZ', arkansas: 'AR', california: 'CA', colorado: 'CO',
    connecticut: 'CT', delaware: 'DE', florida: 'FL', georgia: 'GA', hawaii: 'HI', idaho: 'ID',
    illinois: 'IL', indiana: 'IN', iowa: 'IA', kansas: 'KS', kentucky: 'KY', louisiana: 'LA',
    maine: 'ME', maryland: 'MD', massachusetts: 'MA', michigan: 'MI', minnesota: 'MN', mississippi: 'MS',
    missouri: 'MO', montana: 'MT', nebraska: 'NE', nevada: 'NV', 'new hampshire': 'NH',
    'new jersey': 'NJ', 'new mexico': 'NM', 'new york': 'NY', 'north carolina': 'NC',
    'north dakota': 'ND', ohio: 'OH', oklahoma: 'OK', oregon: 'OR', pennsylvania: 'PA',
    'rhode island': 'RI', 'south carolina': 'SC', 'south dakota': 'SD', tennessee: 'TN',
    texas: 'TX', utah: 'UT', vermont: 'VT', virginia: 'VA', washington: 'WA',
    'west virginia': 'WV', wisconsin: 'WI', wyoming: 'WY', 'district of columbia': 'DC'
  };
  return abbreviations[String(state).trim().toLowerCase()] || '';
}

export async function forecastForLocation(lat, lon) {
  const key = `${lat.toFixed(3)},${lon.toFixed(3)}`;
  const cached = getCached('forecast', key, CONFIG.cacheTtlMs.forecast);
  if (cached) return cached;

  const params = new URLSearchParams({
    latitude: String(lat),
    longitude: String(lon),
    timezone: 'auto',
    temperature_unit: 'fahrenheit',
    wind_speed_unit: 'mph',
    precipitation_unit: 'inch',
    hourly: 'temperature_2m,precipitation_probability,wind_speed_10m,wind_direction_10m,weather_code',
    daily: 'weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max',
    current: 'temperature_2m,apparent_temperature,is_day,weather_code,wind_speed_10m'
  });

  const data = await fetchJson(`${CONFIG.endpoints.forecast}?${params.toString()}`);
  setCached('forecast', key, data);
  return data;
}

export async function nwsCurrentObservationByPoint(lat, lon) {
  const key = `${lat.toFixed(2)},${lon.toFixed(2)}`;
  const cached = getCached('current-observation', key, CONFIG.cacheTtlMs.currentObservation);
  if (cached) return cached;

  try {
    const pointData = await fetchJson(`${CONFIG.endpoints.nwsPoint}/${lat},${lon}`, {
      headers: { Accept: 'application/geo+json' }
    });
    const stationsUrl = pointData.properties?.observationStations;
    if (!stationsUrl) return null;

    const stationsData = await fetchJson(stationsUrl, {
      headers: { Accept: 'application/geo+json' }
    });
    const station = stationsData.features?.[0];
    const stationId = station?.properties?.stationIdentifier;
    if (!stationId) return null;

    const observation = await fetchJson(`${CONFIG.endpoints.nwsObservations}/${encodeURIComponent(stationId)}/observations/latest`, {
      headers: { Accept: 'application/geo+json' }
    });
    const normalized = normalizeObservation(observation, station);
    setCached('current-observation', key, normalized);
    return normalized;
  } catch (error) {
    console.warn('[current-observation] NWS observation unavailable; using Open-Meteo fallback.', error);
    return null;
  }
}

export async function nwsAlertsByPoint(lat, lon) {
  const key = `${lat.toFixed(2)},${lon.toFixed(2)}`;
  const cached = getCached('alerts', key, CONFIG.cacheTtlMs.alerts);
  if (cached) return cached;

  const pointData = await fetchJson(`${CONFIG.endpoints.nwsPoint}/${lat},${lon}`, {
    headers: { Accept: 'application/geo+json' }
  });
  const zone = pointData.properties?.forecastZone?.split('/').pop();

  if (!zone) {
    setCached('alerts', key, []);
    return [];
  }

  const params = new URLSearchParams({
    zone,
    status: 'actual',
    message_type: 'alert'
  });

  const alertsData = await fetchJson(`${CONFIG.endpoints.nwsAlertsActive}?${params.toString()}`, {
    headers: { Accept: 'application/geo+json' }
  });

  const alerts = alertsData.features ?? [];
  setCached('alerts', key, alerts);
  return alerts;
}
