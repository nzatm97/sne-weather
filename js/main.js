import { CONFIG } from './config.js';
import { nwsAlertsByPoint, nwsCurrentObservationByPoint, reverseGeocodePlace } from './api.js?v=20270101-location-actions-1';
import { renderMeteogram } from './chart.js?v=20261229-forecast-2';
import { loadRecentSearches, normalizeStoredPlace, saveRecentSearch, setupSearch } from './search.js?v=20261229-location-cleanup-2';
import { getForecastSource, getForecastSourceOptions } from './forecast/providerRegistry.js?v=20261231-forecast-refinement-3';
import { buildForecastStory } from './forecast/storyEngine.js?v=20270102-forecast-story-2';
import { fetchRadarStationCatalog, fetchStationRadarFrames, nearestStationForLocation } from './radar/stationFrameFetcher.js?v=20261231-radar-products-1';
import { formatRadarAge, formatRadarDateTime } from './radar/frameFetcher.js?v=20261230-radar-cadence-1';
import { createRadarMap } from './radar/maplibreRadarMap.js?v=20270101-radar-preview-1';
import { formatEtHourLabel, formatEtWeekday, formatWeekdayFromDateKey, getEtDateKey, getEtHourKey, getEtHourNumber, getMsUntilNextEtMidnight } from './time/easternTime.js';

const FORECAST_SOURCE_STORAGE_KEY = 'sne-forecast-source';
const ACTIVE_LOCATION_STORAGE_KEY = 'sne-active-location';
const BAS_WEATHER_ICON_BASE = 'https://cdn.jsdelivr.net/gh/basmilius/weather-icons/production/fill/all';

const elements = {
  status: document.getElementById('status'),
  currentPlace: document.getElementById('currentPlace'),
  desktopPlaceUpdated: document.getElementById('desktopPlaceUpdated'),
  topbarSource: document.getElementById('topbarSource'),
  searchInput: document.getElementById('locationSearch'),
  searchResults: document.getElementById('searchResults'),
  recentSearches: document.getElementById('recentSearches'),
  sidebarRecents: document.getElementById('sidebarRecents'),
  myLocationBtn: document.getElementById('myLocationBtn'),
  currentIconLarge: document.getElementById('currentIconLarge'),
  tempNow: document.getElementById('tempNow'),
  desktopTempValue: document.querySelector('.desktop-temp-value'),
  mobileTempNow: document.getElementById('mobileTempNow'),
  feelsNow: document.getElementById('feelsNow'),
  windNow: document.getElementById('windNow'),
  summaryNow: document.getElementById('summaryNow'),
  currentUpdated: document.getElementById('currentUpdated'),
  currentHeroMeta: document.getElementById('currentHeroMeta'),
  weatherStoryTitle: document.getElementById('weatherStoryTitle'),
  weatherStorySource: document.getElementById('weatherStorySource'),
  weatherStoryBody: document.getElementById('weatherStoryBody'),
  weatherStoryFacts: document.getElementById('weatherStoryFacts'),
  weatherStoryWindow: document.getElementById('weatherStoryWindow'),
  dailyGrid: document.getElementById('dailyGrid'),
  hourlyGrid: document.getElementById('hourlyGrid'),
  mobileHourlyTrend: document.getElementById('mobileHourlyTrend'),
  alertsList: document.getElementById('alertsList'),
  meteogramRange: document.getElementById('meteogramRange'),
  forecastSource: document.getElementById('forecastSource'),
  forecastSourceMobile: document.getElementById('forecastSourceMobile'),
  forecastSourceStatus: document.getElementById('forecastSourceStatus'),
  mobileCurrentPlace: document.getElementById('mobileCurrentPlace'),
  mobileCurrentObserved: document.getElementById('mobileCurrentObserved'),
  mobileCurrentRange: document.getElementById('mobileCurrentRange'),
  mobileCurrentWindSource: document.getElementById('mobileCurrentWindSource'),
  forecastWorkspace: document.getElementById('forecastWorkspace'),
  forecastSectionTabs: document.getElementById('forecastSectionTabs'),
  radarPreviewLink: document.getElementById('radarPreviewLink'),
  radarPreviewStation: document.getElementById('radarPreviewStation'),
  radarPreviewMap: document.getElementById('radarPreviewMap'),
  radarPreviewStatus: document.getElementById('radarPreviewStatus'),
  dayDetailModal: document.getElementById('dayDetailModal'),
  dayDetailEyebrow: document.getElementById('dayDetailEyebrow'),
  dayDetailTitle: document.getElementById('dayDetailTitle'),
  dayDetailClose: document.getElementById('dayDetailClose'),
  dayDetailSummary: document.getElementById('dayDetailSummary'),
  dayDetailMetrics: document.getElementById('dayDetailMetrics'),
  dayDetailChart: document.getElementById('dayDetailChart'),
  dayDetailHourly: document.getElementById('dayDetailHourly')
};

if (!elements.status) throw new Error('Home page elements are missing.');
function loadActiveLocation() {
  try {
    const saved = JSON.parse(localStorage.getItem(ACTIVE_LOCATION_STORAGE_KEY) || 'null');
    if (saved && typeof saved.name === 'string' && Number.isFinite(Number(saved.lat)) && Number.isFinite(Number(saved.lon))) {
      return normalizeStoredPlace({ name: saved.name, stateCode: saved.stateCode, lat: Number(saved.lat), lon: Number(saved.lon) });
    }
  } catch {
    // Ignore malformed preference data and return to the safe default.
  }
  return { ...CONFIG.defaultLocation };
}

let activeLocation = loadActiveLocation();
let latestMeteogramForecast = null;
let latestSourceForecast = null;
let latestAlerts = [];
let selectedForecastSource = localStorage.getItem(FORECAST_SOURCE_STORAGE_KEY) || 'noaa';
let visibleDailyForecast = [];
let dayDetailChart = null;
let locationRequestId = 0;
let forecastPanelState = { status: 'idle', sourceLabel: '', message: '' };

let etDateWatcher = null;
let etMidnightTimeout = null;
let lastEtDateKey = getEtDateKey();
let lastEtHourKey = getEtHourKey();

