/*
 * Model-run metadata boundary.
 *
 * The browser can currently request a provider-managed latest field through
 * Open-Meteo or NDFD. It must not invent a cycle timestamp for that pathway.
 * When the local GRIB2/PMTiles pipeline is connected, this contract is the
 * place where a manifest-backed run catalog can replace the live adapter.
 */

export const LIVE_MODEL_RUN_ID = 'latest';

export function getLiveRunOption(modelId = '') {
  return {
    id: LIVE_MODEL_RUN_ID,
    label: 'Latest available',
    modelId,
    sourceMode: 'live-grid',
    issueLabel: 'Provider-managed run',
    note: 'A fixed cycle selector will be enabled when a reviewed model-run manifest is connected.'
  };
}

export function getRunOptions(modelId = '') {
  return [getLiveRunOption(modelId)];
}

export function formatValidTime(value) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return 'Provider valid time unavailable';
  const milliseconds = numeric > 100000000000 ? numeric : numeric * 1000;
  return new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    timeZoneName: 'short'
  }).format(new Date(milliseconds));
}

export function validTimeFromLocations(locations, hour) {
  const times = locations?.[0]?.hourly?.time;
  if (!Array.isArray(times)) return null;
  const index = Math.max(0, Math.min(times.length - 1, Math.round(Number(hour))));
  return times[index] ?? null;
}

