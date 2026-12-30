import { geocodePlaces } from './api.js?v=20261229-location-cleanup-1';

const RECENTS_KEY = 'recentSearches';

const STATE_CODES = {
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

function stateCodeFromName(name = '') {
  const parts = String(name).split(',').map((part) => part.trim()).filter(Boolean);
  const statePart = parts.find((part) => /^[A-Z]{2}$/i.test(part) || STATE_CODES[part.toLowerCase()]);
  if (!statePart) return '';
  return /^[A-Z]{2}$/i.test(statePart) ? statePart.toUpperCase() : STATE_CODES[statePart.toLowerCase()];
}

function compactPlaceName(name = '') {
  const parts = String(name).split(',').map((part) => part.trim()).filter(Boolean);
  if (!parts.length) return '';
  const locality = parts[0].replace(/\s+County$/i, '').trim();
  const stateCode = stateCodeFromName(name);
  return stateCode ? `${locality}, ${stateCode}` : locality || parts.slice(0, 2).join(', ');
}

export function normalizeStoredPlace(place) {
  if (!place || typeof place !== 'object') return place;
  return {
    ...place,
    name: compactPlaceName(place.name),
    stateCode: place.stateCode || stateCodeFromName(place.name)
  };
}

export function loadRecentSearches() {
  try {
    const saved = JSON.parse(localStorage.getItem(RECENTS_KEY) || '[]');
    return Array.isArray(saved) ? saved.map(normalizeStoredPlace).filter((place) => place?.name) : [];
  } catch {
    return [];
  }
}


export function saveRecentSearch(place) {
  const normalizedPlace = normalizeStoredPlace(place);
  const recents = loadRecentSearches().filter((entry) => entry.name !== normalizedPlace.name);
  recents.unshift(normalizedPlace);
  localStorage.setItem(RECENTS_KEY, JSON.stringify(recents.slice(0, 5)));
}

export function setupSearch({ input, resultsList, onSelect, onError }) {
  let debounceTimer;

  async function search() {
    const query = input.value.trim();
    if (query.length < 2) {
      resultsList.innerHTML = '';
      return;
    }

    resultsList.innerHTML = '<li class="muted">Searching…</li>';

    try {
      const results = await geocodePlaces(query);
      if (!results.length) {
        resultsList.innerHTML = '<li class="muted">No locations found.</li>';
        return;
      }

      resultsList.innerHTML = '';
      results.forEach((place) => {
        const li = document.createElement('li');
        li.textContent = place.name;
        li.addEventListener('click', () => {
          input.value = place.name;
          resultsList.innerHTML = '';
          onSelect(place);
        });
        resultsList.append(li);
      });
    } catch (error) {
      resultsList.innerHTML = '<li class="muted">Search unavailable right now.</li>';
      onError(error);
    }
  }

  input.addEventListener('input', () => {
    clearTimeout(debounceTimer);
    debounceTimer = setTimeout(search, 350);
  });

  document.addEventListener('click', (event) => {
    if (!resultsList.contains(event.target) && event.target !== input) {
      resultsList.innerHTML = '';
    }
  });
}