function setStatus(message, isError = false) {
  elements.status.textContent = message;
  elements.status.classList.toggle('error', isError);
}

function weatherLabel(code) {
  const map = {
    0: 'Clear',
    1: 'Mostly clear',
    2: 'Partly cloudy',
    3: 'Cloudy',
    45: 'Fog',
    48: 'Rime fog',
    51: 'Light drizzle',
    53: 'Drizzle',
    55: 'Heavy drizzle',
    56: 'Freezing drizzle',
    57: 'Heavy freezing drizzle',
    61: 'Light rain',
    63: 'Rain',
    65: 'Heavy rain',
    66: 'Freezing rain',
    67: 'Heavy freezing rain',
    71: 'Light snow',
    73: 'Snow',
    75: 'Heavy snow',
    77: 'Snow grains',
    80: 'Rain showers',
    81: 'Moderate rain showers',
    82: 'Heavy rain showers',
    85: 'Snow showers',
    86: 'Heavy snow showers',
    95: 'Thunderstorm',
    96: 'Thunderstorm with hail',
    99: 'Severe thunderstorm'
  };
  return map[code] || 'Mixed conditions';
}

function isNightFromEtTimestamp(timestamp) {
  if (!timestamp) return false;
  const hour = getEtHourNumber(timestamp);
  return Number.isFinite(hour) && (hour < 6 || hour >= 18);
}

function weatherIconName({ label, weatherCode, isDay, timestamp, iconUrl } = {}) {
  const l = String(label || '').toLowerCase();
  const code = Number(weatherCode);
  const isNight = isDay === 0 || isDay === false || isNightFromEtTimestamp(timestamp);

  const providerIcon = String(iconUrl || '').toLowerCase();
  if (providerIcon) {
    const iconIsNight = providerIcon.includes('/night/') || providerIcon.includes('night');
    const iconNight = iconIsNight || isNight;
    if (/tsra|thunder|tstorm/.test(providerIcon)) return iconNight ? 'thunderstorms-night-rain' : 'thunderstorms-day-rain';
    if (/fzra|sleet|ice/.test(providerIcon)) return 'sleet';
    if (/snow|blizzard|snip/.test(providerIcon)) return 'snow';
    if (/shra|rain|showers|ra/.test(providerIcon)) return 'rain';
    if (/fog|mist|fg/.test(providerIcon)) return iconNight ? 'fog-night' : 'fog-day';
    if (/ovc|overcast/.test(providerIcon)) return 'overcast';
    if (/bkn|cloud/.test(providerIcon)) return iconNight ? 'partly-cloudy-night' : 'partly-cloudy-day';
    if (/few|sct/.test(providerIcon)) return iconNight ? 'partly-cloudy-night' : 'partly-cloudy-day';
    if (/skc|clr|clear/.test(providerIcon)) return iconNight ? 'clear-night' : 'clear-day';
  }

  if ([95, 96, 99].includes(code) || l.includes('thunder')) return isNight ? 'thunderstorms-night-rain' : 'thunderstorms-day-rain';
  if ([71, 73, 75, 77, 85, 86].includes(code) || l.includes('snow')) return 'snow';
  if ([51, 53, 55, 56, 57].includes(code) || l.includes('drizzle')) return 'drizzle';
  if ([61, 63, 65, 66, 67, 80, 81, 82].includes(code) || l.includes('rain') || l.includes('shower')) return 'rain';
  if ([45, 48].includes(code) || l.includes('fog') || l.includes('haze') || l.includes('mist')) return isNight ? 'fog-night' : 'fog-day';
  if (code === 2 || l.includes('partly cloudy')) return isNight ? 'partly-cloudy-night' : 'partly-cloudy-day';
  if (code === 3 || l.includes('overcast')) return 'overcast';
  if (l.includes('cloud')) return 'cloudy';
  if (l.includes('wind')) return 'wind';
  if (code === 0 || code === 1 || l.includes('clear') || l.includes('sunny') || l.includes('fair')) return isNight ? 'clear-night' : 'clear-day';
  return isNight ? 'clear-night' : 'clear-day';
}

function weatherIconMarkup(data = {}, className = 'weather-icon-svg') {
  const name = weatherIconName(data);
  const label = escapeHtml(String(data.label || 'Weather'));
  const src = `${BAS_WEATHER_ICON_BASE}/${name}.svg`;
  return `<img src="${src}" alt="${label}" class="${className}" loading="lazy" decoding="async" />`;
}

