// Проверка фильтров и взаимодействий с управляемым DOM и камерой без интернета.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
const dir = path.dirname(fileURLToPath(import.meta.url));
const root = path.dirname(dir);

class MockElement {
  constructor(tagName = 'div') {
    this.tagName = tagName.toUpperCase();
    this.children = [];
    this.parentElement = null;
    this.attributes = new globalThis.Map();
    this.dataset = {};
    this.listeners = new globalThis.Map();
    this.style = { display: '', setProperty(name, value) { this[name] = value; } };
    this.className = '';
    this.hidden = false;
    this.disabled = false;
    this.textContent = '';
    this.clientWidth = 1100;
    this.clientHeight = 760;
    this.classList = {
      add: (...classes) => { this.className = [...new Set([...this.className.split(/\s+/), ...classes])].filter(Boolean).join(' '); },
      contains: cl => this.className.split(/\s+/).includes(cl),
      toggle: (cl, force) => {
        const all = new Set(this.className.split(/\s+/).filter(Boolean));
        const enabled = force ?? !all.has(cl);
        if (enabled) all.add(cl); else all.delete(cl);
        this.className = [...all].join(' ');
        return enabled;
      }
    };
  }
  get isConnected() { return this.parentElement !== null; }
  querySelector(selector) {
    for (const child of this.children) {
      if (selector.startsWith('.') && child.classList.contains(selector.slice(1))) return child;
      const found = child.querySelector(selector);
      if (found) return found;
    }
    return null;
  }
  getBoundingClientRect() {
    const width = viewportOverride?.width ?? (mobile ? 390 : 1100), height = viewportOverride?.height ?? (mobile ? 844 : 760);
    const narrow = width <= 700;
    const rect = (left, top, w, h) => ({ left, top, right: left + w, bottom: top + h, width: w, height: h });
    if (this === nodes['filter-body']) return rect(0, 0, width - 32,
      this.testHeight ?? (nodes['object-filters'].hidden ? 330 : 310));
    if (this === nodes['filter-toggle']) return rect(0, 0, width, 44);
    if (this.classList.contains('parking-card') || this.classList.contains('parking-choice')) {
      const expanded = nodes['mobile-sheet'].classList.contains('mobile-sheet--expanded');
      const rows = this.querySelector('.parking-card__tariffs')?.children.length ?? 0;
      return rect(0, 0, width, this.testHeight ?? (expanded ? 260 + rows * 38 : 220));
    }
    if (this === nodes['filter-panel']) {
      const collapsed = this.classList.contains('filter-panel--collapsed');
      if (narrow && !collapsed) {
        const h = parseFloat(nodes['mobile-sheet'].style['--filter-sheet-height']) || height * .6;
        return rect(0, height - h + 24, width, h - 24);
      }
      return rect(12, 12, collapsed ? 44 : 276, collapsed ? 44 : (this.testHeight ?? (narrow ? Math.min(290, height * .42 + 44) : 600)));
    }
    if (this.classList.contains('parking-popup--docked')) {
      return narrow ? rect(12, height - 312, width - 24, 300) : rect(width - 364, 12, 352, 480);
    }
    return rect(0, 0, width, height);
  }
  append(...children) {
    for (const child of children) {
      if (child.parentElement) child.remove();
      this.children.push(child);
      child.parentElement = this;
    }
  }
  replaceChildren(...children) {
    for (const child of this.children) child.parentElement = null;
    this.children = [];
    this.append(...children);
  }
  remove() {
    if (this.parentElement) this.parentElement.children = this.parentElement.children.filter(child => child !== this);
    this.parentElement = null;
  }
  setAttribute(name, value) { this.attributes.set(name, String(value)); }
  removeAttribute(name) { this.attributes.delete(name); }
  getAttribute(name) { return this.attributes.get(name) ?? null; }
  addEventListener(type, listener) {
    if (!this.listeners.has(type)) this.listeners.set(type, []);
    this.listeners.get(type).push(listener);
  }
  fire(type, overrides = {}) {
    const event = { type, target: this, originalEvent: null, detail: 1, preventDefault() { }, stopPropagation() { }, ...overrides };
    for (const listener of this.listeners.get(type) || []) listener(event);
  }
  click() { if (!this.disabled) this.fire('click'); }
  closest(selector) {
    const names = selector.split(',').map(s => s.trim().split('[')[0]);
    let current = this;
    while (current) {
      if (names.some(n => n === current.tagName.toLowerCase())) return current;
      current = current.parentElement;
    }
    return null;
  }
  contains(element) {
    for (let current = element; current; current = current.parentElement) if (current === this) return true;
    return false;
  }
  focus() { document.activeElement = this; }
  matches(selector) { return selector === ':focus-visible' && Boolean(this.focusVisible); }
}

const ids = ['mobile-sheet', 'sheet-handle', 'parking-sheet-slot', 'data-status', 'map', 'filter-panel', 'filter-toggle', 'filter-panel-content', 'filter-body', 'filter-groups', 'single-filter-groups', 'reset-filters', 'filter-result-count', 'filter-notice', 'selection-card', 'selection-kind', 'selection-title', 'selection-address', 'selection-details',
  'objects-mode', 'parking-mode', 'object-filters', 'parking-filters',
  'parking-object-kind', 'parking-object-address', 'parking-summary', 'parking-panel-status', 'parking-retry',
  'parking-filter-controls', 'parking-disabled-only', 'parking-distance', 'parking-distance-value', 'reset-parking-filters',
  'parking-vehicle', 'parking-day', 'parking-time', 'parking-price', 'parking-price-value', 'parking-price-info', 'parking-price-note',
  'parking-results', 'parking-results-count', 'parking-results-list', 'parking-sort-distance', 'parking-sort-price'];
const nodes = Object.fromEntries(ids.map(id => [id, new MockElement(id === 'selection-details' ? 'ul' : 'div')]));
const document = {
  body: new MockElement('body'),
  activeElement: null,
  querySelector: selector => selector.startsWith('#') ? nodes[selector.slice(1)] : null,
  createElement: tag => new MockElement(tag),
  createElementNS: (_namespace, tag) => new MockElement(tag)
};
document.activeElement = document.body;
document.body.append(...ids.filter(id => id !== 'single-filter-groups').map(id => nodes[id]));
const singleWrapper = new MockElement('section');
singleWrapper.append(nodes['single-filter-groups']);
nodes['object-filters'].append(nodes['filter-groups'], singleWrapper, nodes['filter-result-count'], nodes['reset-filters']);
nodes['parking-filters'].append(...['parking-object-kind', 'parking-object-address', 'parking-summary', 'parking-panel-status', 'parking-retry', 'reset-parking-filters'].map(id => nodes[id]));
nodes['parking-filter-controls'].append(...['parking-disabled-only', 'parking-distance', 'parking-distance-value', 'parking-vehicle', 'parking-day', 'parking-time', 'parking-price', 'parking-price-value'].map(id => nodes[id]));
nodes['parking-filters'].append(nodes['parking-filter-controls']);
nodes['parking-results'].append(...['parking-results-count', 'parking-sort-distance', 'parking-sort-price', 'parking-results-list'].map(id => nodes[id]));
nodes['parking-filters'].append(nodes['parking-results']);
nodes['parking-sort-price'].disabled = false;
nodes['parking-price-note'].hidden = true;
nodes['parking-filter-controls'].append(nodes['parking-price-info'], nodes['parking-price-note']);
nodes['parking-sort-distance'].setAttribute('aria-pressed', 'true');
nodes['parking-sort-price'].setAttribute('aria-pressed', 'false');
nodes['filter-panel-content'].append(nodes['filter-body']);
nodes['filter-body'].append(...['objects-mode', 'parking-mode', 'object-filters', 'parking-filters'].map(id => nodes[id]));
nodes['filter-panel'].append(nodes['filter-toggle'], nodes['filter-panel-content']);
nodes['mobile-sheet'].append(nodes['sheet-handle'], nodes['parking-sheet-slot'], nodes['filter-panel']);
globalThis.document = document;
const mobile = process.argv.includes('--mobile');
let viewportOverride = null;
const reducedMotion = process.argv.includes('--reduced-motion');
globalThis.window = { matchMedia: query => ({ matches: query.includes('prefers-reduced-motion') ? reducedMotion
  : query === '(hover: none)' ? mobile : (viewportOverride ? viewportOverride.width <= 700 : mobile) }) };

// Наследуем размеры из настоящих CSS-правил, включая обе мобильные раскладки.
const layoutRules = [...fs.readFileSync(path.join(root, 'styles.css'), 'utf8')
  .matchAll(/\.app-shell\s*\{([^}]+)\}/g)]
  .map(match => Object.fromEntries([...match[1].matchAll(/(--[\w-]+):\s*([^;]+);/g)]
    .map(([, name, value]) => [name, value.trim()])));
assert.equal(layoutRules.length, 4, 'Общие размеры, мобильные размеры и низкий экран определены в CSS');
window.getComputedStyle = () => {
  const { width, height } = nodes.map.getBoundingClientRect();
  const values = Object.assign({}, layoutRules[0], layoutRules[3], width <= 700 ? layoutRules[1] : {},
    width <= 700 && height <= 500 ? layoutRules[2] : {});
  return { paddingBottom: '0px', getPropertyValue: name => values[name] ?? '' };
};

// Размер панели может измениться без события resize окна.
let notifyPanelResize;
globalThis.ResizeObserver = class {
  constructor(callback) { notifyPanelResize = callback; }
  observe() { }
  unobserve() { }
};

// API парковок эмулируется локально: проверяем отображение раздельных тарифов и жесты.
const sampleParking = [
  {
    type: 'Feature',
    geometry: { type: 'MultiLineString', coordinates: [[[37.60, 55.75], [37.62, 55.75]]] },
    properties: {
      id: 101, zone: '1111', address: 'Улица Первая, 1', capacity: 24, disabledCapacity: 2,
      center: [37.61, 55.75], tariffs: [
        { type: 'фиксированный тариф', period: 'будни', timeRange: '08:00-21:00', vehicleType: 'Легковой автомобиль', hourPrice: 80 },
        { type: 'фиксированный тариф', period: 'будни', timeRange: '21:00-23:59', vehicleType: 'Легковой автомобиль', hourPrice: 0 },
        { type: 'фиксированный тариф', period: 'выходные дни', timeRange: 'круглосуточно', vehicleType: 'Мотоцикл', hourPrice: 60 },
        { type: 'дифференцированный тариф', period: 'праздничные дни', timeRange: 'круглосуточно', vehicleType: 'Легковой автомобиль', firstMinutesNumber: 30, firstMinutesPrice: 100, restOfTheDayPrice: 150 }
      ]
    }
  },
  {
    type: 'Feature',
    geometry: {
      type: 'MultiLineString', coordinates: [
        [[37.60, 55.752], [37.62, 55.752], [37.62, 55.758]],
        [[37.62, 55.758], [37.60, 55.758], [37.60, 55.752]]
      ]
    },
    properties: {
      id: 102, zone: '2222', address: 'Улица Вторая, 2', capacity: 12, disabledCapacity: 0,
      center: [37.61, 55.755],
      areaRings: [[[37.60, 55.752], [37.62, 55.752], [37.62, 55.758], [37.60, 55.758], [37.60, 55.752]]],
      tariffs: []
    }
  }
];
const points = JSON.parse(fs.readFileSync(path.join(root, '../backend/data/points.json'), 'utf8'));
// Синтетические объекты используют свои координаты вместо реальных входов.
for (const point of points) delete point.entranceCoords;
// Тестовый кампус расположен у тестовых парковок.
points[0].coords = [37.61, 55.75];
points[0].entranceCoords = [37.610001, 55.75];
const nearbyOther = points.find(point => point.kind !== 'Кампус');
nearbyOther.coords = [37.611, 55.75];
const manyParkingFeatures = Array.from({ length: 11 }, (_, index) => ({
  type: 'Feature',
  geometry: { type: 'MultiLineString', coordinates: [[[37.60, 55.75], [37.62, 55.75]]] },
  properties: { id: 300 + index, zone: String(4000 + index), address: `Тестовая парковка ${index}`, center: [37.61, 55.75], tariffs: [] }
}));
// Длинная парковка пересекает круг, но её центр находится за его пределами.
manyParkingFeatures.at(-1).geometry.coordinates[0][1] = [37.70, 55.75];
manyParkingFeatures.at(-1).properties.center = [37.65, 55.75];
const closedParking = {
  type: 'Feature',
  geometry: {
    type: 'MultiLineString', coordinates: [[
      [37.60, 55.75], [37.62, 55.75], [37.62, 55.76], [37.60, 55.76], [37.60, 55.75]
    ]]
  },
  properties: {
    id: 103, zone: '3333', address: 'Замкнутая парковка', center: [37.61, 55.755],
    areaRings: [[[37.60, 55.75], [37.62, 55.75], [37.62, 55.76], [37.60, 55.76], [37.60, 55.75]]],
    tariffs: []
  }
};
// Известные цены с равными и разными расстояниями для проверки сортировки.
const priced = (price, vehicle = 'Легковой автомобиль') => ({ type: 'фиксированный тариф',
  period: 'будни', timeRange: 'круглосуточно', vehicleType: vehicle, hourPrice: price });
manyParkingFeatures[0].properties.tariffs = [priced(80), priced(0, 'Мотоцикл')];
manyParkingFeatures[1].properties.tariffs = [priced(40), priced(0, 'Мотоцикл')];
manyParkingFeatures[2].properties.tariffs = [{ ...priced(null), type: 'дифференцированный тариф',
  firstMinutesNumber: 30, firstMinutesPrice: 0, restOfTheDayPrice: 150 }];
closedParking.properties.tariffs = [priced(80)];
const foreignParking = { ...sampleParking[0], properties: { ...sampleParking[0].properties, id: 902 } };
const firstObjectParking = [...sampleParking, ...manyParkingFeatures, closedParking];
const groupedParking = Object.fromEntries(points.map(point => [String(point.id), []]));
groupedParking[String(points[0].id)] = firstObjectParking;
groupedParking[String(nearbyOther.id)] = [sampleParking[0]]; // Общая парковка.
// Отдельный объект: порядок API намеренно не совпадает с расстоянием или ID.
const rankingPoint = points.at(-1);
groupedParking[String(rankingPoint.id)] = [600, 100, 400, 200, 500, 300, 700].map((meters, index) => {
  const [lng, lat] = rankingPoint.coords;
  const centerLat = lat + meters / 111195;
  return {
    type: 'Feature',
    geometry: { type: 'LineString', coordinates: [[lng - .0001, centerLat], [lng + .0001, centerLat]] },
    properties: {
      id: 701 + index, zone: String(5001 + index), address: `Парковка на расстоянии ${meters} м`,
      disabledCapacity: meters >= 600 ? 2 : 0, center: [lng, centerLat], tariffs: []
    }
  };
});
let apiParkingResponse = { searchRadiusMeters: 750, parkingsByObjectId: groupedParking };
if (process.argv.includes('--backend-api')) {
  // Проверка контракта: пропускаем исходную выгрузку через настоящий код бэкенда.
  const rawFeatures = new Map();
  const tariffFields = {
    type: 'TariffType', period: 'TariffPeriod', timeRange: 'TimeRange',
    vehicleType: 'VehicleTypeForThisTariff', hourPrice: 'HourPrice', firstMinutesNumber: 'FirstMinutesNumber',
    firstMinutesPrice: 'FirstMinutesPrice', restOfTheDayPrice: 'RestOfTheDayPrice'
  };
  for (const [objectId, features] of Object.entries(groupedParking)) {
    for (const feature of features) {
      const p = feature.properties;
      if (!rawFeatures.has(p.id)) rawFeatures.set(p.id, {
        type: 'Feature', geometry: feature.geometry,
        properties: {
          objectIds: [], attributes: {
            ID: p.id, Address: p.address, ParkingZoneNumber: p.zone,
            CarCapacity: p.capacity, CarCapacityDisabled: p.disabledCapacity,
            Tariffs: p.tariffs.map(tariff => Object.fromEntries(Object.entries(tariff).map(([key, value]) => [tariffFields[key], value])))
          }
        }
      });
      rawFeatures.get(p.id).properties.objectIds.push(objectId);
    }
  }
  const raw = {
    type: 'FeatureCollection', features: [...rawFeatures.values()], searchArea: 'circle',
    searchRadiusMeters: 750, objectIds: Object.keys(groupedParking)
  };
  apiParkingResponse = JSON.parse(execFileSync(process.env.PYTHON ?? 'python', ['-c',
    'import json,sys; from routes import _parking_zones_by_object; print(json.dumps(_parking_zones_by_object(json.load(sys.stdin))))'],
    { cwd: path.join(root, '../backend'), input: JSON.stringify(raw), encoding: 'utf8' }));
}
const requests = [];
let failedPoints = false;
let failedParking = false;
let invalidRadiusSent = false;
let walkingHandler = null;
let metricsHandler = null;
const metricsRequests = [];
const geometryRequests = [];
// Формула гаверсинусов для генерации фейковых расстояний в тестах.
function routeDistance(a, b) {
  const rad = Math.PI / 180;
  const h = Math.sin((b[1] - a[1]) * rad / 2) ** 2
    + Math.cos(a[1] * rad) * Math.cos(b[1] * rad) * Math.sin((b[0] - a[0]) * rad / 2) ** 2;
  return 2 * 6371008.8 * Math.asin(Math.sqrt(Math.min(1, Math.max(0, h))));
}
const flushWalking = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); };
function defaultMetrics(id) {
  const point = points.find(p => String(p.id) === String(id));
  return { objectId: String(id), distanceType: 'walking', metricsByParkingId: Object.fromEntries(
    (groupedParking[String(id)] ?? []).map(feature => {
      const distance = routeDistance(feature.properties.center, point.entranceCoords ?? point.coords);
      return [String(feature.properties.id), { status: 'ready', distanceMeters: distance, durationSeconds: distance / 80 * 60 }];
    })) };
}
globalThis.fetch = async (url, options) => {
  if (url.endsWith('/walking-metrics')) {
    metricsRequests.push(url);
    if (metricsHandler) return metricsHandler(url, options);
    return { ok: true, json: async () => defaultMetrics(url.split('/')[4]) };
  }
  if (url.includes('/walking-route')) {
    geometryRequests.push(url);
    if (walkingHandler) return walkingHandler(url, options);
    const parsed = new URL(url, 'http://localhost');
    const id = Number(parsed.pathname.split('/')[4]);
    const point = points.find(p => p.id === id);
    const parkingId = parsed.searchParams.get('parking_id') ?? (options?.body ? JSON.parse(options.body) : null);
    const feature = groupedParking[String(id)].find(f => String(f.properties.id) === String(parkingId));
    const origin = feature.properties.center, destination = point.entranceCoords ?? point.coords;
    const distance = routeDistance(origin, destination);
    return { ok: true, json: async () => ({ distanceType: 'walking', distanceMeters: distance,
      durationSeconds: distance / 80 * 60, geometry: { type: 'LineString', coordinates: [origin, destination] } }) };
  }
  requests.push(url);
  if (url === '/api/v1/points') {
    if (process.argv.includes('--retry') && !failedPoints) { failedPoints = true; return { ok: false, status: 503 }; }
    if (process.argv.includes('--slow-points')) await new Promise(resolve => setTimeout(resolve, 15));
    return { ok: true, json: async () => points };
  }
  if (process.argv.includes('--retry') && !failedParking) { failedParking = true; return { ok: false, status: 503 }; }
  assert.equal(url, '/api/v1/parking-zones/by-object');
  if (process.argv.includes('--invalid-radius') && !invalidRadiusSent) {
    invalidRadiusSent = true;
    return { ok: true, json: async () => ({ parkingsByObjectId: groupedParking }) };
  }
  if (process.argv.includes('--slow-parking') || process.argv.includes('--cancel-before-parking')) await new Promise(resolve => setTimeout(resolve, 150));
  return { ok: true, json: async () => apiParkingResponse };
};


