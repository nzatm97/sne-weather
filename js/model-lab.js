import { CONFIG } from './config.js';
import { loadRecentSearches, normalizeStoredPlace, saveRecentSearch, setupSearch } from './search.js?v=20261229-location-cleanup-2';
import { getForecastSource } from './forecast/providerRegistry.js?v=20261229-science-1';
import { getModelCatalogEntry, MODEL_CATALOG, SUPPORTED_MODEL_CATALOG } from './forecast/modelCatalog.js?v=20261229-science-3';
import { createModelViewer, getModelMapOptions, getModelProductOptions, getModelRunOptions } from './model-map.js?v=20261231-model-pipeline-1';
import { formatValidTime, loadModelRunManifest } from './model-run.js?v=20261231-model-pipeline-1';
import { formatEtHourLabel, getEtDateKey, getEtHourKey, formatWeekdayFromDateKey } from './time/easternTime.js';

const ACTIVE_LOCATION_STORAGE_KEY = 'sne-active-location';
const VARIABLES = {
  temperature: { label: 'Temperature', unit: '°F', accessor: (item) => item.temp, decimals: 0 },
  apparentTemp: { label: 'Feels like', unit: '°F', accessor: (item) => item.apparentTemp, decimals: 0 },
  dewPoint: { label: 'Dew point', unit: '°F', accessor: (item) => item.dewPoint, decimals: 0 },
  humidity: { label: 'Relative humidity', unit: '%', accessor: (item) => item.humidity, decimals: 0 },
  windSpeedMph: { label: 'Wind speed', unit: 'mph', accessor: (item) => item.windSpeedMph, decimals: 0 },
  windGustMph: { label: 'Wind gusts', unit: 'mph', accessor: (item) => item.windGustMph, decimals: 0 },
  pressureMsl: { label: 'Mean sea-level pressure', unit: 'hPa', accessor: (item) => item.pressureMsl, decimals: 0 },
  precipAmountIn: { label: 'Hourly precipitation', unit: 'in', accessor: (item) => item.precipAmountIn, decimals: 2 },
  snowAmountIn: { label: 'Snowfall', unit: 'in', accessor: (item) => item.snowAmountIn, decimals: 2 }
};

