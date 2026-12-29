import { CONFIG } from './config.js';
import { forecastForLocation, nwsAlertsByPoint } from './api.js';
import { WeatherMap } from './map.js?v=20261229-science-1';
import { renderMeteogram } from './chart.js';
import { loadRecentSearches, saveRecentSearch, setupSearch } from './search.js';
import { fetchRadarFrames, formatRadarFrameLabel } from './radar/frameFetcher.js?v=20261229-science-2';
import { CanvasRadarLayerManager } from './radar/canvasRadarLayerManager.js?v=20261229-science-1';
import { RadarController } from './radar/radarController.js';
import { getForecastSource, getForecastSourceOptions } from './forecast/providerRegistry.js?v=20261229-science-1';
import { buildForecastStory } from './forecast/storyEngine.js';
import { formatEtHourLabel, formatEtWeekday, formatWeekdayFromDateKey, getEtDateKey, getEtHourKey, getEtHourNumber, getMsUntilNextEtMidnight } from './time/easternTime.js';

const FORECAST_SOURCE_STORAGE_KEY = 'sne-forecast-source';
const ACTIVE_LOCATION_STORAGE_KEY = 'sne-active-location';
const BAS_WEATHER_ICON_BASE = 'https://cdn.jsdelivr.net/gh/basmilius/weather-icons/production/fill/all';