const contents = fs.readFileSync(path.join(root, 'map.js'), 'utf8')
  .replace('const PRICE_HINT_OPEN_DELAY = 400;', 'const PRICE_HINT_OPEN_DELAY = 40;')
  .replace('const PRICE_HINT_CLOSE_DELAY = 180;', 'const PRICE_HINT_CLOSE_DELAY = 20;')
  .replace('https://unpkg.com/maplibre-gl@6.15.0/dist/maplibre-gl.mjs', './fake-maplibre.mjs')
  .replace("from './points.js?v=api-20261111'", "from '../points.js'")
  .replace("from './parking_data/parking-points.js'", "from '../parking_data/parking-points.js'")
  .replace("from './parking-tariffs.js'", "from '../parking-tariffs.js'")
  .replace("from './filters.js'", "from '../filters.js'")
  .replace("from './parking-geometry.js?v=backend-rings-20261119'", "from '../parking-geometry.js'");
// Отдельный временный модуль позволяет запускать сценарии параллельно.
const target = path.join(dir, `map-under-test-${randomUUID()}.mjs`);
fs.writeFileSync(target, contents + '\nexport { selectionState, getSelectionClearZoom, sheetState, mobileSheetHeight, setSheetExpanded, walkingMetricsByObject, createParkingCard };\n');

// Пороги масштаба берём из map.js, чтобы тесты не ломались при изменении настроек зума.
const parkingMinZoomMatch = contents.match(/selectionClearZoom:\s*([0-9]+(?:\.[0-9]+)?)/);
assert.ok(parkingMinZoomMatch, 'selectionClearZoom найден в map.js');
const parkingMinZoom = Number(parkingMinZoomMatch[1]);
const filterFadeDuration = Number(contents.match(/selectionFadeDuration:\s*(\d+)/)[1]);
const parkingCloseDelay = Number(contents.match(/parkingHoverCloseDelay:\s*(\d+)/)[1]);
const parkingMultiMaxZoomMatch = contents.match(/parkingMultiMaxZoom:\s*([0-9]+(?:\.[0-9]+)?)/);
assert.ok(parkingMultiMaxZoomMatch, 'parkingMultiMaxZoom найден в map.js');
const parkingMultiMaxZoom = Number(parkingMultiMaxZoomMatch[1]);
const parkingActiveZoom = Number(Math.min(parkingMinZoom + 0.2, parkingMultiMaxZoom - 0.1).toFixed(2));
const parkingSingleChoiceZoom = Number((parkingMultiMaxZoom + 0.1).toFixed(2));


const { createFilterGroups, toggleFilterGroup, toggleFilterItem, matchesFilters } = await import('../filters.js');
let checks = 0;
const verify = (test, message) => { assert.ok(test, message); checks++; };
const pause = () => new Promise(resolve => setTimeout(resolve, 35));

// Независимая проверка ИЛИ и отсутствия пустой выдачи на допустимых действиях.
const groups = createFilterGroups(points);
let selections = new globalThis.Map();
for (const group of groups) {
  selections = toggleFilterGroup(selections, group.kind);
  verify(points.some(point => matchesFilters(point, selections, groups)), `Группа ${group.kind} не создаёт пустую выдачу`);
  selections = toggleFilterGroup(selections, group.kind);
  for (const item of group.items) {
    selections = toggleFilterItem(selections, group.kind, item.value);
    verify(points.some(point => matchesFilters(point, selections, groups)), `Элемент ${item.value} не создаёт пустую выдачу`);
    selections = toggleFilterItem(selections, group.kind, item.value);
  }
}
verify(points.filter(p => matchesFilters(p, new globalThis.Map(), groups)).length === points.length, 'Без фильтров отображаются все объекты');
verify(groups.filter(g => g.items.length === 0).length === 3, 'Три одиночные категории');