const COLORS = { noaa: '#f2f5f7', gfs: '#5398c6', rrfs: '#64988a', ecmwf: '#a98cdb', aifs: '#e3b878', aigfs: '#47b8c8', nbm: '#e58e62' };
const elements = {
  status: document.getElementById('modelStatus'),
  backendStatus: document.getElementById('modelBackendStatus'),
  locationName: document.getElementById('modelLocationName'),
  sidebarLocation: document.getElementById('modelSidebarLocation'),
  searchInput: document.getElementById('modelLocationSearch'),
  searchResults: document.getElementById('modelSearchResults'),
  loadButton: document.getElementById('loadModelsBtn'),
  modelVariable: document.getElementById('modelVariable'),
  chartTitle: document.getElementById('modelChartTitle'),
  chartUnits: document.getElementById('modelChartUnits'),
  metadata: document.getElementById('modelMetadata'),
  catalog: document.getElementById('modelCatalogGrid'),
  chart: document.getElementById('modelComparisonChart'),
  table: document.getElementById('modelComparisonTable'),
  errors: document.getElementById('modelErrors'),
  spatialPanel: document.getElementById('spatialViewPanel'),
  comparePanel: document.getElementById('comparePanel'),
  map: document.getElementById('modelMap'),
  spatialModel: document.getElementById('spatialModel'),
  spatialRun: document.getElementById('spatialRun'),
  spatialProduct: document.getElementById('spatialProduct'),
  spatialTitle: document.getElementById('spatialViewerTitle'),
  spatialSourceNote: document.getElementById('spatialSourceNote'),
  spatialLegendUnit: document.getElementById('spatialLegendUnit'),
  spatialLegendLabels: document.getElementById('spatialLegendLabels'),
  spatialRunLabel: document.getElementById('spatialRunLabel'),
  spatialValidTime: document.getElementById('spatialValidTime'),
  spatialCoverage: document.getElementById('spatialCoverage'),
  spatialResolution: document.getElementById('spatialResolution'),
  spatialRunNote: document.getElementById('spatialRunNote'),
  spatialStatus: document.getElementById('spatialMapStatus'),
  spatialTime: document.getElementById('spatialTime'),
  spatialTimelineValue: document.getElementById('spatialTimelineValue'),
  spatialTimelineScale: document.getElementById('spatialTimelineScale'),
  spatialHour: document.getElementById('spatialHour'),
  spatialRegion: document.getElementById('spatialRegion'),
  spatialOpacity: document.getElementById('spatialOpacity'),
  spatialProbeTitle: document.getElementById('spatialProbeTitle'),
  spatialProbeValue: document.getElementById('spatialProbeValue'),
  spatialProbeMeta: document.getElementById('spatialProbeMeta'),
  spatialContourNote: document.getElementById('spatialContourNote'),
  spatialMapProbe: document.getElementById('spatialMapProbe'),
  spatialMapProbeTitle: document.getElementById('spatialMapProbeTitle'),
  spatialMapProbeValue: document.getElementById('spatialMapProbeValue'),
  spatialMapProbeMeta: document.getElementById('spatialMapProbeMeta'),
  spatialMapProbeCoordinates: document.getElementById('spatialMapProbeCoordinates'),
  spatialMapProbeUse: document.getElementById('spatialMapProbeUse'),
  spatialMapProbeCopy: document.getElementById('spatialMapProbeCopy'),
  spatialMapProbeDownload: document.getElementById('spatialMapProbeDownload'),
  spatialPointerToggle: document.getElementById('spatialPointerToggle'),
  spatialPlay: document.getElementById('spatialPlay'),
  spatialStop: document.getElementById('spatialStop'),
  spatialPrev: document.getElementById('spatialPrev'),
  spatialNext: document.getElementById('spatialNext'),
  modelFullscreen: document.getElementById('modelFullscreen'),
  modelPseudoExit: document.getElementById('modelPseudoExit')
};

let activeLocation = loadActiveLocation();
let chart = null;
let loadToken = 0;
let viewer = null;
let stopSpatialPlayback = null;

function loadActiveLocation() {
  try {
    const saved = JSON.parse(localStorage.getItem(ACTIVE_LOCATION_STORAGE_KEY) || 'null');
    if (saved && typeof saved.name === 'string' && Number.isFinite(Number(saved.lat)) && Number.isFinite(Number(saved.lon))) {
      return normalizeStoredPlace({ name: saved.name, stateCode: saved.stateCode, lat: Number(saved.lat), lon: Number(saved.lon) });
    }
  } catch {
    // Use the safe configured location when storage is malformed.
  }
  return { ...CONFIG.defaultLocation };
}

function escapeHtml(value = '') {
  return String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;');
}

function setStatus(message, isError = false) {
  elements.status.textContent = message;
  elements.status.classList.toggle('error', isError);
}

function setLocation(place) {
  activeLocation = normalizeStoredPlace({ name: place.name, stateCode: place.stateCode, lat: Number(place.lat), lon: Number(place.lon) });
  localStorage.setItem(ACTIVE_LOCATION_STORAGE_KEY, JSON.stringify(activeLocation));
  saveRecentSearch(activeLocation);
  elements.locationName.textContent = activeLocation.name;
  elements.sidebarLocation.textContent = activeLocation.name;
  viewer?.setLocation(activeLocation);
}

function selectedModelIds() {
  return [...document.querySelectorAll('#modelChecks input:checked')].map((input) => input.value);
}

