import { CONFIG } from './config.js';
import { loadRecentSearches, saveRecentSearch, setupSearch } from './search.js';
import { getForecastSource } from './forecast/providerRegistry.js';
import { getEtDateKey, formatWeekdayFromDateKey } from './time/easternTime.js';

const ACTIVE_LOCATION_STORAGE_KEY = 'sne-active-location';

const MODEL_METADATA = {
  noaa: {
    title: 'NOAA / NWS',
    kind: 'Official point forecast',
    coverage: 'United States point forecast',
    cadence: 'NWS forecast periods',
    note: 'Official public forecast guidance from the National Weather Service. This is not treated as a raw numerical model line.'
  },
  gfs: {
    title: 'GFS / RRFS',
    kind: 'Provider-normalized numerical guidance',
    coverage: 'Open-Meteo North America endpoint',
    cadence: 'Hourly values returned by provider',
    note: 'Open-Meteo exposes a North America endpoint built around global GFS and higher-resolution regional guidance where available. This interface normalizes returned values into a common format.'
  },
  ecmwf: {
    title: 'ECMWF IFS',
    kind: 'Provider-normalized numerical guidance',
    coverage: 'Open-Meteo ECMWF endpoint',
    cadence: 'Hourly values returned by provider',
    note: 'ECMWF deterministic guidance is fetched from Open-Meteo and normalized into the same daily structure. The display does not imply that every field has native hourly resolution.'
  }
};

const elements = {
  status: document.getElementById('modelStatus'),
  locationName: document.getElementById('modelLocationName'),
  sidebarLocation: document.getElementById('modelSidebarLocation'),
  searchInput: document.getElementById('modelLocationSearch'),
  searchResults: document.getElementById('modelSearchResults'),
  loadButton: document.getElementById('loadModelsBtn'),
  metadata: document.getElementById('modelMetadata'),
  chart: document.getElementById('modelComparisonChart'),
  table: document.getElementById('modelComparisonTable'),
  errors: document.getElementById('modelErrors')
};

let activeLocation = loadActiveLocation();
let chart = null;
let loadToken = 0;

function loadActiveLocation() {
  try {
    const saved = JSON.parse(localStorage.getItem(ACTIVE_LOCATION_STORAGE_KEY) || 'null');
    if (saved && typeof saved.name === 'string' && Number.isFinite(Number(saved.lat)) && Number.isFinite(Number(saved.lon))) {
      return { name: saved.name, lat: Number(saved.lat), lon: Number(saved.lon) };
    }
  } catch {
    // Fall back to the configured default if a browser preference is malformed.
  }
  return { ...CONFIG.defaultLocation };
}

function escapeHtml(value = '') {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function setStatus(message, isError = false) {
  elements.status.textContent = message;
  elements.status.classList.toggle('error', isError);
}

function setLocation(place) {
  activeLocation = { name: place.name, lat: Number(place.lat), lon: Number(place.lon) };
  localStorage.setItem(ACTIVE_LOCATION_STORAGE_KEY, JSON.stringify(activeLocation));
  saveRecentSearch(activeLocation);
  elements.locationName.textContent = activeLocation.name;
  elements.sidebarLocation.textContent = activeLocation.name.split(',').slice(0, 2).join(',');
}

function selectedModelIds() {
  return [...document.querySelectorAll('.model-check input:checked')].map((input) => input.value);
}

function renderMetadata(ids) {
  elements.metadata.innerHTML = ids.map((id) => {
    const item = MODEL_METADATA[id];
    return `<article class="model-meta-card"><div class="model-meta-card__swatch model-meta-card__swatch--${escapeHtml(id)}"></div><h2>${escapeHtml(item.title)}</h2><p class="model-meta-kind">${escapeHtml(item.kind)}</p><dl><div><dt>Coverage</dt><dd>${escapeHtml(item.coverage)}</dd></div><div><dt>Cadence</dt><dd>${escapeHtml(item.cadence)}</dd></div></dl><p>${escapeHtml(item.note)}</p></article>`;
  }).join('');
}

function dailyFor(model) {
  const today = getEtDateKey();
  return (model?.daily || []).filter((day) => day.dateKey >= today).slice(0, 5);
}

function renderChart(results) {
  if (!elements.chart || typeof Chart === 'undefined') return;
  chart?.destroy();

  const allDays = [...new Set(results.flatMap(({ model }) => dailyFor(model).map((day) => day.dateKey)))].sort().slice(0, 5);
  const colors = { noaa: '#a5b9cf', gfs: '#4da8e8', ecmwf: '#a884e6' };
  const datasets = [];
  results.forEach(({ id, model }) => {
    const days = new Map(dailyFor(model).map((day) => [day.dateKey, day]));
    datasets.push({ label: `${MODEL_METADATA[id].title} high`, data: allDays.map((dateKey) => days.get(dateKey)?.high ?? null), borderColor: colors[id], backgroundColor: colors[id], tension: 0.25, spanGaps: true, yAxisID: 'temperature' });
    datasets.push({ label: `${MODEL_METADATA[id].title} low`, data: allDays.map((dateKey) => days.get(dateKey)?.low ?? null), borderColor: colors[id], backgroundColor: colors[id], borderDash: [6, 5], tension: 0.25, spanGaps: true, yAxisID: 'temperature' });
  });

  chart = new Chart(elements.chart, {
    type: 'line',
    data: { labels: allDays.map(formatWeekdayFromDateKey), datasets },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      interaction: { mode: 'index', intersect: false },
      plugins: { legend: { labels: { color: '#c9e2ef', boxWidth: 12 } } },
      scales: {
        x: { ticks: { color: '#8fb4c8' }, grid: { color: 'rgba(143,180,200,0.12)' } },
        temperature: { ticks: { color: '#c9e2ef', callback: (value) => `${value}°` }, grid: { color: 'rgba(143,180,200,0.16)' } }
      }
    }
  });
}

