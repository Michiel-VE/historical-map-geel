import { map, flyToBounds } from './map.js';
import { state, ZOOM_THRESHOLD, $, extendBounds, announce } from './core.js';
import { clearSelection } from './layers.js';

const MAIN_CATEGORIES = [
  { id: 'heide', label: 'Heide', fill: '#9a5b13', line: '#5c3306', match: ['heide'] },
  { id: 'bos', label: 'Bos & Struweel', fill: '#166534', line: '#052e16', match: ['mastbos', 'bos', 'struweel', 'hakhout'] },
  { id: 'landbouw', label: 'Landbouw', fill: '#b47b1a', line: '#6b4407', match: ['bouwland', 'weiland', 'hooiland', 'akker'] },
  { id: 'hofland', label: 'Hofland', fill: '#0f766e', line: '#042f2e', match: ['hof', 'hofland', 'tuin'] }
];

const DEFAULT_STYLE = {
  fill: '#f59e0b',
  line: '#b45309'
};

const norm = (val) => String(val ?? '').trim().replace(/\s+/g, ' ');
const normKey = (val) => norm(val).toLowerCase();

let decoratedParcels = [];
let decoratedSourceRef = null;
let selectedCategory = '';
let hideNonMatching = true;

function categoryForSoort(soortVal) {
  const key = normKey(soortVal);
  if (!key) return null;
  for (const cat of MAIN_CATEGORIES) {
    if (cat.match.some((m) => key === m || key.includes(m))) return cat;
  }
  return null;
}

function getDecoratedParcels() {
  const sourceFeatures = state.dataStore.parcels?.features || [];
  if (!sourceFeatures.length) return [];

  if (decoratedSourceRef !== sourceFeatures || decoratedParcels.length !== sourceFeatures.length) {
    decoratedParcels = sourceFeatures.map((f, idx) => {
      const props = { ...(f.properties || {}) };
      const cat = categoryForSoort(props.SOORT);
      props._luIdx = idx;
      props._catId = cat ? cat.id : '';
      props._fillColor = cat ? cat.fill : DEFAULT_STYLE.fill;
      props._lineColor = cat ? cat.line : DEFAULT_STYLE.line;
      return {
        type: 'Feature',
        geometry: f.geometry,
        properties: props
      };
    });
    decoratedSourceRef = sourceFeatures;
  }

  return decoratedParcels;
}

function getMatchingParcels(parcels) {
  if (!selectedCategory) return parcels;
  return parcels.filter((f) => (f.properties || {})._catId === selectedCategory);
}

function sliderFactor() {
  const slider = $('opacity-slider');
  return slider ? Number(slider.value) / 100 : 1;
}

export function applyLanduseFilter() {
  const parcels = getDecoratedParcels();
  const source = map.getSource('parcels-source');
  if (!parcels.length || !source) return;

  const matching = getMatchingParcels(parcels);
  const activeCat = MAIN_CATEGORIES.find((c) => c.id === selectedCategory) || null;
  const scale = sliderFactor();
  const fillLayer = map.getLayer('parcels-fill');
  const lineLayer = map.getLayer('parcels-outline');

  if (!selectedCategory) {
    source.setData({ type: 'FeatureCollection', features: parcels });
    if (fillLayer) {
      map.setPaintProperty('parcels-fill', 'fill-color', DEFAULT_STYLE.fill);
      map.setPaintProperty('parcels-fill', 'fill-opacity', 0.5 * scale);
    }
    if (lineLayer) {
      map.setPaintProperty('parcels-outline', 'line-color', DEFAULT_STYLE.line);
      map.setPaintProperty('parcels-outline', 'line-width', 1);
      map.setPaintProperty('parcels-outline', 'line-opacity', 1 * scale);
    }
  } else if (hideNonMatching) {
    source.setData({ type: 'FeatureCollection', features: matching });
    if (fillLayer) {
      map.setPaintProperty('parcels-fill', 'fill-color', activeCat.fill);
      map.setPaintProperty('parcels-fill', 'fill-opacity', 0.65 * scale);
    }
    if (lineLayer) {
      map.setPaintProperty('parcels-outline', 'line-color', activeCat.line);
      map.setPaintProperty('parcels-outline', 'line-width', 1.6);
      map.setPaintProperty('parcels-outline', 'line-opacity', 1 * scale);
    }
  } else {
    const matchSet = new Set(matching.map((f) => f.properties._luIdx));
    const tagged = parcels.map((f) => ({
      ...f,
      properties: { ...f.properties, _luMatch: matchSet.has(f.properties._luIdx) ? 1 : 0 }
    }));
    source.setData({ type: 'FeatureCollection', features: tagged });
    if (fillLayer) {
      map.setPaintProperty('parcels-fill', 'fill-color', [
        'case',
        ['==', ['get', '_luMatch'], 1],
        activeCat.fill,
        '#cbd5e1'
      ]);
      map.setPaintProperty('parcels-fill', 'fill-opacity', [
        'case',
        ['==', ['get', '_luMatch'], 1],
        0.65 * scale,
        0.15 * scale
      ]);
    }
    if (lineLayer) {
      map.setPaintProperty('parcels-outline', 'line-color', [
        'case',
        ['==', ['get', '_luMatch'], 1],
        activeCat.line,
        '#94a3b8'
      ]);
      map.setPaintProperty('parcels-outline', 'line-width', [
        'case',
        ['==', ['get', '_luMatch'], 1],
        1.6,
        0.6
      ]);
      map.setPaintProperty('parcels-outline', 'line-opacity', [
        'case',
        ['==', ['get', '_luMatch'], 1],
        1 * scale,
        0.35 * scale
      ]);
    }
  }

  syncPressedStates();
  announceStatus(matching.length, parcels.length);
}