function escapeHtml(value = '') {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function renderCurrent(data, observation = null, sourceLabel = 'Open-Meteo current model') {
  const current = data.current || {};
  const liveObservation = Number.isFinite(Number(observation?.temperatureF)) ? observation : null;
  const temperature = liveObservation ? Number(liveObservation.temperatureF) : Number(current.temperature_2m);
  const apparent = Number.isFinite(Number(liveObservation?.apparentF)) ? Number(liveObservation.apparentF) : Number(current.apparent_temperature);
  const wind = Number.isFinite(Number(liveObservation?.windSpeedMph)) ? Number(liveObservation.windSpeedMph) : Number(current.wind_speed_10m);
  const temperatureDisplay = Number.isFinite(temperature) ? `${Math.round(temperature)}°F` : '--';
  if (elements.desktopTempValue) elements.desktopTempValue.textContent = temperatureDisplay;
  if (elements.mobileTempNow) elements.mobileTempNow.textContent = Number.isFinite(temperature) ? `${Math.round(temperature)}°` : '--';
  elements.feelsNow.textContent = Number.isFinite(apparent) ? `${Math.round(apparent)}°F` : '--';
  elements.windNow.textContent = Number.isFinite(wind) ? `${Math.round(wind)} mph${liveObservation?.windDirection ? ` ${liveObservation.windDirection}` : ''}` : '--';
  const summary = liveObservation?.textDescription || weatherLabel(current.weather_code);
  elements.summaryNow.textContent = summary;
  const timestamp = liveObservation?.timestamp ? new Date(liveObservation.timestamp) : current?.time ? new Date(current.time) : null;
  const stamp = timestamp && !Number.isNaN(timestamp.valueOf())
    ? timestamp.toLocaleString('en-US', { timeZone: 'America/New_York', weekday: 'short', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' })
    : 'latest available cycle';
  if (elements.currentUpdated) {
    elements.currentUpdated.textContent = liveObservation
      ? `${liveObservation.sourceLabel} · ${liveObservation.stationName} · ${stamp}`
      : `${sourceLabel} · ${stamp}`;
  }
  if (elements.mobileCurrentObserved) {
    const observedTime = timestamp && !Number.isNaN(timestamp.valueOf())
      ? timestamp.toLocaleString('en-US', { timeZone: 'America/New_York', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' })
      : 'latest available cycle';
    elements.mobileCurrentObserved.textContent = `Observed at ${observedTime}`;
  }
  if (elements.desktopPlaceUpdated) {
    const updatedTime = timestamp && !Number.isNaN(timestamp.valueOf())
      ? timestamp.toLocaleString('en-US', { timeZone: 'America/New_York', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' })
      : 'latest available cycle';
    elements.desktopPlaceUpdated.textContent = `Updated ${updatedTime}`;
  }
  if (elements.mobileCurrentPlace) elements.mobileCurrentPlace.textContent = activeLocation.name;
  if (elements.mobileCurrentWindSource) {
    const direction = liveObservation?.windDirection ? `${liveObservation.windDirection} ` : '';
    const windDisplay = Number.isFinite(wind) ? `${direction}${Math.round(wind)} mph` : '--';
    const sourceName = (liveObservation?.sourceLabel || sourceLabel || '').replace(/\s+observation$/i, '');
    const sourceDisplay = liveObservation ? `${sourceName} observation` : `${sourceName} guidance`;
    elements.mobileCurrentWindSource.textContent = `${windDisplay} · ${sourceDisplay}`;
  }
  if (elements.currentIconLarge) {
    elements.currentIconLarge.innerHTML = weatherIconMarkup({
      label: summary,
      weatherCode: current.weather_code,
      isDay: current.is_day,
      timestamp: liveObservation?.timestamp || current.time,
      iconUrl: liveObservation?.iconUrl
    }, 'weather-icon-svg weather-icon-svg--large');
  }
}

function renderCurrentFromSource(model, observation = null) {
  const firstHour = model?.hourly?.[0] || {};
  renderCurrent({
    current: {
      temperature_2m: firstHour.temp,
      apparent_temperature: firstHour.apparentTemp,
      wind_speed_10m: firstHour.windSpeedMph,
      weather_code: firstHour.weatherCode,
      is_day: firstHour.isDay,
      time: firstHour.timestamp
    }
  }, observation, model?.sourceLabel || 'Selected forecast source');

  if (elements.currentHeroMeta) {
    const day = etFilterDaily(model?.daily || [])[0];
    const high = Number.isFinite(Number(day?.high)) ? `${Math.round(Number(day.high))}°` : '--';
    const low = Number.isFinite(Number(day?.low)) ? `${Math.round(Number(day.low))}°` : '--';
    const windSpeed = Number.isFinite(Number(observation?.windSpeedMph))
      ? Math.round(Number(observation.windSpeedMph))
      : Number.isFinite(Number(firstHour.windSpeedMph)) ? Math.round(Number(firstHour.windSpeedMph)) : null;
    const windDirection = observation?.windDirection || firstHour.windDirection || '';
    const humidity = Number.isFinite(Number(observation?.humidity)) ? `${Math.round(Number(observation.humidity))}%` : null;
    const apparentValue = Number.isFinite(Number(firstHour.apparentTemp))
      ? Number(firstHour.apparentTemp)
      : Number.parseFloat(String(elements.feelsNow?.textContent || '').replace(/[^0-9.-]/g, ''));
    const apparent = Number.isFinite(apparentValue)
      ? `Feels like ${Math.round(apparentValue)}°`
      : null;
    const metrics = apparent ? [apparent, `H: ${high}`, `L: ${low}`] : [`H: ${high}`, `L: ${low}`];
    if (windSpeed !== null) metrics.push(`${windDirection ? `${windDirection} ` : ''}${windSpeed} mph`);
    if (humidity) metrics.push(`Humidity ${humidity}`);
    elements.currentHeroMeta.textContent = metrics.join('  |  ');
  }
}

function renderMobileCurrentRange(model) {
  if (!elements.mobileCurrentRange) return;
  const day = etFilterDaily(model?.daily || [])[0];
  if (!day) {
    elements.mobileCurrentRange.textContent = '';
    return;
  }
  const high = day.high === null || day.high === undefined ? '--' : `${Math.round(day.high)}°`;
  const low = day.low === null || day.low === undefined ? '--' : `${Math.round(day.low)}°`;
  const apparentValue = elements.feelsNow.textContent.replace(/[^0-9-]/g, '');
  elements.mobileCurrentRange.textContent = `Feels like ${apparentValue || '--'}° · H ${high} / L ${low}`;
}

function etFilterDaily(daily) {
  const todayKey = getEtDateKey();
  return daily.filter((day) => day.dateKey >= todayKey).slice(0, 5);
}

function etFilterHourly(hourly) {
  const nowHourKey = getEtHourKey();
  return hourly.filter((hour) => getEtHourKey(hour.timestamp) >= nowHourKey).slice(0, 24);
}

let radarPreviewRequestId = 0;

function setRadarPreviewStation(station) {
  if (!station) return;
  const stationName = `${station.id} · ${station.name}`;
  if (elements.radarPreviewStation) elements.radarPreviewStation.textContent = stationName;
  if (elements.radarPreviewLink) {
    elements.radarPreviewLink.href = `radar.html?product=station-reflectivity&station=${encodeURIComponent(station.id)}`;
  }
}

let radarPreviewMap = null;

async function renderRadarPreview() {
  if (!elements.radarPreviewLink || !elements.radarPreviewMap || !elements.radarPreviewStatus) return;
  const requestId = ++radarPreviewRequestId;
  const fallbackStation = nearestStationForLocation(activeLocation);
  setRadarPreviewStation(fallbackStation);
  elements.radarPreviewStatus.textContent = 'Loading local station radar…';
  radarPreviewMap?.destroy();
  radarPreviewMap = null;

  try {
    await fetchRadarStationCatalog();
    if (requestId !== radarPreviewRequestId) return;
    const station = nearestStationForLocation(activeLocation);
    setRadarPreviewStation(station);
    const frames = await fetchStationRadarFrames(station.id, 'station-reflectivity');
    if (requestId !== radarPreviewRequestId) return;
    const frame = frames.at(-1);
    if (!frame) throw new Error('No station radar frames are available.');
    const preview = createRadarMap({
      container: elements.radarPreviewMap,
      bounds: station.bounds,
      basemap: 'dark',
      onError: () => {
        if (requestId === radarPreviewRequestId) elements.radarPreviewStatus.textContent = 'Radar tile warning · Open radar viewer to retry';
      }
    });
    radarPreviewMap = preview;
    await preview.ready();
    if (requestId !== radarPreviewRequestId) {
      preview.destroy();
      return;
    }
    preview.fitBounds(station.bounds, { maxZoom: 8 });
    preview.setOpacity(.9);
    preview.map.scrollZoom.disable();
    preview.map.dragPan.disable();
    preview.map.doubleClickZoom.disable();
    preview.map.keyboard.disable();
    preview.map.touchZoomRotate.disable();
    const ready = await preview.setFrame(frame, { preload: [], animate: false, waitForTiles: false });
    if (!ready) throw new Error('The station radar layer could not be mounted.');
    elements.radarPreviewStatus.textContent = `${formatRadarDateTime(frame.time)} · ${formatRadarAge(frame.time)}`;
  } catch (error) {
    if (requestId !== radarPreviewRequestId) return;
    elements.radarPreviewStatus.textContent = `Preview unavailable · ${friendlySourceError(error)}`;
  }
}

function normalizeSourceStatus(model) {
  if (!elements.forecastSourceStatus) return;
  if (model.comingSoon) {
    elements.forecastSourceStatus.textContent = model.message || `${model.sourceLabel} is coming soon.`;
    elements.forecastSourceStatus.classList.remove('error');
    if (elements.topbarSource) elements.topbarSource.textContent = model.sourceLabel;
    return;
  }

  elements.forecastSourceStatus.textContent = `Selected: ${model.sourceLabel}`;
  elements.forecastSourceStatus.classList.remove('error');
  if (elements.topbarSource) elements.topbarSource.textContent = model.sourceLabel === 'NOAA / NWS'
    ? 'NWS'
    : model.sourceLabel.replace('National Weather Service (NOAA/NWS)', 'NWS');
}

function renderForecastStory() {
  if (!latestSourceForecast || latestSourceForecast.comingSoon) return;
  const story = buildForecastStory({
    daily: etFilterDaily(latestSourceForecast.daily || []),
    hourly: etFilterHourly(latestSourceForecast.hourly || []),
    alerts: latestAlerts
  });

  if (elements.weatherStoryTitle) elements.weatherStoryTitle.textContent = story.title;
  if (elements.weatherStorySource) elements.weatherStorySource.textContent = `Forecast guidance: ${latestSourceForecast.sourceLabel}`;
  if (elements.weatherStoryBody) elements.weatherStoryBody.textContent = story.body;
  if (elements.weatherStoryFacts) {
    elements.weatherStoryFacts.innerHTML = '';
    story.facts.forEach((fact) => {
      const item = document.createElement('div');
      item.className = 'story-fact';
      item.innerHTML = `<span>${escapeHtml(fact.label)}</span><strong>${escapeHtml(fact.value)}</strong>`;
      elements.weatherStoryFacts.append(item);
    });
  }
  if (elements.weatherStoryWindow) {
    elements.weatherStoryWindow.hidden = !story.outdoorWindow;
    elements.weatherStoryWindow.textContent = story.outdoorWindow || '';
  }
}

function renderForecastPanelMessage(message, state = 'loading') {
  const messageClass = `forecast-state-message forecast-state-message--${state}`;
  [elements.hourlyGrid, elements.dailyGrid].filter(Boolean).forEach((container) => {
    container.replaceChildren();
    const messageElement = document.createElement('p');
    messageElement.className = messageClass;
    messageElement.textContent = message;
    container.append(messageElement);
  });

  if (elements.weatherStoryTitle) elements.weatherStoryTitle.textContent = state === 'error' ? 'Forecast source unavailable.' : 'Loading the forecast…';
  if (elements.weatherStorySource) elements.weatherStorySource.textContent = forecastPanelState.sourceLabel
    ? `Forecast guidance: ${forecastPanelState.sourceLabel}`
    : 'Source-labeled forecast guidance';
  if (elements.weatherStoryBody) elements.weatherStoryBody.textContent = message;
  elements.weatherStoryFacts?.replaceChildren();
  if (elements.weatherStoryWindow) {
    elements.weatherStoryWindow.hidden = true;
    elements.weatherStoryWindow.textContent = '';
  }
}

function renderHourlyFromSource(model) {
  elements.hourlyGrid.innerHTML = '';
  if (elements.mobileHourlyTrend) elements.mobileHourlyTrend.innerHTML = '';
  if (model.comingSoon) {
    elements.hourlyGrid.innerHTML = `<p class="muted">${model.message}</p>`;
    return;
  }

  const visibleHourly = etFilterHourly(model.hourly || []);
  if (!visibleHourly.length) {
    elements.hourlyGrid.innerHTML = '<p class="muted">No hourly data available yet for the current ET hour window.</p>';
    return;
  }

  visibleHourly.forEach((hour, index) => {
    const rainChance = hour.precipChance === null || hour.precipChance === undefined ? '--' : `${Math.round(hour.precipChance)}%`;
    const windPart = hour.windSpeedMph ? `${Math.round(hour.windSpeedMph)} mph ${hour.windDirection || ''}`.trim() : null;
    const hourLabel = index === 0 ? 'Now' : `${formatEtHourLabel(hour.timestamp)} ET`;

    const card = document.createElement('article');
    card.className = 'mini-card mini-card--hourly';
    card.innerHTML = `
      <div class="weather-icon">${weatherIconMarkup({ label: hour.shortText, weatherCode: hour.weatherCode, isDay: hour.isDay, timestamp: hour.timestamp, iconUrl: hour.iconUrl })}</div>
      <div>
        <div class="mini-card__title">${hourLabel}</div>
        <div class="mini-card__value"><span class="hourly-temp-desktop">${hour.temp === null || hour.temp === undefined ? '--' : `${Math.round(hour.temp)}°F`}</span><span class="hourly-temp-mobile">${hour.temp === null || hour.temp === undefined ? '--' : `${Math.round(hour.temp)}°`}</span></div>
        <div class="mini-card__meta"><span class="hourly-meta-desktop">${hour.shortText} · Rain ${rainChance}${windPart ? ` · Wind ${windPart}` : ''}</span><span class="hourly-meta-mobile">${rainChance}</span></div>
      </div>
    `;
    elements.hourlyGrid.append(card);
  });

  renderMobileHourlyTrend(visibleHourly.slice(0, 5));

  const nowKey = getEtHourKey();
  const firstKey = visibleHourly[0] ? getEtHourKey(visibleHourly[0].timestamp) : null;
  if (firstKey && firstKey < nowKey) {
    console.warn('[forecast-check] Hourly forecast alignment issue', { nowKey, firstKey });
  }
}

function renderMobileHourlyTrend(hours) {
  if (!elements.mobileHourlyTrend) return;
  const values = hours.map((hour) => Number(hour.temp)).filter(Number.isFinite);
  if (values.length < 2) return;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = Math.max(max - min, 1);
  const points = values.map((value, index) => {
    const x = 3 + (index * 94 / Math.max(values.length - 1, 1));
    const y = 18 - ((value - min) / span * 13);
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  }).join(' ');
  elements.mobileHourlyTrend.innerHTML = `<svg viewBox="0 0 100 20" preserveAspectRatio="none" aria-hidden="true"><polyline points="${points}" /></svg>`;
}

function renderDailyFromSource(model) {
  elements.dailyGrid.innerHTML = '';
  visibleDailyForecast = [];
  if (model.comingSoon) {
    elements.dailyGrid.innerHTML = `<p class="muted">${model.message}</p>`;
    return;
  }

  const visibleDaily = etFilterDaily(model.daily || []);
  visibleDailyForecast = visibleDaily;
  if (!visibleDaily.length) {
    elements.dailyGrid.innerHTML = '<p class="muted">No daily data available for upcoming ET days.</p>';
    return;
  }

  const dailyValues = visibleDaily.flatMap((day) => [Number(day.high), Number(day.low)]).filter(Number.isFinite);
  const dailyMin = dailyValues.length ? Math.min(...dailyValues) : 0;
  const dailyMax = dailyValues.length ? Math.max(...dailyValues) : 1;
  const dailySpan = Math.max(dailyMax - dailyMin, 1);

  visibleDaily.forEach((day, index) => {
    const dayName = index === 0 ? 'Today' : day.timestamp ? formatEtWeekday(day.timestamp) : formatWeekdayFromDateKey(day.dateKey);
    const highDisplay = day.high === null || day.high === undefined ? '--' : `${Math.round(day.high)}°`;
    const lowDisplay = day.low === null || day.low === undefined ? '--' : `${Math.round(day.low)}°`;
    const rainDisplay = day.precipChance === null || day.precipChance === undefined ? null : `${Math.round(day.precipChance)}% rain`;
    const rangeStart = Number.isFinite(Number(day.low)) ? ((Number(day.low) - dailyMin) / dailySpan * 100).toFixed(1) : 0;
    const rangeWidth = Number.isFinite(Number(day.high)) && Number.isFinite(Number(day.low))
      ? ((Number(day.high) - Number(day.low)) / dailySpan * 100).toFixed(1)
      : 0;

    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'daily-card';
    button.dataset.dayIndex = String(visibleDailyForecast.indexOf(day));
    button.setAttribute('aria-label', `Open forecast detail for ${dayName}`);
    button.innerHTML = `
      <span class="daily-card__top"><span class="daily-card__day">${escapeHtml(dayName)}</span><span class="daily-card__icon">${weatherIconMarkup({ label: day.shortText, weatherCode: day.weatherCode, isDay: day.isDay, timestamp: day.timestamp, iconUrl: day.iconUrl })}</span></span>
      <span class="daily-card__summary">${escapeHtml(day.shortText || 'Forecast')}</span>
      <span class="daily-card__temps"><strong>${escapeHtml(highDisplay)}</strong><span>${escapeHtml(lowDisplay)}</span></span>
      <span class="daily-card__range" aria-hidden="true" style="--range-start: ${rangeStart}%; --range-width: ${rangeWidth}%;"><span></span></span>
      ${rainDisplay ? `<span class="daily-card__rain">${escapeHtml(rainDisplay)}</span>` : ''}
      <span class="daily-card__action">View detail</span>
    `;
    button.addEventListener('click', () => openDayDetail(Number(button.dataset.dayIndex)));
    elements.dailyGrid.append(button);
  });

  const todayKey = getEtDateKey();
  const firstKey = visibleDaily[0]?.dateKey;
  if (firstKey && firstKey < todayKey) {
    console.warn('[forecast-check] Daily forecast alignment issue', { todayKey, firstKey });
  }
}

function renderForecastPanels() {
  if (forecastPanelState.status === 'loading') {
    renderForecastPanelMessage(`Loading ${forecastPanelState.sourceLabel || 'forecast'} guidance…`, 'loading');
    return;
  }
  if (forecastPanelState.status === 'error') {
    renderForecastPanelMessage(forecastPanelState.message || 'This forecast source is temporarily unavailable. Retry in a moment.', 'error');
    return;
  }
  if (!latestSourceForecast) return;
  normalizeSourceStatus(latestSourceForecast);
  renderHourlyFromSource(latestSourceForecast);
  renderDailyFromSource(latestSourceForecast);
  renderForecastStory();
}

function renderDayDetailChart(hours) {
  if (!elements.dayDetailChart || typeof Chart === 'undefined') return;
  dayDetailChart?.destroy();
  if (!hours.length) return;

  const labels = hours.map((hour) => formatEtHourLabel(hour.timestamp));
  const temperatures = hours.map((hour) => Number.isFinite(Number(hour.temp)) ? Number(hour.temp) : null);
  const rainChance = hours.map((hour) => Number.isFinite(Number(hour.precipChance)) ? Number(hour.precipChance) : null);

  dayDetailChart = new Chart(elements.dayDetailChart, {
    type: 'line',
    data: {
      labels,
      datasets: [
        {
          label: 'Temperature °F',
          data: temperatures,
          borderColor: '#6bdcff',
          backgroundColor: 'rgba(107, 220, 255, 0.14)',
          fill: true,
          tension: 0.28,
          spanGaps: true,
          yAxisID: 'temperature'
        },
        {
          label: 'Rain chance %',
          data: rainChance,
          borderColor: '#ffca59',
          backgroundColor: 'rgba(255, 202, 89, 0.14)',
          tension: 0.28,
          spanGaps: true,
          yAxisID: 'precipitation'
        }
      ]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      interaction: { mode: 'index', intersect: false },
      plugins: { legend: { labels: { color: '#c9e2ef' } } },
      scales: {
        x: { ticks: { color: '#8fb4c8' }, grid: { color: 'rgba(143,180,200,0.12)' } },
        temperature: { position: 'left', ticks: { color: '#6bdcff' }, grid: { color: 'rgba(143,180,200,0.16)' } },
        precipitation: { position: 'right', min: 0, max: 100, ticks: { color: '#ffca59', callback: (value) => `${value}%` }, grid: { drawOnChartArea: false } }
      }
    }
  });
}

function openDayDetail(index) {
  const day = visibleDailyForecast[index];
  if (!day || !elements.dayDetailModal) return;

  const dayName = day.timestamp ? formatEtWeekday(day.timestamp) : formatWeekdayFromDateKey(day.dateKey);
  const hours = (latestSourceForecast?.hourly || []).filter((hour) => getEtDateKey(hour.timestamp) === day.dateKey);
  const metrics = [
    ['High', day.high, '°F'],
    ['Low', day.low, '°F'],
    ['Rain chance', day.precipChance, '%'],
    ['Peak wind', day.windSpeedMph, ' mph']
  ].filter(([, value]) => value !== null && value !== undefined && Number.isFinite(Number(value)));

  elements.dayDetailEyebrow.textContent = `${dayName} · ${activeLocation.name.split(',').slice(0, 2).join(',')}`;
  elements.dayDetailTitle.textContent = day.shortText || 'Forecast detail';
  elements.dayDetailSummary.textContent = `A source-labeled forecast for ${dayName}. Values are displayed only when supplied by ${latestSourceForecast.sourceLabel}.`;
  elements.dayDetailMetrics.innerHTML = metrics.map(([label, value, suffix]) => `<div><span>${escapeHtml(label)}</span><strong>${Math.round(Number(value))}${escapeHtml(suffix)}</strong></div>`).join('');
  elements.dayDetailHourly.innerHTML = '';

  if (!hours.length) {
    elements.dayDetailHourly.innerHTML = '<p class="muted">Hourly detail is not available for this day from the selected source.</p>';
  } else {
    hours.forEach((hour) => {
      const row = document.createElement('div');
      row.className = 'detail-hour-row';
      const temp = Number.isFinite(Number(hour.temp)) ? `${Math.round(Number(hour.temp))}°F` : '--';
      const chance = Number.isFinite(Number(hour.precipChance)) ? `${Math.round(Number(hour.precipChance))}% rain` : 'Rain chance unavailable';
      row.innerHTML = `<span>${escapeHtml(formatEtHourLabel(hour.timestamp))}</span><strong>${escapeHtml(temp)}</strong><span>${escapeHtml(hour.shortText || 'Forecast')} · ${escapeHtml(chance)}</span>`;
      elements.dayDetailHourly.append(row);
    });
  }

  renderDayDetailChart(hours);
  if (typeof elements.dayDetailModal.showModal === 'function') elements.dayDetailModal.showModal();
  else elements.dayDetailModal.setAttribute('open', '');
}

function closeDayDetail() {
  if (!elements.dayDetailModal) return;
  if (typeof elements.dayDetailModal.close === 'function') elements.dayDetailModal.close();
  else elements.dayDetailModal.removeAttribute('open');
}

function renderAlerts(alerts) {
  const escapeHtml = (value = '') =>
    String(value)
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;')
      .replaceAll("'", '&#39;');

  const formatMultiline = (value = '') => escapeHtml(value).replaceAll('\n', '<br />');

  latestAlerts = alerts;
  const alertsCard = document.getElementById('alertsCard');
  if (alertsCard) {
    alertsCard.hidden = false;
    alertsCard.classList.toggle('has-alerts', alerts.length > 0);
  }
  elements.alertsList.innerHTML = '';
  if (!alerts.length) {
    elements.alertsList.innerHTML = '<li class="muted">No active NWS alerts for this forecast zone.</li>';
    return;
  }

  alerts.forEach((alert) => {
    const p = alert.properties;
    const eventName = p.event || 'Weather Alert';
    const severity = p.severity || 'Unknown severity';
    const urgency = p.urgency || 'Unknown urgency';
    const effective = p.effective ? new Date(p.effective).toLocaleString() : 'Unknown start';
    const expires = p.expires ? new Date(p.expires).toLocaleString() : 'Unknown end';

    const detailBlocks = [];
    if (p.headline) detailBlocks.push(`<p class="alert-body__headline">${escapeHtml(p.headline)}</p>`);
    if (p.description) detailBlocks.push(`<p>${formatMultiline(p.description)}</p>`);
    if (p.instruction) detailBlocks.push(`<p><strong>Instructions:</strong><br />${formatMultiline(p.instruction)}</p>`);
    if (p.areaDesc) detailBlocks.push(`<p><strong>Areas:</strong> ${escapeHtml(p.areaDesc)}</p>`);

    const li = document.createElement('li');
    li.className = 'alert-item';
    li.innerHTML = `
      <details>
        <summary>
          <strong>${escapeHtml(eventName)}</strong>
          <span class="alert-meta">${escapeHtml(severity)} · ${escapeHtml(urgency)}</span>
          <small>${escapeHtml(effective)} - ${escapeHtml(expires)}</small>
        </summary>
        <div class="alert-body">
          ${detailBlocks.join('') || '<p>No additional alert text provided by source.</p>'}
          ${alert.geometry ? '<a class="btn btn-ghost alert-radar-link" href="radar.html">Open radar viewer</a>' : ''}
        </div>
      </details>
    `;

    elements.alertsList.append(li);
  });
}

function renderRecents() {
  const recents = loadRecentSearches();
  const containers = [elements.recentSearches, elements.sidebarRecents].filter(Boolean);
  containers.forEach((container) => {
    container.innerHTML = '';
    if (!recents.length) {
      container.innerHTML = '<span class="muted">No saved locations yet.</span>';
      return;
    }
    recents.forEach((entry) => {
      const btn = document.createElement('button');
      btn.className = container === elements.sidebarRecents ? 'sidebar-location' : 'pill';
      btn.textContent = entry.name.split(',').slice(0, 2).join(',');
      btn.addEventListener('click', () => updateLocation(entry));
      container.append(btn);
    });
  });
}

async function loadSourceForecast(place, sourceId, { showLoading = false, requestId = null } = {}) {
  const source = getForecastSource(sourceId);
  const hadUsableForecast = Boolean(latestSourceForecast);
  forecastPanelState = { status: 'loading', sourceLabel: source.label, message: '' };
  renderForecastPanels();
  if (showLoading) {
    elements.forecastSourceStatus.textContent = `Loading ${source.label}...`;
  }

  try {
    const model = await source.load(place);
    if (requestId !== null && requestId !== locationRequestId) return false;
    latestSourceForecast = model;
    selectedForecastSource = source.id;
    localStorage.setItem(FORECAST_SOURCE_STORAGE_KEY, source.id);
    if (elements.forecastSource) elements.forecastSource.value = source.id;
    if (elements.forecastSourceMobile) elements.forecastSourceMobile.value = source.id;
    forecastPanelState = { status: 'ready', sourceLabel: model.sourceLabel || source.label, message: '' };
    renderForecastPanels();
    return true;
  } catch (error) {
    forecastPanelState = hadUsableForecast
      ? { status: 'ready', sourceLabel: latestSourceForecast.sourceLabel, message: '' }
      : { status: 'error', sourceLabel: source.label, message: friendlySourceError(error) };
    renderForecastPanels();
    throw error;
  }
}

function friendlySourceError(error) {
  const message = String(error?.message || '').toLowerCase();
  if (message.includes('429') || message.includes('rate')) return 'The provider is rate-limiting requests. Wait a moment, then retry.';
  if (message.includes('failed to fetch') || message.includes('networkerror')) return 'The provider could not be reached. Check the connection and retry.';
  return 'The provider returned an unavailable response. Retry in a moment.';
}

async function refreshForecastForEtBoundary() {
  if (!latestSourceForecast) return;
  const currentDateKey = getEtDateKey();
  const currentHourKey = getEtHourKey();

  if (currentDateKey !== lastEtDateKey) {
    lastEtDateKey = currentDateKey;
    lastEtHourKey = currentHourKey;
    try {
      await loadSourceForecast(activeLocation, selectedForecastSource, { showLoading: false });
      setStatus(`Forecast auto-refreshed for new ET day (${currentDateKey}).`);
    } catch (error) {
      setStatus(`Forecast refresh failed after ET midnight: ${error.message}`, true);
    }
    return;
  }

  if (currentHourKey !== lastEtHourKey) {
    lastEtHourKey = currentHourKey;
    renderForecastPanels();
  }
}

function startEtBoundaryWatch() {
  if (etDateWatcher) clearInterval(etDateWatcher);
  if (etMidnightTimeout) clearTimeout(etMidnightTimeout);

  etDateWatcher = setInterval(() => {
    refreshForecastForEtBoundary().catch((error) => console.warn('[forecast] ET watcher failed', error));
  }, 60_000);

  const msToMidnight = getMsUntilNextEtMidnight();
  etMidnightTimeout = setTimeout(() => {
    refreshForecastForEtBoundary().catch((error) => console.warn('[forecast] ET midnight refresh failed', error));
    startEtBoundaryWatch();
  }, msToMidnight + 1000);
}

async function updateLocation(place) {
  const requestId = ++locationRequestId;
  const normalizedPlace = normalizeStoredPlace(place);
  activeLocation = normalizedPlace;
  localStorage.setItem(ACTIVE_LOCATION_STORAGE_KEY, JSON.stringify(normalizedPlace));
  elements.currentPlace.textContent = normalizedPlace.name;
  if (elements.mobileCurrentPlace) elements.mobileCurrentPlace.textContent = normalizedPlace.name;
  saveRecentSearch(normalizedPlace);
  renderRecents();
  renderRadarPreview();

  setStatus('Loading forecast, current observation, and alerts…');
  latestSourceForecast = null;
  latestMeteogramForecast = null;
  forecastPanelState = { status: 'loading', sourceLabel: getForecastSource(selectedForecastSource).label, message: '' };
  renderForecastPanels();
  try {
    const [alertsResult, observationResult] = await Promise.allSettled([
      nwsAlertsByPoint(normalizedPlace.lat, normalizedPlace.lon),
      nwsCurrentObservationByPoint(normalizedPlace.lat, normalizedPlace.lon)
    ]);
    const alerts = alertsResult.status === 'fulfilled' ? alertsResult.value : [];
    const observation = observationResult.status === 'fulfilled' ? observationResult.value : null;

    if (requestId !== locationRequestId) return;

    renderAlerts(alerts);

    await loadSourceForecast(normalizedPlace, selectedForecastSource, { showLoading: true, requestId });
    if (requestId !== locationRequestId) return;

    latestMeteogramForecast = latestSourceForecast;
    renderCurrentFromSource(latestSourceForecast, observation);
    renderMobileCurrentRange(latestSourceForecast);
    renderMeteogram('meteogram', latestMeteogramForecast.hourly, Number(elements.meteogramRange.value));

    lastEtDateKey = getEtDateKey();
    lastEtHourKey = getEtHourKey();
    setStatus(`Updated ${normalizedPlace.name} · ${latestSourceForecast.sourceLabel}`);
  } catch (error) {
    setStatus(`Unable to load all weather data: ${friendlySourceError(error)}`, true);
  }
}

function closeMobileSearchPanel() {
  window.dispatchEvent(new Event('snezweather:close-mobile-search'));
  elements.searchResults?.replaceChildren();
  if (elements.searchInput) elements.searchInput.value = '';
  elements.searchInput?.blur();
}

function setupForecastSourceOptions() {
  if (!elements.forecastSource) return;
  const options = getForecastSourceOptions();
  const optionsMarkup = options.map((option) => `<option value="${option.id}">${option.label}</option>`).join('');
  const mobileOptionsMarkup = options.map((option) => {
    const shortLabel = {
      noaa: 'NWS',
      gfs: 'GFS',
      rrfs: 'RRFS',
      ecmwf: 'IFS',
      aifs: 'AIFS',
      aigfs: 'AIGFS',
      nbm: 'NBM'
    }[option.id] || option.label;
    return `<option value="${option.id}">${shortLabel}</option>`;
  }).join('');
  elements.forecastSource.innerHTML = optionsMarkup;
  if (elements.forecastSourceMobile) elements.forecastSourceMobile.innerHTML = mobileOptionsMarkup;

  if (!options.some((option) => option.id === selectedForecastSource)) selectedForecastSource = 'noaa';
  elements.forecastSource.value = selectedForecastSource;
  if (elements.forecastSourceMobile) elements.forecastSourceMobile.value = selectedForecastSource;
}

function setupForecastSectionTabs() {
  if (!elements.forecastSectionTabs) return;
  const tabs = [...elements.forecastSectionTabs.querySelectorAll('a[data-forecast-tab]')];
  const setActiveTab = (tabId) => {
    tabs.forEach((tab) => tab.classList.toggle('is-active', tab.dataset.forecastTab === tabId));
  };

  tabs.forEach((tab) => {
    tab.addEventListener('click', (event) => {
      const tabId = tab.dataset.forecastTab;
      if (tabId === 'radar') return;
      event.preventDefault();
      setActiveTab(tabId);
      elements.forecastWorkspace?.classList.toggle('is-detail-active', tabId === 'details');
      const targetId = tabId === 'details' ? 'observations' : tabId;
      document.getElementById(targetId)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  });
}

function setupHourlyScroll() {
  const container = elements.hourlyGrid;
  if (!container) return;

  let dragging = false;
  let startX = 0;
  let startScrollLeft = 0;

  container.addEventListener('wheel', (event) => {
    if (Math.abs(event.deltaY) <= Math.abs(event.deltaX) || container.scrollWidth <= container.clientWidth) return;
    event.preventDefault();
    container.scrollLeft += event.deltaY;
  }, { passive: false });

  container.addEventListener('pointerdown', (event) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    dragging = true;
    startX = event.clientX;
    startScrollLeft = container.scrollLeft;
    container.classList.add('is-dragging');
    container.setPointerCapture?.(event.pointerId);
  });

  container.addEventListener('pointermove', (event) => {
    if (!dragging) return;
    container.scrollLeft = startScrollLeft - (event.clientX - startX);
  });

  const stopDragging = (event) => {
    if (!dragging) return;
    dragging = false;
    container.classList.remove('is-dragging');
    if (event?.pointerId !== undefined && container.hasPointerCapture?.(event.pointerId)) {
      container.releasePointerCapture(event.pointerId);
    }
  };

  container.addEventListener('pointerup', stopDragging);
  container.addEventListener('pointercancel', stopDragging);
  container.addEventListener('pointerleave', (event) => {
    if (event.pointerType === 'mouse') stopDragging(event);
  });
}

function setupControls() {
  elements.meteogramRange.addEventListener('change', () => {
    if (!latestMeteogramForecast) return;
    renderMeteogram('meteogram', latestMeteogramForecast.hourly, Number(elements.meteogramRange.value));
  });

  elements.dayDetailClose?.addEventListener('click', closeDayDetail);
  elements.dayDetailModal?.addEventListener('click', (event) => {
    if (event.target === elements.dayDetailModal) closeDayDetail();
  });

  const sourceSelectors = [elements.forecastSource, elements.forecastSourceMobile].filter(Boolean);
  sourceSelectors.forEach((selector) => {
    selector.addEventListener('change', async (event) => {
      const previousSourceId = selectedForecastSource;
      const requestedSource = getForecastSource(event.target.value);
      try {
        await loadSourceForecast(activeLocation, event.target.value, { showLoading: true });
        setStatus(`Switched forecast source to ${getForecastSource(event.target.value).label}.`);
      } catch (error) {
        sourceSelectors.forEach((sourceSelector) => { sourceSelector.value = previousSourceId; });
        const previousSource = getForecastSource(previousSourceId);
        elements.forecastSourceStatus.textContent = `${requestedSource.label} unavailable. Showing ${previousSource.label}.`;
        elements.forecastSourceStatus.classList.add('error');
        setStatus(`Could not load ${requestedSource.label}; ${previousSource.label} remains selected.`, true);
        renderForecastPanels();
      }
    });
  });

  elements.myLocationBtn.addEventListener('click', () => {
    closeMobileSearchPanel();
    if (!navigator.geolocation) {
      setStatus('Geolocation is not supported in this browser.', true);
      return;
    }

    navigator.geolocation.getCurrentPosition(
      async (position) => {
        const lat = position.coords.latitude;
        const lon = position.coords.longitude;
        setStatus('Finding your town or municipality…');
        let place = null;
        try {
          place = await reverseGeocodePlace(lat, lon);
        } catch (error) {
          console.warn('[location] Reverse geocoding failed', error);
        }
        await updateLocation(place || { name: 'My Location', lat, lon });
      },
      (error) => setStatus(`Unable to access your location: ${error.message}`, true),
      { timeout: 10000 }
    );
  });
}

async function init() {
  setupForecastSourceOptions();
  setupForecastSectionTabs();
  setupHourlyScroll();
  setupControls();
  setupSearch({
    input: elements.searchInput,
    resultsList: elements.searchResults,
    onSelect: (place) => {
      closeMobileSearchPanel();
      return updateLocation(place);
    },
    onError: (error) => setStatus(`Search error: ${error.message}`, true)
  });

  renderRecents();
  await updateLocation(activeLocation);
  startEtBoundaryWatch();
}

init();
