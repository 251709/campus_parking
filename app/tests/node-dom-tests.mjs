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
    const width = mobile ? 390 : 1100, height = mobile ? 844 : 760;
    const rect = (left, top, w, h) => ({ left, top, right: left + w, bottom: top + h, width: w, height: h });
    if (this === nodes['filter-panel']) {
      const collapsed = this.classList.contains('filter-panel--collapsed');
      return rect(12, 12, collapsed ? 44 : 276, collapsed ? 44 : mobile ? 290 : 600);
    }
    if (this.classList.contains('parking-popup--docked')) {
      return mobile ? rect(12, height - 312, width - 24, 300) : rect(width - 364, 12, 352, 480);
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
  getAttribute(name) { return this.attributes.get(name) ?? null; }
  addEventListener(type, listener) {
    if (!this.listeners.has(type)) this.listeners.set(type, []);
    this.listeners.get(type).push(listener);
  }
  fire(type, overrides = {}) {
    const event = { type, target: this, originalEvent: null, detail: 1, preventDefault() {}, stopPropagation() {}, ...overrides };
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
}

const ids = ['data-status', 'map', 'filter-panel', 'filter-toggle', 'filter-panel-content', 'filter-groups', 'single-filter-groups', 'reset-filters', 'filter-result-count', 'filter-notice', 'selection-card', 'selection-kind', 'selection-title', 'selection-address', 'selection-details',
  'objects-mode', 'parking-mode', 'object-filters', 'parking-filters',
  'parking-object-kind', 'parking-object-address', 'parking-summary', 'parking-panel-status', 'parking-retry',
  'parking-filter-controls', 'parking-disabled-only', 'parking-distance', 'parking-distance-value', 'reset-parking-filters',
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
nodes['parking-filters'].append(...['parking-object-kind', 'parking-object-address', 'parking-summary', 'parking-panel-status', 'parking-retry'].map(id => nodes[id]));
nodes['parking-filter-controls'].append(...['parking-disabled-only', 'parking-distance', 'parking-distance-value', 'reset-parking-filters'].map(id => nodes[id]));
nodes['parking-filters'].append(nodes['parking-filter-controls']);
nodes['parking-results'].append(...['parking-results-count', 'parking-sort-distance', 'parking-sort-price', 'parking-results-list'].map(id => nodes[id]));
nodes['parking-filters'].append(nodes['parking-results']);
nodes['parking-sort-price'].disabled = true;
nodes['parking-sort-distance'].setAttribute('aria-pressed', 'true');
nodes['parking-sort-price'].setAttribute('aria-pressed', 'false');
nodes['filter-panel-content'].append(...['objects-mode', 'parking-mode', 'object-filters', 'parking-filters'].map(id => nodes[id]));
nodes['filter-panel'].append(nodes['filter-toggle'], nodes['filter-panel-content']);
globalThis.document = document;
const mobile = process.argv.includes('--mobile');
const reducedMotion = process.argv.includes('--reduced-motion');
globalThis.window = { matchMedia: query => ({ matches: query.includes('prefers-reduced-motion') ? reducedMotion : mobile }) };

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
    geometry: { type: 'MultiLineString', coordinates: [
      [[37.60, 55.752], [37.62, 55.752], [37.62, 55.758]],
      [[37.62, 55.758], [37.60, 55.758], [37.60, 55.752]]
    ] },
    properties: { id: 102, zone: '2222', address: 'Улица Вторая, 2', capacity: 12, disabledCapacity: 0, center: [37.61, 55.752], tariffs: [] }
  }
];
const points = JSON.parse(fs.readFileSync(path.join(root, '../backend/data/points.json'), 'utf8'));
// Тестовый кампус расположен у тестовых парковок.
points[0].coords = [37.61, 55.75];
const nearbyOther = points.find(point => point.kind !== 'Кампус');
nearbyOther.coords = [37.611, 55.75];
const manyParkingFeatures = Array.from({ length: 11 }, (_, index) => ({
    type: 'Feature',
    geometry: { type: 'MultiLineString', coordinates: [[[37.60, 55.75], [37.62, 55.75]]] },
    properties: { id: 300 + index, zone: String(4000 + index), address: `Тестовая парковка ${index}`, tariffs: [] }
  }));