function renderCatalog() {
  elements.catalog.innerHTML = MODEL_CATALOG.map((model) => `<article class="catalog-item catalog-item--${model.status}"><div class="catalog-item__top"><span class="model-swatch model-swatch--${escapeHtml(model.id)}"></span><span class="catalog-status">${model.status === 'supported' ? 'Available' : 'Planned'}</span></div><h3>${escapeHtml(model.label)}</h3><p>${escapeHtml(model.kind)}</p><small>${escapeHtml(model.provider)} · ${escapeHtml(model.coverage)}</small></article>`).join('');
}

function renderSpatialModelOptions() {
  elements.spatialModel.innerHTML = getModelMapOptions().map(({ id, label }) => `<option value="${escapeHtml(id)}">${escapeHtml(label)}</option>`).join('');
}

function renderSpatialRunOptions(modelId = elements.spatialModel.value, manifest = null) {
  const options = getModelRunOptions(modelId, manifest);
  elements.spatialRun.innerHTML = options.map((run) => `<option value="${escapeHtml(run.id)}">${escapeHtml(run.label)}</option>`).join('');
  const preferred = options.find((run) => run.sourceMode === 'artifact') || options[0];
  if (preferred) elements.spatialRun.value = preferred.id;
}

function renderSpatialProductOptions(modelId = elements.spatialModel.value, runId = elements.spatialRun.value, manifest = null) {
  const options = getModelProductOptions(modelId, runId, manifest);
  const current = elements.spatialProduct.value;
  elements.spatialProduct.innerHTML = options.map((product) => (
    `<option value="${escapeHtml(product.id)}">${escapeHtml(product.label)}</option>`
  )).join('');
  const preferred = options.find((product) => product.id === current) || options[0];
  if (preferred) elements.spatialProduct.value = preferred.id;
  return preferred?.id || '';
}

function updateTimelineValue(value = elements.spatialHour.value) {
  elements.spatialTimelineValue.textContent = `+${Number(value)} hours`;
}

function stopSpatialAnimation() {
  stopSpatialPlayback?.();
  stopSpatialPlayback = null;
  elements.spatialPlay.textContent = 'Play';
}

function setSpatialHour(value, { stop = true } = {}) {
  if (stop) stopSpatialAnimation();
  const min = Number(elements.spatialHour.min || 0);
  const max = Number(elements.spatialHour.max || 72);
  const step = Number(elements.spatialHour.step || 3);
  const next = Math.min(max, Math.max(min, Number(value)));
  const aligned = min + (Math.round((next - min) / step) * step);
  elements.spatialHour.value = String(Math.min(max, Math.max(min, aligned)));
  updateTimelineValue(elements.spatialHour.value);
  viewer?.setHour(elements.spatialHour.value);
}

function stepSpatialFrame(delta) {
  const step = Number(elements.spatialHour.step || 3);
  setSpatialHour(Number(elements.spatialHour.value) + (step * delta));
}

function nativeModelFullscreenElement() {
  return document.fullscreenElement || document.webkitFullscreenElement || null;
}

function updateModelFullscreenControls() {
  const active = Boolean(nativeModelFullscreenElement()) || elements.spatialPanel.classList.contains('is-pseudo-fullscreen');
  elements.modelFullscreen.textContent = active ? 'Exit full screen' : 'Full screen';
  elements.modelPseudoExit.hidden = !elements.spatialPanel.classList.contains('is-pseudo-fullscreen');
}

async function exitModelFullscreen() {
  if (nativeModelFullscreenElement()) {
    if (document.exitFullscreen) await document.exitFullscreen();
    else if (document.webkitExitFullscreen) document.webkitExitFullscreen();
    return;
  }
  elements.spatialPanel.classList.remove('is-pseudo-fullscreen');
  document.documentElement.classList.remove('snez-pseudo-fullscreen');
  document.body.classList.remove('snez-pseudo-fullscreen');
  updateModelFullscreenControls();
  window.setTimeout(() => viewer?.resize(), 80);
}