function renderTable(results) {
  const allDays = [...new Set(results.flatMap(({ model }) => dailyFor(model).map((day) => day.dateKey)))].sort().slice(0, 5);
  const rows = allDays.map((dateKey) => {
    const values = results.map(({ id, model }) => {
      const day = dailyFor(model).find((item) => item.dateKey === dateKey);
      return { id, day };
    });
    const highs = values.map(({ day }) => Number(day?.high)).filter(Number.isFinite);
    const spread = highs.length > 1 ? `${Math.round(Math.max(...highs) - Math.min(...highs))}°F` : '—';
    return `<tr><th scope="row">${escapeHtml(formatWeekdayFromDateKey(dateKey))}</th>${values.map(({ id, day }) => `<td><strong>${day?.high ?? '—'}°</strong><span>${day?.low ?? '—'}° low</span></td>`).join('')}<td class="spread-cell">${escapeHtml(spread)}</td></tr>`;
  }).join('');
  const headings = results.map(({ id }) => `<th scope="col">${escapeHtml(MODEL_METADATA[id].title)}</th>`).join('');
  elements.table.innerHTML = `<table><caption>Daily deterministic high and low comparison</caption><thead><tr><th scope="col">Day</th>${headings}<th scope="col">High spread</th></tr></thead><tbody>${rows || '<tr><td colspan="4">No comparable daily values were returned.</td></tr>'}</tbody></table><p class="muted table-note">High spread is the difference between the highest and lowest returned high temperature for that day. It is not a probability.</p>`;
}

async function loadModels() {
  const ids = selectedModelIds();
  if (!ids.length) {
    setStatus('Select at least one forecast source.', true);
    return;
  }

  const token = ++loadToken;
  renderMetadata(ids);
  setStatus(`Loading ${ids.length} source${ids.length === 1 ? '' : 's'} for ${activeLocation.name}…`);
  elements.loadButton.disabled = true;
  elements.errors.hidden = true;
  elements.errors.innerHTML = '';

  const settled = await Promise.allSettled(ids.map(async (id) => ({ id, model: await getForecastSource(id).load(activeLocation) })));
  if (token !== loadToken) return;

  const successes = settled.filter((result) => result.status === 'fulfilled').map((result) => result.value);
  const failures = settled.map((result, index) => ({ result, id: ids[index] })).filter(({ result }) => result.status === 'rejected');
  if (successes.length) {
    renderChart(successes);
    renderTable(successes);
  } else {
    elements.table.innerHTML = '<p class="muted">No source returned forecast data.</p>';
  }
  if (failures.length) {
    elements.errors.hidden = false;
    elements.errors.innerHTML = `<p class="eyebrow">Source availability</p><h2>Some selected sources could not be loaded.</h2><ul>${failures.map(({ id, result }) => `<li>${escapeHtml(MODEL_METADATA[id]?.title || id)}: ${escapeHtml(result.reason?.message || 'Unknown request error')}</li>`).join('')}</ul>`;
  }
  elements.loadButton.disabled = false;
  setStatus(successes.length ? `Compared ${successes.length} source${successes.length === 1 ? '' : 's'} for ${activeLocation.name}.` : 'No forecast sources returned data.', !successes.length);
}

setupSearch({
  input: elements.searchInput,
  resultsList: elements.searchResults,
  onSelect: (place) => { setLocation(place); loadModels(); },
  onError: (error) => setStatus(`Location search error: ${error.message}`, true)
});

setLocation(activeLocation);
renderMetadata(selectedModelIds());
elements.loadButton.addEventListener('click', loadModels);
loadModels();