// Длинная парковка пересекает круг, но её центр находится за его пределами.
manyParkingFeatures.at(-1).geometry.coordinates[0][1] = [37.70, 55.75];
const closedParking = {
    type: 'Feature',
    geometry: { type: 'MultiLineString', coordinates: [[
      [37.60, 55.75], [37.62, 55.75], [37.62, 55.76], [37.60, 55.76], [37.60, 55.75]
    ]] },
    properties: { id: 103, zone: '3333', address: 'Замкнутая парковка', center: [37.61, 55.755], tariffs: [] }
  };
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
    properties: { id: 701 + index, zone: String(5001 + index), address: `Парковка на расстоянии ${meters} м`,
      disabledCapacity: meters >= 600 ? 2 : 0, tariffs: [] }
  };
});
let apiParkingResponse = { searchRadiusMeters: 750, parkingsByObjectId: groupedParking };
if (process.argv.includes('--backend-api')) {
  // Проверка контракта: пропускаем исходную выгрузку через настоящий код бэкенда.
  const rawFeatures = new Map();
  const tariffFields = { type: 'TariffType', period: 'TariffPeriod', timeRange: 'TimeRange',
    vehicleType: 'VehicleTypeForThisTariff', hourPrice: 'HourPrice', firstMinutesNumber: 'FirstMinutesNumber',
    firstMinutesPrice: 'FirstMinutesPrice', restOfTheDayPrice: 'RestOfTheDayPrice' };
  for (const [objectId, features] of Object.entries(groupedParking)) {
    for (const feature of features) {
      const p = feature.properties;
      if (!rawFeatures.has(p.id)) rawFeatures.set(p.id, { type: 'Feature', geometry: feature.geometry,
        properties: { objectIds: [], attributes: { ID: p.id, Address: p.address, ParkingZoneNumber: p.zone,
          CarCapacity: p.capacity, CarCapacityDisabled: p.disabledCapacity,
          Tariffs: p.tariffs.map(tariff => Object.fromEntries(Object.entries(tariff).map(([key, value]) => [tariffFields[key], value]))) } } });
      rawFeatures.get(p.id).properties.objectIds.push(objectId);
    }
  }
  const raw = { type: 'FeatureCollection', features: [...rawFeatures.values()], searchArea: 'circle',
    searchRadiusMeters: 750, objectIds: Object.keys(groupedParking) };
  apiParkingResponse = JSON.parse(execFileSync(process.env.PYTHON ?? 'python', ['-c',
    'import json,sys; from routes import _parking_zones_by_object; print(json.dumps(_parking_zones_by_object(json.load(sys.stdin))))'],
    { cwd: path.join(root, '../backend'), input: JSON.stringify(raw), encoding: 'utf8' }));
}
const requests = [];
let failedPoints = false;
let failedParking = false;
let invalidRadiusSent = false;
globalThis.fetch = async url => {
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
  .replace('https://unpkg.com/maplibre-gl@6.15.0/dist/maplibre-gl.mjs', './fake-maplibre.mjs')
  .replace("from './points.js?v=api-20261111'", "from '../points.js'")
  .replace("from './parking_data/parking-points.js'", "from '../parking_data/parking-points.js'")
  .replace("from './filters.js'", "from '../filters.js'")
  .replace("from './parking-geometry.js'", "from '../parking-geometry.js'");
// Отдельный временный модуль позволяет запускать сценарии параллельно.
const target = path.join(dir, `map-under-test-${randomUUID()}.mjs`);
fs.writeFileSync(target, contents + '\nexport { selectionState };\n');

// Пороги масштаба берём из map.js, чтобы тесты не ломались при изменении настроек зума.
const parkingMinZoomMatch = contents.match(/parkingClickMinZoom:\s*([0-9]+(?:\.[0-9]+)?)/);
assert.ok(parkingMinZoomMatch, 'parkingClickMinZoom найден в map.js');
const parkingMinZoom = Number(parkingMinZoomMatch[1]);
const filterFadeDuration = Number(contents.match(/selectionFadeDuration:\s*(\d+)/)[1]);
const parkingCloseDelay = Number(contents.match(/parkingHoverCloseDelay:\s*(\d+)/)[1]);
const parkingMultiMaxZoomMatch = contents.match(/parkingMultiMaxZoom:\s*([0-9]+(?:\.[0-9]+)?)/);
assert.ok(parkingMultiMaxZoomMatch, 'parkingMultiMaxZoom найден в map.js');
const parkingMultiMaxZoom = Number(parkingMultiMaxZoomMatch[1]);
const parkingBelowZoom = Number((parkingMinZoom - 0.5).toFixed(2));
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
  const { selectionState } = await import(pathToFileURL(target));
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
    verify(map.getSource('campus-search').data.features.length === 0, 'Без радиуса API нет выдуманного круга');
    verify(map.getSource('parking-points').data.features.length === 0, 'Без радиуса API нет парковок');
    expectMode('objects', 'Выбор при ошибке парковок не переключает панель');
    nodes['parking-mode'].click();
    expectMode('parking', 'Раздел открывается вручную даже при ошибке парковок');
    verify(nodes['parking-panel-status'].textContent.includes('Не удалось') && !nodes['parking-retry'].hidden,
      'Раздел парковок показывает ошибку и повтор загрузки');
    verify(nodes['parking-summary'].hidden, 'Ошибка API не выглядит как ноль найденных парковок');
    verify(nodes['parking-filter-controls'].disabled, 'При ошибке загрузки фильтры не используют выдуманный радиус');
    verify(nodes['parking-results'].hidden && nodes['parking-results-list'].children.length === 0,
      'Ошибка API не показывает старый или выдуманный список парковок');
    nodes['parking-retry'].click();
    await pause();
    verify(map.getSource('campus-search').data.features.length === 1, 'Повторный ответ с радиусом показывает круг');
    verify(nodes['parking-retry'].hidden && nodes['parking-summary'].textContent.includes('750 м'), 'Повтор обновляет данные панели и убирает ошибку');
    verify(!nodes['parking-filter-controls'].disabled, 'Успешный повтор включает фильтры');
  }
  if (process.argv.includes('--cancel-before-parking')) {
    all()[0].click();
    nodes.map.children.find(el => el.classList.contains('overview-control')).children[0].click();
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
    verify(map.getSource('campus-search').data.features.length === 0, 'До получения радиуса API круг не рисуется');
    expectMode('objects', 'Выбор до загрузки парковок сохраняет текущий раздел');
    nodes['parking-mode'].click();
    expectMode('parking', 'Пользователь может открыть раздел во время загрузки');
    verify(nodes['parking-summary'].hidden && nodes['parking-panel-status'].textContent.includes('Загружаем'),
      'До прихода данных показана загрузка, а не пустая выдача');
    verify(nodes['parking-filter-controls'].disabled, 'До загрузки парковок условия отбора недоступны');
    verify(nodes['parking-results'].hidden && nodes['parking-results-list'].children.length === 0,
      'Список не появляется до загрузки парковок');
    all()[1].click();
    nodes['objects-mode'].click();
    nodes['parking-mode'].fire('animationend');
    await new Promise(resolve => setTimeout(resolve, 180));
    verify(map.getSource('parking-points').data.features.length === 0, 'Поздний ответ использует последний выбранный кампус');
    expectMode('objects', 'Дозагрузка сохраняет вручную выбранный раздел объектов');
    verify(!nodes['parking-mode'].classList.contains('filter-mode--attention'), 'Дозагрузка не запускает новый импульс подсветки');
    nodes['parking-mode'].click();
    verify(nodes['parking-object-address'].textContent === points[1].address
      && nodes['parking-panel-status'].textContent.includes('не найдены'), 'Панель отражает последний объект после дозагрузки');
  }
  verify(map.fitCalls.at(-1).points.length >= points.length, 'После загрузки карта показывает общий обзор объектов');
  verify(nodes['filter-panel'].classList.contains('filter-panel--collapsed') === mobile, 'Начальное состояние панели соответствует размеру экрана');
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
  await pause();
  verify(visible().length === 2, 'ИЛИ с другим типом');
  map.bearing = 38;
  map.pitch = 47;
  kindButton('Лицей').click();
  await pause();
  verify(map.fitCalls.at(-1).options.bearing === 38 && map.fitCalls.at(-1).options.pitch === 47, 'Фильтрация сохраняет углы');
  const overview = nodes.map.children.find(el => el.classList.contains('overview-control'));
  verify(Boolean(overview), 'Кнопка обзора добавлена как MapLibre control');
  overview.children[0].click();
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
  nodes['reset-filters'].click();
  await pause();
  verify(visible().length === points.length, 'Сброс фильтров восстанавливает все маркеры');
  verify(map.bearing === -29 && map.pitch === 24, 'Сброс фильтров сохраняет углы');
  verify(nodes['reset-filters'].disabled, 'Без фильтров кнопка сброса отключена');
  all()[0].click();
  all()[1].click();
  await pause();
  verify(all()[1].classList.contains('marker--selected') && !all()[0].classList.contains('marker--selected'), 'Прерывание полёта оставляет выбранной последнюю точку');
  const popup = nodes.map.children.find(el => el.classList.contains('building-popup'));
  verify(Boolean(popup), 'После переключения осталась одна карточка');
  const popupClose = popup.children[0].children[0];
  popupClose.click();
  verify(all()[1].classList.contains('marker--selected'), 'Крестик карточки сохраняет выбор объекта');
  verify(selectionState.objectId === points[1].id, 'ID объекта не зависит от открытой карточки');
  expectMode('objects', 'Закрытие карточки не переключает раздел фильтров');
  verify(map.getSource('campus-search').data.features.length === 1, 'Круг остаётся после закрытия карточки');
  const beforeResize = map.fitCalls.length;
  map.emit('resize');
  verify(map.fitCalls.length === beforeResize, 'После ручного выбора resize не сбрасывает обзор');
  overview.children[0].click();
  await pause();
  map.emit('resize');
  verify(map.fitCalls.at(-1).points.length >= points.length, 'Resize после сброса сохраняет общий вид карты');
  await pause();
  verify(map.getSource('parking-points').data.features.length === 0, 'Без выбранного кампуса парковки скрыты');
  verify(map.getSource('campus-search').data.features.length === 0, 'В общем обзоре нет круга');
  all()[0].click();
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
  expectMode('objects', 'Можно вручную вернуться к фильтрам объектов');
  verify(selectionState.objectId === points[0].id && selectedBuilding.isConnected
    && map.getSource('parking-points').data === selectedParkingData
    && map.getSource('campus-search').data === selectedCircleData, 'Смена раздела сохраняет карточку, объект, парковки и круг');
  nodes['parking-mode'].click();
  expectMode('parking', 'Можно вернуться к парковкам выбранного объекта');
  verify(panelCameraMoves === 0, 'Переключение разделов не двигает камеру');
  panelCameraSubscription.unsubscribe();
  nodes['objects-mode'].click();
  all()[0].click();
  await pause();
  expectMode('objects', 'Повторный выбор того же объекта сохраняет ручной режим');
  verify(!nodes['parking-mode'].classList.contains('filter-mode--attention'), 'Повторный клик по тому же объекту не мигает заново');
  nodes.map.children.find(el => el.classList.contains('building-popup')).children[0].children[0].click();
  expectMode('objects', 'Закрытие карточки сохраняет и ручной режим объектов');
  all()[1].click();
  await pause();
  expectMode('objects', 'Смена объекта не переключает раздел');
  verify(nodes['parking-mode'].classList.contains('filter-mode--attention') === !reducedMotion, 'Новый объект снова подсвечивает кнопку');
  nodes['parking-mode'].click();
  expectMode('parking', 'Парковки нового объекта открываются только по нажатию');
  verify(!nodes['parking-mode'].classList.contains('filter-mode--attention'), 'Нажатие на парковки завершает подсветку');
  verify(nodes['parking-object-address'].textContent === points[1].address
    && nodes['parking-summary'].textContent.includes('Показано парковок: 0')
    && nodes['parking-panel-status'].textContent.includes('не найдены'), 'Для объекта без парковок есть понятное сообщение');
  verify(map.getSource('parking-points').data.features.length === 0, 'Смена кампуса убирает предыдущие парковки');
  all().find((_, i) => points[i].kind !== 'Кампус').click();
  await pause();
  verify(map.getSource('campus-search').data.features.length === 1, 'Другой тип объекта также показывает круг');
  verify(map.getSource('parking-points').data.features.length > 0, 'Для другого типа объекта доступны ближайшие парковки');
  for (const kind of new Set(points.map(point => point.kind))) {
    const index = points.findIndex(point => point.kind === kind);
    all()[index].click();
    await pause();
    const circle = map.getSource('campus-search').data.features[0];
    verify(Boolean(circle), `Для типа ${kind} есть круг`);
    const center = points[index].coords;
    const vertex = circle.geometry.coordinates[0][0];
    const actualRadius = (vertex[1] - center[1]) * Math.PI / 180 * 6371008.8;
    verify(Math.abs(actualRadius - 750) < 0.001, `Для типа ${kind} используется радиус 750 м из API`);
  }
  all()[0].click();
  await pause();
  map.zoom = parkingActiveZoom;
  map.parkingQueryFeatures = [foreignParking];
  map.emit('click', { point: map.project([37.61, 55.75]), lngLat: { lng: 37.61, lat: 55.75 } });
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

  map.zoom = parkingBelowZoom;
  const parkPoint = map.project([37.61, 55.75]);
  const parkEvent = { point: parkPoint, lngLat: { lng: 37.61, lat: 55.75 }, originalEvent: { pointerType: 'mouse' } };
  map.parkingQueryFeatures = [sampleParking[0]];
  const currentParkingPopup = () => nodes.map.children.find(child => child.classList.contains('parking-popup'));
  const routeFeatures = () => map.getSource('parking-route').data.features;
  const nestedText = element => [element.textContent, ...element.children.flatMap(nestedText)].join(' ');
  map.emit('mousemove', parkEvent);
  verify(!currentParkingPopup(), `Ниже минимального масштаба парковок (${parkingBelowZoom}) наведение не открывает карточку`);
  map.emit('click', parkEvent);
  verify(!currentParkingPopup(), `На зуме ${parkingBelowZoom} клик по парковке не открывает карточку`);
  map.zoom = parkingActiveZoom;
  const fitsBeforeHover = map.fitCalls.length;
  map.emit('mousemove', parkEvent);
  verify(!currentParkingPopup(), 'При наведении карточка не появляется мгновенно');
  await new Promise(resolve => setTimeout(resolve, 470));
  verify(Boolean(currentParkingPopup()), 'После задержки карточка парковки доступна');
  verify(currentParkingPopup().classList.contains('parking-popup--docked')
    && nodes.map.classList.contains('map--parking-open')
    && nodes['filter-panel'].classList.contains('filter-panel--parking-open'),
    'Предпросмотр сразу занимает боковую или нижнюю панель с местом для навигации');
  verify(selectionState.route === null && routeFeatures().length === 0
    && map.fitCalls.length === fitsBeforeHover, 'Наведение не строит линию и не двигает камеру');
  const cardText = nestedText(currentParkingPopup());
  verify(cardText.includes('Будни') && cardText.includes('08:00–21:00'), 'Карточка указывает период и часы');
  verify(cardText.includes('80 ₽/ч') && cardText.includes('Бесплатно'), 'Нулевая и платная цена различаются по времени');
  verify(cardText.includes('Мотоцикл') && cardText.includes('Легковой автомобиль'), 'Тарифы разделены по виду транспорта');
  verify(cardText.includes('Первые 30 мин') && cardText.includes('Остаток дня'), 'Дифференцированный тариф читаем');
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
  verify(currentParkingPopup() === stickyChoicePopup, 'Клик при небольшом сдвиге закрепляет список, а не открывает одну парковку');
  map.parkingQueryFeatures = [];
  map.emit('mousemove', parkEvent);
  await new Promise(resolve => setTimeout(resolve, parkingCloseDelay + 60));
  verify(currentParkingPopup() === stickyChoicePopup, 'Закреплённый список не исчезает при отводе курсора');
  stickyChoicePopup.children[0].children[0].click();
  verify(!currentParkingPopup(), 'Закреплённый список можно закрыть крестиком');
  map.parkingQueryFeatures = [sampleParking[0]];
  map.emit('click', parkEvent);
  verify(Boolean(currentParkingPopup()), 'Клик открывает закреплённую карточку');
  map.parkingQueryFeatures = [];
  map.emit('mousemove', parkEvent);
  await new Promise(resolve => setTimeout(resolve, parkingCloseDelay + 60));
  verify(Boolean(currentParkingPopup()), 'Закреплённая карточка не исчезает после отвода курсора');
  map.parkingQueryFeatures = [sampleParking[0], sampleParking[1]];
  map.emit('click', { ...parkEvent, originalEvent: { pointerType: 'touch' } });
  verify(nestedText(currentParkingPopup()).includes('Здесь несколько парковок'), 'При наложении линий открывается выбор');
  const options = currentParkingPopup().children[0].children[1].children.at(-1).children;
  verify(options.length === 2, 'Обе близкие парковки доступны для выбора');
  options[1].click();
  verify(nestedText(currentParkingPopup()).includes('Парковочная зона №2222'), 'Нажатие на второй вариант открывает его карточку');
  verify(selectionState.route?.parkingId === '102' && routeFeatures().length === 1,
    'Выбор из списка заменяет предыдущую линию единственной новой');
  verify(Math.abs(selectionState.route.geometry.coordinates[0][1] - 55.755) < 1e-8,
    'Линия начинается в центроиде области, а не в неточном center из API');
  verify(selectionState.route.distanceType === 'straight' && selectionState.route.distanceMeters > 550
    && selectionState.route.distanceMeters < 560, 'Сохранено расстояние по прямой в метрах');
  verify(nestedText(currentParkingPopup()).includes('по прямой: 556 м'), 'Карточка явно обозначает тип расстояния');
  const routeFit = map.fitCalls.at(-1);
  const inFit = point => routeFit.points.some(p => p[0] === point[0] && p[1] === point[1]);
  verify(selectionState.route.geometry.coordinates.every(inFit)
    && sampleParking[1].geometry.coordinates.flat().every(inFit),
    'Камера включает весь контур парковки, её центр и выбранный объект');
  const padding = routeFit.options.padding;
  const viewport = nodes.map.getBoundingClientRect();
  const cardBounds = currentParkingPopup().getBoundingClientRect();
  const panelBounds = nodes['filter-panel'].getBoundingClientRect();
  verify(mobile ? padding.bottom > viewport.bottom - cardBounds.top && padding.top > panelBounds.bottom
    : padding.right > viewport.right - cardBounds.left && padding.left > panelBounds.right,
    'Отступы учитывают карточку и панель фильтров');
  verify(padding.top + padding.bottom < viewport.height && padding.left + padding.right < viewport.width,
    'После отступов остаётся место для карты');
  verify(currentParkingPopup().classList.contains('parking-popup--docked'), 'Выбранная карточка закреплена у края экрана');
  const selectedRoute = selectionState.route;
  const fitCount = map.fitCalls.length;
  currentParkingPopup().fire('click');
  currentParkingPopup().fire('focusin');
  verify(map.fitCalls.length === fitCount && selectionState.route === selectedRoute,
    'Работа с закреплённой карточкой не запускает повторный перелёт');
  nodes['objects-mode'].click();
  nodes['parking-mode'].click();
  verify(selectionState.route === selectedRoute && map.fitCalls.length === fitCount,
    'Смена разделов сохраняет линию и камеру');
  nodes['filter-toggle'].click();
  verify(selectionState.route === selectedRoute && map.fitCalls.length === fitCount + 1,
    'Сворачивание панели пересчитывает отступы без сброса линии');
  nodes['filter-toggle'].click();
  map.emit('resize');
  verify(map.fitCalls.at(-1).options.duration === 0 && selectionState.route === selectedRoute,
    'При изменении окна общий кадр адаптируется без анимации и потери маршрута');
  const parkingClose = currentParkingPopup().children[0].children[0];
  parkingClose.click();
  verify(!currentParkingPopup(), 'Крестик закрывает парковочную карточку');
  verify(selectionState.route === null && routeFeatures().length === 0 && !map.isMoving(),
    'Закрытие карточки удаляет линию и отменяет незавершённый перелёт');
  verify(JSON.stringify(map.getLayer('parking-points-choice').filter).includes('["literal",[]]'), 'Закрытие списка очищает разноцветную подсветку');
  // Несколько линий попадают в область поиска, но в список идут лишь совсем близкие.
  const fartherParking = {
    ...sampleParking[1],
    properties: { ...sampleParking[1].properties, id: 199 },
    geometry: { type: 'MultiLineString', coordinates: [[[37.60, 55.77], [37.62, 55.77]]] }
  };
  map.parkingQueryFeatures = [sampleParking[0], fartherParking];
  map.emit('click', parkEvent);
  verify(!nestedText(currentParkingPopup()).includes('Здесь несколько парковок'),
    'Соседняя линия дальше порога не вызывает множественный выбор');
  currentParkingPopup().children[0].children[0].click();
  map.parkingQueryFeatures = [sampleParking[0], sampleParking[1]];
  map.zoom = parkingSingleChoiceZoom;
  map.emit('click', parkEvent);
  verify(!nestedText(currentParkingPopup()).includes('Здесь несколько парковок'),
    `При зуме ${parkingMultiMaxZoom}+ список отключён и выбирается ближайшая парковка`);
  currentParkingPopup().children[0].children[0].click();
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
  const manyOptions = currentParkingPopup().children[0].children[1].children.at(-1).children;
  verify(manyOptions.length === 11, 'Все 11 близко расположенных парковок отображаются в выборе');
  verify(new Set(manyOptions.map(option => option.style['--parking-choice-color'])).size === 11, 'У 11 парковок разные цвета');
  manyOptions[10].fire('mouseenter');
  verify(map.getLayer('parking-points-active').filter.at(-1) === 310, 'Подсветка работает и для одиннадцатой парковки');
  currentParkingPopup().children[0].children[0].click();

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
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
  const closeParking = () => currentParkingPopup()?.children[0].children[0].click();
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
  closeParking();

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
  verify(currentParkingPopup() === preserved && tabs.children[1] === motorcycleTab,
    'Фокус перед кликом не заменяет карточку или кнопку транспорта');
  verify(JSON.stringify(preserved.getBoundingClientRect()) === JSON.stringify(boundsBeforePin),
    'Закрепление предпросмотра не меняет положение панели');
  motorcycleTab.click();
  preserved.fire('click', { target: motorcycleTab });
  verify(nestedText(preserved.querySelector('.parking-card__tariffs')).includes('60 ₽/ч')
    && !nestedText(preserved.querySelector('.parking-card__tariffs')).includes('80 ₽/ч'),
    'Первое нажатие после наведения действительно меняет тариф на мотоцикл');
  map.emit('click', smallMove);
  verify(map.getSource('campus-search').data.features.length === 1, 'Закрепление парковки сохраняет круг кампуса');
  verify(currentParkingPopup() === preserved, 'Закрепление не пересоздаёт открытую карточку');
  verify(tabs.children[1].getAttribute('aria-pressed') === 'true', 'Выбранный транспорт сохраняется при закреплении');
  closeParking();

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
  closeParking();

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
  verify(selectionState.route?.parkingId === '101' && routeFeatures().length === 1,
    'Закрепление предпросмотра с клавиатуры строит линию');
  entered.fire('mouseleave');
  await wait(parkingCloseDelay + 60);
  verify(currentParkingPopup() === entered, 'Фокус внутри карточки закрепляет её для работы с клавиатурой');
  closeParking();

  // Невидимые за кнопками парковки не перехватывают мышь.
  map.emit('click', { ...parkEvent, originalEvent: { target: { closest: () => ({}) } } });
  verify(!currentParkingPopup(), 'Клик по маркеру или элементу управления не выбирает парковку под ним');
  map.parkingQueryFeatures = [sampleParking[0], sampleParking[1]];
  map.emit('click', parkEvent);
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
  closeParking();
  map.parkingQueryFeatures = [sampleParking[0]];
  map.emit('click', parkEvent);
  // Программный перелёт ниже порога не снимает ни объект, ни выбранную парковку.
  verify(selectionState.parkingId === '101', 'Клик сохраняет ID выбранной парковки');
  const routeBeforeZoom = selectionState.route;
  const parkingBeforeMode = currentParkingPopup();
  nodes['objects-mode'].click();
  expectMode('objects', 'С закреплённой парковкой можно открыть фильтры объектов');
  verify(selectionState.objectId === points[0].id && selectionState.parkingId === '101'
    && currentParkingPopup() === parkingBeforeMode, 'Переключение раздела сохраняет выбранную парковку и её карточку');
  map.jumpTo({ zoom: parkingBelowZoom });
  expectMode('objects', 'Программное изменение камеры не меняет ручной режим панели');
  verify(selectionState.objectId === points[0].id, 'Программный zoomend сохраняет объект');
  verify(selectionState.route === routeBeforeZoom && routeFeatures().length === 1,
    'Программный зум ниже порога не удаляет соединение');
  verify(map.getLayer('parking-points-active').minzoom === 0 && map.getLayer('parking-areas-active').minzoom === 0,
    'Общий кадр ниже 14 сохраняет видимость выбранной парковки');
  verify(selectionState.parkingId === '101' && Boolean(currentParkingPopup()), 'Программное движение сохраняет выбор парковки');
  map.jumpTo({ zoom: parkingMinZoom });
  map.emit('zoomend', { originalEvent: { type: 'wheel' } });
  verify(selectionState.objectId === points[0].id, 'На границе 14 пользовательский зум сохраняет объект');
  expectMode('objects', 'Зум на границе 14 сохраняет ручной режим панели');
  const pinned = currentParkingPopup();
  map.emit('movestart', { originalEvent: { type: 'mousedown' } });
  map.emit('moveend', { originalEvent: { type: 'mouseup' } });
  verify(currentParkingPopup() === pinned && selectionState.parkingId === '101', 'Ручное перемещение сохраняет закреплённую парковку');
  expectMode('objects', 'Перемещение карты сохраняет ручной режим панели');
  nodes['parking-mode'].click();
  expectMode('parking', 'Возврат к парковкам сохраняет закреплённую карточку');
  verify(currentParkingPopup() === pinned, 'Карточка парковки не пересоздаётся при смене раздела');
  nodes['parking-mode'].focus();

  // Инерция: завершающее событие может не содержать originalEvent.
  map.emit('zoomstart', { originalEvent: { type: 'wheel' } });
  map.zoom = parkingBelowZoom;
  verify(selectionState.objectId === points[0].id, 'Во время жеста выбор ещё не сброшен');
  map.emit('zoomend');
  verify(selectionState.objectId === null && selectionState.parkingId === null, 'После пользовательского zoomend ниже 14 сброшены оба выбора');
  verify(selectionState.route === null && routeFeatures().length === 0, 'Отмена объекта удаляет линию и сохранённое расстояние');
  expectMode('parking', 'Отмена выбора не переключает открытый раздел');
  verify(nodes['parking-mode'].getAttribute('aria-disabled') === 'true' && document.activeElement === nodes['parking-mode'],
    'Отмена выбора сохраняет фокус на кнопке, доступной для получения подсказки');
  verify(nodes['parking-summary'].hidden && nodes['parking-object-address'].textContent === ''
    && nodes['parking-panel-status'].textContent.includes('Сначала выберите объект'), 'Вместо устаревших данных раздел показывает приглашение выбрать объект');
  verify(!nodes['parking-mode'].classList.contains('filter-mode--attention'), 'Отмена выбора убирает подсветку');
  nodes['parking-mode'].click();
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
  verify(!currentParkingPopup(), 'Старые парковки нельзя выбрать после сброса объекта');

  all()[0].click();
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
  verify(selectionState.parkingId === '101', 'Закрепление предпросмотра сохраняет выбор парковки');
  closeParking();
  verify(selectionState.parkingId === null && selectionState.objectId === points[0].id, 'Закрытие парковки очищает только её выбор');
  verify(selectionState.route === null && routeFeatures().length === 0, 'Закрытие парковки также очищает её линию');
  map.parkingQueryFeatures = [sampleParking[0], sampleParking[1]];
  map.emit('click', parkEvent);
  verify(selectionState.parkingId === null, 'Закреплённый список вариантов не является выбранной парковкой');
  verify(selectionState.route === null, 'До выбора конкретного варианта линия не строится');
  currentParkingPopup().children[0].children[1].children.at(-1).children[1].click();
  verify(selectionState.parkingId === '102', 'Выбор из списка сохраняет ID парковки');
  all()[1].click();
  verify(selectionState.parkingId === null && !currentParkingPopup(), 'Другой объект очищает прежнюю парковку');
  verify(selectionState.route === null && routeFeatures().length === 0, 'Другой объект очищает старую линию');
  verify(map.getLayer('parking-points-active').filter.at(-1) === '__none__', 'Смена объекта очищает активную подсветку');
  await pause();

  // Новое выделение во время исчезновения не должно удаляться старым таймером.
  all()[0].click();
  await pause();
  map.jumpTo({ zoom: parkingBelowZoom }, { originalEvent: { type: 'wheel' } });
  all()[1].click();
  all()[0].click();
  await wait(280);
  verify(selectionState.objectId === points[0].id && Boolean(building()), 'Старая анимация не закрывает новую карточку');
  verify(map.getSource('parking-points').data.features.length > 0
    && map.getLayer('parking-points').paint['line-opacity'] === .86, 'Новые парковки видны после старой анимации');
  verify(map.getSource('campus-search').data.features.length === 1, 'Новый круг не удалён старым таймером');

  // stop() старого пользовательского движения может синхронно прислать zoomend.
  map.flyTo({ zoom: parkingBelowZoom, duration: 100 }, { originalEvent: { type: 'wheel' } });
  all()[1].click();
  await pause();
  verify(selectionState.objectId === points[1].id && map.getSource('campus-search').data.features.length === 1,
    'Завершающие события stop() не сбрасывают новый выбор');

  // Прерывание перелёта пользователем не должно открывать отложенную карточку.
  all()[1].click();
  map.emit('zoom', { originalEvent: { type: 'wheel' } });
  map.zoom = parkingBelowZoom;
  map.emit('zoomend');
  await wait(280);
  verify(selectionState.objectId === null && !building(), 'Перехват перелёта ручным зумом отменяет ожидающую карточку');

  all()[0].click();
  await pause();
  map.zoom = parkingActiveZoom;
  map.parkingQueryFeatures = [sampleParking[0]];
  map.emit('mousemove', parkEvent);
  all()[1].click();
  await wait(470);
  verify(!currentParkingPopup(), 'Таймер наведения прежнего объекта отменён');
  all()[0].click();
  await pause();
  map.zoom = parkingActiveZoom;
  map.emit('click', parkEvent);
  overview.children[0].click();
  await pause();
  verify(selectionState.objectId === null && selectionState.parkingId === null, 'Обзор сбрасывает оба ID');
  verify(selectionState.route === null && routeFeatures().length === 0, 'Общий обзор очищает линию');
  expectMode('parking', 'Общий обзор сохраняет раздел парковок с приглашением выбрать объект');
  nodes['objects-mode'].click();
  nodes['parking-mode'].click();
  expectMode('objects', 'После отмены выбора нельзя снова войти в парковки');
  verify(!nodes['filter-notice'].hidden, 'Повторный вход после отмены выбора объясняет, что нужен объект');
  verify(!building() && !currentParkingPopup(), 'Обзор закрывает обе карточки');
  verify(map.getSource('campus-search').data.features.length === 0
    && map.getSource('parking-points').data.features.length === 0, 'Обзор очищает круг и парковки');
  all()[0].click();
  await pause();
  map.zoom = parkingActiveZoom;
  map.emit('click', parkEvent);
  kindButton('Кампус').click();
  expectMode('objects', 'Применение фильтров сохраняет вручную открытый раздел объектов');
  verify(!currentParkingPopup(), 'Изменение фильтров закрывает закреплённую парковку');
  verify(map.getSource('parking-points').data.features.length === 0, 'Фильтрация скрывает парковки прежнего кампуса');
  verify(map.getSource('campus-search').data.features.length === 0, 'Фильтрация скрывает круг');
  // Появление ждёт обработки GeoJSON, а не заканчивается до прихода геометрии.
  map.sourceDelay = 90;
  all()[0].click();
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
  all()[0].click();
  await wait(110);
  verify(selectionState.objectId === points[0].id && map.getLayer('parking-points').paint['line-opacity'] === .86,
    'Быстрая смена объекта не оставляет новые парковки прозрачными');
  verify((map.listeners.get('render')?.size ?? 0) === 0, 'После появления не остаётся слушателей анимации');
  all()[1].click();
  overview.children[0].click();
  await wait(110);
  verify(selectionState.objectId === null && map.getSource('campus-search').data.features.length === 0,
    'Отмена выбора во время появления не возвращает старый круг');
  verify((map.listeners.get('render')?.size ?? 0) === 0, 'Отмена выбора удаляет ожидающую анимацию');
  all()[0].click();
  map.jumpTo({ zoom: parkingBelowZoom }, { originalEvent: { type: 'wheel' } });
  await wait(280);
  verify(map.getSource('parking-points').data.features.length === 0, 'Исчезновение корректно прерывает незавершённое появление');
  all()[0].click();
  await wait(110);
  verify(map.getLayer('campus-search-fill').paint['fill-opacity'] === .07,
    'Повторное открытие после прерывания использует исходную прозрачность');
  map.sourceDelay = 10;
  // Дальний перелёт длится дольше обработки GeoJSON и самой анимации появления.
  map.cameraDelay = 400;
  map.jumpTo({ center: [37.9, 55.9], zoom: 10 });
  all()[0].click();
  await wait(290);
  verify(map.isMoving(), 'Камера ещё летит, хотя геометрия уже загружена');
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
  await pause();
  all()[0].click();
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
  await pause();
  verify(!map.isMoving() && map.getLayer('parking-points').paint['line-opacity'] === .86,
    'Повторный выбор на месте также завершает появление');
  map.cameraDelay = 8;
  // Фильтры парковок: одна выдача для геометрии, счётчика, карточек и hit-test.
  {
    nodes['objects-mode'].click();
    nodes['reset-filters'].click();
    all()[0].click();
    await pause();
    nodes['parking-mode'].click();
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
    verify(selectionState.parkingId === '101' && !nestedText(currentParkingPopup()).includes('Здесь несколько парковок'),
      'Даже устаревший результат MapLibre не возвращает исключённые парковки в список');
    const selectedPopup = currentParkingPopup(), selectedRoute = selectionState.route;
    const fitsWithSelection = map.fitCalls.length;
    await setDistance(100);
    verify(currentParkingPopup() === selectedPopup && selectionState.route === selectedRoute,
      'Подходящая выбранная парковка сохраняет карточку и линию');
    verify(map.fitCalls.length === fitsWithSelection, 'Сохранённый выбор не вызывает повторный перелёт');
    nodes['objects-mode'].click();
    nodes['parking-mode'].click();
    verify(selectionState.parkingFilters.disabledOnly && selectionState.parkingFilters.maxDistanceMeters === 100,
      'Ручное переключение разделов сохраняет условия парковок');

    await resetParkingFilters();
    verify(currentParkingPopup() === selectedPopup && shownIds().length === firstObjectParking.length,
      'Сброс условий возвращает парковки, сохраняя подходящий выбор');
    map.parkingQueryFeatures = [sampleParking[1]];
    map.emit('click', parkEvent);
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
    verify(!currentParkingPopup(), 'Исключённую парковку нельзя выбрать через старую геометрию');

    await resetParkingFilters();
    map.zoom = parkingActiveZoom;
    map.emit('click', parkEvent);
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
    const oldChoice = currentParkingPopup();
    const oldOption = oldChoice.children[0].children[1].children.at(-1).children[1];
    await setDisabledOnly(true);
    verify(!currentParkingPopup(), 'Старый множественный список закрывается при смене условий');
    oldOption.click();
    verify(!currentParkingPopup(), 'Устаревшая кнопка списка не открывает исключённую парковку');
    map.emit('click', parkEvent);
    verify(selectionState.parkingId === '101', 'Следующее нажатие выбирает единственный подходящий вариант');

    await setDistance(100);
    nodes['objects-mode'].click();
    all().find((_, i) => points[i].id === nearbyOther.id).click();
    await pause();
    verify(!selectionState.parkingFilters.disabledOnly && selectionState.parkingFilters.maxDistanceMeters === null
      && !nodes['parking-disabled-only'].checked, 'Другой объект начинает с чистых фильтров');
    expectMode('objects', 'Выбор другого объекта не переключает режим фильтров автоматически');
    nodes['parking-mode'].click();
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
    await setDistance(500, false);
    await setDisabledOnly(true, false);
    await wait(180);
    verify(JSON.stringify(shownIds()) === '["101"]' && map.getLayer('parking-points').paint['line-opacity'] === .86,
      'После прибытия появляется уже отфильтрованная выдача');
    map.cameraDelay = 8;
    nodes['parking-distance'].focus();
    map.jumpTo({ zoom: parkingBelowZoom }, { originalEvent: { type: 'wheel' } });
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
      all()[0].click();
      await wait(700);
      verify(selectionState.objectId === points[0].id && shownIds().length === 14 && fadeLines().length === 0,
        'Старая анимация фильтра не очищает парковки нового выбора');
      await setDistance(500, false);
      overview.children[0].click();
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
    verify(nodes['parking-results'].hidden && rows().length === 0, 'Без объекта список скрыт и очищен');
    all()[0].click();
    await pause();
    nodes['parking-mode'].click();
    verify(!nodes['parking-results'].hidden && resultIds() === '101,300,301,302,303',
      'Пять ближайших выбраны из всей выдачи; равные расстояния упорядочены по ID');
    verify(nodes['parking-results-count'].textContent === '5 из 14'
      && map.getSource('parking-points').data.features.length === 14, 'Лимит списка не сокращает парковки на карте');
    verify(nestedText(rows()[0]).includes('Улица Первая, 1') && nestedText(rows()[0]).includes('0 м по прямой'),
      'Строка показывает адрес и используемый вид расстояния');
    const priceMarkup = fs.readFileSync(path.join(root, 'index.html'), 'utf8').match(/<button[^>]*id="parking-sort-price"[^>]*>/)?.[0];
    verify(Boolean(priceMarkup?.includes(' disabled')), 'Кнопка цены отключена в настоящей HTML-разметке');
    const beforePrice = { ids: resultIds(), moves: map.fitCalls.length, requests: requests.length, objectId: selectionState.objectId };
    nodes['parking-sort-price'].click();
    nodes['parking-sort-distance'].click();
    verify(resultIds() === beforePrice.ids && map.fitCalls.length === beforePrice.moves && requests.length === beforePrice.requests
      && selectionState.objectId === beforePrice.objectId && selectionState.parkingId === null,
      'Неактивная цена и уже выбранное расстояние не меняют выдачу, камеру или выбор');

    const chosenRow = rows()[1];
    chosenRow.focus();
    chosenRow.click();
    verify(selectionState.parkingId === '300' && selectionState.route?.parkingId === '300'
      && routeFeatures().length === 1 && currentParkingPopup()?.classList.contains('parking-popup--docked'),
      'Строка выбирает парковку, закрепляет карточку и строит линию');
    verify(selectedRows()[0] === chosenRow && document.activeElement === chosenRow
      && map.fitCalls.length === beforePrice.moves + 1, 'Выбранная строка отмечена, сохраняет фокус и запускает общий кадр');
    chosenRow.click();
    verify(map.fitCalls.length === beforePrice.moves + 1 && routeFeatures().length === 1,
      'Повторное нажатие не дублирует линию и движение камеры');
    currentParkingPopup().children[0].children[0].click();
    verify(selectedRows().length === 0 && selectionState.parkingId === null, 'Закрытие карточки снимает отметку в списке');
    map.zoom = parkingActiveZoom;
    map.parkingQueryFeatures = [sampleParking[0]];
    map.emit('click', parkEvent);
    verify(selectedRows()[0]?.dataset.parkingId === '101', 'Выбор на карте отмечает соответствующую строку списка');
    map.parkingQueryFeatures = [sampleParking[1]];
    map.emit('click', parkEvent);
    verify(selectionState.parkingId === '102' && selectedRows().length === 0 && resultIds() === beforePrice.ids,
      'Парковка вне первой пятёрки остаётся выбранной на карте и не подменяет лучшие результаты');
    nodes['objects-mode'].click();
    nodes['parking-mode'].click();
    verify(selectionState.parkingId === '102' && resultIds() === beforePrice.ids,
      'Переключение разделов сохраняет список и выбранную парковку');

    const staleSharedRow = rows()[0];
    all()[points.indexOf(nearbyOther)].click();
    await pause();
    verify(resultIds() === '101' && nodes['parking-results-count'].textContent === '1 из 1'
      && nestedText(rows()[0]).includes('63 м по прямой') && selectedRows().length === 0,
      'Другой объект получает собственный список и пересчитанное расстояние общей парковки');
    staleSharedRow.click();
    verify(selectionState.parkingId === null, 'Старая строка другого объекта не выбирает даже общую парковку');

    all()[points.indexOf(rankingPoint)].click();
    await pause();
    verify(resultIds() === '702,704,706,703,705', 'Результаты отсортированы по расстоянию, а не порядку API или ID');
    verify(rows().map(button => button.querySelector('.parking-result__distance').textContent).join(',')
      === '100 м по прямой,200 м по прямой,300 м по прямой,400 м по прямой,500 м по прямой',
      'В строках показаны расстояния до выбранного объекта по возрастанию');
    nodes['parking-disabled-only'].checked = true;
    nodes['parking-disabled-only'].fire('change');
    verify(resultIds() === '701,707' && nodes['parking-results-count'].textContent === '2 из 2',
      'Фильтр применяется ко всем парковкам до ограничения: появляются варианты за пределами старой пятёрки');
    await settleFilters();
    rows()[0].click();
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
    verify(selectionState.parkingId === null, 'Старая исключённая строка не возвращает парковку');
    await settleFilters();
    nodes['parking-disabled-only'].checked = false;
    nodes['parking-disabled-only'].fire('change');
    verify(resultIds() === '702' && !nodes['parking-results'].hidden, 'Ползунок оставляет в списке только ближайшую подходящую парковку');
    await settleFilters();
    nodes['reset-parking-filters'].click();
    verify(resultIds() === '702,704,706,703,705', 'Сброс фильтров восстанавливает отсортированную пятёрку');
    await settleFilters();
    nodes['parking-sort-distance'].focus();
    all()[1].click();
    verify(nodes['parking-results'].hidden && rows().length === 0 && document.activeElement === nodes['parking-mode'],
      'Объект без парковок очищает список и не оставляет фокус в скрытой сортировке');
    all()[0].click();
    await pause();
    rows()[0].focus();
    overview.children[0].click();
    verify(nodes['parking-results'].hidden && rows().length === 0 && document.activeElement === nodes['parking-mode'],
      'Сброс объекта очищает список и возвращает фокус из скрытой строки');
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