async function enterModelFullscreen() {
  if (nativeModelFullscreenElement() || elements.spatialPanel.classList.contains('is-pseudo-fullscreen')) return exitModelFullscreen();
  try {
    if (elements.spatialPanel.requestFullscreen) {
      await elements.spatialPanel.requestFullscreen();
    } else if (elements.spatialPanel.webkitRequestFullscreen) {
      elements.spatialPanel.webkitRequestFullscreen();
    } else {
      throw new Error('Native fullscreen is unavailable.');
    }
    await new Promise((resolve) => window.setTimeout(resolve, 60));
    if (!nativeModelFullscreenElement()) throw new Error('Native fullscreen did not activate.');
    updateModelFullscreenControls();
    window.setTimeout(() => viewer?.resize(), 80);
  } catch {
    elements.spatialPanel.classList.add('is-pseudo-fullscreen');
    document.documentElement.classList.add('snez-pseudo-fullscreen');
    document.body.classList.add('snez-pseudo-fullscreen');
    updateModelFullscreenControls();
    window.setTimeout(() => viewer?.resize(), 80);
  }
}

function renderMetadata(ids) {
  elements.metadata.innerHTML = ids.map((id) => {
    const item = getModelCatalogEntry(id);
    if (!item) return '';
    return `<details class="model-meta-card" open><summary><span class="model-swatch model-swatch--${escapeHtml(id)}"></span><span><strong>${escapeHtml(item.label)}</strong><small>${escapeHtml(item.kind)}</small></span></summary><dl><div><dt>Provider</dt><dd>${escapeHtml(item.provider)}</dd></div><div><dt>Coverage</dt><dd>${escapeHtml(item.coverage)}</dd></div><div><dt>Resolution</dt><dd>${escapeHtml(item.resolution)}</dd></div><div><dt>Cadence</dt><dd>${escapeHtml(item.cadence)}</dd></div><div><dt>Horizon</dt><dd>${escapeHtml(item.horizon)}</dd></div></dl><p>${escapeHtml(item.note)}</p></details>`;
  }).join('');
}

function currentVariable() {
  return VARIABLES[elements.modelVariable.value] || VARIABLES.temperature;
}

function valueLabel(value, variable = currentVariable()) {
  if (!Number.isFinite(Number(value))) return '—';
  const rounded = variable.decimals ? Number(value).toFixed(variable.decimals) : Math.round(Number(value));
  return `${rounded} ${variable.unit}`;
}

function dailyFor(model) {
  const today = getEtDateKey();
  return (model?.daily || []).filter((day) => day.dateKey >= today).slice(0, 5);
}

function hourlyFor(model) {
  const now = getEtHourKey();
  return (model?.hourly || []).filter((hour) => getEtHourKey(hour.timestamp) >= now).slice(0, 120);
}

function formatHourKey(key) {
  const hour = Number(key.slice(11, 13));
  if (!Number.isFinite(hour)) return key;
  const suffix = hour >= 12 ? 'PM' : 'AM';
  const normalized = hour % 12 || 12;
  return `${normalized} ${suffix}`;
}

function renderChart(results) {
  if (!elements.chart || typeof Chart === 'undefined') return;
  chart?.destroy();
  const variable = currentVariable();
  const keys = [...new Set(results.flatMap(({ model }) => hourlyFor(model).map((hour) => getEtHourKey(hour.timestamp))))].sort().slice(0, 72);
  const datasets = results.map(({ id, model }) => {
    const values = new Map(hourlyFor(model).map((hour) => [getEtHourKey(hour.timestamp), variable.accessor(hour)]));
    return { label: getModelCatalogEntry(id)?.label || id, data: keys.map((key) => values.get(key) ?? null), borderColor: COLORS[id] || '#8dc5e8', backgroundColor: COLORS[id] || '#8dc5e8', borderWidth: 2, pointRadius: 0, tension: .22, spanGaps: false };
  });
  chart = new Chart(elements.chart, {
    type: 'line',
    data: { labels: keys.map(formatHourKey), datasets },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      interaction: { mode: 'index', intersect: false },
      plugins: { legend: { labels: { color: '#d9e7f0', boxWidth: 12, usePointStyle: true } } },
      scales: {
        x: { ticks: { color: '#91afc0', maxTicksLimit: 10 }, grid: { color: 'rgba(145,175,192,.12)' } },
        y: { ticks: { color: '#d9e7f0', callback: (value) => `${value} ${variable.unit}` }, grid: { color: 'rgba(145,175,192,.15)' } }
      }
    }
  });
}