const elements = {
  status: document.getElementById('status'),
  currentPlace: document.getElementById('currentPlace'),
  topbarSource: document.getElementById('topbarSource'),
  searchInput: document.getElementById('locationSearch'),
  searchResults: document.getElementById('searchResults'),
  recentSearches: document.getElementById('recentSearches'),
  sidebarRecents: document.getElementById('sidebarRecents'),
  myLocationBtn: document.getElementById('myLocationBtn'),
  currentIconLarge: document.getElementById('currentIconLarge'),
  tempNow: document.getElementById('tempNow'),
  feelsNow: document.getElementById('feelsNow'),
  windNow: document.getElementById('windNow'),
  summaryNow: document.getElementById('summaryNow'),
  currentUpdated: document.getElementById('currentUpdated'),
  weatherStoryTitle: document.getElementById('weatherStoryTitle'),
  weatherStoryBody: document.getElementById('weatherStoryBody'),
  weatherStoryFacts: document.getElementById('weatherStoryFacts'),
  weatherStoryWindow: document.getElementById('weatherStoryWindow'),
  dailyGrid: document.getElementById('dailyGrid'),
  hourlyGrid: document.getElementById('hourlyGrid'),
  alertsList: document.getElementById('alertsList'),
  alertsToggle: document.getElementById('alertsToggle'),
  radarPlayBtn: document.getElementById('radarPlayBtn'),
  radarPrevBtn: document.getElementById('radarPrevBtn'),
  radarNextBtn: document.getElementById('radarNextBtn'),
  radarLatestBtn: document.getElementById('radarLatestBtn'),
  radarFrameRange: document.getElementById('radarFrameRange'),
  radarSpeed: document.getElementById('radarSpeed'),
  radarOpacity: document.getElementById('radarOpacity'),
  radarTimestamp: document.getElementById('radarTimestamp'),
  radarLoadState: document.getElementById('radarLoadState'),
  meteogramRange: document.getElementById('meteogramRange'),
  layerRadar: document.getElementById('layerRadar'),
  forecastSource: document.getElementById('forecastSource'),
  forecastSourceStatus: document.getElementById('forecastSourceStatus'),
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

const weatherMap = new WeatherMap('map');
function loadActiveLocation() {
  try {
    const saved = JSON.parse(localStorage.getItem(ACTIVE_LOCATION_STORAGE_KEY) || 'null');
    if (saved && typeof saved.name === 'string' && Number.isFinite(Number(saved.lat)) && Number.isFinite(Number(saved.lon))) {
      return { name: saved.name, lat: Number(saved.lat), lon: Number(saved.lon) };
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

let radarFrameSet = [];
let radarManager;
let radarCanvas;
let radarController;
let radarRefreshTimer = null;
let etDateWatcher = null;
let etMidnightTimeout = null;
let lastEtDateKey = getEtDateKey();
let lastEtHourKey = getEtHourKey();

function setStatus(message, isError = false) {
  elements.status.textContent = message;
  elements.status.classList.toggle('error', isError);
}

function updateRadarTimestamp(index) {
  const frame = radarFrameSet[index];
  if (!frame) return;
  elements.radarTimestamp.textContent = formatRadarFrameLabel(frame);
}

function setRadarLoadState({ loading, error }) {
  if (error) {
    elements.radarLoadState.textContent = error;
    elements.radarLoadState.classList.add('error');
    return;
  }
  elements.radarLoadState.classList.remove('error');
  elements.radarLoadState.textContent = loading ? 'Loading NOAA radar frames…' : `NOAA MRMS ready (${radarFrameSet.length} frames)`;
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

function weatherIconName({ label, weatherCode, isDay, timestamp } = {}) {
  const l = String(label || '').toLowerCase();
  const code = Number(weatherCode);
  const isNight = isDay === 0 || isDay === false || isNightFromEtTimestamp(timestamp);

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

function renderCurrent(data) {
  const current = data.current;
  const temperature = Number(current?.temperature_2m);
  const apparent = Number(current?.apparent_temperature);
  const wind = Number(current?.wind_speed_10m);
  elements.tempNow.textContent = Number.isFinite(temperature) ? `${Math.round(temperature)}°F` : '--';
  elements.feelsNow.textContent = Number.isFinite(apparent) ? `${Math.round(apparent)}°F` : '--';
  elements.windNow.textContent = Number.isFinite(wind) ? `${Math.round(wind)} mph` : '--';
  const summary = weatherLabel(current.weather_code);
  elements.summaryNow.textContent = summary;
  if (elements.currentUpdated) {
    const timestamp = current?.time ? new Date(current.time) : null;
    const stamp = timestamp && !Number.isNaN(timestamp.valueOf())
      ? timestamp.toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' })
      : 'latest available cycle';
    elements.currentUpdated.textContent = `Open-Meteo current conditions · ${stamp}`;
  }
  if (elements.currentIconLarge) {
    elements.currentIconLarge.innerHTML = weatherIconMarkup({
      label: summary,
      weatherCode: current.weather_code,
      isDay: current.is_day
    }, 'weather-icon-svg weather-icon-svg--large');
  }
}

function etFilterDaily(daily) {
  const todayKey = getEtDateKey();
  return daily.filter((day) => day.dateKey >= todayKey).slice(0, 5);
}

function etFilterHourly(hourly) {
  const nowHourKey = getEtHourKey();
  return hourly.filter((hour) => getEtHourKey(hour.timestamp) >= nowHourKey).slice(0, 18);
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
  if (elements.topbarSource) elements.topbarSource.textContent = model.sourceLabel.replace('National Weather Service (NOAA/NWS)', 'NWS');
}

function renderForecastStory() {
  if (!latestSourceForecast || latestSourceForecast.comingSoon) return;
  const story = buildForecastStory({
    daily: etFilterDaily(latestSourceForecast.daily || []),
    hourly: etFilterHourly(latestSourceForecast.hourly || []),
    alerts: latestAlerts
  });

  if (elements.weatherStoryTitle) elements.weatherStoryTitle.textContent = story.title;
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

function renderHourlyFromSource(model) {
  elements.hourlyGrid.innerHTML = '';
  if (model.comingSoon) {
    elements.hourlyGrid.innerHTML = `<p class="muted">${model.message}</p>`;
    return;
  }

  const visibleHourly = etFilterHourly(model.hourly || []);
  if (!visibleHourly.length) {
    elements.hourlyGrid.innerHTML = '<p class="muted">No hourly data available yet for the current ET hour window.</p>';
    return;
  }

  visibleHourly.forEach((hour) => {
    const rainChance = hour.precipChance === null || hour.precipChance === undefined ? '--' : `${Math.round(hour.precipChance)}%`;
    const windPart = hour.windSpeedMph ? `${Math.round(hour.windSpeedMph)} mph ${hour.windDirection || ''}`.trim() : null;

    const card = document.createElement('article');
    card.className = 'mini-card mini-card--hourly';
    card.innerHTML = `
      <div class="weather-icon">${weatherIconMarkup({ label: hour.shortText, weatherCode: hour.weatherCode, isDay: hour.isDay, timestamp: hour.timestamp })}</div>
      <div>
        <div class="mini-card__title">${formatEtHourLabel(hour.timestamp)} ET</div>
        <div class="mini-card__value">${hour.temp === null || hour.temp === undefined ? '--' : `${Math.round(hour.temp)}°F`}</div>
        <div class="mini-card__meta">${hour.shortText} · Rain ${rainChance}${windPart ? ` · Wind ${windPart}` : ''}</div>
      </div>
    `;
    elements.hourlyGrid.append(card);
  });

  const nowKey = getEtHourKey();
  const firstKey = visibleHourly[0] ? getEtHourKey(visibleHourly[0].timestamp) : null;
  if (firstKey && firstKey < nowKey) {
    console.warn('[forecast-check] Hourly forecast alignment issue', { nowKey, firstKey });
  }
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

  visibleDaily.forEach((day) => {
    const dayName = day.timestamp ? formatEtWeekday(day.timestamp) : formatWeekdayFromDateKey(day.dateKey);
    const highDisplay = day.high === null || day.high === undefined ? '--' : `${Math.round(day.high)}°`;
    const lowDisplay = day.low === null || day.low === undefined ? '--' : `${Math.round(day.low)}°`;
    const rainDisplay = day.precipChance === null || day.precipChance === undefined ? null : `${Math.round(day.precipChance)}% rain`;

    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'daily-card';
    button.dataset.dayIndex = String(visibleDailyForecast.indexOf(day));
    button.setAttribute('aria-label', `Open forecast detail for ${dayName}`);
    button.innerHTML = `
      <span class="daily-card__top"><span class="daily-card__day">${escapeHtml(dayName)}</span><span class="daily-card__icon">${weatherIconMarkup({ label: day.shortText, weatherCode: day.weatherCode, isDay: day.isDay, timestamp: day.timestamp })}</span></span>
      <span class="daily-card__summary">${escapeHtml(day.shortText || 'Forecast')}</span>
      <span class="daily-card__temps"><strong>${escapeHtml(highDisplay)}</strong><span>${escapeHtml(lowDisplay)}</span></span>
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
          ${alert.geometry ? '<button class="btn btn-ghost alert-zoom-btn" type="button">Zoom To Alert Area</button>' : ''}
        </div>
      </details>
    `;

    const zoomBtn = li.querySelector('.alert-zoom-btn');
    if (zoomBtn) {
      zoomBtn.addEventListener('click', (event) => {
        event.preventDefault();
        event.stopPropagation();
        weatherMap.zoomToAlert(alert);
      });
    }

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
  if (showLoading) {
    elements.forecastSourceStatus.textContent = `Loading ${source.label}...`;
  }

  const model = await source.load(place);
  if (requestId !== null && requestId !== locationRequestId) return false;
  latestSourceForecast = model;
  selectedForecastSource = source.id;
  localStorage.setItem(FORECAST_SOURCE_STORAGE_KEY, source.id);
  if (elements.forecastSource) elements.forecastSource.value = source.id;
  renderForecastPanels();
  return true;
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
  activeLocation = place;
  localStorage.setItem(ACTIVE_LOCATION_STORAGE_KEY, JSON.stringify(place));
  elements.currentPlace.textContent = place.name;
  weatherMap.setCenter(place.lat, place.lon);
  saveRecentSearch(place);
  renderRecents();

  setStatus('Loading forecast, radar, and alerts…');
  try {
    const [meteogramForecast, alerts] = await Promise.all([forecastForLocation(place.lat, place.lon), nwsAlertsByPoint(place.lat, place.lon)]);
    latestMeteogramForecast = meteogramForecast;

    if (requestId !== locationRequestId) return;

    renderCurrent(meteogramForecast);
    renderMeteogram('meteogram', meteogramForecast.hourly, Number(elements.meteogramRange.value));
    renderAlerts(alerts);
    weatherMap.updateAlerts(alerts.filter((a) => a.geometry));

    await loadSourceForecast(place, selectedForecastSource, { showLoading: true, requestId });
    if (requestId !== locationRequestId) return;

    lastEtDateKey = getEtDateKey();
    lastEtHourKey = getEtHourKey();
    setStatus(`Updated ${place.name}`);
  } catch (error) {
    setStatus(`Unable to load all weather data: ${error.message}`, true);
  }
}

async function initRadar() {
  if (!weatherMap.map) {
    setRadarLoadState({ loading: false, error: 'Interactive map library could not be loaded.' });
    return;
  }

  try {
    if (!radarCanvas) {
      radarCanvas = document.createElement('canvas');
      radarCanvas.className = 'radar-canvas-layer';
      radarCanvas.setAttribute('aria-hidden', 'true');
      weatherMap.map.getContainer().append(radarCanvas);
    }
    radarFrameSet = await fetchRadarFrames({ force: true, bounds: radarPreviewBounds() });
    elements.radarFrameRange.max = String(radarFrameSet.length - 1);
    elements.radarFrameRange.value = String(radarFrameSet.length - 1);
    updateRadarTimestamp(radarFrameSet.length - 1);

    radarManager = new CanvasRadarLayerManager(weatherMap.map, radarCanvas, {
      opacity: Number(elements.radarOpacity.value),
      maxCachedFrames: CONFIG.map.radarCacheSize,
      prefetchAhead: CONFIG.map.radarPrefetchAhead,
      onStateChange: setRadarLoadState
    });

    radarManager.setFrames(radarFrameSet);
    await radarManager.setFrame(radarFrameSet.length - 1, { animate: false });

    radarController = new RadarController({
      getFrameCount: () => radarFrameSet.length,
      onFrame: async (idx, options) => radarManager.setFrame(idx, options),
      onTick: (idx) => {
        elements.radarFrameRange.value = String(idx);
        updateRadarTimestamp(idx);
      },
      onState: ({ playing }) => {
        if (typeof playing === 'boolean') elements.radarPlayBtn.textContent = playing ? 'Pause' : 'Play';
      }
    });

    radarController.baseFps = CONFIG.map.radarFps;
    radarController.setSpeed(Number(elements.radarSpeed.value));
    setRadarLoadState({ loading: false, error: null });
    radarManager.prefetchFrom(radarFrameSet.length - 1, CONFIG.map.radarPrefetchAhead);

    if (!radarRefreshTimer) {
      radarRefreshTimer = setInterval(() => {
        refreshRadarFrames({ jumpLatest: false }).catch((error) => {
          console.warn('[radar] Periodic refresh failed', error);
        });
      }, 1000 * 60 * 3);
    }
  } catch (error) {
    setRadarLoadState({ loading: false, error: error.message });
    setStatus(`Radar unavailable: ${error.message}`, true);
  }
}

function radarPreviewBounds() {
  const bounds = weatherMap.map?.getBounds();
  if (!bounds) return CONFIG.map.radarBounds;
  return [[bounds.getSouth(), bounds.getWest()], [bounds.getNorth(), bounds.getEast()]];
}

async function refreshRadarFrames({ jumpLatest = false } = {}) {
  if (!radarManager) return;

  const previousIndex = Number(elements.radarFrameRange.value || 0);
  const previousTime = radarFrameSet[previousIndex]?.time;
  const frames = await fetchRadarFrames({ force: true, bounds: radarPreviewBounds() });
  if (!frames.length) return;

  radarFrameSet = frames;
  elements.radarFrameRange.max = String(frames.length - 1);

  let targetIndex = frames.length - 1;
  if (!jumpLatest && previousTime) {
    const matched = frames.findIndex((frame) => frame.time === previousTime);
    if (matched >= 0) targetIndex = matched;
  }

  radarManager.setFrames(frames);
  await radarManager.setFrame(targetIndex, { animate: false });

  if (radarController) radarController.currentIndex = targetIndex;
  elements.radarFrameRange.value = String(targetIndex);
  updateRadarTimestamp(targetIndex);
  setRadarLoadState({ loading: false, error: null });
}

function setupForecastSourceOptions() {
  if (!elements.forecastSource) return;
  const options = getForecastSourceOptions();
  elements.forecastSource.innerHTML = options.map((option) => `<option value="${option.id}">${option.label}</option>`).join('');

  if (!options.some((option) => option.id === selectedForecastSource)) selectedForecastSource = 'noaa';
  elements.forecastSource.value = selectedForecastSource;
}

function setupControls() {
  elements.radarPlayBtn.addEventListener('click', async () => {
    if (!radarController) return;
    if (!radarController.playing) radarManager.prefetchAll();
    radarController.toggle();
  });

  elements.radarPrevBtn.addEventListener('click', async () => {
    if (!radarController) return;
    radarController.pause();
    await radarController.step(-1);
  });

  elements.radarNextBtn.addEventListener('click', async () => {
    if (!radarController) return;
    radarController.pause();
    await radarController.step(1);
  });

  elements.radarLatestBtn.addEventListener('click', async () => {
    if (!radarController) return;
    radarController.pause();
    await refreshRadarFrames({ jumpLatest: true });
  });

  elements.radarFrameRange.addEventListener('input', async (event) => {
    if (!radarController) return;
    radarController.pause();
    await radarController.setIndex(Number(event.target.value), false);
  });

  elements.radarSpeed.addEventListener('change', (event) => {
    if (!radarController) return;
    radarController.setSpeed(Number(event.target.value));
  });

  elements.radarOpacity.addEventListener('input', (event) => radarManager?.setOpacity(Number(event.target.value)));
  elements.layerRadar.addEventListener('change', (event) => radarManager?.setVisible(event.target.checked));
  elements.alertsToggle.addEventListener('change', (event) => weatherMap.toggleAlerts(event.target.checked));

  elements.meteogramRange.addEventListener('change', () => {
    if (!latestMeteogramForecast) return;
    renderMeteogram('meteogram', latestMeteogramForecast.hourly, Number(elements.meteogramRange.value));
  });

  elements.dayDetailClose?.addEventListener('click', closeDayDetail);
  elements.dayDetailModal?.addEventListener('click', (event) => {
    if (event.target === elements.dayDetailModal) closeDayDetail();
  });

  if (elements.forecastSource) {
    elements.forecastSource.addEventListener('change', async (event) => {
      try {
        await loadSourceForecast(activeLocation, event.target.value, { showLoading: true });
        setStatus(`Switched forecast source to ${getForecastSource(event.target.value).label}.`);
      } catch (error) {
        elements.forecastSourceStatus.textContent = `Failed to load source: ${error.message}`;
        elements.forecastSourceStatus.classList.add('error');
      }
    });
  }

  elements.myLocationBtn.addEventListener('click', () => {
    if (!navigator.geolocation) {
      setStatus('Geolocation is not supported in this browser.', true);
      return;
    }

    navigator.geolocation.getCurrentPosition(
      (position) => updateLocation({ name: 'My Location', lat: position.coords.latitude, lon: position.coords.longitude }),
      (error) => setStatus(`Unable to access your location: ${error.message}`, true),
      { timeout: 10000 }
    );
  });
}

async function init() {
  setupForecastSourceOptions();
  setupControls();
  setupSearch({
    input: elements.searchInput,
    resultsList: elements.searchResults,
    onSelect: updateLocation,
    onError: (error) => setStatus(`Search error: ${error.message}`, true)
  });

  renderRecents();
  await initRadar();
  await updateLocation(activeLocation);
  startEtBoundaryWatch();
}

init();