try {
  const { selectionState, getSelectionClearZoom, sheetState, mobileSheetHeight, setSheetExpanded, walkingMetricsByObject, createParkingCard } = await import(pathToFileURL(target));
  const parkingBelowZoom = () => (getSelectionClearZoom() ?? parkingMinZoom) - .5;
  await pause();
  const expectMode = (mode, message) => {
    const parking = mode === 'parking';
    verify(nodes['object-filters'].hidden === parking && nodes['parking-filters'].hidden === !parking
      && nodes['objects-mode'].getAttribute('aria-pressed') === String(!parking)
      && nodes['parking-mode'].getAttribute('aria-pressed') === String(parking), message);
  };
  expectMode('objects', 'До выбора открыт только раздел объектов');
  const pageSource = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  verify(!['Выберите типы зданий или отдельные пункты внутри разделов.', 'Парковки у выбранного объекта',
    'От центра парковки до объекта. Область поиска не меняется.', 'Сначала выберите объект, чтобы перейти к парковкам.']
    .some(text => pageSource.includes(text)), 'Лишние пояснения удалены из панели');
  verify(nodes['parking-filter-controls'].disabled, 'Без выбранного объекта фильтры парковок недоступны');
  verify(nodes['parking-mode'].getAttribute('aria-disabled') === 'true' && !nodes['parking-mode'].disabled, 'Недоступная кнопка принимает нажатия для подсказки');
  nodes['parking-mode'].click();
  await flushWalking();
  expectMode('objects', 'Без объекта нельзя открыть раздел парковок');
  verify(!nodes['filter-notice'].hidden && nodes['filter-notice'].textContent.includes('Сначала выберите объект'),
    'Нажатие недоступной кнопки показывает сообщение');
  if (process.argv.includes('--retry')) {
    verify(!nodes['data-status'].hidden, 'Ошибки обоих API видны пользователю');
    const buttons = nodes['data-status'].children.flatMap(row => row.children).filter(node => node.tagName === 'BUTTON');
    verify(buttons.length === 2, 'Каждый источник можно повторить независимо');
    buttons.forEach(button => button.click());
    await pause();
    verify(nodes['data-status'].hidden, 'После повторной загрузки ошибки исчезают');
  }
  const map = window.__fakeMap;
  const attribution = nodes.map.querySelector('.maplibregl-ctrl-attrib');
  verify(map.options.attributionControl.compact === true && attribution.getAttribute('open') === null
    && !attribution.classList.contains('maplibregl-compact-show'), 'Подпись источников изначально свёрнута');
  attribution.setAttribute('open', '');
  attribution.classList.add('maplibregl-compact-show');
  map.emit('resize');
  verify(attribution.getAttribute('open') !== null && attribution.classList.contains('maplibregl-compact-show'),
    'Открытая пользователем подпись не закрывается при изменении размера карты');
  verify(requests.includes('/api/v1/points'), 'Объекты загружены через API');
  const all = () => [...nodes.map.children].filter(child => child.classList.contains('marker'));
  const visible = () => all().filter(child => child.style.display !== 'none');
  const filterItem = (text) => {
    nodes['objects-mode'].click();
    const found = [...nodes['filter-groups'].children].flatMap(section => section.children).flatMap(child => child.children || []).find(button => button.dataset?.filterValue === text);
    verify(Boolean(found), `Кнопка ${text} существует`);
    found.click();
    return found;
  };
  const kindButton = kind => {
    nodes['objects-mode'].click();
    return [...nodes['single-filter-groups'].children, ...nodes['filter-groups'].children]
      .flatMap(section => [section, ...section.children, ...section.children.flatMap(c => c.children)])
      .find(button => button.dataset?.filterAll === kind);
  };

  if (process.argv.includes('--invalid-radius')) {
    all()[0].click();
    await flushWalking();
    verify(map.getSource('campus-search').data.features.length === 0, 'Без радиуса API нет выдуманного круга');
    verify(map.getSource('parking-points').data.features.length === 0, 'Без радиуса API нет парковок');
    expectMode('objects', 'Выбор при ошибке парковок не переключает панель');
    nodes['parking-mode'].click();
    await flushWalking();
    expectMode('parking', 'Раздел открывается вручную даже при ошибке парковок');
    verify(nodes['parking-panel-status'].textContent.includes('Не удалось') && !nodes['parking-retry'].hidden,
      'Раздел парковок показывает ошибку и повтор загрузки');
    verify(nodes['parking-summary'].hidden, 'Ошибка API не выглядит как ноль найденных парковок');
    verify(nodes['parking-filter-controls'].disabled, 'При ошибке загрузки фильтры не используют выдуманный радиус');
    verify(nodes['parking-results'].hidden && nodes['parking-results-list'].children.length === 0,
      'Ошибка API не показывает старый или выдуманный список парковок');
    nodes['parking-retry'].click();
    await flushWalking();
    await pause();
    verify(map.getSource('campus-search').data.features.length === 1, 'Повторный ответ с радиусом показывает круг');
    verify(nodes['parking-retry'].hidden && nodes['parking-summary'].textContent.includes('750 м'), 'Повтор обновляет данные панели и убирает ошибку');
    verify(!nodes['parking-filter-controls'].disabled, 'Успешный повтор включает фильтры');
  }
  if (process.argv.includes('--cancel-before-parking')) {
    all()[0].click();
    await flushWalking();
    nodes.map.children.find(el => el.classList.contains('overview-control')).children[0].click();
    await flushWalking();
    await new Promise(resolve => setTimeout(resolve, 180));
    verify(selectionState.objectId === null && map.getSource('parking-points').data.features.length === 0,
      'Поздняя загрузка словаря не возвращает парковки после отмены выбора');
    verify(map.getSource('campus-search').data.features.length === 0, 'Поздний ответ не возвращает круг');
    expectMode('objects', 'Поздняя загрузка не возвращает раздел парковок после отмены выбора');
    verify(nodes['parking-mode'].getAttribute('aria-disabled') === 'true' && nodes['parking-object-address'].textContent === '', 'Сброс очищает данные панели');
    verify(nodes['parking-results'].hidden && nodes['parking-results-list'].children.length === 0,
      'Поздний ответ после отмены выбора не возвращает список парковок');
  }
  if (process.argv.includes('--slow-parking')) {
    all()[0].click();
    await flushWalking();
    verify(map.getSource('campus-search').data.features.length === 0, 'До получения радиуса API круг не рисуется');
    verify(getSelectionClearZoom() === null, 'До радиуса API адаптивный порог не выдумывается');
    expectMode('objects', 'Выбор до загрузки парковок сохраняет текущий раздел');
    nodes['parking-mode'].click();
    await flushWalking();
    expectMode('parking', 'Пользователь может открыть раздел во время загрузки');
    verify(nodes['parking-summary'].hidden && nodes['parking-panel-status'].textContent.includes('Загружаем'),
      'До прихода данных показана загрузка, а не пустая выдача');
    verify(nodes['parking-filter-controls'].disabled, 'До загрузки парковок условия отбора недоступны');
    verify(nodes['parking-results'].hidden && nodes['parking-results-list'].children.length === 0,
      'Список не появляется до загрузки парковок');
    all()[1].click();
    await flushWalking();
    nodes['objects-mode'].click();
    await flushWalking();
    nodes['parking-mode'].fire('animationend');
    await new Promise(resolve => setTimeout(resolve, 180));
    verify(map.getSource('parking-points').data.features.length === 0, 'Поздний ответ использует последний выбранный кампус');
    expectMode('objects', 'Дозагрузка сохраняет вручную выбранный раздел объектов');
    verify(!nodes['parking-mode'].classList.contains('filter-mode--attention'), 'Дозагрузка не запускает новый импульс подсветки');
    nodes['parking-mode'].click();
    await flushWalking();
    verify(nodes['parking-object-address'].textContent === points[1].address
      && nodes['parking-panel-status'].textContent.includes('не найдены'), 'Панель отражает последний объект после дозагрузки');
  }
  verify(map.fitCalls.at(-1).points.length >= points.length, 'После загрузки карта показывает общий обзор объектов');
  verify(nodes['filter-panel'].classList.contains('filter-panel--collapsed') === mobile, 'На телефоне карта стартует с нижней ручкой, на компьютере фильтры открыты');
  if (mobile) {
    verify(mobileSheetHeight() === 32 && nodes['mobile-sheet'].classList.contains('mobile-sheet--closed'), 'Закрытая панель оставляет нижнюю ручку');
    nodes['sheet-handle'].fire('pointerdown', { pointerId: 1, clientY: 800 });
    nodes['sheet-handle'].fire('pointerup', { pointerId: 1, clientY: 700 });
    verify(!nodes['filter-panel-content'].hidden && !sheetState.filtersExpanded, 'Первый свайп раскрывает компактные фильтры');
  }
  verify(map.fitCalls[0].options.duration === 0, 'Стартовый обзор без анимации');
  verify(visible().length === points.length, 'Все маркеры изначально видимы');
  verify(nodes['single-filter-groups'].children.length === 3, 'Одиночные фильтры в отдельном блоке');
  verify(nodes['filter-groups'].children.length === 3, 'Остальные разделы с уточнениями');
  const first = filterItem('Международных экономических отношений');
  await pause();
  verify(visible().length === 1, 'Факультет открывает кампус');
  verify(first.getAttribute('aria-pressed') === 'true', 'Факультет активен');
  expectMode('objects', 'Автоматический выбор единственного объекта не мешает продолжать фильтрацию');
  verify(Boolean(map.container.children.find(el => el.classList.contains('building-popup'))), 'Открывается карточка единственного кампуса');
  const second = filterItem('Социальных наук и массовых коммуникаций');
  await pause();
  verify(first.getAttribute('aria-pressed') === 'true' && second.getAttribute('aria-pressed') === 'true', 'Оба факультета остаются активны');
  verify(visible().length === 1, 'Факультеты одного кампуса дают один маркер');
  verify(!nodes['filter-notice'].hidden && nodes['filter-notice'].textContent.includes('Ленинградский'), 'Toast поясняет общий адрес');
  kindButton('Спортцентр').click();
  await flushWalking();
  await pause();
  verify(visible().length === 2, 'ИЛИ с другим типом');
  map.bearing = 38;
  map.pitch = 47;
  kindButton('Лицей').click();
  await flushWalking();
  await pause();
  verify(map.fitCalls.at(-1).options.bearing === 38 && map.fitCalls.at(-1).options.pitch === 47, 'Фильтрация сохраняет углы');
  const overview = nodes.map.children.find(el => el.classList.contains('overview-control'));
  verify(Boolean(overview), 'Кнопка обзора добавлена как MapLibre control');
  overview.children[0].click();
  await flushWalking();
  await pause();
  verify(visible().length === 3, 'Кнопка обзора не сбрасывает фильтры');
  verify(map.fitCalls.at(-1).points.length >= points.length, 'Кнопка обзора показывает общий вид карты');
  verify(map.bearing === 0 && map.pitch === 0, 'Кнопка обзора сбрасывает углы');
  map.emit('resize');
  await pause();
  verify(map.fitCalls.at(-1).points.length >= points.length, 'Resize сохраняет общий вид карты при активных фильтрах');
  map.bearing = -29;
  map.pitch = 24;
  nodes['objects-mode'].click();
  await flushWalking();
  nodes['reset-filters'].click();
  await flushWalking();
  await pause();
  verify(visible().length === points.length, 'Сброс фильтров восстанавливает все маркеры');
  verify(map.bearing === -29 && map.pitch === 24, 'Сброс фильтров сохраняет углы');
  verify(nodes['reset-filters'].disabled, 'Без фильтров кнопка сброса отключена');
  all()[0].click();
  await flushWalking();
  all()[1].click();
  await flushWalking();
  await pause();
  verify(all()[1].classList.contains('marker--selected') && !all()[0].classList.contains('marker--selected'), 'Прерывание полёта оставляет выбранной последнюю точку');
  const popup = nodes.map.children.find(el => el.classList.contains('building-popup'));
  verify(Boolean(popup), 'После переключения осталась одна карточка');
  const popupClose = popup.children[0].children[0];
  popupClose.click();
  await flushWalking();
  verify(all()[1].classList.contains('marker--selected'), 'Крестик карточки сохраняет выбор объекта');
  verify(selectionState.objectId === points[1].id, 'ID объекта не зависит от открытой карточки');
  expectMode('objects', 'Закрытие карточки не переключает раздел фильтров');
  verify(map.getSource('campus-search').data.features.length === 1, 'Круг остаётся после закрытия карточки');
  const beforeResize = map.fitCalls.length;
  map.emit('resize');
  verify(selectionState.objectId === points[1].id && !nodes.map.children.some(el => el.classList.contains('building-popup')), 'Resize сохраняет выбранный объект и не открывает закрытую карточку');
  overview.children[0].click();
  await flushWalking();
  await pause();
  map.emit('resize');
  verify(map.fitCalls.at(-1).points.length >= points.length, 'Resize после сброса сохраняет общий вид карты');
  await pause();
  verify(map.getSource('parking-points').data.features.length === 0, 'Без выбранного кампуса парковки скрыты');
  verify(map.getSource('campus-search').data.features.length === 0, 'В общем обзоре нет круга');
  all()[0].click();
  await flushWalking();
  await pause();
  verify(map.getSource('campus-search').data.features.length === 1, 'Выбор кампуса показывает круг');
  verify(map.getSource('parking-points').data.features.length === firstObjectParking.length, 'Показываются ближайшие парковки кампуса');
  expectMode('objects', 'Выбор объекта сохраняет раздел объектов');
  verify(nodes['parking-mode'].classList.contains('filter-mode--attention') === !reducedMotion,
    'Выбор запускает мягкую подсветку с учётом reduced motion');
  nodes['parking-mode'].fire('animationend');
  verify(!nodes['parking-mode'].classList.contains('filter-mode--attention'), 'Подсветка заканчивается после одного импульса');
  verify(nodes['parking-mode'].getAttribute('aria-disabled') === 'false', 'После выбора парковки доступны');
  verify(nodes['parking-object-address'].textContent === points[0].address
    && nodes['parking-summary'].textContent.includes(`Показано парковок: ${firstObjectParking.length}`)
    && nodes['parking-summary'].textContent.includes('750 м'), 'Панель использует выбранный объект, его парковки и радиус из API');
  verify(nodes['parking-panel-status'].hidden, 'При успешной выдаче нет лишней инструкции под фильтрами');
  const selectedBuilding = nodes.map.children.find(el => el.classList.contains('building-popup'));
  const selectedParkingData = map.getSource('parking-points').data;
  const selectedCircleData = map.getSource('campus-search').data;
  let panelCameraMoves = 0;
  const panelCameraSubscription = map.on('movestart', () => { panelCameraMoves++; });
  nodes['objects-mode'].click();
  await flushWalking();
  expectMode('objects', 'Можно вручную вернуться к фильтрам объектов');
  verify(selectionState.objectId === points[0].id && selectedBuilding.isConnected
    && map.getSource('parking-points').data === selectedParkingData
    && map.getSource('campus-search').data === selectedCircleData, 'Смена раздела сохраняет карточку, объект, парковки и круг');
  nodes['parking-mode'].click();
  await flushWalking();
  expectMode('parking', 'Можно вернуться к парковкам выбранного объекта');
  verify(panelCameraMoves === 0, 'Переключение разделов не двигает камеру');
  panelCameraSubscription.unsubscribe();
  nodes['objects-mode'].click();
  await flushWalking();
  all()[0].click();
  await flushWalking();
  await pause();
  expectMode('objects', 'Повторный выбор того же объекта сохраняет ручной режим');
  verify(!nodes['parking-mode'].classList.contains('filter-mode--attention'), 'Повторный клик по тому же объекту не мигает заново');
  nodes.map.children.find(el => el.classList.contains('building-popup')).children[0].children[0].click();
  await flushWalking();
  expectMode('objects', 'Закрытие карточки сохраняет и ручной режим объектов');
  all()[1].click();
  await flushWalking();
  await pause();
  expectMode('objects', 'Смена объекта не переключает раздел');
  verify(nodes['parking-mode'].classList.contains('filter-mode--attention') === !reducedMotion, 'Новый объект снова подсвечивает кнопку');
  nodes['parking-mode'].click();
  await flushWalking();
  expectMode('parking', 'Парковки нового объекта открываются только по нажатию');
  verify(!nodes['parking-mode'].classList.contains('filter-mode--attention'), 'Нажатие на парковки завершает подсветку');
  verify(nodes['parking-object-address'].textContent === points[1].address
    && nodes['parking-summary'].textContent.includes('Показано парковок: 0')
    && nodes['parking-panel-status'].textContent.includes('не найдены'), 'Для объекта без парковок есть понятное сообщение');
  verify(map.getSource('parking-points').data.features.length === 0, 'Смена кампуса убирает предыдущие парковки');
  all().find((_, i) => points[i].kind !== 'Кампус').click();
  await flushWalking();
  await pause();
  verify(map.getSource('campus-search').data.features.length === 1, 'Другой тип объекта также показывает круг');
  verify(map.getSource('parking-points').data.features.length > 0, 'Для другого типа объекта доступны ближайшие парковки');
  for (const kind of new Set(points.map(point => point.kind))) {
    const index = points.findIndex(point => point.kind === kind);
    all()[index].click();
    await flushWalking();
    await pause();
    const circle = map.getSource('campus-search').data.features[0];
    verify(Boolean(circle), `Для типа ${kind} есть круг`);
    const center = points[index].coords;
    const vertex = circle.geometry.coordinates[0][0];
    const actualRadius = (vertex[1] - center[1]) * Math.PI / 180 * 6371008.8;
    verify(Math.abs(actualRadius - 750) < 0.001, `Для типа ${kind} используется радиус 750 м из API`);
  }
  all()[0].click();
  await flushWalking();
  await pause();
  map.zoom = parkingActiveZoom;
  map.parkingQueryFeatures = [foreignParking];
  map.emit('click', { point: map.project([37.61, 55.75]), lngLat: { lng: 37.61, lat: 55.75 } });
  await flushWalking();
  verify(!nodes.map.children.some(el => el.classList.contains('parking-popup')), 'Чужая парковка не участвует в выборе');
  // Проверки парковок: вся линия вместо овалов, hover, закрепление, соседние линии, касание.
  verify(map.layers.at(-1).id === 'map-labels', 'Парковки не перекрывают подписи базовой карты');
  verify(!map.layers.some(layer => layer.id.includes('oval')), 'Центральные овалы удалены');
  verify(map.getLayer('parking-areas').type === 'fill', 'Замкнутые MultiLineString получают отдельный слой заливки');
  verify(map.getLayer('parking-areas-choice').type === 'fill', 'В списке соседних парковок раскрашиваются также замкнутые контуры');
  verify(map.getLayer('parking-points-choice').type === 'line', 'Для близких линий есть отдельный разноцветный слой');
  verify(map.getLayer('parking-points').paint['line-width'].at(-1) === 4, 'Обычные линии не перекрывают улицу широкой обводкой');
  verify(map.getSource('parking-points').data.features.length === firstObjectParking.length, 'Парковки загружены из API');
  verify(map.getSource('parking-areas').data.features.length === 2, 'Две части MultiLineString объединяются в замкнутую заливку');
  verify(map.getSource('parking-areas').data.features[0].properties.id === 102, 'Заливка сохраняет ID парковки');
  verify(map.getSource('parking-points').data.features[1].geometry.type === 'MultiLineString', 'Исходная геометрия остаётся MultiLineString');

  map.zoom = parkingBelowZoom();
  const parkPoint = map.project([37.61, 55.75]);
  const parkEvent = { point: parkPoint, lngLat: { lng: 37.61, lat: 55.75 }, originalEvent: { pointerType: 'mouse' } };
  map.parkingQueryFeatures = [sampleParking[0]];
  const currentParkingPopup = () => nodes['parking-sheet-slot'].querySelector('.parking-popup') ?? nodes.map.children.find(child => child.classList.contains('parking-popup'));
  const routeFeatures = () => map.getSource('parking-route').data.features;
  const nestedText = element => [element.textContent, ...element.children.flatMap(nestedText)].join(' ');
  map.emit('mousemove', parkEvent);
  await new Promise(resolve => setTimeout(resolve, 470));
  verify(Boolean(currentParkingPopup()), 'Выбранные парковки доступны по наведению даже ниже 14');
  let hoverCloseMoves = 0;
  const hoverCloseSubscription = map.on('movestart', () => { hoverCloseMoves++; });
  currentParkingPopup().children[0].children[0].click();
  await flushWalking();
  await pause();
  verify(hoverCloseMoves === 0, 'Закрытие предпросмотра не сдвигает карту');
  hoverCloseSubscription.unsubscribe();
  map.emit('click', parkEvent);
  await flushWalking();
  verify(selectionState.parkingId === '101', 'Нажатие ниже 14 выбирает парковку без ручного приближения');
  currentParkingPopup().children[0].children[0].click();
  await flushWalking();
  await pause();
  verify(map.getLayer('parking-points-choice').minzoom === 0 && map.getLayer('parking-areas-choice').minzoom === 0,
    'Цветные варианты выбора не скрываются ниже 14');
  map.zoom = parkingActiveZoom;
  const fitsBeforeHover = map.fitCalls.length;
  map.emit('mousemove', parkEvent);
  verify(!currentParkingPopup(), 'При наведении карточка не появляется мгновенно');
  await new Promise(resolve => setTimeout(resolve, 470));
  verify(Boolean(currentParkingPopup()), 'После задержки карточка парковки доступна');
  verify(currentParkingPopup().classList.contains('parking-popup--docked')
    && nodes.map.classList.contains('map--parking-open')
    && !nodes['filter-panel'].classList.contains('filter-panel--parking-open'),
    'Предпросмотр сразу занимает боковую или нижнюю панель с местом для навигации');
  verify(selectionState.route === null && routeFeatures().length === 0
    && map.fitCalls.length === fitsBeforeHover, 'Наведение не строит линию и не подбирает масштаб');
  const cardText = nestedText(currentParkingPopup());
  verify(cardText.includes('Будни') && cardText.includes('08:00–21:00'), 'Карточка указывает период и часы');
  verify(cardText.includes('80 ₽/ч') && cardText.includes('Бесплатно'), 'Нулевая и платная цена различаются по времени');
  verify(cardText.includes('Мотоцикл') && cardText.includes('Легковой автомобиль'), 'Тарифы разделены по виду транспорта');
  verify(cardText.includes('Первые 30 мин') && cardText.includes('Далее — 150 ₽/ч'), 'Дифференцированный тариф читаем');
  map.parkingQueryFeatures = [];
  map.emit('mousemove', parkEvent);
  await new Promise(resolve => setTimeout(resolve, parkingCloseDelay + 60));
  verify(!currentParkingPopup(), 'Уход курсора с парковки закрывает временную карточку');
  verify(!nodes.map.classList.contains('map--parking-open')
    && !nodes['filter-panel'].classList.contains('filter-panel--parking-open'),
    'Закрытие предпросмотра освобождает место в интерфейсе');
  // Если под курсором несколько парковок, сразу показываем цветной список — не выбираем первую случайно.
  map.parkingQueryFeatures = [sampleParking[0], sampleParking[1]];
  map.emit('mousemove', parkEvent);
  verify(!currentParkingPopup(), 'Множественный список также открывается с задержкой');
  await new Promise(resolve => setTimeout(resolve, 470));
  verify(nestedText(currentParkingPopup()).includes('Здесь несколько парковок'), 'Наведение на близкие парковки открывает список выбора');
  const hoverChoicePopup = currentParkingPopup();
  verify(hoverChoicePopup.classList.contains('parking-popup--docked'), 'Список близких парковок открывается в той же панели');
  const hoverList = hoverChoicePopup.children[0].children[1].children.at(-1);
  const coloredButtons = hoverList.children;
  verify(coloredButtons[0].style['--parking-choice-color'] === '#cf3643', 'Первая парковка отмечена красным');
  verify(coloredButtons[1].style['--parking-choice-color'] === '#178451', 'Вторая парковка отмечена зелёным');
  verify(map.getLayer('parking-points-choice').paint['line-color'].includes('#178451'), 'Цвет кнопки совпадает с цветом линии');
  verify(map.getLayer('parking-points').paint['line-color'].includes('#cf3643'), 'Базовая линия первой парковки не остаётся синей под цветным слоем');
  verify(map.getLayer('parking-areas').paint['fill-color'].includes('#178451'), 'Заливка парковок также использует цвета выбора');
  const cssSource = fs.readFileSync(path.join(root, 'styles.css'), 'utf8');
  verify(/\.parking-choice__option:focus-visible\s*\{[^}]*outline:\s*2px solid var\(--parking-choice-color/.test(cssSource),
    'При фокусе обводка кнопки использует её собственный цвет, а не синий');
  coloredButtons[0].fire('mouseenter');
  verify(coloredButtons[0].classList.contains('is-highlighted'), 'Наведение на вариант выделяет его кнопку');
  verify(map.getLayer('parking-points-active').filter.at(-1) === 101, 'Наведение на красную кнопку выделяет первую парковку');
  coloredButtons[1].fire('mouseenter');
  verify(routeFeatures().length === 0 && map.fitCalls.length === fitsBeforeHover, 'Наведение на вариант только подсвечивает геометрию');
  verify(map.getLayer('parking-points-active').filter.at(-1) === 102, 'Наведение на зелёную кнопку выделяет вторую парковку');
  coloredButtons[1].fire('mouseleave');
  verify(map.getLayer('parking-points-active').filter.at(-1) === '__none__', 'После ухода подсветка одного варианта снимается');
  map.emit('mousemove', parkEvent);
  verify(currentParkingPopup() === hoverChoicePopup, 'Список не мигает при перемещении мыши вдоль соседних линий');
  map.parkingQueryFeatures = [sampleParking[0]];
  map.emit('mousemove', parkEvent);
  verify(currentParkingPopup() === hoverChoicePopup, 'При переходе к одной линии список выбора остаётся на месте');
  verify(nestedText(currentParkingPopup()).includes('Здесь несколько парковок'), 'Список не сменяется одинарной карточкой');
  map.parkingQueryFeatures = [];
  map.emit('mousemove', parkEvent);
  await new Promise(resolve => setTimeout(resolve, parkingCloseDelay + 60));
  verify(!currentParkingPopup(), 'Временный список закрывается после ухода курсора');
  verify(map.getLayer('parking-points').paint['line-color'] === '#2e83e4', 'После закрытия списка парковкам возвращается обычный синий цвет');
  map.parkingQueryFeatures = [sampleParking[0], sampleParking[1]];
  map.emit('mousemove', parkEvent);
  await new Promise(resolve => setTimeout(resolve, 470));
  const stickyChoicePopup = currentParkingPopup();
  map.parkingQueryFeatures = [sampleParking[0]];
  map.emit('click', parkEvent);
  await flushWalking();
  verify(currentParkingPopup() === stickyChoicePopup, 'Клик при небольшом сдвиге закрепляет список, а не открывает одну парковку');
  map.parkingQueryFeatures = [];
  map.emit('mousemove', parkEvent);
  await new Promise(resolve => setTimeout(resolve, parkingCloseDelay + 60));
  verify(currentParkingPopup() === stickyChoicePopup, 'Закреплённый список не исчезает при отводе курсора');
  stickyChoicePopup.children[0].children[0].click();
  await flushWalking();
  verify(!currentParkingPopup(), 'Закреплённый список можно закрыть крестиком');
  map.parkingQueryFeatures = [sampleParking[0]];
  map.emit('click', parkEvent);
  await flushWalking();
  verify(Boolean(currentParkingPopup()), 'Клик открывает закреплённую карточку');
  map.parkingQueryFeatures = [];
  map.emit('mousemove', parkEvent);
  await new Promise(resolve => setTimeout(resolve, parkingCloseDelay + 60));
  verify(Boolean(currentParkingPopup()), 'Закреплённая карточка не исчезает после отвода курсора');
  map.parkingQueryFeatures = [sampleParking[0], sampleParking[1]];
  map.emit('click', { ...parkEvent, originalEvent: { pointerType: 'touch' } });
  await flushWalking();
  verify(nestedText(currentParkingPopup()).includes('Здесь несколько парковок'), 'При наложении линий открывается выбор');
  const options = currentParkingPopup().children[0].children[1].children.at(-1).children;
  verify(options.length === 2, 'Обе близкие парковки доступны для выбора');
  options[1].click();
  await flushWalking();
  verify(nestedText(currentParkingPopup()).includes('Парковочная зона №2222'), 'Нажатие на второй вариант открывает его карточку');
  verify(selectionState.route?.parkingId === '102' && routeFeatures().length === 1,
    'Выбор из списка заменяет предыдущую линию единственной новой');
  verify(Math.abs(selectionState.route.geometry.coordinates[0][1] - 55.755) < 1e-8,
    'Линия начинается в центре области, полученном из API');
  verify(JSON.stringify(selectionState.route.geometry.coordinates[1]) === JSON.stringify(points[0].entranceCoords),
    'Прямая линия соединяет парковку со входом, а не маркером здания');
  verify(selectionState.route.distanceType === 'walking' && selectionState.route.distanceMeters > 550
    && selectionState.route.distanceMeters < 560, 'Сохранено расстояние маршрута в метрах');
  verify(nestedText(currentParkingPopup()).includes('Пешком до входа: 556 м'), 'Карточка явно обозначает тип расстояния');
  const routeFit = map.fitCalls.at(-1);
  const inFit = point => routeFit.points.some(p => p[0] === point[0] && p[1] === point[1]);
  verify(selectionState.route.geometry.coordinates.every(inFit)
    && sampleParking[1].geometry.coordinates.flat().every(inFit),
    'Камера включает весь контур парковки, её центр и выбранный объект');
  const padding = routeFit.options.padding;
  const viewport = nodes.map.getBoundingClientRect();
  const cardBounds = currentParkingPopup().getBoundingClientRect();
  const panelBounds = nodes['filter-panel'].getBoundingClientRect();
  verify(mobile ? padding.bottom === mobileSheetHeight({ forCamera: true }) + 24 && padding.top === 24
    : padding.right > viewport.right - cardBounds.left
    && (nodes['filter-panel-content'].hidden ? padding.left === 24 : padding.left > panelBounds.right),
    'Отступы учитывают карточку и панель фильтров');
  verify(padding.top + padding.bottom < viewport.height && padding.left + padding.right < viewport.width,
    'После отступов остаётся место для карты');
  verify(currentParkingPopup().classList.contains('parking-popup--docked'), 'Выбранная карточка закреплена у края экрана');
  const selectedRoute = selectionState.route;
  const fitCount = map.fitCalls.length;
  currentParkingPopup().fire('click');
  currentParkingPopup().fire('focusin');
  await flushWalking();
  verify(map.fitCalls.length === fitCount && selectionState.route === selectedRoute,
    'Работа с закреплённой карточкой не запускает повторный перелёт');
  nodes['objects-mode'].click();
  await flushWalking();
  nodes['parking-mode'].click();
  await flushWalking();
  verify(selectionState.route === selectedRoute && map.fitCalls.length === fitCount,
    'Смена разделов сохраняет линию и камеру');
  nodes['filter-toggle'].click();
  await flushWalking();
  verify(selectionState.route === selectedRoute && map.fitCalls.length === fitCount,
    'Сворачивание панели меняет только отступы без нового подбора маршрута');
  nodes['filter-toggle'].click();
  await flushWalking();
  map.emit('resize');
  verify(map.fitCalls.at(-1).options.duration === 0 && selectionState.route === selectedRoute,
    'При изменении окна общий кадр адаптируется без анимации и потери маршрута');
  const parkingClose = currentParkingPopup().children[0].children[0];
  parkingClose.click();
  await flushWalking();
  verify(!currentParkingPopup(), 'Крестик закрывает парковочную карточку');
  verify(selectionState.route === null && routeFeatures().length === 0,
    'На телефоне закрытие сохраняет выбранную парковку и линию');
  await pause();
  verify(!map.isMoving(), 'Сдвиг после закрытия карточки завершён');
  verify(JSON.stringify(map.getLayer('parking-points-choice').filter).includes('["literal",[]]'), 'Закрытие списка очищает разноцветную подсветку');
  // Несколько линий попадают в область поиска, но в список идут лишь совсем близкие.
  const fartherParking = {
    ...sampleParking[1],
    properties: { ...sampleParking[1].properties, id: 199 },
    geometry: { type: 'MultiLineString', coordinates: [[[37.60, 55.77], [37.62, 55.77]]] }
  };
  map.parkingQueryFeatures = [sampleParking[0], fartherParking];
  map.emit('click', parkEvent);
  await flushWalking();
  verify(!nestedText(currentParkingPopup()).includes('Здесь несколько парковок'),
    'Соседняя линия дальше порога не вызывает множественный выбор');
  currentParkingPopup().children[0].children[0].click();
  await flushWalking();
  await pause();
  map.parkingQueryFeatures = [sampleParking[0], sampleParking[1]];
  map.zoom = parkingSingleChoiceZoom;
  map.emit('click', parkEvent);
  await flushWalking();
  verify(!nestedText(currentParkingPopup()).includes('Здесь несколько парковок'),
    `При зуме ${parkingMultiMaxZoom}+ список отключён и выбирается ближайшая парковка`);
  currentParkingPopup().children[0].children[0].click();
  await flushWalking();
  await pause();
  map.zoom = parkingActiveZoom;
  // При кратком наведении курсора на парковку таймер сбрасывается после ухода.
  map.parkingQueryFeatures = [sampleParking[0]];
  map.emit('mousemove', parkEvent);
  map.parkingQueryFeatures = [];
  map.emit('mousemove', parkEvent);
  await new Promise(resolve => setTimeout(resolve, 470));
  verify(!currentParkingPopup(), 'Короткий проход курсора не открывает карточку');

  map.parkingQueryFeatures = manyParkingFeatures;
  map.emit('click', parkEvent);
  await flushWalking();
  const manyOptions = currentParkingPopup().children[0].children[1].children.at(-1).children;
  verify(manyOptions.length === 11, 'Все 11 близко расположенных парковок отображаются в выборе');
  verify(new Set(manyOptions.map(option => option.style['--parking-choice-color'])).size === 11, 'У 11 парковок разные цвета');
  manyOptions[10].fire('mouseenter');
  verify(map.getLayer('parking-points-active').filter.at(-1) === 310, 'Подсветка работает и для одиннадцатой парковки');
  currentParkingPopup().children[0].children[0].click();
  await flushWalking();
  await pause();

  map.parkingQueryFeatures = [closedParking];
  map.emit('click', {
    point: map.project([37.61, 55.755]),
    lngLat: { lng: 37.61, lat: 55.755 },
    originalEvent: { pointerType: 'mouse' }
  });
  verify(nestedText(currentParkingPopup()).includes('Парковочная зона №3333'), 'Нажатие внутри замкнутого MultiLineString открывает его карточку');
  verify(map.getLayer('parking-areas-active').filter.at(-1) === 103, 'Выбранный замкнутый контур заливается цветом активной парковки');
  const parkingAreas = map.getSource('parking-areas').data.features;
  verify(parkingAreas.every(area => area.geometry.coordinates[0][0].length === 2), 'Заливка использует геометрию координат');
  currentParkingPopup().children[0].children[0].click();
  await flushWalking();
  await pause();
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
  const closeParking = async () => {
    currentParkingPopup()?.children[0].children[0].click();
    await flushWalking();
    await pause();
  };
  map.zoom = parkingActiveZoom;
  map.parkingQueryFeatures = [sampleParking[0]];

  // Длительное движение вдоль линии — не удержание курсора.
  map.emit('mousemove', parkEvent);
  await wait(300);
  const moved = { ...parkEvent, point: { x: parkPoint.x + 5, y: parkPoint.y }, lngLat: { lng: 37.618, lat: 55.75 } };
  map.emit('mousemove', moved);
  await wait(150);
  verify(!currentParkingPopup(), 'Движение вдоль той же линии перезапускает задержку');
  await wait(320);
  verify(Boolean(currentParkingPopup()), 'Остановка после движения открывает карточку');
  verify(currentParkingPopup().classList.contains('parking-popup--docked'), 'После движения вдоль парковки предпросмотр открывается в панели');
  await closeParking();

  // Малые движения не откладывают открытие и не меняют положение панели.
  map.emit('mousemove', parkEvent);
  const smallMove = { ...parkEvent, point: { x: parkPoint.x + 2, y: parkPoint.y }, lngLat: { lng: 37.613, lat: 55.75 } };
  map.emit('mousemove', smallMove);
  await wait(470);
  verify(currentParkingPopup().classList.contains('parking-popup--docked'), 'Небольшой сдвиг курсора сохраняет панель у края экрана');
  const preserved = currentParkingPopup();
  const tabs = preserved.children[0].children[1].children[1];
  const boundsBeforePin = preserved.getBoundingClientRect();
  // Браузер сначала фокусирует нажатую кнопку, затем отправляет click.
  const motorcycleTab = tabs.children[1];
  preserved.fire('pointerdown', { target: motorcycleTab });
  preserved.fire('focusin', { target: motorcycleTab });
  await flushWalking();
  verify(currentParkingPopup() === preserved && tabs.children[1] === motorcycleTab,
    'Фокус перед кликом не заменяет карточку или кнопку транспорта');
  verify(JSON.stringify(preserved.getBoundingClientRect()) === JSON.stringify(boundsBeforePin),
    'Закрепление предпросмотра не меняет положение панели');
  motorcycleTab.click();
  await flushWalking();
  preserved.fire('click', { target: motorcycleTab });
  verify(nestedText(preserved.querySelector('.parking-card__tariffs')).includes('60 ₽/ч')
    && !nestedText(preserved.querySelector('.parking-card__tariffs')).includes('80 ₽/ч'),
    'Первое нажатие после наведения действительно меняет тариф на мотоцикл');
  map.emit('click', smallMove);
  await flushWalking();
  verify(map.getSource('campus-search').data.features.length === 1, 'Закрепление парковки сохраняет круг кампуса');
  verify(currentParkingPopup() === preserved, 'Закрепление не пересоздаёт открытую карточку');
  verify(tabs.children[1].getAttribute('aria-pressed') === 'true', 'Выбранный транспорт сохраняется при закреплении');
  await closeParking();
  nodes['parking-vehicle'].value = 'Легковой автомобиль';
  nodes['parking-vehicle'].fire('change');

  // Таймеры не должны открывать карточку после начала pan/rotate/pitch.
  map.emit('mousemove', parkEvent);
  map.moving = true;
  map.emit('movestart', { originalEvent: {} });
  map.emit('mousemove', parkEvent);
  await wait(470);
  verify(!currentParkingPopup(), 'Движение камеры отменяет ожидающее наведение');
  map.moving = false;
  map.emit('mousemove', parkEvent);
  await wait(470);
  map.parkingQueryFeatures = [sampleParking[1]];
  map.emit('mousemove', parkEvent);
  await wait(470);
  verify(nestedText(currentParkingPopup()).includes('№2222'), 'Переход к другой парковке закрывает старую и открывает новую');
  await closeParking();

  // Уход с парковки не продлевает close-таймер при каждом mousemove.
  map.parkingQueryFeatures = [sampleParking[0]];
  map.emit('mousemove', parkEvent);
  await wait(470);
  map.parkingQueryFeatures = [];
  for (let i = 0; i < 4; i++) { map.emit('mousemove', parkEvent); await wait(Math.ceil((parkingCloseDelay + 80) / 4)); }
  verify(!currentParkingPopup(), 'Постоянное движение вне парковки не удерживает старую карточку');

  map.parkingQueryFeatures = [sampleParking[0]];
  map.emit('mousemove', parkEvent);
  await wait(470);
  const entered = currentParkingPopup();
  map.parkingQueryFeatures = [];
  map.emit('mousemove', parkEvent);
  await wait(400);
  verify(currentParkingPopup() === entered, 'Есть время перейти от парковки к панели у края экрана');
  map.parkingQueryFeatures = [sampleParking[1]];
  map.emit('mousemove', parkEvent);
  entered.fire('mouseenter');
  await wait(parkingCloseDelay + 60);
  verify(currentParkingPopup() === entered, 'Вход в карточку отменяет ожидающее переключение на соседнюю');
  entered.fire('focusin');
  await flushWalking();
  verify(selectionState.route?.parkingId === '101' && routeFeatures().length === 1,
    'Закрепление предпросмотра с клавиатуры строит линию');
  entered.fire('mouseleave');
  await wait(parkingCloseDelay + 60);
  verify(currentParkingPopup() === entered, 'Фокус внутри карточки закрепляет её для работы с клавиатурой');
  await closeParking();

  // Невидимые за кнопками парковки не перехватывают мышь.
  map.emit('click', { ...parkEvent, originalEvent: { target: { closest: () => ({}) } } });
  await flushWalking();
  verify(!currentParkingPopup(), 'Клик по маркеру или элементу управления не выбирает парковку под ним');
  map.parkingQueryFeatures = [sampleParking[0], sampleParking[1]];
  map.emit('click', parkEvent);
  await flushWalking();
  const choice = currentParkingPopup();
  choice.children[0].children[1].children.at(-1).children[0].fire('mouseenter');
  const evaluate = (expression, id) => {
    if (!Array.isArray(expression)) return expression;
    const [op, ...args] = expression;
    if (op === 'literal') return args[0];
    if (op === 'get') return id;
    if (op === '==') return evaluate(args[0], id) === evaluate(args[1], id);
    if (op === 'in') return evaluate(args[1], id).includes(evaluate(args[0], id));
    if (op === '!') return !evaluate(args[0], id);
    if (op === 'all') return args.every(arg => evaluate(arg, id));
    throw new Error(op);
  };
  for (const id of [101, 102, 103]) {
    for (const prefix of ['parking-points', 'parking-areas']) {
      const count = ['', '-choice', '-active'].filter(suffix => evaluate(map.getLayer(prefix + suffix).filter, id)).length;
      verify(count === 1, `Парковка ${id} рисуется ровно один раз в слоях ${prefix}`);
    }
  }
  await closeParking();
  map.parkingQueryFeatures = [sampleParking[0]];
  map.emit('click', parkEvent);
  await flushWalking();
  // Программный перелёт ниже порога не снимает ни объект, ни выбранную парковку.
  verify(selectionState.parkingId === '101', 'Клик сохраняет ID выбранной парковки');
  const routeBeforeZoom = selectionState.route;
  const parkingBeforeMode = currentParkingPopup();
  nodes['objects-mode'].click();
  await flushWalking();
  expectMode('objects', 'С закреплённой парковкой можно открыть фильтры объектов');
  verify(selectionState.objectId === points[0].id && selectionState.parkingId === '101'
    && currentParkingPopup() === parkingBeforeMode, 'Переключение раздела сохраняет выбранную парковку и её карточку');
  map.jumpTo({ zoom: parkingBelowZoom() });
  expectMode('objects', 'Программное изменение камеры не меняет ручной режим панели');
  verify(selectionState.objectId === points[0].id, 'Программный zoomend сохраняет объект');
  verify(selectionState.route === routeBeforeZoom && routeFeatures().length === 1,
    'Программный зум ниже порога не удаляет соединение');
  verify(map.getLayer('parking-points-active').minzoom === 0 && map.getLayer('parking-areas-active').minzoom === 0,
    'Общий кадр ниже 14 сохраняет видимость выбранной парковки');
  verify(selectionState.parkingId === '101' && Boolean(currentParkingPopup()), 'Программное движение сохраняет выбор парковки');
  map.jumpTo({ zoom: getSelectionClearZoom() });
  map.emit('zoomend', { originalEvent: { type: 'wheel' } });
  verify(selectionState.objectId === points[0].id, 'На адаптивной границе пользовательский зум сохраняет объект');
  expectMode('objects', 'Зум на адаптивной границе сохраняет ручной режим панели');
  const pinned = currentParkingPopup();
  map.emit('movestart', { originalEvent: { type: 'mousedown' } });
  map.emit('moveend', { originalEvent: { type: 'mouseup' } });
  verify(currentParkingPopup() === pinned && selectionState.parkingId === '101', 'Ручное перемещение сохраняет закреплённую парковку');
  expectMode('objects', 'Перемещение карты сохраняет ручной режим панели');
  nodes['parking-mode'].click();
  await flushWalking();
  expectMode('parking', 'Возврат к парковкам сохраняет закреплённую карточку');
  verify(currentParkingPopup() === pinned, 'Карточка парковки не пересоздаётся при смене раздела');
  nodes['parking-mode'].focus();

  // Инерция: завершающее событие может не содержать originalEvent.
  map.emit('zoomstart', { originalEvent: { type: 'wheel' } });
  map.zoom = parkingBelowZoom();
  verify(selectionState.objectId === points[0].id, 'Во время жеста выбор ещё не сброшен');
  map.emit('zoomend');
  verify(selectionState.objectId === null && selectionState.parkingId === null, 'После пользовательского zoomend ниже адаптивного порога сброшены оба выбора');
  verify(selectionState.route === null && routeFeatures().length === 0, 'Отмена объекта удаляет линию и сохранённое расстояние');
  expectMode('parking', 'Отмена выбора не переключает открытый раздел');
  verify(nodes['parking-mode'].getAttribute('aria-disabled') === 'true' && document.activeElement === nodes['parking-mode'],
    'Отмена выбора сохраняет фокус на кнопке, доступной для получения подсказки');
  verify(nodes['parking-summary'].hidden && nodes['parking-object-address'].textContent === ''
    && nodes['parking-panel-status'].textContent.includes('Сначала выберите объект'), 'Вместо устаревших данных раздел показывает приглашение выбрать объект');
  verify(!nodes['parking-mode'].classList.contains('filter-mode--attention'), 'Отмена выбора убирает подсветку');
  nodes['parking-mode'].click();
  await flushWalking();
  verify(!nodes['filter-notice'].hidden, 'В оставшемся открытым разделе недоступная кнопка тоже показывает подсказку');
  verify(!all().some(marker => marker.classList.contains('marker--selected')), 'Выделение маркера снято');
  if (!reducedMotion) {
    verify(pinned.classList.contains('selection-exiting'), 'Карточка плавно исчезает');
    verify(map.getLayer('campus-search-fill').paint['fill-opacity'] === 0, 'Круг переходит к нулевой непрозрачности');
    verify(map.getSource('parking-points').data.features.length > 0, 'Геометрия сохраняется до завершения исчезновения');
  }
  await wait(280);
  verify(!currentParkingPopup(), 'Исчезнувшая карточка удалена');
  verify(map.getSource('parking-points').data.features.length === 0
    && map.getSource('campus-search').data.features.length === 0, 'После исчезновения источники очищены');
  map.zoom = parkingActiveZoom;
  map.emit('click', parkEvent);
  await flushWalking();
  verify(!currentParkingPopup(), 'Старые парковки нельзя выбрать после сброса объекта');

  all()[0].click();

  await flushWalking();
  await pause();
  const building = () => nodes.map.children.find(el => el.classList.contains('building-popup'));
  building().fire('keydown', { key: 'Escape' });
  verify(!building() && selectionState.objectId === points[0].id, 'Escape закрывает только карточку объекта');
  expectMode('parking', 'Escape не меняет раздел парковок');
  verify(map.getSource('parking-points').data.features.length > 0, 'Парковки остаются после Escape');
  map.parkingQueryFeatures = [sampleParking[0]];
  map.zoom = parkingActiveZoom;
  map.emit('mousemove', parkEvent);
  await wait(470);
  verify(selectionState.parkingId === null, 'Предпросмотр не является выбором парковки');
  currentParkingPopup().fire('focusin');
  await flushWalking();
  verify(selectionState.parkingId === '101', 'Закрепление предпросмотра сохраняет выбор парковки');
  await closeParking();
  verify(selectionState.parkingId === null && selectionState.objectId === points[0].id, 'Закрытие карточки снимает выбор парковки и сохраняет объект');
  verify(selectionState.route === null && routeFeatures().length === 0, 'Закрытие соблюдает правила сохранения маршрута');
  map.parkingQueryFeatures = [sampleParking[0], sampleParking[1]];
  map.emit('click', parkEvent);
  await flushWalking();
  verify(selectionState.parkingId === null, 'Закреплённый список вариантов не является выбранной парковкой');
  verify(selectionState.route === null, 'До выбора конкретного варианта линия не строится');
  currentParkingPopup().children[0].children[1].children.at(-1).children[1].click();
  await flushWalking();
  verify(selectionState.parkingId === '102', 'Выбор из списка сохраняет ID парковки');
  all()[1].click();
  await flushWalking();
  verify(selectionState.parkingId === null && !currentParkingPopup(), 'Другой объект очищает прежнюю парковку');
  verify(selectionState.route === null && routeFeatures().length === 0, 'Другой объект очищает старую линию');
  verify(map.getLayer('parking-points-active').filter.at(-1) === '__none__', 'Смена объекта очищает активную подсветку');
  await pause();

  // Новое выделение во время исчезновения не должно удаляться старым таймером.
  all()[0].click();
  await flushWalking();
  await pause();
  map.jumpTo({ zoom: Math.min(parkingBelowZoom(), map.getZoom() - .5) }, { originalEvent: { type: 'wheel' } });
  all()[1].click();
  await flushWalking();
  all()[0].click();
  await flushWalking();
  await wait(280);
  verify(selectionState.objectId === points[0].id && Boolean(building()), 'Старая анимация не закрывает новую карточку');
  verify(map.getSource('parking-points').data.features.length > 0
    && map.getLayer('parking-points').paint['line-opacity'] === .86, 'Новые парковки видны после старой анимации');
  verify(map.getSource('campus-search').data.features.length === 1, 'Новый круг не удалён старым таймером');

  // stop() старого пользовательского движения может синхронно прислать zoomend.
  map.flyTo({ zoom: Math.min(parkingBelowZoom(), map.getZoom() - .5), duration: 100 }, { originalEvent: { type: 'wheel' } });
  all()[1].click();
  await flushWalking();
  await pause();
  verify(selectionState.objectId === points[1].id && map.getSource('campus-search').data.features.length === 1,
    'Завершающие события stop() не сбрасывают новый выбор');

  // Прерывание перелёта пользователем не должно открывать отложенную карточку.
  all()[1].click();
  await flushWalking();
  map.emit('zoom', { originalEvent: { type: 'wheel' } });
  map.zoom = Math.min(parkingBelowZoom(), map.getZoom() - .5);
  map.emit('zoomend');
  await wait(280);
  verify(selectionState.objectId === null && !building(), 'Перехват перелёта ручным зумом отменяет ожидающую карточку');

  all()[0].click();

  await flushWalking();
  await pause();
  map.zoom = parkingActiveZoom;
  map.parkingQueryFeatures = [sampleParking[0]];
  map.emit('mousemove', parkEvent);
  all()[1].click();
  await flushWalking();
  await wait(470);
  verify(!currentParkingPopup(), 'Таймер наведения прежнего объекта отменён');
  all()[0].click();
  await flushWalking();
  await pause();
  map.zoom = parkingActiveZoom;
  map.emit('click', parkEvent);
  await flushWalking();
  overview.children[0].click();
  await flushWalking();
  await pause();
  verify(selectionState.objectId === null && selectionState.parkingId === null, 'Обзор сбрасывает оба ID');
  verify(selectionState.route === null && routeFeatures().length === 0, 'Общий обзор очищает линию');
  expectMode('parking', 'Общий обзор сохраняет раздел парковок с приглашением выбрать объект');
  nodes['objects-mode'].click();
  await flushWalking();
  nodes['parking-mode'].click();
  await flushWalking();
  expectMode('objects', 'После отмены выбора нельзя снова войти в парковки');
  verify(!nodes['filter-notice'].hidden, 'Повторный вход после отмены выбора объясняет, что нужен объект');
  verify(!building() && !currentParkingPopup(), 'Обзор закрывает обе карточки');
  verify(map.getSource('campus-search').data.features.length === 0
    && map.getSource('parking-points').data.features.length === 0, 'Обзор очищает круг и парковки');
  all()[0].click();
  await flushWalking();
  await pause();
  map.zoom = parkingActiveZoom;
  map.emit('click', parkEvent);
  await flushWalking();
  kindButton('Кампус').click();
  await flushWalking();
  expectMode('objects', 'Применение фильтров сохраняет вручную открытый раздел объектов');
  verify(!currentParkingPopup(), 'Изменение фильтров закрывает закреплённую парковку');
  verify(map.getSource('parking-points').data.features.length === 0, 'Фильтрация скрывает парковки прежнего кампуса');
  verify(map.getSource('campus-search').data.features.length === 0, 'Фильтрация скрывает круг');
  // Появление ждёт обработки GeoJSON, а не заканчивается до прихода геометрии.
  map.sourceDelay = 90;
  all()[0].click();
  await flushWalking();
  if (!reducedMotion) {
    verify(map.getLayer('campus-search-fill').paint['fill-opacity'] === 0, 'Круг начинает появление с нулевой прозрачности');
    verify(map.getLayer('parking-points').paint['line-opacity'] === 0, 'Парковки начинают появление с нулевой прозрачности');
    await pause();
    verify(map.getLayer('parking-points').paint['line-opacity'] === 0, 'Появление ждёт готовности источников');
  }
  await wait(110);
  verify(map.getLayer('campus-search-fill').paint['fill-opacity'] === .07
    && map.getLayer('parking-points').paint['line-opacity'] === .86, 'Появление восстанавливает заданную прозрачность');
  if (!reducedMotion) {
    verify(map.getLayer('parking-points').paint['line-opacity-transition'].duration > 0, 'Для появления задан плавный переход');
  }
  all()[1].click();
  await flushWalking();
  all()[0].click();
  await flushWalking();
  await wait(110);
  verify(selectionState.objectId === points[0].id && map.getLayer('parking-points').paint['line-opacity'] === .86,
    'Быстрая смена объекта не оставляет новые парковки прозрачными');
  verify((map.listeners.get('render')?.size ?? 0) === 0, 'После появления не остаётся слушателей анимации');
  all()[1].click();
  await flushWalking();
  overview.children[0].click();
  await flushWalking();
  await wait(110);
  verify(selectionState.objectId === null && map.getSource('campus-search').data.features.length === 0,
    'Отмена выбора во время появления не возвращает старый круг');
  verify((map.listeners.get('render')?.size ?? 0) === 0, 'Отмена выбора удаляет ожидающую анимацию');
  all()[0].click();
  await flushWalking();
  map.jumpTo({ zoom: Math.min(parkingBelowZoom(), map.getZoom() - .5) }, { originalEvent: { type: 'wheel' } });
  await wait(280);
  verify(map.getSource('parking-points').data.features.length === 0, 'Исчезновение корректно прерывает незавершённое появление');
  all()[0].click();
  await flushWalking();
  await wait(110);
  verify(map.getLayer('campus-search-fill').paint['fill-opacity'] === .07,
    'Повторное открытие после прерывания использует исходную прозрачность');
  map.sourceDelay = 10;
  // Дальний перелёт длится дольше обработки GeoJSON и самой анимации появления.
  map.cameraDelay = 400;
  map.jumpTo({ center: [37.9, 55.9], zoom: 10 });
  all()[0].click();
  await flushWalking();
  await wait(290);
  verify(map.isMoving() === !reducedMotion, 'Дальний перелёт учитывает reduced motion');
  if (!reducedMotion) {
    verify(map.getLayer('campus-search-fill').paint['fill-opacity'] === 0,
      'Круг не начинает появляться во время перелёта');
    verify(map.getLayer('parking-points').paint['line-opacity'] === 0,
      'Парковки не успевают проявиться на общем виде');
  }
  await wait(150);
  verify(!map.isMoving() && map.getLayer('campus-search-fill').paint['fill-opacity'] === .07
    && map.getLayer('parking-points').paint['line-opacity'] === .86,
    'Круг и парковки начинают появляться после завершения перелёта');
  if (!reducedMotion) {
    verify(map.getLayer('parking-points').paint['line-opacity-transition'].duration > 0,
      'После прибытия выполняется плавное появление');
  }
  // Завершение прерванного перелёта не должно запускать появление нового объекта раньше времени.
  all()[1].click();
  await flushWalking();
  await pause();
  all()[0].click();
  await flushWalking();
  await wait(290);
  if (!reducedMotion) {
    verify(map.isMoving() && map.getLayer('parking-points').paint['line-opacity'] === 0,
      'Переключение во время перелёта ждёт прибытия к последнему объекту');
  }
  await wait(150);
  verify(selectionState.objectId === points[0].id && map.getLayer('parking-points').paint['line-opacity'] === .86,
    'После переключения появляется последний выбранный объект');
  // Повторный выбор уже показанного объекта не ждёт несуществующего перелёта.
  all()[0].click();
  await flushWalking();
  await pause();
  verify(!map.isMoving() && map.getLayer('parking-points').paint['line-opacity'] === .86,
    'Повторный выбор на месте также завершает появление');
  map.cameraDelay = 8;
  // Фильтры парковок: одна выдача для геометрии, счётчика, карточек и hit-test.
  {
    nodes['objects-mode'].click();
    await flushWalking();
    nodes['reset-filters'].click();
    await flushWalking();
    all()[0].click();
    await flushWalking();
    await pause();
    nodes['parking-mode'].click();
    await flushWalking();
    const shownIds = () => map.getSource('parking-points').data.features.map(f => String(f.properties.id));
    const settleFilters = () => wait(reducedMotion ? 0 : filterFadeDuration + 120);
    const setDistance = async (value, settle = true) => {
      nodes['parking-distance'].value = String(value);
      nodes['parking-distance'].fire('input');
      if (settle) await settleFilters();
    };
    const setDisabledOnly = async (checked, settle = true) => {
      nodes['parking-disabled-only'].checked = checked;
      nodes['parking-disabled-only'].fire('change');
      if (settle) await settleFilters();
    };
    const resetParkingFilters = async (settle = true) => {
      nodes['reset-parking-filters'].click();
      await flushWalking();
      if (settle) await settleFilters();
    };
    const sourceCircle = map.getSource('campus-search').data;
    const fitsBeforeFiltering = map.fitCalls.length;
    verify(!nodes['parking-filter-controls'].disabled && nodes['reset-parking-filters'].disabled,
      'При выборе доступны условия, по умолчанию ограничений нет');
    verify(shownIds().length === firstObjectParking.length && shownIds().includes('310'),
      'По умолчанию показана и длинная парковка с центром за кругом');
    verify(Number(nodes['parking-distance'].max) > 750 && nodes['parking-distance-value'].textContent === 'Без ограничения',
      'Диапазон расстояний охватывает центры всех парковок, не подменяя радиус API');

    await setDistance(500);
    verify(shownIds().length === 11 && !shownIds().some(id => ['102', '103', '310'].includes(id)),
      '500 м исключают площадки на 556 м и длинную парковку с дальним центром');
    verify(map.getSource('parking-areas').data.features.length === 0, 'Заливка использует ту же отфильтрованную выдачу');
    verify(nodes['parking-summary'].textContent.includes('Показано парковок: 11 из 14')
      && nodes['parking-distance'].getAttribute('aria-valuetext') === 'До 500 м', 'Счётчик и подпись ползунка обновляются');
    verify(map.getSource('campus-search').data === sourceCircle && map.fitCalls.length === fitsBeforeFiltering,
      'Фильтрация не перестраивает круг и не двигает камеру');
    verify(map.getLayer('parking-points').paint['line-opacity'] === .86,
      'Изменение фильтра не перезапускает исчезновение и появление парковок');

    await setDisabledOnly(true);
    verify(JSON.stringify(shownIds()) === '["101"]', 'Условия работают через И: только близкая парковка с disabledCapacity > 0');
    map.zoom = parkingActiveZoom;
    map.parkingQueryFeatures = [sampleParking[0], sampleParking[1], manyParkingFeatures.at(-1)];
    map.emit('click', parkEvent);
    await flushWalking();
    verify(selectionState.parkingId === '101' && !nestedText(currentParkingPopup()).includes('Здесь несколько парковок'),
      'Даже устаревший результат MapLibre не возвращает исключённые парковки в список');
    const selectedPopup = currentParkingPopup(), selectedRoute = selectionState.route;
    const fitsWithSelection = map.fitCalls.length;
    await setDistance(100);
    verify(currentParkingPopup() === selectedPopup && selectionState.route === selectedRoute,
      'Подходящая выбранная парковка сохраняет карточку и линию');
    verify(map.fitCalls.length === fitsWithSelection, 'Сохранённый выбор не вызывает повторный перелёт');
    nodes['objects-mode'].click();
    await flushWalking();
    nodes['parking-mode'].click();
    await flushWalking();
    verify(selectionState.parkingFilters.disabledOnly && selectionState.parkingFilters.maxDistanceMeters === 100,
      'Ручное переключение разделов сохраняет условия парковок');

    await resetParkingFilters();
    verify(currentParkingPopup() === selectedPopup && shownIds().length === firstObjectParking.length,
      'Сброс условий возвращает парковки, сохраняя подходящий выбор');
    map.parkingQueryFeatures = [sampleParking[1]];
    map.emit('click', parkEvent);
    await flushWalking();
    const areaDistance = selectionState.route.distanceMeters;
    await setDistance(Math.ceil(areaDistance));
    verify(selectionState.parkingId === '102', 'Верхняя граница включает парковку по её фактическому расстоянию');
    await setDistance(Math.floor(areaDistance));
    verify(!currentParkingPopup() && selectionState.parkingId === null && selectionState.route === null
      && routeFeatures().length === 0, 'За границей расстояния выбор, карточка и линия очищаются');
    verify(selectionState.objectId === points[0].id && map.getSource('campus-search').data === sourceCircle,
      'Исключение парковки сохраняет объект и круг');
    verify(map.getLayer('parking-points-active').filter.at(-1) === '__none__', 'Подсветка исключённой парковки очищена');
    map.emit('click', parkEvent);
    await flushWalking();
    verify(!currentParkingPopup(), 'Исключённую парковку нельзя выбрать через старую геометрию');

    await resetParkingFilters();
    map.zoom = parkingActiveZoom;
    map.emit('click', parkEvent);
    await flushWalking();
    await setDisabledOnly(true);
    verify(!currentParkingPopup() && selectionState.route === null, 'Парковка с нулём инвалидных мест снимается с выбора');
    verify(JSON.stringify(shownIds()) === '["101"]', 'Ноль и неизвестное количество инвалидных мест не проходят фильтр');

    await resetParkingFilters();
    map.parkingQueryFeatures = [sampleParking[1]];
    map.emit('mousemove', parkEvent);
    await setDistance(500);
    await wait(470);
    verify(!currentParkingPopup(), 'Отложенное наведение не открывает карточку старой выдачи');
    await resetParkingFilters();
    map.parkingQueryFeatures = [sampleParking[0], sampleParking[1]];
    map.emit('click', parkEvent);
    await flushWalking();
    const oldChoice = currentParkingPopup();
    const oldOption = oldChoice.children[0].children[1].children.at(-1).children[1];
    await setDisabledOnly(true);
    verify(!currentParkingPopup(), 'Старый множественный список закрывается при смене условий');
    oldOption.click();
    await flushWalking();
    verify(!currentParkingPopup(), 'Устаревшая кнопка списка не открывает исключённую парковку');
    map.emit('click', parkEvent);
    await flushWalking();
    verify(selectionState.parkingId === '101', 'Следующее нажатие выбирает единственный подходящий вариант');

    await setDistance(100);
    nodes['objects-mode'].click();
    await flushWalking();
    all().find((_, i) => points[i].id === nearbyOther.id).click();
    await flushWalking();
    await pause();
    verify(!selectionState.parkingFilters.disabledOnly && selectionState.parkingFilters.maxDistanceMeters === null
      && !nodes['parking-disabled-only'].checked, 'Другой объект начинает с чистых фильтров');
    expectMode('objects', 'Выбор другого объекта не переключает режим фильтров автоматически');
    nodes['parking-mode'].click();
    await flushWalking();
    await setDisabledOnly(true);
    await setDistance(0);
    verify(shownIds().length === 0 && nodes['parking-summary'].textContent.includes('Показано парковок: 0 из 1'),
      'Нулевой предел расстояния действительно применяется');
    verify(nodes['parking-panel-status'].textContent.includes('по выбранным фильтрам')
      && map.getSource('campus-search').data.features.length === 1, 'Пустая выдача объясняется, круг остаётся');
    const emptyFits = map.fitCalls.length;
    await resetParkingFilters();
    verify(shownIds().length === 1 && map.fitCalls.length === emptyFits, 'Сброс восстанавливает выдачу без движения камеры');

    // Фильтры можно менять во время приближения; появление ждёт актуальные источники.
    map.cameraDelay = 120;
    all()[0].click();
    await flushWalking();
    await setDistance(500, false);
    await setDisabledOnly(true, false);
    await wait(180);
    verify(JSON.stringify(shownIds()) === '["101"]' && map.getLayer('parking-points').paint['line-opacity'] === .86,
      'После прибытия появляется уже отфильтрованная выдача');
    map.cameraDelay = 8;
    nodes['parking-distance'].focus();
    map.jumpTo({ zoom: Math.min(parkingBelowZoom(), map.getZoom() - .5) }, { originalEvent: { type: 'wheel' } });
    verify(nodes['parking-filter-controls'].disabled && !selectionState.parkingFilters.disabledOnly
      && selectionState.parkingFilters.maxDistanceMeters === null, 'Отмена выбора сбрасывает и отключает условия парковок');
    verify(document.activeElement === nodes['parking-mode'], 'Фокус не остаётся внутри отключённого блока');
    await setDistance(100);
    await setDisabledOnly(true);
    verify(selectionState.parkingFilters.maxDistanceMeters === null && !selectionState.parkingFilters.disabledOnly,
      'События недоступных полей не создают фильтры без объекта');
    await wait(280);
    verify(shownIds().length === 0, 'Отмена выбора не оставляет геометрию фильтрованных парковок');

    if (!reducedMotion) {
      all()[0].click();
      await flushWalking();
      await pause();
      const fadeCircle = map.getSource('campus-search').data;
      const fadeFits = map.fitCalls.length;
      const fadeLines = () => map.getSource('parking-filter-lines').data.features;
      const fadeAreas = () => map.getSource('parking-filter-areas').data.features;
      map.sourceDelay = 80;
      await setDistance(500, false);
      verify(nodes['parking-summary'].textContent.includes('11 из 14'), 'Счётчик меняется сразу, независимо от плавного исчезновения');
      verify(JSON.stringify(fadeLines().map(f => f.properties.id).sort((a, b) => a - b)) === '[102,103,310]',
        'Временный слой содержит только исключённые парковки');
      verify(fadeAreas().length === 2 && fadeAreas().every(f => f.properties.filterPhase === 'exit'),
        'Заливки исключённых площадок также участвуют в исчезновении');
      verify(!fadeLines().some(f => f.properties.id === 101), 'Оставшаяся парковка не участвует в переходе');
      await wait(30);
      verify(map.getLayer('parking-filter-exit-lines').paint['line-opacity'] === 0
        && evaluate(map.getLayer('parking-points').filter, 102),
        'До готовности временной геометрии остаётся исходное изображение без мигания');
      map.parkingQueryFeatures = [sampleParking[1]];
      map.emit('click', parkEvent);
      await flushWalking();
      verify(!currentParkingPopup(), 'Уже исключённая парковка не нажимается, пока ещё видна при исчезновении');
      await wait(100);
      verify(map.getLayer('parking-filter-exit-lines').paint['line-opacity-transition'].duration === filterFadeDuration
        && map.getLayer('parking-filter-exit-areas').paint['fill-opacity-transition'].duration === filterFadeDuration,
        'Для линий и заливки запускаются плавные переходы');
      verify(map.getLayer('parking-points').paint['line-opacity'] === .86
        && map.getSource('campus-search').data === fadeCircle && map.fitCalls.length === fadeFits,
        'Остальные парковки, круг и камера не меняются');
      await wait(350);
      verify(shownIds().length === 11 && fadeLines().length === 0 && fadeAreas().length === 0,
        'После исчезновения временные данные удаляются');

      await resetParkingFilters(false);
      verify(fadeLines().length === 3 && fadeLines().every(f => f.properties.filterPhase === 'enter'),
        'При сбросе плавно появляются только вернувшиеся парковки');
      verify(map.getLayer('parking-filter-enter-lines').paint['line-opacity'] === 0
        && !evaluate(map.getLayer('parking-points').filter, 102),
        'Вернувшаяся парковка не показывается раньше начала появления');
      await wait(130);
      verify(map.getLayer('parking-filter-enter-lines').paint['line-opacity'] === .86
        && map.getLayer('parking-filter-enter-areas').paint['fill-opacity'] === .20,
        'Появление возвращает исходную прозрачность линий и заливки');
      await setDisabledOnly(true, false);
      await resetParkingFilters(false);
      await wait(700);
      verify(shownIds().length === 14 && fadeLines().length === 0
        && evaluate(map.getLayer('parking-points').filter, 102),
        'Быстрые изменения оставляют последнюю выдачу без старых временных слоёв');
      await setDistance(500, false);
      await wait(120);
      await resetParkingFilters(false);
      await wait(800);
      verify(shownIds().length === 14 && fadeLines().length === 0 && fadeAreas().length === 0,
        'Возврат парковки во время исчезновения завершается её появлением');

      await setDistance(500, false);
      all()[1].click();
      await flushWalking();
      all()[0].click();
      await flushWalking();
      await wait(700);
      verify(selectionState.objectId === points[0].id && shownIds().length === 14 && fadeLines().length === 0,
        'Старая анимация фильтра не очищает парковки нового выбора');
      await setDistance(500, false);
      overview.children[0].click();
      await flushWalking();
      await wait(700);
      verify(selectionState.objectId === null && shownIds().length === 0 && fadeLines().length === 0
        && fadeAreas().length === 0 && (map.listeners.get('render')?.size ?? 0) === 0,
        'Отмена выбора полностью останавливает переходы и не оставляет обработчиков');
      map.sourceDelay = 10;
    } else {
      verify(map.getSource('parking-filter-lines').data.features.length === 0
        && map.getSource('parking-filter-areas').data.features.length === 0,
        'При reduced motion фильтры обновляются без временных слоёв');
    }

  }
  // Список результатов: сначала фильтрация, затем расстояние и ограничение в пять строк.
  {
    const rows = () => [...nodes['parking-results-list'].children].map(item => item.children[0]);
    const resultIds = () => rows().map(button => button.dataset.parkingId).join(',');
    const selectedRows = () => rows().filter(button => button.getAttribute('aria-pressed') === 'true');
    const settleFilters = () => wait(reducedMotion ? 0 : filterFadeDuration + 120);
    overview.children[0].click();
    await flushWalking();
    verify(nodes['parking-results'].hidden && rows().length === 0, 'Без объекта список скрыт и очищен');
    all()[0].click();
    await flushWalking();
    await pause();
    nodes['parking-mode'].click();
    await flushWalking();
    verify(!nodes['parking-results'].hidden && resultIds() === '101,300,301,302,303',
      'Пять ближайших выбраны из всей выдачи; равные расстояния упорядочены по ID');
    verify(nodes['parking-results-count'].textContent === '5 из 14'
      && map.getSource('parking-points').data.features.length === 14, 'Лимит списка не сокращает парковки на карте');
    verify(nestedText(rows()[0]).includes('Улица Первая, 1') && nestedText(rows()[0]).includes('0 м пешком'),
      'Строка показывает адрес и используемый вид расстояния');
    const priceMarkup = fs.readFileSync(path.join(root, 'index.html'), 'utf8').match(/<button[^>]*id="parking-sort-price"[^>]*>/)?.[0];
    verify(Boolean(priceMarkup) && !priceMarkup.includes(' disabled'), 'Кнопка цены доступна в настоящей HTML-разметке');
    const beforePrice = { ids: resultIds(), moves: map.fitCalls.length, requests: requests.length, objectId: selectionState.objectId };
    nodes['parking-sort-price'].click();
    await flushWalking();
    nodes['parking-sort-distance'].click();
    await flushWalking();
    verify(resultIds() === beforePrice.ids && map.fitCalls.length === beforePrice.moves && requests.length === beforePrice.requests
      && selectionState.objectId === beforePrice.objectId && selectionState.parkingId === null,
      'Возврат к расстоянию восстанавливает выдачу без движения камеры и новых запросов');

    const chosenRow = rows()[1];
    chosenRow.focus();
    chosenRow.click();
    await flushWalking();
    verify(selectionState.parkingId === '300' && selectionState.route?.parkingId === '300'
      && routeFeatures().length === 1 && currentParkingPopup()?.classList.contains('parking-popup--docked'),
      'Строка выбирает парковку, закрепляет карточку и строит линию');
    verify(selectedRows()[0] === chosenRow && document.activeElement === chosenRow
      && map.fitCalls.length === beforePrice.moves + 1, 'Выбранная строка отмечена, сохраняет фокус и запускает общий кадр');
    chosenRow.click();
    await flushWalking();
    verify(map.fitCalls.length === beforePrice.moves + 1 && routeFeatures().length === 1,
      'Повторное нажатие не дублирует линию и движение камеры');
    currentParkingPopup().children[0].children[0].click();
    await flushWalking();
    await pause();
    verify(selectedRows().length === 0 && selectionState.parkingId === null, 'Закрытие убирает отметку выбранной парковки в списке');
    map.zoom = parkingActiveZoom;
    map.parkingQueryFeatures = [sampleParking[0]];
    map.emit('click', parkEvent);
    await flushWalking();
    verify(selectedRows()[0]?.dataset.parkingId === '101', 'Выбор на карте отмечает соответствующую строку списка');
    let replacementMoves = 0;
    const replacementSubscription = map.on('movestart', () => { replacementMoves++; });
    map.parkingQueryFeatures = [sampleParking[1]];
    map.emit('click', parkEvent);
    await flushWalking();
    replacementSubscription.unsubscribe();
    verify(replacementMoves === 1, 'Смена парковки не запускает промежуточный возврат к кругу');
    verify(selectionState.parkingId === '102' && selectedRows().length === 0 && resultIds() === beforePrice.ids,
      'Парковка вне первой пятёрки остаётся выбранной на карте и не подменяет лучшие результаты');
    nodes['objects-mode'].click();
    await flushWalking();
    nodes['parking-mode'].click();
    await flushWalking();
    verify(selectionState.parkingId === '102' && resultIds() === beforePrice.ids,
      'Переключение разделов сохраняет список и выбранную парковку');

    const staleSharedRow = rows()[0];
    all()[points.indexOf(nearbyOther)].click();
    await flushWalking();
    await pause();
    verify(resultIds() === '101' && nodes['parking-results-count'].textContent === '1 из 1'
      && nestedText(rows()[0]).includes('63 м пешком') && selectedRows().length === 0,
      'Другой объект получает собственный список и пересчитанное расстояние общей парковки');
    staleSharedRow.click();
    await flushWalking();
    verify(selectionState.parkingId === null, 'Старая строка другого объекта не выбирает даже общую парковку');

    all()[points.indexOf(rankingPoint)].click();

    await flushWalking();
    await pause();
    verify(resultIds() === '702,704,706,703,705', 'Результаты отсортированы по расстоянию, а не порядку API или ID');
    verify(rows().map(button => button.querySelector('.parking-result__distance').textContent.split(' · ')[0]).join(',')
      === '100 м пешком,200 м пешком,300 м пешком,400 м пешком,500 м пешком',
      'В строках показаны расстояния до выбранного объекта по возрастанию');
    nodes['parking-disabled-only'].checked = true;
    nodes['parking-disabled-only'].fire('change');
    verify(resultIds() === '701,707' && nodes['parking-results-count'].textContent === '2 из 2',
      'Фильтр применяется ко всем парковкам до ограничения: появляются варианты за пределами старой пятёрки');
    await settleFilters();
    rows()[0].click();
    await flushWalking();
    const excludedRow = rows()[0];
    verify(selectionState.route?.distanceMeters > 599 && selectionState.route.distanceMeters < 601,
      'Список и линия используют одно расстояние');
    nodes['parking-distance'].value = '150';
    nodes['parking-distance'].fire('input');
    verify(nodes['parking-results'].hidden && rows().length === 0 && nodes['parking-panel-status'].textContent.includes('Нет парковок'),
      'Пустая совместная фильтрация убирает список и оставляет сообщение');
    verify(selectionState.parkingId === null && routeFeatures().length === 0 && !currentParkingPopup(),
      'Исключение выбранной строки очищает карточку и линию');
    excludedRow.click();
    await flushWalking();
    verify(selectionState.parkingId === null, 'Старая исключённая строка не возвращает парковку');
    await settleFilters();
    nodes['parking-disabled-only'].checked = false;
    nodes['parking-disabled-only'].fire('change');
    verify(resultIds() === '702' && !nodes['parking-results'].hidden, 'Ползунок оставляет в списке только ближайшую подходящую парковку');
    await settleFilters();
    nodes['reset-parking-filters'].click();
    await flushWalking();
    verify(resultIds() === '702,704,706,703,705', 'Сброс фильтров восстанавливает отсортированную пятёрку');
    await settleFilters();
    nodes['parking-sort-distance'].focus();
    all()[1].click();
    await flushWalking();
    verify(nodes['parking-results'].hidden && rows().length === 0 && document.activeElement === nodes['parking-mode'],
      'Объект без парковок очищает список и не оставляет фокус в скрытой сортировке');
    all()[0].click();
    await flushWalking();
    await pause();
    rows()[0].focus();
    overview.children[0].click();
    await flushWalking();
    verify(nodes['parking-results'].hidden && rows().length === 0 && document.activeElement === nodes['parking-mode'],
      'Сброс объекта очищает список и возвращает фокус из скрытой строки');
  }
  // Адаптивная камера: проверяем проекцию круга, а не только переданные параметры.
  {
    const mercator = ([lng, lat]) => [(lng + 180) / 360,
    (1 - Math.log(Math.tan(Math.PI / 4 + lat * Math.PI / 360)) / Math.PI) / 2];
    const onScreen = coordinates => {
      const p = mercator(coordinates), c = mercator([map.getCenter().lng, map.getCenter().lat]);
      const scale = 512 * 2 ** map.getZoom(), a = map.getBearing() * Math.PI / 180;
      const dx = (p[0] - c[0]) * scale, dy = (p[1] - c[1]) * scale;
      const { width, height } = nodes.map.getBoundingClientRect(), pad = map.getPadding();
      return {
        x: pad.left + (width - pad.left - pad.right) / 2 + dx * Math.cos(a) + dy * Math.sin(a),
        y: pad.top + (height - pad.top - pad.bottom) / 2 - dx * Math.sin(a) + dy * Math.cos(a)
      };
    };
    const circleViewMatches = () => {
      const ring = map.getSource('campus-search').data.features[0].geometry.coordinates[0].map(onScreen);
      const { width, height } = nodes.map.getBoundingClientRect(), p = map.getPadding();
      const diameter = Math.max(Math.max(...ring.map(v => v.x)) - Math.min(...ring.map(v => v.x)),
        Math.max(...ring.map(v => v.y)) - Math.min(...ring.map(v => v.y)));
      const ratio = diameter / Math.min(width - p.left - p.right, height - p.top - p.bottom);
      return ratio > .65 && ratio <= 1.01 && ring.every(v => v.x >= p.left - .1 && v.x <= width - p.right + .1
          && v.y >= p.top - .1 && v.y <= height - p.bottom + .1);
    };
    const zooms = [];
    for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }, { width: 320, height: 568 }, { width: 844, height: 390 }, { width: 2560, height: 1440 }, { width: 700, height: 900 }, { width: 701, height: 900 }]) {
      viewportOverride = viewport;
      map.bearing = 27;
      for (const expanded of [true, false]) {
        if (nodes['filter-panel-content'].hidden === expanded) nodes['filter-toggle'].click();
        await flushWalking();
        if (reducedMotion) verify(!map.isMoving(), 'Изменение панели учитывает отключённую анимацию');
        all()[0].click();
        await flushWalking();
        await pause();
        verify(circleViewMatches(), `Кадр круга соответствует ширине экрана: ${viewport.width}×${viewport.height}, фильтры ${expanded}`);
        const padding = map.getPadding();
        if (expanded) {
          const panel = nodes['filter-panel'].getBoundingClientRect();
          verify(viewport.width <= 700 ? padding.bottom === mobileSheetHeight({ forCamera: true }) + 24 && padding.top === 24 : padding.left > panel.right,
            'Открытая панель исключена из свободной области');
        } else {
          verify(padding.left === padding.right && padding.bottom - padding.top === (viewport.width <= 700 ? 32 : 0),
            'Свёрнутые фильтры резервируют только нижнюю ручку на телефоне');
          const center = onScreen(points[0].coords);
          verify(Math.abs(center.x - viewport.width / 2) < 1 && Math.abs(center.y - (viewport.height + padding.top - padding.bottom) / 2) < 1,
            'Объект находится в центре доступной карты при закрытых фильтрах');
          zooms.push(map.getZoom());
        }
        const previousZoom = map.getZoom(), previousPadding = JSON.stringify(padding);
        all()[0].click();
        await flushWalking();
        verify(!map.isMoving() && Math.abs(map.getZoom() - previousZoom) < .00001
          && JSON.stringify(map.getPadding()) === previousPadding,
          'Повторное вписывание не накапливает отступы и не запускает лишний перелёт');
        map.parkingQueryFeatures = [sampleParking[0]];
        map.emit('click', { ...parkEvent, originalEvent: { pointerType: 'touch' } });
        await flushWalking();
        verify(selectionState.parkingId === '101' && Boolean(currentParkingPopup()),
          'Касание сразу после автоматического кадра выбирает парковку без подмены зума в тесте');
        // Закрытие должно сохранять и вид, который пользователь изменил после выбора парковки.
        if (expanded) {
          const center = map.getCenter();
          map.jumpTo({
            center: [center.lng + .002, center.lat + .001], zoom: map.getZoom() + .25,
            bearing: map.getBearing() + 7, pitch: 23
          }, { originalEvent: { type: 'wheel' } });
        }
        const beforeClose = {
          zoom: map.getZoom(), center: JSON.stringify(map.getCenter()),
          bearing: map.getBearing(), pitch: map.getPitch(), padding: { ...map.getPadding() },
          screen: onScreen(points[0].coords), fits: map.fitCalls.length
        };
        let closeMoves = 0, closeZooms = 0;
        const closeSubscription = map.on('movestart', () => { closeMoves++; });
        const zoomSubscription = map.on('zoomstart', () => { closeZooms++; });
        if (expanded) currentParkingPopup().children[0].children[0].click();
        else currentParkingPopup().fire('keydown', { key: 'Escape' });
        notifyPanelResize();
        verify(!currentParkingPopup() && closeMoves === 1, 'Крестик и Escape запускают один сдвиг без повторения от ResizeObserver');
        await pause();
        closeSubscription.unsubscribe();
        zoomSubscription.unsubscribe();
        verify(map.getZoom() === beforeClose.zoom && JSON.stringify(map.getCenter()) === beforeClose.center
          && map.getBearing() === beforeClose.bearing && map.getPitch() === beforeClose.pitch,
          'Закрытие сохраняет текущие центр, масштаб, поворот и наклон, включая ручные изменения');
        verify(closeZooms === 0 && map.fitCalls.length === beforeClose.fits,
          'Закрытие не запускает изменение масштаба или подбор границ');
        const afterPadding = map.getPadding(), afterScreen = onScreen(points[0].coords);
        const dx = ((afterPadding.left - afterPadding.right) - (beforeClose.padding.left - beforeClose.padding.right)) / 2;
        const dy = ((afterPadding.top - afterPadding.bottom) - (beforeClose.padding.top - beforeClose.padding.bottom)) / 2;
        verify(JSON.stringify(afterPadding) === previousPadding
          && Math.abs(afterScreen.x - beforeClose.screen.x - dx) < .00001
          && Math.abs(afterScreen.y - beforeClose.screen.y - dy) < .00001,
          'Изображение сдвигается на половину освобождённого пространства без возврата к кругу');
        verify(viewport.width <= 700 ? (expanded ? dy < 0 : dy > 0) && dx === 0 : dx > 0 && dy === 0,
          'Сдвиг учитывает восстановленную высоту фильтров на телефоне и освобождённое место справа на компьютере');
        verify(selectionState.objectId === points[0].id && !nodes.map.children.some(el => el.classList.contains('building-popup')),
          'Сдвиг сохраняет объект и не открывает его карточку повторно');
      }
    }
    verify(zooms[0] > zooms[1] && zooms[1] > zooms[2], 'Масштаб уменьшается вместе с доступным размером экрана');
    verify(selectionState.objectId === points[0].id, 'Программный подбор масштаба ниже 14 сохраняет объект');
    verify(parkingMinZoom === 14, 'Верхний порог для широких экранов равен 14');

    viewportOverride = { width: 390, height: 844 };
    if (nodes['filter-panel-content'].hidden) nodes['filter-toggle'].click();
    await flushWalking();
    map.emit('resize');
    await pause();
    const beforePanelGrowth = map.getZoom();
    nodes['filter-body'].testHeight = 430;
    notifyPanelResize();
    await pause();
    verify(map.getPadding().top === 24 && map.getPadding().bottom === mobileSheetHeight({ forCamera: true }) + 24 && map.getZoom() === beforePanelGrowth,
      'Рост содержимого меняет отступы панели без изменения масштаба');
    notifyPanelResize();
    verify(!map.isMoving(), 'Повторное уведомление о тех же размерах не запускает перелёт');
    delete nodes['filter-body'].testHeight;
    map.jumpTo({ zoom: 12.5 });
    map.jumpTo({ zoom: 13 }, { originalEvent: { type: 'wheel' } });
    verify(selectionState.objectId === points[0].id, 'Ручное приближение ниже 14 не отменяет выбранный объект');
    map.parkingQueryFeatures = [sampleParking[0], sampleParking[1]];
    map.emit('click', { ...parkEvent, originalEvent: { pointerType: 'touch' } });
    await flushWalking();
    verify(nestedText(currentParkingPopup()).includes('Здесь несколько парковок'), 'При малом масштабе доступны варианты близких парковок');
    currentParkingPopup().children[0].children[0].click();
    await flushWalking();
    await pause();
    map.jumpTo({ zoom: parkingBelowZoom() }, { originalEvent: { type: 'wheel' } });
    verify(selectionState.objectId === null, 'Ручное отдаление ниже адаптивного порога отменяет выбор');

    // Изменение раскладки в полёте сохраняет его завершение и не возвращает старую карточку.
    map.cameraDelay = 120;
    all()[1].click();
    await flushWalking();
    viewportOverride = { width: 1200, height: 800 };
    map.emit('resize');
    verify(selectionState.objectId === points[1].id && Boolean(nodes.map.children.find(el => el.classList.contains('building-popup'))),
      'Resize в полёте завершает кадр последнего объекта и открывает его карточку');
    const building = nodes.map.children.find(el => el.classList.contains('building-popup'));
    building.children[0].children[0].click();
    await flushWalking();
    nodes['filter-toggle'].click();
    await flushWalking();
    await wait(150);
    verify(!nodes.map.children.some(el => el.classList.contains('building-popup')) && selectionState.objectId === points[1].id,
      'Изменение панели не открывает вручную закрытую карточку и не сбрасывает объект');
    all()[0].click();
    await flushWalking();
    await wait(150);
    map.parkingQueryFeatures = [sampleParking[0]];
    map.emit('click', parkEvent);
    await flushWalking();
    currentParkingPopup().children[0].children[0].click();
    await flushWalking();
    all()[1].click();
    await flushWalking();
    await wait(150);
    verify(selectionState.objectId === points[1].id && !currentParkingPopup()
      && map.getSource('campus-search').data.features[0].geometry.coordinates[0][0][0] === points[1].coords[0],
      'Другой объект прерывает сдвиг камеры после закрытия парковки');
    all()[0].click();
    await flushWalking();
    map.emit('click', parkEvent);
    await flushWalking();
    currentParkingPopup().children[0].children[0].click();
    await flushWalking();
    overview.children[0].click();
    await flushWalking();
    await wait(150);
    verify(selectionState.objectId === null && map.getSource('campus-search').data.features.length === 0 && !currentParkingPopup(),
      'Отмена выбора во время сдвига камеры не возвращает прежний объект');
    map.cameraDelay = 8;
    viewportOverride = null;
    overview.children[0].click();
    await flushWalking();
    await pause();
  }
  // Один порог для всех состояний панелей; меняется только геометрия экрана и круг API.
  {
    const thresholds = [];
    for (const viewport of [{ width: 2560, height: 1440 }, { width: 2048, height: 1118 },
    { width: 1440, height: 900 }, { width: 390, height: 844 }, { width: 320, height: 568 },
    { width: 390, height: 400 }, { width: 844, height: 390 }, { width: 700, height: 900 }, { width: 701, height: 900 }]) {
      viewportOverride = viewport;
      all()[0].click();
      await flushWalking();
      await pause();
      const threshold = getSelectionClearZoom();
      thresholds.push(threshold);
      verify(Number.isFinite(threshold) && threshold <= 14,
        `Конечный порог не выше 14 для ${viewport.width}×${viewport.height}`);
      verify(threshold === getSelectionClearZoom(apiParkingResponse.searchRadiusMeters),
        'Порог по умолчанию использует фактический радиус ответа API');
      if (viewport.width <= 430) {
        const longitudes = map.getSource('campus-search').data.features[0].geometry.coordinates[0].map(coord => coord[0]);
        const diameter = (Math.max(...longitudes) - Math.min(...longitudes)) / 360 * 512 * 2 ** threshold;
        const fraction = diameter / Math.min(viewport.width, viewport.height);
        verify(fraction >= .59 && fraction <= .81,
          `На телефоне круг снимается до уменьшения ниже 60% короткой стороны: ${viewport.width}×${viewport.height}`);
      }
      const view = JSON.stringify({ center: map.getCenter(), zoom: map.getZoom(), padding: map.getPadding() });
      const beforeFits = map.fitCalls.length, beforeEases = map.easeCalls.length;
      const largeRadiusZoom = getSelectionClearZoom(1500);
      const doubleRadiusZoom = getSelectionClearZoom(3000);
      verify(Math.abs(largeRadiusZoom - doubleRadiusZoom - 1) < .002,
        'Удвоение радиуса уменьшает порог примерно на единицу зума');
      verify(getSelectionClearZoom() === threshold && getSelectionClearZoom(null) === null
        && getSelectionClearZoom(0) === null && getSelectionClearZoom(NaN) === null,
        'Расчёт радиуса не подменяет данные API, неверный радиус не даёт порога');
      verify(map.fitCalls.length === beforeFits && map.easeCalls.length === beforeEases
        && view === JSON.stringify({ center: map.getCenter(), zoom: map.getZoom(), padding: map.getPadding() }),
        'Вычисление порога не меняет камеру');
      const recalculateThreshold = () => {
        getSelectionClearZoom(apiParkingResponse.searchRadiusMeters + 1); // Сбрасываем кэш, чтобы проверять сам расчёт.
        return getSelectionClearZoom();
      };
      for (const expanded of [false, true]) {
        if (nodes['filter-panel-content'].hidden === expanded) nodes['filter-toggle'].click();
        await flushWalking();
        nodes['objects-mode'].click();
        await flushWalking();
        verify(recalculateThreshold() === threshold, 'Открытие и закрытие фильтров объектов сохраняют порог');
        nodes['parking-mode'].click();
        await flushWalking();
        nodes['filter-body'].testHeight = 430;
        notifyPanelResize();
        delete nodes['filter-body'].testHeight;
        verify(recalculateThreshold() === threshold, 'Раздел и высота содержимого фильтров не влияют на порог');
        map.parkingQueryFeatures = [sampleParking[0]];
        map.emit('click', parkEvent);
        await flushWalking();
        verify(selectionState.parkingId === '101' && recalculateThreshold() === threshold,
          'Порог с открытой карточкой совпадает с порогом без неё');
        await pause();
        // Ручное отдаление до границы допустимо с любым сочетанием панелей.
        map.jumpTo({ zoom: threshold + .2 });
        map.jumpTo({ zoom: threshold }, { originalEvent: { type: 'wheel' } });
        verify(selectionState.objectId === points[0].id && selectionState.parkingId === '101',
          'На точной границе сохраняются объект и парковка');
        currentParkingPopup().children[0].children[0].click();
        await flushWalking();
        await pause();
        verify(recalculateThreshold() === threshold && selectionState.objectId === points[0].id,
          'Закрытие карточки не меняет порог и не отменяет объект на границе');
      }
      map.jumpTo({ zoom: threshold - .3 });
      map.jumpTo({ zoom: threshold - .2 }, { originalEvent: { type: 'wheel' } });
      verify(selectionState.objectId === points[0].id, 'Программное отдаление и ручное приближение ниже порога сохраняют объект');
      map.jumpTo({ center: [37.612, 55.752], bearing: 45, pitch: 25 }, { originalEvent: { type: 'drag' } });
      verify(selectionState.objectId === points[0].id && getSelectionClearZoom() === threshold,
        'Перемещение, поворот и наклон не меняют порог и не отменяют выбор');
      map.jumpTo({ zoom: threshold - .4 }, { originalEvent: { type: 'wheel' } });
      verify(selectionState.objectId === null && selectionState.route === null,
        'Завершённое ручное отдаление за порог снимает выбор');
    }
    verify(thresholds[0] === 14 && thresholds[0] >= thresholds[2]
      && thresholds[2] > thresholds[3] && thresholds[3] > thresholds[4],
      'На широком экране порог 14, на меньших экранах он снижается');
    // Поворот устройства пересчитывает порог даже при свёрнутых фильтрах.
    viewportOverride = { width: 390, height: 844 };
    all()[0].click();
    await flushWalking();
    await pause();
    const portraitZoom = getSelectionClearZoom();
    viewportOverride = { width: 844, height: 390 };
    map.emit('resize');
    verify(getSelectionClearZoom() !== portraitZoom && selectionState.objectId === points[0].id,
      'Поворот экрана меняет порог, но сам по себе не отменяет выбор');
    viewportOverride = null;
    overview.children[0].click();
    await flushWalking();
    await pause();
  }
  // Реальный обработчик pinch/wheel применяет первый кадр ДО события zoomstart.
  {
    viewportOverride = { width: 390, height: 844 };
    for (const input of ['touchmove', 'wheel', 'keydown']) {
      all()[0].click();
      await flushWalking();
      await pause();
      const threshold = getSelectionClearZoom();
      map.jumpTo({ zoom: threshold + .1 });
      map.zoom = threshold - .1;
      map.emit('zoomstart', { originalEvent: { type: input } });
      map.emit('zoom', { originalEvent: { type: input } });
      verify(selectionState.objectId === points[0].id, 'Короткий жест не снимает выбор до zoomend');
      map.emit('zoomend'); // Инерция может завершиться без originalEvent.
      verify(selectionState.objectId === null, `${input}: однокадровый переход за порог снимает выбор с первого раза`);
    }
    for (const input of ['wheel', 'pointerdown']) {
      all()[0].click();
      await flushWalking();
      await pause();
      const threshold = getSelectionClearZoom();
      map.jumpTo({ zoom: threshold + .2 });
      nodes.map.fire(input);
      map.zoom = threshold + .05;
      map.emit('zoomstart', { originalEvent: { type: 'touchmove' } });
      map.emit('zoom', { originalEvent: { type: 'touchmove' } });
      const stops = map.stopCalls;
      nodes.map.fire(input); // Следующее событие колеса или второй палец не обрывает жест.
      verify(map.stopCalls === stops, `${input}: повторный DOM-ввод не вызывает stop() текущего жеста`);
      map.zoom = threshold - .05;
      map.emit('zoom', { originalEvent: { type: 'touchmove' } });
      verify(selectionState.objectId === points[0].id, 'Продолжающийся жест сохраняет выбор до завершения');
      map.emit('zoomend');
      verify(selectionState.objectId === null, `${input}: продолженный жест снимает выбор по исходному масштабу`);
    }
    if (!reducedMotion) {
      // Прерывание автоматического перелёта всё ещё останавливает его и отменяет Popup.
      map.cameraDelay = 120;
      all()[0].click();
      await flushWalking();
      const stops = map.stopCalls;
      nodes.map.fire('pointerdown');
      verify(map.stopCalls === stops + 1 && !map.isMoving(), 'Первый жест останавливает перелёт приложения');
      await wait(150);
      verify(!nodes.map.children.some(el => el.classList.contains('building-popup'))
        && selectionState.objectId === points[0].id, 'Прерванный перелёт не открывает отложенную карточку и сохраняет объект');
      map.cameraDelay = 8;
    }
    viewportOverride = null;
    overview.children[0].click();
    await flushWalking();
    await pause();
  }
  // Общая нижняя панель: состояние фильтров переживает карточку, жесты и смену раскладки.
  {
    viewportOverride = { width: 390, height: 844 };
    overview.children[0].click();
    await flushWalking();
    all()[0].click();
    await flushWalking();
    await pause();
    if (nodes['filter-panel-content'].hidden) nodes['filter-toggle'].click();
    await flushWalking();
    nodes['parking-mode'].click();
    await flushWalking();
    setSheetExpanded(true);
    await pause();
    const threshold = getSelectionClearZoom();
    const list = nodes['parking-results-list'];
    const buttons = [...list.children].map(row => row.children[0]);
    const row = buttons[0];
    const id = row.dataset.parkingId;
    nodes['filter-panel-content'].scrollTop = 93;
    list.scrollLeft = 218;
    row.focus();
    const filterValues = JSON.stringify(selectionState.parkingFilters);
    row.click();
    await flushWalking();
    await pause();
    const route = selectionState.route;
    verify(selectionState.parkingId === id && route !== null, 'Строка горизонтальной ленты выбирает парковку и маршрут');
    verify(currentParkingPopup().parentElement === nodes['parking-sheet-slot']
      && nodes['filter-panel'].inert && nodes['filter-panel'].getAttribute('aria-hidden') === 'true',
      'Карточка находится в общей панели, фильтры исключены из взаимодействия и доступности');
    verify(!sheetState.parkingExpanded && sheetState.filtersExpanded,
      'Карточка открывается компактно, прежнее раскрытие фильтров сохранено отдельно');
    verify(mobileSheetHeight() < 400 && map.getPadding().bottom === mobileSheetHeight() + 24
      && map.getPadding().top === 24, 'Камера резервирует только одну нижнюю панель');
    const view = () => JSON.stringify({ center: map.getCenter(), zoom: map.getZoom(), bearing: map.getBearing(), pitch: map.getPitch() });
    const before = view(), fits = map.fitCalls.length;
    currentParkingPopup().querySelector('.parking-card__expand').click();
    await flushWalking();
    await pause();
    verify(sheetState.parkingExpanded && mobileSheetHeight() === 284 + currentParkingPopup().querySelector('.parking-card__tariffs').children.length * 38
      && view() === before && map.fitCalls.length === fits, 'Подробности раскрываются без повторного приближения или сброса камеры');
    verify(!nodes.map.classList.contains('map--sheet-expanded'), 'Короткая раскрытая карточка оставляет кнопки над панелью');
    verify(getSelectionClearZoom() === threshold, 'Раскрытие общей панели не меняет порог отмены выбора');
    const measuredCard = currentParkingPopup().querySelector('.parking-card');
    const originalHeight = mobileSheetHeight();
    measuredCard.testHeight = 1000;
    notifyPanelResize();
    await pause();
    verify(mobileSheetHeight() === Math.ceil(844 * .84) && nodes.map.classList.contains('map--sheet-expanded'),
      'Длинная карточка ограничена высотой экрана, кнопки карты переходят наверх');
    measuredCard.testHeight = 190;
    notifyPanelResize();
    await pause();
    verify(mobileSheetHeight() === 214 && !nodes.map.classList.contains('map--sheet-expanded'),
      'После сокращения содержимого раскрытая карточка уменьшается без пустого места');
    verify(map.getPadding().bottom === 238 && view() === before && map.fitCalls.length === fits,
      'Изменение высоты карточки сдвигает камеру без масштабирования и повторного fitBounds');
    getSelectionClearZoom(900); // Сбрасываем кеш, чтобы проверить сам расчёт.
    verify(getSelectionClearZoom() === threshold, 'Порог отмены не зависит от фактической высоты содержимого');
    delete measuredCard.testHeight;
    notifyPanelResize();
    await pause();
    verify(mobileSheetHeight() === originalHeight, 'Высота возвращается к содержимому после обновления');
    nodes['sheet-handle'].fire('keydown', { key: 'ArrowDown' });
    await pause();
    verify(!sheetState.parkingExpanded && selectionState.route === route, 'Клавиатура сворачивает подробности и сохраняет маршрут');
    nodes['sheet-handle'].fire('pointerdown', { pointerId: 7, clientY: 600, button: 0 });
    nodes['sheet-handle'].fire('pointermove', { pointerId: 8, clientY: 200 });
    verify(sheetState.drag.lastY === 600, 'Второй палец не перехватывает перетягивание панели');
    nodes['sheet-handle'].fire('pointermove', { pointerId: 7, clientY: 430 });
    verify(parseFloat(nodes['mobile-sheet'].style['--sheet-height']) > 400, 'Ручка меняет высоту панели во время перетягивания');
    nodes['sheet-handle'].fire('pointerup', { pointerId: 7, clientY: 430 });
    nodes['sheet-handle'].click();
    await flushWalking();
    await pause();
    verify(sheetState.parkingExpanded && !sheetState.drag, 'Свайп вверх раскрывает карточку, последующий синтетический click не сворачивает её');
    nodes['sheet-handle'].fire('pointerdown', { pointerId: 9, clientY: 500 });
    nodes['sheet-handle'].fire('pointermove', { pointerId: 9, clientY: 700 });
    nodes['sheet-handle'].fire('pointercancel', { pointerId: 9, clientY: 700 });
    verify(sheetState.parkingExpanded && !nodes['mobile-sheet'].classList.contains('mobile-sheet--dragging'),
      'Отмена жеста восстанавливает прежнее состояние панели');
    nodes['sheet-handle'].fire('keydown', { key: 'Escape' });
    await pause();
    verify(!currentParkingPopup() && !nodes['filter-panel'].inert && sheetState.filtersExpanded,
      'Escape возвращает раскрытые фильтры');
    verify(selectionState.parkingId === null && selectionState.route === null && routeFeatures().length === 0,
      'Закрытие карточки удаляет выбранную парковку и маршрут');
    verify(map.getLayer('parking-points-active').filter.at(-1) === '__none__', 'После закрытия выбранная парковка больше не подсвечена');
    verify(JSON.stringify(selectionState.parkingFilters) === filterValues
      && nodes['filter-panel-content'].scrollTop === 93 && list.scrollLeft === 218
      && list.children[0].children[0] === row && document.activeElement === row,
      'Возвращаются те же элементы фильтров, условия, вертикальная прокрутка, позиция ленты и фокус');
    verify(map.fitCalls.length === fits && view() === before, 'Возврат к фильтрам только сдвигает кадр');
    // Изменение фильтров после закрытия не восстанавливает прежний маршрут.
    nodes['parking-disabled-only'].checked = false;
    nodes['parking-disabled-only'].fire('change');
    verify(selectionState.parkingId === null && selectionState.route === null,
      'Изменение фильтров после закрытия не восстанавливает парковку и маршрут');
    nodes['filter-toggle'].click();
    await flushWalking();
    await pause();
    verify(mobileSheetHeight() === 32 && getSelectionClearZoom() === threshold,
      'Закрытие фильтров оставляет ручку без изменения порога');
    map.parkingQueryFeatures = [sampleParking[0]];
    map.emit('click', parkEvent);
    await flushWalking();
    await pause();
    nodes['sheet-handle'].fire('pointerdown', { pointerId: 10, clientY: 500 });
    nodes['sheet-handle'].fire('pointerup', { pointerId: 10, clientY: 620 });
    await pause();
    verify(!currentParkingPopup() && nodes['filter-panel-content'].hidden && mobileSheetHeight() === 32,
      'Свайп вниз закрывает компактную карточку и возвращает ранее закрытые фильтры');
    verify(selectionState.parkingId === null && selectionState.route === null && routeFeatures().length === 0,
      'Закрытие свайпом очищает маршрут так же, как крестик и Escape');
    nodes['sheet-handle'].fire('pointerdown', { pointerId: 11, clientY: 810 });
    nodes['sheet-handle'].fire('pointerup', { pointerId: 11, clientY: 700 });
    await pause();
    verify(!nodes['filter-panel-content'].hidden && !sheetState.filtersExpanded,
      'Постоянная ручка открывает компактные фильтры после закрытия карточки');
    const filterHeight = mobileSheetHeight();
    for (const [bodyHeight, expected] of [[120, 200], [1000, Math.ceil(844 * .6)], [190, 270]]) {
      nodes['filter-body'].testHeight = bodyHeight;
      notifyPanelResize();
      await pause();
      verify(mobileSheetHeight() === expected && map.getPadding().bottom === expected + 24,
        'Высота фильтров следует содержимому и ограничена компактным пределом');
      getSelectionClearZoom(900);
      verify(getSelectionClearZoom() === threshold, 'Размер содержимого фильтров не меняет порог снятия выбора');
    }
    delete nodes['filter-body'].testHeight;
    notifyPanelResize();
    await pause();
    verify(mobileSheetHeight() === filterHeight, 'Возвращение содержимого восстанавливает высоту фильтров');
    nodes['filter-toggle'].click();
    await flushWalking();
    await pause();
    map.emit('click', parkEvent);
    await flushWalking();
    await pause();
    setSheetExpanded(true);
    await pause();
    const tariffView = view(), tariffFits = map.fitCalls.length, longTariffsHeight = mobileSheetHeight();
    const vehicleTabs = currentParkingPopup().querySelector('.parking-card__tabs').children;
    vehicleTabs[1].click();
    await flushWalking();
    notifyPanelResize();
    await pause();
    verify(mobileSheetHeight() < longTariffsHeight && vehicleTabs[1].getAttribute('aria-pressed') === 'true',
      'Переход с трёх тарифов автомобиля на один тариф мотоцикла уменьшает высоту карточки');
    vehicleTabs[0].click();
    await flushWalking();
    notifyPanelResize();
    await pause();
    verify(mobileSheetHeight() === longTariffsHeight && view() === tariffView && map.fitCalls.length === tariffFits,
      'Возврат тарифов увеличивает карточку без повторного приближения');
    viewportOverride = { width: 1280, height: 900 };
    map.emit('resize');
    verify(currentParkingPopup().parentElement === nodes.map && !nodes['filter-panel'].inert,
      'На широком экране карточка возвращается справа, фильтры доступны отдельно');
    viewportOverride = { width: 390, height: 844 };
    map.emit('resize');
    verify(currentParkingPopup().parentElement === nodes['parking-sheet-slot'] && sheetState.parkingExpanded,
      'Возврат к телефону сохраняет открытую карточку и степень раскрытия');
    all()[1].click();
    await flushWalking();
    await pause();
    verify(!currentParkingPopup() && selectionState.parkingId === null && routeFeatures().length === 0
      && !nodes['filter-panel'].inert, 'Другой объект полностью очищает прежнюю карточку, парковку и маршрут');
    all()[0].click();
    await flushWalking();
    await pause();
    map.parkingQueryFeatures = [sampleParking[0]];
    map.emit('click', parkEvent);
    await flushWalking();
    await pause();
    map.jumpTo({ zoom: getSelectionClearZoom() + .2 });
    map.jumpTo({ zoom: getSelectionClearZoom() - .2 }, { originalEvent: { type: 'wheel' } });
    await wait(280);
    verify(selectionState.objectId === null && !currentParkingPopup()
      && map.getPadding().bottom === mobileSheetHeight({ forCamera: true }) + 24,
      'Отмена объекта возвращает отступы фильтров, не оставляя пространство закрытой карточки');
    sheetState.filtersExpanded = false;
    sheetState.parkingExpanded = false;
    viewportOverride = null;
    overview.children[0].click();
    await flushWalking();
    await pause();
  }
  // Панели сдвигают текущий вид, а подбор границ остаётся действием выбора объекта/парковки.
  {
    const view = () => JSON.stringify({
      center: map.getCenter(), zoom: map.getZoom(),
      bearing: map.getBearing(), pitch: map.getPitch()
    });
    const screenCenter = () => {
      const p = map.getPadding();
      return { x: (p.left - p.right) / 2, y: (p.top - p.bottom) / 2 };
    };
    const panelDuration = reducedMotion ? 0 : 500;
    for (const width of [1280, 390]) {
      viewportOverride = { width, height: 900 };
      for (const context of ['overview', 'object', 'parking']) {
        if (width <= 700 && context === 'parking') continue; // Фильтры недоступны за карточкой; её раскрытие проверяется отдельно.
        overview.children[0].click();
        await flushWalking();
        await pause();
        if (nodes['filter-panel-content'].hidden) nodes['filter-toggle'].click();
        await flushWalking();
        await pause();
        if (context !== 'overview') { all()[0].click(); await pause(); }
        if (context === 'parking') {
          map.parkingQueryFeatures = [sampleParking[0]];
          map.emit('click', parkEvent);
          await flushWalking();
          await pause();
          verify(map.fitCalls.at(-1).options.duration === (reducedMotion ? 0 : 900),
            'Выбор парковки сохраняет длительность приближения к маршруту');
        }
        map.jumpTo({ center: [37.63, 55.76], zoom: 16.7, bearing: 38, pitch: 29 });
        const originalView = view(), route = selectionState.route;
        const objectId = selectionState.objectId, parkingId = selectionState.parkingId;
        const fits = map.fitCalls.length;
        for (const opening of [false, true]) {
          const before = screenCenter(), eases = map.easeCalls.length;
          nodes['filter-toggle'].click();
          await flushWalking();
          notifyPanelResize();
          notifyPanelResize();
          await pause();
          const after = screenCenter(), dx = after.x - before.x, dy = after.y - before.y;
          verify(view() === originalView && map.fitCalls.length === fits,
            `Фильтры сохраняют ручной вид без нового fitBounds: ${context}, ${width}, ${opening}`);
          verify(selectionState.route === route && selectionState.objectId === objectId && selectionState.parkingId === parkingId,
            'Сдвиг панели сохраняет объект, парковку и линию');
          verify(map.easeCalls.length === eases + 1 && map.easeCalls.at(-1).duration === panelDuration,
            'Один сдвиг панели занимает 500 мс, с reduced motion — 0 мс');
          verify(width <= 700 ? dx === 0 && (opening ? dy < 0 : dy > 0)
            : dy === 0 && (opening ? dx > 0 : dx < 0),
            'Сдвиг соответствует стороне размещения фильтров и направлению раскрытия');
        }
        const stablePadding = JSON.stringify(map.getPadding());
        nodes['filter-toggle'].click();
        await flushWalking();
        nodes['filter-toggle'].click();
        await flushWalking();
        await pause();
        verify(view() === originalView && JSON.stringify(map.getPadding()) === stablePadding,
          'Быстрое закрытие и открытие не накапливает смещение и не меняет масштаб');
      }

      overview.children[0].click();

      await flushWalking();
      all()[0].click();
      await flushWalking();
      await pause();
      map.jumpTo({ center: [37.63, 55.76], zoom: 16.7, bearing: 21, pitch: 17 });
      const originalView = view(), fits = map.fitCalls.length, before = screenCenter();
      const previewEases = map.easeCalls.length;
      map.parkingQueryFeatures = [sampleParking[0]];
      map.emit('mousemove', parkEvent);
      await wait(470);
      notifyPanelResize();
      verify(Boolean(currentParkingPopup()) && view() === originalView && map.fitCalls.length === fits,
        'Открытие предпросмотра сохраняет вид карты');
      verify(map.easeCalls.length === previewEases && selectionState.route === null,
        'Предпросмотр не запускает сдвиг, в том числе через ResizeObserver');
      const after = screenCenter();
      verify(after.x === before.x && after.y === before.y, 'Наведение не меняет отступы карты');
      currentParkingPopup().fire('focusin', { target: { closest: selector => selector === '.maplibregl-popup-close-button' ? {} : null } });
      await flushWalking();
      verify(selectionState.route === null && map.easeCalls.length === previewEases, 'Фокус крестика не закрепляет предпросмотр и не двигает карту');
      currentParkingPopup().fire('keydown', { key: 'Escape' });
      await pause();
      notifyPanelResize();
      verify(!currentParkingPopup() && view() === originalView && map.easeCalls.length === previewEases
        && JSON.stringify(screenCenter()) === JSON.stringify(before),
        'Закрытие предпросмотра возвращает только отступы, сохраняя ручной вид');

      map.parkingQueryFeatures = [sampleParking[0], sampleParking[1]];
      map.emit('mousemove', parkEvent);
      await wait(470);
      notifyPanelResize();
      verify(Boolean(currentParkingPopup()) && map.easeCalls.length === previewEases && view() === originalView,
        'Наведение на несколько парковок также не сдвигает карту');
      map.emit('click', parkEvent);
      await flushWalking();
      await pause();
      verify(nodes['filter-panel'].classList.contains('filter-panel--parking-open'), 'Нажатие закрепляет список и включает адаптацию панели');
      verify(nestedText(currentParkingPopup()).includes('Здесь несколько парковок') && view() === originalView
        && map.fitCalls.length === fits && map.easeCalls.at(-1).duration === panelDuration,
        'Открытие списка близких парковок также выполняет только сдвиг');
      currentParkingPopup().children[0].children[1].children.at(-1).children[0].click();
      await flushWalking();
      await pause();
      verify(selectionState.parkingId === '101' && map.fitCalls.length === fits + 1
        && map.fitCalls.at(-1).options.duration === (reducedMotion ? 0 : 900),
        'Только выбор конкретной парковки запускает приближение к маршруту');
      const selectedView = view();
      currentParkingPopup().children[0].children[0].click();
      await flushWalking();
      await pause();
      verify(view() === selectedView && map.easeCalls.at(-1).duration === panelDuration,
        'Закрытие закреплённой карточки использует ту же скорость сдвига, что и фильтры');
    }
    viewportOverride = null;
    overview.children[0].click();
    await flushWalking();
    await pause();
  }
  // Цена: транспорт, тип дня, границы времени, ноль и неизвестные тарифы.
  {
    all()[0].click();
    await flushWalking();
    await pause();
    nodes['parking-mode'].click();
    await flushWalking();
    const change = (id, value) => { nodes[id].value = value; nodes[id].fire('change'); };
    change('parking-vehicle', 'Легковой автомобиль');
    change('parking-day', 'будни');
    change('parking-time', '12:00');
    const hint = nodes['parking-price-note'], info = nodes['parking-price-info'];
    const hintView = JSON.stringify(map.getPadding()), hintZoom = map.getZoom();
    const mouse = { pointerType: 'mouse' }, touch = { pointerType: 'touch' };
    info.fire('pointerenter', mouse);
    info.fire('click', mouse);
    verify(hint.hidden, 'Наведение и щелчок мышью не обходят задержку подсказки');
    info.fire('pointerleave', mouse);
    await wait(60);
    verify(hint.hidden, 'Краткое наведение не открывает подсказку после ухода');
    info.fire('pointerenter', mouse);
    await wait(60);
    verify(!hint.hidden && info.getAttribute('aria-expanded') === 'true', 'Удержание курсора открывает подсказку после задержки');
    await wait(100);
    verify(!hint.hidden, 'При наведении подсказка не закрывается сама');
    info.fire('pointerleave', mouse);
    hint.fire('pointerenter', mouse);
    await wait(60);
    verify(!hint.hidden, 'Переход с кнопки на текст не закрывает подсказку');
    hint.fire('pointerleave', mouse);
    await wait(40);
    verify(hint.hidden, 'После ухода с кнопки и текста подсказка скрывается');
    info.fire('pointerenter', mouse);
    document.body.fire('keydown', { key: 'Escape' });
    await wait(60);
    verify(hint.hidden, 'Escape отменяет ещё не открывшуюся подсказку');
    info.focusVisible = true;
    info.fire('focus');
    await wait(60);
    info.fire('click', { detail: 0 });
    verify(!hint.hidden, 'Фокус и Enter с клавиатуры позволяют прочитать пояснение');
    document.body.fire('keydown', { key: 'Escape' });
    verify(hint.hidden && info.getAttribute('aria-expanded') === 'false', 'Escape закрывает пояснение цены');
    info.focusVisible = false;
    info.fire('blur');
    info.fire('pointerenter', touch);
    await wait(60);
    verify(hint.hidden, 'Касание не запускает таймер наведения');
    info.fire('focus');
    info.fire('click', touch);
    verify(!hint.hidden, 'На сенсорном экране касание открывает подсказку');
    info.fire('click', touch);
    verify(hint.hidden, 'Повторное касание закрывает подсказку');
    info.fire('pointerenter', mouse);
    nodes['objects-mode'].click();
    await flushWalking();
    await wait(60);
    verify(hint.hidden, 'Смена раздела отменяет ожидающую подсказку');
    nodes['parking-mode'].click();
    await flushWalking();
    info.fire('click', touch);
    document.body.fire('pointerdown', { target: nodes['parking-time'] });
    verify(hint.hidden, 'Нажатие другого поля закрывает подсказку');
    verify(JSON.stringify(map.getPadding()) === hintView && map.getZoom() === hintZoom,
      'Подсказка не меняет отступы и масштаб карты');
    // Перед нативным выбором завершается только текущая анимация высоты мобильной панели.
    const nativeView = JSON.stringify(map.getPadding()), nativeFits = map.fitCalls.length;
    let completedSheetMoves = 0, otherAnimations = 0;
    nodes['mobile-sheet'].getAnimations = () => [
      { transitionProperty: 'height', finish() { completedSheetMoves++; } },
      { transitionProperty: 'opacity', finish() { otherAnimations++; } }
    ];
    for (const id of ['parking-vehicle', 'parking-day', 'parking-time']) {
      nodes[id].fire('pointerdown', touch);
      nodes[id].fire('focus');
    }
    verify(completedSheetMoves === (mobile ? 6 : 0) && otherAnimations === 0,
      'Открытие стандартного поля завершает только мобильный переход высоты');
    verify(map.fitCalls.length === nativeFits && JSON.stringify(map.getPadding()) === nativeView,
      'Фокус стандартных полей не перестраивает кадр и отступы карты');
    delete nodes['mobile-sheet'].getAnimations;
    const ids = () => nodes['parking-results-list'].children.map(li => li.children[0].dataset.parkingId).join(',');
    const fits = map.fitCalls.length, requestCount = requests.length;
    nodes['parking-sort-price'].click();
    await flushWalking();
    verify(ids() === '301,101,300,103,302', 'Цена первична, равные цены упорядочены по расстоянию, затем ID');
    verify(nestedText(nodes['parking-results-list']).includes('80 ₽/ч')
      && nestedText(nodes['parking-results-list']).includes('м пешком'), 'При сортировке цены видны и рубли, и метры');
    const setPrice = async value => {
      nodes['parking-price'].value = String(value);
      nodes['parking-price'].fire('input');
      await wait(reducedMotion ? 0 : filterFadeDuration + 120);
    };
    await setPrice(0);
    verify(ids() === '' && !nodes['parking-panel-status'].hidden,
      'Ноль не показывает платные, неизвестные или бесплатный начальный период');
    change('parking-vehicle', 'Мотоцикл');
    await wait(reducedMotion ? 0 : filterFadeDuration + 120);
    verify(ids() === '300,301' && selectionState.parkingFilters.maxPrice === 0,
      'Нулевой предел сохраняется при смене транспорта и показывает бесплатные мотоциклы');
    change('parking-day', 'праздничные дни');
    verify(ids() === '', 'Цена для другого типа дня не подменяется будним тарифом');
    change('parking-day', 'будни');
    change('parking-vehicle', 'Легковой автомобиль');
    change('parking-time', '21:00');
    await wait(reducedMotion ? 0 : filterFadeDuration + 120);
    verify(ids() === '101', 'В 21:00 включается нулевая вечерняя ставка');
    change('parking-time', '23:59');
    verify(ids() === '101', 'Последняя минута дня не теряется');
    change('parking-time', '');
    verify(nodes['parking-time'].value === '23:59', 'Незавершённый ввод времени не меняет действующее условие');
    change('parking-time', '12:00');
    await setPrice(150);
    verify(ids() === '301,101,300,103,302', 'Сложный тариф проходит по последующей ставке, неизвестные исключены');
    verify(map.fitCalls.length === fits && requests.length === requestCount,
      'Фильтры и сортировка не приближают карту и не запрашивают данные заново');
    const row = nodes['parking-results-list'].children[1].children[0];
    row.click();
    await flushWalking();
    await pause();
    verify(selectionState.parkingId === '101' && routeFeatures().length === 1,
      'Отфильтрованная строка выбирает парковку и маршрут');
    verify(nestedText(currentParkingPopup().querySelector('.parking-card__current-price'))
      === '80 ₽/ч · Легковой автомобиль · Будни, 12:00',
      'Цена, транспорт, день и время карточки соответствуют условиям списка');
    await setPrice(40);
    verify(selectionState.objectId === points[0].id && selectionState.parkingId === null
      && routeFeatures().length === 0 && !currentParkingPopup(), 'Исключение выбранной парковки ценой удаляет карточку и маршрут, сохраняя объект');
    await setPrice(nodes['parking-price'].max);
    verify(selectionState.parkingFilters.maxPrice === null && map.getSource('parking-points').data.features.length === 14,
      'Без ограничения возвращает также неизвестные тарифы');
    change('parking-vehicle', 'Мотоцикл');
    change('parking-day', 'праздничные дни');
    change('parking-time', '15:30');
    all()[points.indexOf(nearbyOther)].click();
    await flushWalking();
    await pause();
    verify(selectionState.parkingFilters.vehicle === 'Мотоцикл' && selectionState.parkingFilters.day === 'праздничные дни'
      && selectionState.parkingFilters.time === '15:30', 'Транспорт, тип дня и время сохраняются при смене объекта');
    all()[0].click();
    await flushWalking();
    await pause();
    change('parking-vehicle', 'Легковой автомобиль');
    change('parking-day', 'будни');
    change('parking-time', '12:00');
    await setPrice(0);
    nodes['reset-parking-filters'].click();
    await flushWalking();
    verify(selectionState.parkingFilters.maxPrice === null,
      'Сброс снимает ограничение цены');
    nodes['parking-sort-distance'].click();
    await flushWalking();
    overview.children[0].click();
    await flushWalking();
    await pause();
  }
  // Асинхронные маршруты: закрытие, устаревший ответ, ошибка и повторная попытка.
  {
    all()[0].click();
    await pause();
    const pending = [];
    walkingHandler = (_url, options) => new Promise(resolve => pending.push({ resolve, options }));
    const select = feature => { map.parkingQueryFeatures = [feature]; map.emit('click', parkEvent); };
    const answer = { distanceType: 'walking', distanceMeters: 1234, durationSeconds: 100,
      geometry: { type: 'LineString', coordinates: [[37.61,55.755],[37.615,55.752],[37.610001,55.75]] } };
    const ok = { ok: true, json: async () => answer };
    select(sampleParking[0]);
    verify(routeFeatures().length === 0 && selectionState.route.status === 'loading',
      'Во время загрузки пешеходного маршрута прямая линия не отображается');
    currentParkingPopup().children[0].children[0].click();
    verify(pending[0].options.signal.aborted, 'Закрытие карточки отменяет запрос');
    pending[0].resolve(ok);
    await flushWalking();
    verify(routeFeatures().length === 0 && selectionState.route === null, 'Поздний ответ не возвращает закрытый маршрут');
    select(sampleParking[0]);
    select(sampleParking[1]);
    pending[2].resolve(ok);
    await flushWalking();
    pending[1].resolve({ ok: true, json: async () => ({ ...answer, distanceMeters: 9999 }) });
    await flushWalking();
    verify(selectionState.route.parkingId === '102' && selectionState.route.distanceMeters === 1234,
      'Устаревший ответ не заменяет путь новой парковки');
    verify(routeFeatures()[0].geometry.coordinates.length === 3
      && nestedText(currentParkingPopup()).includes('1234 м · 2 мин'),
      'Отображаются геометрия, длина и время из ответа маршрутизатора');
    currentParkingPopup().children[0].children[0].click();
    select(sampleParking[0]);
    pending[3].resolve({ ok: false, status: 503 });
    await flushWalking();
    verify(selectionState.route.status === 'error' && routeFeatures().length === 0,
      'Ошибка не оставляет старый путь и не подменяется прямой');
    const status = currentParkingPopup().querySelector('.parking-card__walking');
    status.children[0].click();
    pending[4].resolve(ok);
    await flushWalking();
    verify(selectionState.route.status === 'ready' && routeFeatures().length === 1,
      'Повторная попытка загружает пешеходный маршрут');
    walkingHandler = null;
    overview.children[0].click();
    await pause();
  }
  // Компактные метрики: независимы от геометрии и защищены от смены выбранного объекта.
  {
    verify(metricsRequests.every(url => metricsRequests.filter(value => value === url).length === 1),
      'Повторный выбор объекта и изменение фильтров не перезапрашивают его пешие метрики');
    walkingMetricsByObject.clear();
    const pending = [];
    metricsHandler = (url, options) => new Promise(resolve => pending.push({ url, options, resolve }));
    const geometryCount = geometryRequests.length;
    all()[0].click();
    await pause();
    verify(nodes['parking-results'].hidden && nodes['parking-distance'].disabled
      && nodes['parking-panel-status'].textContent.includes('Загружаем пешие'),
      'До метрик список ожидает ответ, ползунок выключен, прямая не подставляется');
    verify(map.getSource('parking-points').data.features.length === firstObjectParking.length,
      'Ожидание метрик не блокирует отображение парковок');
    all()[points.indexOf(nearbyOther)].click();
    await pause();
    const fits = map.fitCalls.length;
    const first = defaultMetrics(points[0].id);
    for (const id of Object.keys(first.metricsByParkingId)) {
      first.metricsByParkingId[id] = { status: 'not_found', distanceMeters: null, durationSeconds: null };
    }
    first.metricsByParkingId['101'] = { status: 'ready', distanceMeters: 1200, durationSeconds: 900 };
    first.metricsByParkingId['102'] = { status: 'ready', distanceMeters: 50, durationSeconds: 61 };
    first.metricsByParkingId['103'] = { status: 'ready', distanceMeters: 0, durationSeconds: 0 };
    pending[0].resolve({ ok: true, json: async () => first });
    await flushWalking();
    verify(selectionState.objectId === nearbyOther.id && nodes['parking-distance'].disabled
      && nodes['parking-results'].hidden && map.fitCalls.length === fits,
      'Ответ предыдущего объекта не подменяет текущую выдачу и не двигает камеру');
    const second = defaultMetrics(nearbyOther.id);
    second.metricsByParkingId['101'] = { status: 'ready', distanceMeters: 800, durationSeconds: 300 };
    pending[1].resolve({ ok: true, json: async () => second });
    await flushWalking();
    verify(nestedText(nodes['parking-results-list']).includes('800 м пешком · 5 мин')
      && map.fitCalls.length === fits, 'Общая парковка получает расстояние и время именно до текущего объекта');
    all()[0].click();
    await pause();
    const rows = () => nodes['parking-results-list'].children.map(li => li.children[0]);
    verify(pending.length === 2 && rows().slice(0, 3).map(row => row.dataset.parkingId).join(',') === '103,102,101',
      'Возврат использует кэш; пешая сортировка отличается от расстояний по прямой');
    verify(nestedText(rows()[0]).includes('0 м пешком') && nestedText(rows()[1]).includes('50 м пешком · 2 мин')
      && nestedText(rows()[3]).includes('Пеший маршрут не найден'),
      'Нулевой путь, секунды с округлением в минуты и отсутствие пути различаются');
    verify(geometryRequests.length === geometryCount, 'Выбор объектов и список не загружают геометрию маршрутов');
    verify(Number(nodes['parking-distance'].max) > 1200, 'Диапазон ползунка учитывает пешие обходы за пределами радиуса');
    nodes['parking-distance'].value = '100';
    nodes['parking-distance'].fire('input');
    await wait(filterFadeDuration + 20);
    verify(map.getSource('parking-points').data.features.map(f => String(f.properties.id)).sort().join(',') === '102,103',
      'Пеший фильтр исключает близкую по прямой парковку и парковки без маршрута');
    rows()[1].click();
    await flushWalking();
    verify(geometryRequests.length === geometryCount + 1 && routeFeatures().length === 1,
      'Только нажатие парковки отдельно загружает её путь');
    overview.children[0].click();
    await pause();

    walkingMetricsByObject.delete(String(nearbyOther.id));
    all()[points.indexOf(nearbyOther)].click();
    await pause();
    pending[2].resolve({ ok: false, status: 503 });
    await flushWalking();
    verify(!nodes['parking-retry'].hidden && nodes['parking-results'].hidden
      && nodes['parking-distance'].disabled && nodes['parking-panel-status'].textContent.includes('Не удалось'),
      'Недоступная БД не превращается в пустые или нулевые расстояния; доступен повтор');
    nodes['parking-retry'].click();
    pending[3].resolve({ ok: true, json: async () => ({ ...second, objectId: 'чужой объект' }) });
    await flushWalking();
    verify(!nodes['parking-retry'].hidden && nodes['parking-distance'].disabled, 'Неверный объект в ответе отклоняется');
    nodes['parking-retry'].click();
    pending[4].resolve({ ok: true, json: async () => ({ ...second, metricsByParkingId: {
      '101': { status: 'ready', distanceMeters: null, durationSeconds: 100 }
    } }) });
    await flushWalking();
    verify(nodes['parking-distance'].disabled && !nodes['parking-retry'].hidden, 'Повреждённые метрики не считаются готовыми');
    nodes['parking-retry'].click();
    pending[5].resolve({ ok: true, json: async () => second });
    await flushWalking();
    verify(!nodes['parking-results'].hidden && !nodes['parking-distance'].disabled && nodes['parking-retry'].hidden,
      'Повтор после восстановления БД возвращает пешие фильтры и список');
    overview.children[0].click();
    await pause();
    walkingMetricsByObject.delete(String(points[0].id));
    all()[0].click();
    await pause();
    overview.children[0].click();
    pending[6].resolve({ ok: true, json: async () => first });
    await flushWalking();
    verify(selectionState.objectId === null && nodes['parking-results'].hidden && routeFeatures().length === 0,
      'Поздние метрики не возвращают отменённый выбор');
    metricsHandler = null;
  }
  // Ссылки строят автомобильный маршрут к парковке, не к выбранному кампусу.
  {
    all()[0].click();
    await pause();
    map.parkingQueryFeatures = [sampleParking[0]];
    map.emit('click', parkEvent);
    await flushWalking();
    const popup = currentParkingPopup();
    const button = popup.querySelector('.parking-card__driving-button');
    const options = popup.querySelector('.parking-card__driving-options');
    const address = popup.querySelector('.parking-card__address');
    const route = selectionState.route, fits = map.fitCalls.length;
    verify(button && !button.disabled && options.hidden && button.getAttribute('aria-expanded') === 'false',
      'Кнопка автомобильного маршрута находится в карточке, варианты изначально скрыты');
    button.click();
    verify(!options.hidden && options.children.length === 3 && button.getAttribute('aria-expanded') === 'true',
      'Маршрут раскрывает ровно три сервиса');
    const [yandex, dgis, google] = options.children.map(link => new URL(link.href));
    const destination = yandex.searchParams.get('rtext').slice(1).split(',').map(Number);
    verify(yandex.hostname === 'yandex.ru' && yandex.searchParams.get('rtext').startsWith('~')
      && yandex.searchParams.get('rtt') === 'auto' && Math.abs(destination[0] - 55.75) < 1e-7
      && Math.abs(destination[1] - 37.61) < 1e-7, 'Яндекс: текущая позиция → парковка, широта/долгота, машина');
    const dgisDestination = decodeURIComponent(dgis.pathname).split('/points/|')[1].split(',').map(Number);
    verify(dgis.hostname === '2gis.ru' && dgis.pathname.startsWith('/directions/tab/car/points/')
      && decodeURIComponent(dgis.pathname).split('/points/')[1].startsWith('|')
      && !dgis.pathname.includes('routeSearch')
      && Math.abs(dgisDestination[0] - 37.61) < 1e-7 && Math.abs(dgisDestination[1] - 55.75) < 1e-7,
      '2ГИС: машина, долгота/широта, начальную точку определяет сервис');
    verify(google.hostname === 'www.google.com' && google.searchParams.get('api') === '1'
      && google.searchParams.get('travelmode') === 'driving' && !google.searchParams.has('origin')
      && google.searchParams.get('destination') === yandex.searchParams.get('rtext').slice(1),
      'Google: текущая позиция → та же парковка в автомобильном режиме');
    verify(options.children.every(link => link.target === '_blank' && link.rel === 'noopener noreferrer'),
      'Сервисы открываются отдельно, карта сохраняется');
    const urls = options.children.map(link => link.href).join('|');
    popup.querySelector('.parking-card__tabs').children.at(-1).click();
    verify(options.children.map(link => link.href).join('|') === urls,
      'Выбор транспорта для тарифа не меняет автомобильный тип внешнего маршрута');
    let stopped = false;
    address.fire('keydown', { key: 'Escape', stopPropagation() { stopped = true; } });
    verify(options.hidden && stopped && currentParkingPopup() === popup && document.activeElement === button,
      'Escape закрывает варианты и возвращает фокус, сохраняя карточку');
    button.click();
    document.body.fire('pointerdown', { target: nodes.map });
    verify(options.hidden, 'Нажатие вне блока закрывает варианты');
    button.click();
    options.children[0].click();
    verify(options.hidden && selectionState.route === route && map.fitCalls.length === fits,
      'Выбор сервиса закрывает варианты, не перестраивая внутренний маршрут и камеру');
    button.click();
    address.fire('focusout', { relatedTarget: nodes['objects-mode'] });
    verify(options.hidden, 'Уход клавиатурного фокуса закрывает варианты');
    currentParkingPopup().children[0].children[0].click();
    map.parkingQueryFeatures = [sampleParking[1]];
    map.emit('click', parkEvent);
    await flushWalking();
    const next = currentParkingPopup().querySelector('.parking-card__driving-options');
    verify(next.hidden && next.children[0].href !== options.children[0].href,
      'Другая парковка получает собственные ссылки и закрытые варианты');
    const provided = createParkingCard({ geometry: sampleParking[0].geometry, properties: { center: [38, 56] } });
    verify(provided.querySelector('.parking-card__driving-options').children[0].href.includes('~56,38'),
      'Назначение берётся из API даже при отличающейся геометрии');
    const broken = createParkingCard({ type: 'Feature', properties: { id: 'broken' }, geometry: null });
    verify(broken.querySelector('.parking-card__driving-button').disabled
      && broken.querySelector('.parking-card__driving-options').children.length === 0,
      'При отсутствии координат не создаётся маршрут к случайной точке');
    overview.children[0].click();
    await pause();
  }
  const expectedParkingRequests = 1 + (process.argv.includes('--retry') ? 1 : 0)
    + (process.argv.includes('--invalid-radius') ? 1 : 0);
  verify(requests.filter(url => url === '/api/v1/parking-zones/by-object').length === expectedParkingRequests,
    'Все переключения и повторные выборы используют память без новых запросов');
  verify(requests.every(url => !url.includes('/parking-zones/geojson')), 'Общая несгруппированная выгрузка больше не загружается');
  console.log(`OK: ${checks} проверок`);
} finally {
  fs.rmSync(target, { force: true });
}