function renderTable(results) {
  const variable = currentVariable();
  const rows = [...new Set(results.flatMap(({ model }) => dailyFor(model).map((day) => day.dateKey)))].sort().slice(0, 5).map((dateKey) => {
    const cells = results.map(({ id, model }) => {
      const values = hourlyFor(model).filter((hour) => getEtDateKey(hour.timestamp) === dateKey).map(variable.accessor).filter((value) => Number.isFinite(Number(value)));
      const average = values.length ? values.reduce((sum, value) => sum + Number(value), 0) / values.length : null;
      const min = values.length ? Math.min(...values) : null;
      const max = values.length ? Math.max(...values) : null;
      return `<td><strong>${escapeHtml(valueLabel(average))}</strong><span>${min === null ? 'Unavailable' : `${escapeHtml(valueLabel(min))} – ${escapeHtml(valueLabel(max))}`}</span></td>`;
    }).join('');
    return `<tr><th scope="row">${escapeHtml(formatWeekdayFromDateKey(dateKey))}</th>${cells}</tr>`;
  }).join('');
  const headings = results.map(({ id }) => `<th scope="col">${escapeHtml(getModelCatalogEntry(id)?.label || id)}</th>`).join('');
  elements.table.innerHTML = `<table><caption>Daily summary for ${escapeHtml(variable.label.toLowerCase())}</caption><thead><tr><th scope="col">Day</th>${headings}</tr></thead><tbody>${rows || '<tr><td colspan="3">No comparable values were returned.</td></tr>'}</tbody></table><p class="muted table-note">Daily cells show the mean and range of available hourly values. Missing values remain unavailable.</p>`;
}

async function loadModels() {
  const ids = selectedModelIds();
  if (!ids.length) {
    setStatus('Select at least one model.', true);
    return;
  }
  const token = ++loadToken;
  const variable = currentVariable();
  renderMetadata(ids);
  setStatus(`Loading ${ids.length} model${ids.length === 1 ? '' : 's'} for ${activeLocation.name}…`);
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
    elements.table.innerHTML = '<p class="muted">No selected model returned data for this location.</p>';
  }
  if (failures.length) {
    elements.errors.hidden = false;
    elements.errors.innerHTML = `<p class="eyebrow">Availability</p><h3>Some models could not be loaded</h3><ul>${failures.map(({ id, result }) => `<li>${escapeHtml(getModelCatalogEntry(id)?.label || id)}: ${escapeHtml(result.reason?.message || 'Request failed')}</li>`).join('')}</ul>`;
  }
  elements.loadButton.disabled = false;
  setStatus(successes.length ? `Compared ${successes.length} model${successes.length === 1 ? '' : 's'} for ${activeLocation.name}.` : 'No model data returned.', !successes.length);
}

function showMode(mode) {
  document.querySelectorAll('.model-mode').forEach((button) => {
    const active = button.dataset.mode === mode;
    button.classList.toggle('is-active', active);
    button.setAttribute('aria-pressed', String(active));
  });
  elements.spatialPanel.hidden = mode !== 'map';
  elements.comparePanel.hidden = mode !== 'compare';
  if (mode === 'map') window.setTimeout(() => viewer?.resize(), 80);
}

const artifactManifest = await loadModelRunManifest();