function announceStatus(matchCount, totalCount) {
  const catObj = MAIN_CATEGORIES.find((c) => c.id === selectedCategory);
  const desc = catObj ? `Categorie: ${catObj.label}` : 'Alle categorieën';
  announce(`${desc}, ${matchCount} van ${totalCount} percelen`);
}

function syncPressedStates() {
  document.querySelectorAll('#landuse-bar button[data-category]').forEach((btn) => {
    const active = btn.dataset.category === selectedCategory;
    btn.setAttribute('aria-pressed', String(active));
    btn.classList.toggle('bg-primary', active);
    btn.classList.toggle('text-white', active);
    btn.classList.toggle('border-primary', active);
    btn.classList.toggle('bg-panel-subtle', !active);
    btn.classList.toggle('text-ink', !active);
    btn.classList.toggle('border-line', !active);
  });
}

function zoomToFeatures(features) {
  if (!features.length) return;
  const bounds = new maplibregl.LngLatBounds();
  features.forEach((f) => extendBounds(bounds, f.geometry?.coordinates));
  if (!bounds.isEmpty()) flyToBounds(bounds);
}

function buildFilterBar() {
  const landuseBar = $('landuse-bar');
  if (!landuseBar) return;

  const hideCheckbox = $('landuse-hide-non-matching');
  if (hideCheckbox) hideCheckbox.checked = hideNonMatching;

  landuseBar.innerHTML = '';
  const allBtn = document.createElement('button');
  allBtn.type = 'button';
  allBtn.dataset.category = '';
  allBtn.setAttribute('aria-pressed', 'true');
  allBtn.className = 'inline-flex min-h-8 cursor-pointer items-center rounded-md border px-2.5 py-1 text-small font-semibold transition-colors';
  allBtn.textContent = 'Alle';
  allBtn.addEventListener('click', () => {
    selectedCategory = '';
    clearSelection();
    applyLanduseFilter();
  });
  landuseBar.appendChild(allBtn);

  for (const cat of MAIN_CATEGORIES) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.dataset.category = cat.id;
    btn.setAttribute('aria-pressed', 'false');
    btn.className = 'inline-flex min-h-8 cursor-pointer items-center rounded-md border px-2.5 py-1 text-small font-semibold transition-colors';
    btn.textContent = cat.label;
    btn.addEventListener('click', () => {
      selectedCategory = selectedCategory === cat.id ? '' : cat.id;
      clearSelection();
      applyLanduseFilter();
      if (selectedCategory && map.getZoom() < ZOOM_THRESHOLD) {
        zoomToFeatures(getMatchingParcels(getDecoratedParcels()));
      }
    });
    landuseBar.appendChild(btn);
  }

  hideCheckbox?.addEventListener('change', (e) => {
    hideNonMatching = e.target.checked;
    applyLanduseFilter();
  });

  $('opacity-slider')?.addEventListener('input', () => {
    applyLanduseFilter();
  });

  $('btn-reset')?.addEventListener('click', () => {
    selectedCategory = '';
    syncPressedStates();
    applyLanduseFilter();
  });
}

export function initLanduse() {
  buildFilterBar();
  applyLanduseFilter();
}