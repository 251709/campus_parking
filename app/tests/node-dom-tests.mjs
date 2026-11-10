// Проверка фильтров и взаимодействий с управляемым DOM и камерой без интернета.
import assert from 'node:assert/strict';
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
    this.style = { display: '', setProperty() {} };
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
  click() {
    const event = { type: 'click', target: this, originalEvent: null, detail: 1, preventDefault() {}, stopPropagation() {} };
    for (const listener of this.listeners.get('click') || []) listener(event);
  }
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

const ids = ['map', 'filter-panel', 'filter-toggle', 'filter-panel-content', 'filter-groups', 'single-filter-groups', 'reset-filters', 'filter-result-count', 'filter-notice', 'selection-card', 'selection-kind', 'selection-title', 'selection-address', 'selection-details'];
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
document.body.append(singleWrapper);
globalThis.document = document;
const mobile = process.argv.includes('--mobile');
globalThis.window = { matchMedia: () => ({ matches: mobile }) };

// API парковок эмулируется локально: проверяем отображение раздельных тарифов и жесты.
const sampleParking = [
  {
    type: 'Feature',
    geometry: { type: 'MultiLineString', coordinates: [[[37.60, 55.75], [37.62, 55.75]]] },
    properties: {
      id: 101, zone: '1111', address: 'Улица Первая, 1', capacity: 24, disabledCapacity: 2,
      center: [37.61, 55.75], tariffs: [
        { type: 'фиксированный тариф', period: 'будни', timeRange: '21:00-23:59', vehicleType: 'Легковой автомобиль', hourPrice: 0 },
        { type: 'фиксированный тариф', period: 'будни', timeRange: '08:00-21:00', vehicleType: 'Легковой автомобиль', hourPrice: 80 },
        { type: 'фиксированный тариф', period: 'будни', timeRange: '00:00-08:00', vehicleType: 'Легковой автомобиль', hourPrice: 0 },
        { type: 'фиксированный тариф', period: 'выходные дни', timeRange: 'круглосуточно', vehicleType: 'Мотоцикл', hourPrice: 60 },
        { type: 'фиксированный тариф', period: 'будни', timeRange: '08:00-21:00', vehicleType: 'Грузовой автомобиль', hourPrice: 200 },
        { type: 'дифференцированный тариф', period: 'праздничные дни', timeRange: 'круглосуточно', vehicleType: 'Легковой автомобиль', firstMinutesNumber: 30, firstMinutesPrice: 100, restOfTheDayPrice: 150 }
      ]
    }
  },
  {
    type: 'Feature',
    geometry: { type: 'MultiLineString', coordinates: [[[37.60, 55.765], [37.62, 55.765]]] },
    properties: { id: 102, zone: '2222', address: 'Улица Вторая, 2', capacity: 12, disabledCapacity: 0, center: [37.61, 55.765], tariffs: [] }
  }
];
globalThis.fetch = async url => {
  assert.equal(url, '/api/v1/parking-zones/geojson');
  return { ok: true, json: async () => ({ type: 'FeatureCollection', features: sampleParking }) };
};


const contents = fs.readFileSync(path.join(root, 'map.js'), 'utf8')
  .replace('https://unpkg.com/maplibre-gl@6.15.0/dist/maplibre-gl.mjs', './fake-maplibre.mjs')
  .replace("from './points.js'", "from '../points.js'")
  .replace("from './parking_data/parking-points.js'", "from '../parking_data/parking-points.js'")
  .replace("from './filters.js'", "from '../filters.js'");
const target = path.join(dir, 'map-under-test.mjs');
fs.writeFileSync(target, contents);