if (elements.backendStatus) {
  if (artifactManifest?.runs?.length) {
    const runCount = artifactManifest.runs.length;
    elements.backendStatus.classList.add('is-artifact');
    const generated = artifactManifest.generatedAt ? ` · catalog ${formatValidTime(artifactManifest.generatedAt)}` : '';
    elements.backendStatus.textContent = `Fixed-cycle artifact catalog active · ${runCount} reviewed model run${runCount === 1 ? '' : 's'} available${generated}.`;
  } else {
    elements.backendStatus.classList.add('is-live');
    elements.backendStatus.textContent = 'Live grid preview active · this build has no published fixed-cycle GRIB2 artifacts, so the map uses provider-managed latest fields and a regular browser grid.';
  }
}

setupSearch({
  input: elements.searchInput,
  resultsList: elements.searchResults,
  onSelect: (place) => { setLocation(place); loadModels(); },
  onError: (error) => setStatus(`Location search error: ${error.message}`, true)
});

setLocation(activeLocation);
renderCatalog();
renderSpatialModelOptions();
// Start with the locally reviewed GFS catalog when it is available. This keeps
// the first map view deterministic and avoids spending a live-provider request
// before the visitor chooses another model.
elements.spatialModel.value = 'gfs';
renderSpatialRunOptions(elements.spatialModel.value, artifactManifest);
renderSpatialProductOptions(elements.spatialModel.value, elements.spatialRun.value, artifactManifest);
renderMetadata(selectedModelIds());
elements.chartTitle.textContent = `${currentVariable().label} forecast`;
elements.chartUnits.textContent = currentVariable().unit;

document.querySelectorAll('.model-mode').forEach((button) => button.addEventListener('click', () => showMode(button.dataset.mode)));
elements.modelVariable.addEventListener('change', () => {
  elements.chartTitle.textContent = `${currentVariable().label} forecast`;
  elements.chartUnits.textContent = currentVariable().unit;
  loadModels();
});
elements.loadButton.addEventListener('click', loadModels);

