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
  console.log(`OK: ${checks} проверок`);
} finally {
  fs.rmSync(target, { force: true });
}