const { points } = await import('../points.js');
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
  await import(pathToFileURL(target));
  await pause();
  const map = window.__fakeMap;
  const all = () => [...nodes.map.children].filter(child => child.classList.contains('marker'));
  const visible = () => all().filter(child => child.style.display !== 'none');
  const filterItem = (text) => {
    const found = [...nodes['filter-groups'].children].flatMap(section => section.children).flatMap(child => child.children || []).find(button => button.dataset?.filterValue === text);
    verify(Boolean(found), `Кнопка ${text} существует`);
    found.click();
    return found;
  };
  const kindButton = kind => [...nodes['single-filter-groups'].children, ...nodes['filter-groups'].children]
    .flatMap(section => [section, ...section.children, ...section.children.flatMap(c => c.children)])
    .find(button => button.dataset?.filterAll === kind);

  verify(map.fitCalls[0].points.length >= points.length, 'При открытии карта показывает общий обзор объектов');
  verify(nodes['filter-panel'].classList.contains('filter-panel--collapsed') === mobile, 'Начальное состояние панели соответствует размеру экрана');
  verify(map.fitCalls[0].options.duration === 0, 'Стартовый обзор без анимации');
  verify(visible().length === points.length, 'Все маркеры изначально видимы');
  verify(nodes['single-filter-groups'].children.length === 3, 'Одиночные фильтры в отдельном блоке');
  verify(nodes['filter-groups'].children.length === 3, 'Остальные разделы с уточнениями');
  const first = filterItem('Международных экономических отношений');
  await pause();
  verify(visible().length === 1, 'Факультет открывает кампус');
  verify(first.getAttribute('aria-pressed') === 'true', 'Факультет активен');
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
  verify(!all().some(marker => marker.classList.contains('marker--selected')), 'Крестик снимает выбор');
  const beforeResize = map.fitCalls.length;
  map.emit('resize');
  verify(map.fitCalls.length === beforeResize, 'После ручного выбора resize не сбрасывает обзор');
  overview.children[0].click();
  await pause();
  map.emit('resize');
  verify(map.fitCalls.at(-1).points.length >= points.length, 'Resize после сброса сохраняет общий вид карты');
  // Проверки парковок: вся линия вместо овалов, hover, закрепление, соседние линии, касание.
  verify(!map.layers.some(layer => layer.id.includes('oval')), 'Центральные овалы удалены');
  verify(map.getLayer('parking-points').paint['line-width'].includes(8), 'Вся линия парковки стала шире');
  verify(map.getSource('parking-points').data.features.length === 2, 'Парковки загружены из API');
  map.zoom = 15.5;
  const parkPoint = map.project([37.61, 55.75]);
  const parkEvent = { point: parkPoint, lngLat: { lng: 37.61, lat: 55.75 }, originalEvent: { pointerType: 'mouse' } };
  map.parkingQueryFeatures = [sampleParking[0]];
  map.emit('mousemove', parkEvent);
  const currentParkingPopup = () => nodes.map.children.find(child => child.classList.contains('parking-popup'));
  const nestedText = element => [element.textContent, ...element.children.flatMap(nestedText)].join(' ');
  verify(Boolean(currentParkingPopup()), 'Наведение открывает карточку парковки');
  const cardText = nestedText(currentParkingPopup());
  verify(cardText.includes('Будни') && cardText.includes('08:00–21:00'), 'Карточка указывает период и часы');
  verify(cardText.includes('80 ₽/ч') && cardText.includes('0 ₽/ч'), 'Нулевая и платная цена различаются по времени');
  verify(cardText.includes('Первые 30 мин') && cardText.includes('Остаток дня'), 'Дифференцированный тариф читаем');
  const classNode = (element, name) => {
    if (element.classList.contains(name)) return element;
    for (const child of element.children) {
      const found = classNode(child, name);
      if (found) return found;
    }
    return null;
  };
  const card = classNode(currentParkingPopup(), 'parking-card');
  const toggleVehicle = classNode(card, 'parking-card__vehicle-toggle');
  const vehicleMenu = classNode(card, 'parking-card__vehicle-menu');
  const rateContent = classNode(card, 'parking-card__rate-content');
  verify(Boolean(toggleVehicle) && toggleVehicle.getAttribute('aria-label').includes('Легковой автомобиль'), 'Иконка транспорта в углу по умолчанию показывает легковой автомобиль');
  verify(vehicleMenu.hidden && vehicleMenu.children.length === 3, 'Выпадающий выбор содержит три вида транспорта и изначально закрыт');
  const weekday = classNode(rateContent, 'parking-card__tariffs');
  const times = weekday.children.map(row => classNode(row, 'parking-card__time').textContent);
  verify(JSON.stringify(times) === JSON.stringify(['00:00–08:00', '08:00–21:00', '21:00–23:59']),
    'В пределах одного дня тарифы показаны в порядке утро → день → вечер, несмотря на порядок ответа API');
  const sectionTitles = rateContent.children.map(section => classNode(section, 'parking-card__day-title').textContent);
  verify(JSON.stringify(sectionTitles) === JSON.stringify(['Будни', 'Праздничные дни']), 'Дни показаны в порядке будни, выходные, праздники при наличии тарифов');
  toggleVehicle.click();
  verify(!vehicleMenu.hidden && toggleVehicle.getAttribute('aria-expanded') === 'true', 'Кнопка транспорта раскрывает список');
  const motorcycle = vehicleMenu.children.find(button => button.dataset.vehicle === 'Мотоцикл');
  motorcycle.click();
  verify(vehicleMenu.hidden && toggleVehicle.getAttribute('aria-label').includes('Мотоцикл'), 'Выбор мотоцикла обновляет иконку и закрывает меню');
  verify(nestedText(rateContent).includes('60 ₽/ч') && !nestedText(rateContent).includes('80 ₽/ч'), 'Тарифы полностью переключаются на мотоцикл');
  verify(nestedText(rateContent).includes('00:00–24:00'), 'Круглосуточный тариф содержит явное время');
  toggleVehicle.click();
  vehicleMenu.children.find(button => button.dataset.vehicle === 'Грузовой автомобиль').click();
  verify(nestedText(rateContent).includes('200 ₽/ч') && !nestedText(rateContent).includes('60 ₽/ч'), 'Переключение на грузовой автомобиль показывает его тариф');
  toggleVehicle.click();
  vehicleMenu.children.find(button => button.dataset.vehicle === 'Легковой автомобиль').click();
  verify(nestedText(rateContent).includes('Первые 30 мин') && nestedText(rateContent).includes('Остаток дня'), 'Сложный тариф доступен при возврате к легковому автомобилю');
  map.parkingQueryFeatures = [];
  map.emit('mousemove', parkEvent);
  await new Promise(resolve => setTimeout(resolve, 230));
  verify(!currentParkingPopup(), 'Уход курсора с парковки закрывает временную карточку');
  map.parkingQueryFeatures = [sampleParking[0]];
  map.emit('click', parkEvent);
  verify(Boolean(currentParkingPopup()), 'Клик открывает закреплённую карточку');
  map.parkingQueryFeatures = [];
  map.emit('mousemove', parkEvent);
  await new Promise(resolve => setTimeout(resolve, 230));
  verify(Boolean(currentParkingPopup()), 'Закреплённая карточка не исчезает после отвода курсора');
  map.parkingQueryFeatures = [sampleParking[0], sampleParking[1]];
  map.emit('click', { ...parkEvent, originalEvent: { pointerType: 'touch' } });
  verify(nestedText(currentParkingPopup()).includes('Здесь несколько парковок'), 'При наложении линий открывается выбор');
  const options = currentParkingPopup().children[0].children[1].children.at(-1).children;
  verify(options.length === 2, 'Обе близкие парковки доступны для выбора');
  options[1].click();
  verify(nestedText(currentParkingPopup()).includes('Парковочная зона №2222'), 'Нажатие на второй вариант открывает его карточку');
  const parkingClose = currentParkingPopup().children[0].children[0];
  parkingClose.click();
  verify(!currentParkingPopup(), 'Крестик закрывает парковочную карточку');
  console.log(`OK: ${checks} проверок`);
} finally {
  fs.rmSync(target, { force: true });
}