viewer = createModelViewer({
  mapElement: elements.map,
  statusElement: elements.spatialStatus,
  timeElement: elements.spatialTime,
  titleElement: elements.spatialTitle,
  sourceNoteElement: elements.spatialSourceNote,
  legendUnitElement: elements.spatialLegendUnit,
  legendLabelsElement: elements.spatialLegendLabels,
  runLabelElement: elements.spatialRunLabel,
  validTimeElement: elements.spatialValidTime,
  coverageElement: elements.spatialCoverage,
  resolutionElement: elements.spatialResolution,
  runNoteElement: elements.spatialRunNote,
  timelineScaleElement: elements.spatialTimelineScale,
  timelineValueElement: elements.spatialTimelineValue,
  hourInputElement: elements.spatialHour,
  probeTitleElement: elements.spatialProbeTitle,
  probeValueElement: elements.spatialProbeValue,
  probeMetaElement: elements.spatialProbeMeta,
  contourNoteElement: elements.spatialContourNote,
  mapProbePanelElement: elements.spatialMapProbe,
  mapProbeTitleElement: elements.spatialMapProbeTitle,
  mapProbeValueElement: elements.spatialMapProbeValue,
  mapProbeMetaElement: elements.spatialMapProbeMeta,
  mapProbeCoordinatesElement: elements.spatialMapProbeCoordinates,
  mapProbeUseButton: elements.spatialMapProbeUse,
  mapProbeCopyButton: elements.spatialMapProbeCopy,
  mapProbeDownloadButton: elements.spatialMapProbeDownload,
  onProbeLocationSelect: (place) => {
    setLocation(place);
    setStatus('Pinned model point is now the selected location.');
  },
  locationElement: elements.locationName,
  initialModel: elements.spatialModel.value,
  artifactManifest
});
elements.spatialRegion.value = 'current-location';
viewer?.setLocation(activeLocation);
elements.spatialModel.addEventListener('change', () => {
  renderSpatialRunOptions(elements.spatialModel.value, artifactManifest);
  const productId = renderSpatialProductOptions(elements.spatialModel.value, elements.spatialRun.value, artifactManifest);
  const runId = viewer?.setModel(elements.spatialModel.value);
  if (runId) elements.spatialRun.value = runId;
  const nextProductId = runId
    ? (renderSpatialProductOptions(elements.spatialModel.value, runId, artifactManifest) || productId)
    : productId;
  if (nextProductId) {
    elements.spatialProduct.value = nextProductId;
    viewer?.setProduct(nextProductId);
  }
});
elements.spatialRun.addEventListener('change', () => {
  const runId = elements.spatialRun.value;
  const productId = renderSpatialProductOptions(elements.spatialModel.value, runId, artifactManifest);
  viewer?.setRun(runId);
  if (productId) {
    elements.spatialProduct.value = productId;
    viewer?.setProduct(productId);
  }
});
elements.spatialProduct.addEventListener('change', () => {
  viewer?.setProduct(elements.spatialProduct.value);
  setSpatialHour(0, { stop: true });
});
elements.spatialHour.addEventListener('input', () => {
  stopSpatialAnimation();
  updateTimelineValue(elements.spatialHour.value);
  viewer?.setHour(elements.spatialHour.value);
});
elements.spatialRegion.addEventListener('change', () => {
  stopSpatialAnimation();
  viewer?.setRegion(elements.spatialRegion.value);
});
elements.spatialOpacity.addEventListener('input', () => viewer?.setOpacity?.(elements.spatialOpacity.value));
elements.spatialPointerToggle.addEventListener('click', () => {
  const active = elements.spatialPointerToggle.getAttribute('aria-pressed') !== 'true';
  const enabled = viewer?.setProbeMode?.(active) ?? active;
  elements.spatialPointerToggle.setAttribute('aria-pressed', String(enabled));
  elements.spatialPointerToggle.textContent = enabled ? 'Stop probing' : 'Probe map';
});
elements.spatialPrev.addEventListener('click', () => stepSpatialFrame(-1));
elements.spatialNext.addEventListener('click', () => stepSpatialFrame(1));
document.querySelectorAll('[data-quick-hour]').forEach((button) => button.addEventListener('click', () => {
  const value = Math.min(Number(elements.spatialHour.max || 72), Number(button.dataset.quickHour));
  setSpatialHour(value);
}));
elements.spatialPlay.addEventListener('click', () => {
  if (stopSpatialPlayback) {
    stopSpatialAnimation();
    return;
  }
  elements.spatialPlay.textContent = 'Pause';
  stopSpatialPlayback = viewer?.play({ onFrame: (frame) => { elements.spatialHour.value = String(frame); updateTimelineValue(frame); } }) || null;
});
elements.spatialStop.addEventListener('click', stopSpatialAnimation);
elements.modelFullscreen.addEventListener('click', enterModelFullscreen);
elements.modelPseudoExit.addEventListener('click', exitModelFullscreen);

document.addEventListener('keydown', (event) => {
  if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return;
  const target = event.target;
  if (target instanceof HTMLInputElement || target instanceof HTMLSelectElement || target instanceof HTMLTextAreaElement || target instanceof HTMLButtonElement || target?.isContentEditable) return;
  if (event.key === 'ArrowLeft') {
    event.preventDefault();
    stepSpatialFrame(-1);
  } else if (event.key === 'ArrowRight') {
    event.preventDefault();
    stepSpatialFrame(1);
  }
});

document.addEventListener('fullscreenchange', () => {
  updateModelFullscreenControls();
  window.setTimeout(() => viewer?.resize(), 80);
});
document.addEventListener('webkitfullscreenchange', () => {
  updateModelFullscreenControls();
  window.setTimeout(() => viewer?.resize(), 80);
});

updateTimelineValue();
updateModelFullscreenControls();
loadModels();
