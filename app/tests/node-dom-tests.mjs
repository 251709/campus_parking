// Проверка фильтров и взаимодействий с управляемым DOM и камерой без интернета.
import { createReport } from './test-report.mjs';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const testDir = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = (() => {
  let current = testDir;
  while (!fs.existsSync(path.join(current, 'app', 'map.js')) && current !== path.dirname(current)) {
    current = path.dirname(current);
  }
  if (!fs.existsSync(path.join(current, 'app', 'map.js'))) {
    throw new Error('Не удалось найти app/map.js относительно папки tests.');
  }
  return current;
})();
const appDir = path.join(projectRoot, 'app');
// ES-модули загружаются в памяти без записи файлов в проект.
const moduleURL = source => `data:text/javascript;base64,${Buffer.from(source).toString('base64')}`;
const empty = process.argv.includes('--empty');
const browserMode = process.argv.includes('--browser');
const mobileMode = process.argv.includes('--mobile');
const { assert, verify, setGroup, finish } = createReport(
  `${browserMode ? 'браузер' : 'Node DOM'} / ${mobileMode ? 'мобильный' : 'настольный'}${empty ? ' / пустые данные' : ''}`);
setGroup('Загрузка тестового окружения');
const pointsURL = moduleURL(empty ? 'export const points = [];' : fs.readFileSync(path.join(appDir, 'points.js'), 'utf8'));
const filtersURL = moduleURL(fs.readFileSync(path.join(appDir, 'filters.js'), 'utf8'));

// Дополнительный режим: node app/tests/node-dom-tests.mjs --browser [--mobile].
// Нужен Playwright и Chromium: npm install --no-save playwright; npx playwright install chromium.
// PLAYWRIGHT_MODULE - необязательный путь к модулю; TEST_BROWSER_CHANNEL - например msedge.
async function runBrowserTests() {
  const { chromium } = await import(process.env.PLAYWRIGHT_MODULE
    ? pathToFileURL(process.env.PLAYWRIGHT_MODULE).href : 'playwright');
  const mobile = process.argv.includes('--mobile');
  const assets = new Map([
    ['/', ['text/html', fs.readFileSync(path.join(appDir, 'index.html'), 'utf8')
      .replace(/<link[^>]+https:\/\/unpkg\.com[^>]*>/g, '')]],
    ['/styles.css', ['text/css', fs.readFileSync(path.join(appDir, 'styles.css'), 'utf8')]],
    ['/map.js', ['text/javascript', fs.readFileSync(path.join(appDir, 'map.js'), 'utf8')
      .replace(/https:\/\/unpkg\.com\/maplibre-gl@[^'"\s]+\/dist\/maplibre-gl\.mjs/g, './fake-maplibre.mjs')]],
    ['/fake-maplibre.mjs', ['text/javascript', fs.readFileSync(path.join(testDir, 'fake-maplibre.mjs'), 'utf8')]],
    ['/points.js', ['text/javascript', fs.readFileSync(path.join(appDir, 'points.js'), 'utf8')]],
    ['/filters.js', ['text/javascript', fs.readFileSync(path.join(appDir, 'filters.js'), 'utf8')]]
  ]);
  let browser;
  try {
    browser = await chromium.launch({ headless: true,
      ...(process.env.TEST_BROWSER_CHANNEL ? { channel: process.env.TEST_BROWSER_CHANNEL } : {}) });
    const page = await browser.newPage({ viewport: mobile ? { width: 390, height: 844 } : { width: 1280, height: 900 } });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const origin = 'http://campus.test';
    // Все ответы отдаём из памяти: сеть и локальный HTTP-сервер не нужны.
    await page.route('**/*', route => {
      const url = new URL(route.request().url());
      const asset = url.origin === origin ? assets.get(url.pathname) : null;
      return asset ? route.fulfill({ status: 200, contentType: asset[0], body: asset[1] }) : route.abort();
    });
    await page.goto(origin);
    await page.waitForFunction(() => window.__fakeMap?.markers.length > 0);
    await page.evaluate(() => window.__fakeMap.emit('load'));
    const tabTo = async selector => {
      for (let step = 0; step < 150; step++) {
        await page.keyboard.press('Tab');
        if (await page.evaluate(selector => document.activeElement?.matches(selector), selector)) {
          verify(true, `Элемент доступен через Tab: ${selector}`);
          return;
        }
      }
      assert.fail(`Элемент недоступен через Tab: ${selector}`);
    };
    setGroup('Тест кнопок');
    await tabTo('#filter-toggle');
    await page.keyboard.press('Enter');
    verify(await page.locator('#filter-toggle').getAttribute('aria-expanded') === String(mobile), 'Enter переключает панель');
    if (!mobile) await page.keyboard.press('Enter');
    await tabTo('[data-filter-value="Международных экономических отношений"]');
    await page.keyboard.press('Enter');
    await page.evaluate(() => window.__fakeMap.finishMovement());
    verify(await page.locator('[data-filter-value="Международных экономических отношений"]').getAttribute('aria-pressed') === 'true', 'Enter включает фильтр');
    verify(await page.locator('.marker:visible').count() === 1, 'Фильтр с клавиатуры оставляет один маркер');
    setGroup('Тест клавиатуры и фокуса');
    await tabTo('.marker');
    await page.keyboard.press('Enter');
    await page.evaluate(() => window.__fakeMap.finishMovement());
    verify(await page.locator('.building-popup').count() === 1, 'Enter на маркере открывает одну карточку');
    verify(await page.evaluate(() => !!document.activeElement.closest('.building-popup')), 'Фокус вошёл в карточку');
    const camera = await page.evaluate(() => [window.__fakeMap.getCenter(), window.__fakeMap.getZoom()]);
    await page.keyboard.press('Escape');
    verify(await page.locator('.building-popup').count() === 0, 'Escape закрывает карточку');
    verify(await page.evaluate(() => document.activeElement.matches('.marker')), 'Escape возвращает фокус маркеру');
    assert.deepEqual(await page.evaluate(() => [window.__fakeMap.getCenter(), window.__fakeMap.getZoom()]), camera); 
    await page.keyboard.press('Enter');
    await page.evaluate(() => window.__fakeMap.finishMovement());
    verify(await page.locator('.building-popup').count() === 1, 'Повторный Enter вновь открывает карточку');
    await page.keyboard.press('Enter');
    verify(await page.locator('.building-popup').count() === 0, 'Enter на крестике закрывает карточку');
    setGroup('Тест кнопок');
    await tabTo('#reset-filters');
    await page.keyboard.press('Enter');
    await page.evaluate(() => window.__fakeMap.finishMovement());
    verify(await page.locator('#reset-filters').isDisabled(), 'Сброс с клавиатуры отключает кнопку');
    const total = await page.evaluate(() => window.__fakeMap.markers.length);
    verify(await page.locator('.marker:visible').count() === total, 'Сброс с клавиатуры возвращает маркеры');
    await page.keyboard.press('Tab');
    verify(!await page.evaluate(() => document.activeElement.matches('#reset-filters')), 'Tab уходит с отключённого сброса');
    setGroup('Тест ошибок JavaScript');
    assert.deepEqual(errors, [], 'В браузере нет необработанных ошибок'); 
  } finally {
    await browser?.close();
  }
  finish();
}
if (process.argv.includes('--browser')) {
  await runBrowserTests();
  process.exit(0);
}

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
  get isConnected() { return this === document.body || Boolean(this.parentElement?.isConnected); }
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
  dispatchEvent(event) {
    event.target ??= this;
    event.preventDefault ??= () => { event.defaultPrevented = true; };
    event.stopPropagation ??= () => {};
    for (const listener of this.listeners.get(event.type) || []) listener(event);
    return !event.defaultPrevented;
  }
  click(detail = 1) {
    if (!this.disabled) this.dispatchEvent({ type: 'click', detail });
  }
  closest(selector) {
    const selectors = selector.split(',').map(value => value.trim());
    for (let current = this; current; current = current.parentElement) {
      if (selectors.some(value => value === current.tagName.toLowerCase()
        || (value === '[contenteditable="true"]' && current.getAttribute('contenteditable') === 'true'))) return current;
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
nodes['filter-toggle'].setAttribute('aria-expanded', 'true');
nodes['selection-card'].hidden = true;
nodes['filter-notice'].hidden = true;
document.body.append(...ids.filter(id => id !== 'single-filter-groups').map(id => nodes[id]));
const singleWrapper = new MockElement('section');
singleWrapper.append(nodes['single-filter-groups']);
document.body.append(singleWrapper);
globalThis.document = document;
const mobile = process.argv.includes('--mobile');
globalThis.window = { matchMedia: () => ({ matches: mobile }) };

const contents = fs.readFileSync(path.join(appDir, 'map.js'), 'utf8')
  .replace(/https:\/\/unpkg\.com\/maplibre-gl@[^'"\s]+\/dist\/maplibre-gl\.mjs/g,
    pathToFileURL(path.join(testDir, 'fake-maplibre.mjs')).href)
  .replace("from './points.js'", `from '${pointsURL}'`)
  .replace("from './filters.js'", `from '${filtersURL}'`);

const { points } = await import(pointsURL);
const { createFilterGroups, cloneFilters, toggleFilterGroup, toggleFilterItem, matchesFilters } = await import(filtersURL);
// Управляемое завершение анимации без ожиданий по таймеру.
const pause = async () => { window.__fakeMap?.finishMovement(); };

// Пустые данные запускаются в отдельном процессе с независимым состоянием модулей.
if (empty) {
  setGroup('Тест пустых данных');
  await import(moduleURL(contents));
  const map = window.__fakeMap;
  map.emit('load');
  map.emit('resize');
  const overview = nodes.map.children.find(el => el.classList.contains('overview-control'));
  overview.children[0].click();
  map.emit('resize');
  verify(map.markers.length === 0, 'Нет маркеров для пустых данных');
  verify(map.fitCalls.length === 0 && map.flyCalls.length === 0, 'Пустые границы не передаются карте');
  verify(nodes['filter-result-count'].textContent === 'Показано объектов: 0 из 0', 'Корректный нулевой статус');
  verify(nodes['reset-filters'].disabled, 'Сброс без данных отключён');
  verify(nodes['selection-card'].hidden && map.popups.length === 0, 'Пустая карточка не открывается');
  verify(nodes['filter-groups'].children.length === 0 && nodes['single-filter-groups'].children.length === 0, 'Нет фильтров несуществующих объектов');
  verify(nodes['single-filter-groups'].parentElement.hidden, 'Пустой блок одиночных фильтров скрыт');
  verify(!map.isMoving() && Number.isFinite(map.getZoom()), 'Камера остаётся в корректном состоянии');
  finish();
  process.exit(0);
}

// Независимая проверка ИЛИ и отсутствия пустой выдачи на допустимых действиях.
setGroup('Тест логики фильтров');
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

const faculty = 'Информационных технологий и анализа больших данных';
const facultyPoints = points.filter(p => p.faculties?.includes(faculty));
verify(facultyPoints.length === 2, 'Один факультет размещён в двух кампусах');
const byFaculty = toggleFilterItem(new Map(), 'Кампус', faculty);
assert.deepEqual(points.filter(p => matchesFilters(p, byFaculty, groups)), facultyPoints); 
const snapshot = cloneFilters(byFaculty);
const wholeKind = toggleFilterGroup(byFaculty, 'Кампус');
verify(wholeKind.get('Кампус') === null, 'Все кампусы заменяют уточнение');
assert.deepEqual(byFaculty, snapshot); 
const narrowed = toggleFilterItem(wholeKind, 'Кампус', faculty);
assert.deepEqual(narrowed, byFaculty); 
verify(wholeKind.get('Кампус') === null, 'Выбор пункта не мутирует исходную ветку');
verify(toggleFilterItem(narrowed, 'Кампус', faculty).size === 0, 'Последний снятый пункт выключает ветку');
verify(toggleFilterGroup(wholeKind, 'Кампус').size === 0, 'Повторный выбор всей группы выключает её');
const union = toggleFilterGroup(byFaculty, 'Общежитие');
assert.deepEqual(points.filter(p => matchesFilters(p, union, groups)),
  points.filter(p => p.faculties?.includes(faculty) || p.kind === 'Общежитие')); 
const cloned = cloneFilters(byFaculty);
cloned.get('Кампус').clear();
verify(byFaculty.get('Кампус').has(faculty), 'cloneFilters копирует вложенный Set');

setGroup('Тест граничных и ошибочных значений фильтров');
assert.deepEqual(createFilterGroups([]), [], 'Для пустого массива группы отсутствуют');
const fixtures = [
  { kind: 'Кампус', faculties: ['А', 'А', 'Б'], address: 'Первый' },
  { kind: 'Кампус', faculties: ['Б', 'В'], address: 'Второй' }
];
const fixtureSnapshot = structuredClone(fixtures);
const fixtureGroups = createFilterGroups(fixtures);
assert.deepEqual(fixtureGroups[0].items.map(item => item.value), ['А', 'Б', 'В'], 'Повторяющиеся факультеты не дублируются');
assert.deepEqual(fixtures, fixtureSnapshot, 'Создание групп не изменяет исходные данные');
assert.deepEqual(createFilterGroups([fixtures[0]])[0].items, [], 'Единственный объект не создаёт вложенный список');
const missingValue = new Map([['Кампус', new Set(['Не существует'])]]);
verify(!matchesFilters(fixtures[0], missingValue, fixtureGroups), 'Несуществующее значение не подходит объекту');
verify(!matchesFilters({ kind: 'Кампус' }, byFaculty, groups), 'Отсутствующее поле факультетов не приводит к совпадению');
verify(!matchesFilters(fixtures[0], new Map([['Общежитие', null]]), fixtureGroups), 'Чужой тип не совпадает');
verify(!matchesFilters(fixtures[0], byFaculty, []), 'Уточнение без описания группы не совпадает');
verify(!matchesFilters(fixtures[0], new Map([['Кампус', new Set()]]), fixtureGroups), 'Пустой набор уточнений не совпадает');
const several = new Map([['Кампус', new Set(['А', 'В'])]]);
assert.deepEqual(fixtures.filter(point => matchesFilters(point, several, fixtureGroups)), fixtures, 'ИЛИ внутри группы возвращает оба подходящих объекта');
const extraKind = [{ kind: 'Библиотека', address: 'Адрес 1' }, { kind: 'Библиотека', address: 'Адрес 2' }];
const extraGroups = createFilterGroups(extraKind);
verify(extraGroups[0].field === 'address', 'Новый тип использует адрес как поле фильтра');
assert.deepEqual(extraGroups[0].items.map(item => item.value), ['Адрес 1', 'Адрес 2'], 'Новый тип сохраняет оба адреса');
verify(matchesFilters(extraKind[0], new Map([['Библиотека', new Set(['Адрес 1'])]]), extraGroups), 'Новый тип фильтруется по адресу');
assert.deepEqual(createFilterGroups([{ kind: 'Кампус' }, { kind: 'Кампус' }])[0].items, [], 'Отсутствующие факультеты не создают фиктивные пункты');
const emptyFilters = new Map();
const emptyClone = cloneFilters(emptyFilters);
verify(emptyClone !== emptyFilters && emptyClone.size === 0, 'Копия пустых фильтров независима');
assert.deepEqual(toggleFilterItem(new Map([['Кампус', new Set(['А', 'Б'])]]), 'Кампус', 'А').get('Кампус'), new Set(['Б']), 'Снятие одного из двух пунктов сохраняет другой');

try {
  await import(moduleURL(contents));
  window.__fakeMap.emit('load');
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

  setGroup('Тест начального состояния');
  verify(map.fitCalls[0].points.length === points.length, 'При открытии общий вид содержит все координаты');
  verify(nodes['filter-panel'].classList.contains('filter-panel--collapsed') === mobile, 'Начальное состояние панели соответствует размеру экрана');
  verify(map.fitCalls[0].options.duration === 0, 'Стартовый обзор без анимации');
  verify(visible().length === points.length, 'Все маркеры изначально видимы');
  verify(nodes['single-filter-groups'].children.length === 3, 'Одиночные фильтры в отдельном блоке');
  verify(nodes['filter-groups'].children.length === 3, 'Остальные разделы с уточнениями');
  setGroup('Тест кнопок');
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
  verify(map.fitCalls.at(-1).points.length === points.length, 'Кнопка обзора охватывает все объекты');
  verify(map.bearing === 0 && map.pitch === 0, 'Кнопка обзора сбрасывает углы');
  map.emit('resize');
  await pause();
  verify(map.fitCalls.at(-1).points.length === points.length, 'Resize после сброса камеры сохраняет обзор всех объектов при активных фильтрах');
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
  verify(nodes.map.children.filter(el => el.classList.contains('building-popup')).length === 1
    && nodes['selection-address'].textContent === points[1].address, 'После переключения осталась одна карточка последнего объекта');
  const popupClose = popup.children[0].children[0];
  popupClose.click();
  verify(!all().some(marker => marker.classList.contains('marker--selected')), 'Крестик снимает выбор');
  const beforeResize = map.fitCalls.length;
  map.emit('resize');
  verify(map.fitCalls.length === beforeResize, 'После ручного выбора resize не сбрасывает обзор');
  overview.children[0].click();
  await pause();
  map.emit('resize');
  verify(map.fitCalls.at(-1).points.length === points.length, 'Resize после новой кнопки сохраняет общий обзор');
  setGroup('Тест фильтра по нескольким кампусам');
  // Один факультет в нескольких зданиях: обзор группы вместо одиночной карточки.
  nodes['reset-filters'].click();
  filterItem(faculty);
  await pause();
  verify(visible().length === 2, 'Факультет ИТ показывает оба кампуса');
  assert.deepEqual(map.fitCalls.at(-1).points, facultyPoints.map(p => p.coords)); 
  const popups = () => nodes.map.children.filter(el => el.classList.contains('building-popup'));
  verify(popups().length === 0 && nodes['selection-card'].hidden, 'Для нескольких кампусов карточка не открывается');
  verify(nodes['filter-result-count'].textContent.includes('2'), 'Счётчик обновлён для двух кампусов');
  map.emit('resize');
  assert.deepEqual(map.fitCalls.at(-1).points, facultyPoints.map(p => p.coords)); 
  const testPoint = points.find(p => p.isTestData);
  verify(Boolean(testPoint), 'В данных присутствует тестовый кампус');
  all()[points.indexOf(testPoint)].click();
  await pause();
  verify(nodes['selection-address'].textContent === testPoint.address, 'Карточка показывает адрес тестового кампуса');
  verify(nodes['selection-details'].children.some(el => el.textContent === 'Тестовый объект'), 'Тестовый объект помечен в карточке');
  nodes['reset-filters'].click();
  await pause();

  setGroup('Тест маркеров');
  // Совпадающие координаты не должны полностью перекрывать маркеры.
  const positions = new Map();
  for (const marker of map.markers) {
    const key = marker.coords.join(',');
    const index = positions.get(key) ?? 0;
    assert.deepEqual(marker.offset, [index * 18, 0]); 
    positions.set(key, index + 1);
  }
  verify([...positions.values()].some(count => count > 1), 'Проверена пара маркеров с общими координатами');

  setGroup('Тест клавиатуры и фокуса');
  // Клавиатурный выбор, Escape и повторный выбор точки без движения.
  all()[0].click(0);
  verify(popups().length === 0 && map.isMoving(), 'Карточка ждёт окончания перелёта');
  await pause();
  verify(popups().length === 1, 'После перелёта открыта ровно одна карточка');
  verify(map.popups.at(-1).options.focusAfterOpen, 'Клавиатурный выбор запрашивает фокус карточки');
  verify(popups()[0].contains(document.activeElement), 'Фокус находится внутри карточки');
  const cameraBeforeEscape = [map.getCenter(), map.getZoom(), map.getBearing(), map.getPitch()];
  popups()[0].dispatchEvent({ type: 'keydown', key: 'Escape' });
  verify(popups().length === 0 && nodes['selection-card'].hidden, 'Escape закрывает карточку');
  verify(document.activeElement === all()[0], 'Escape возвращает фокус маркеру');
  assert.deepEqual([map.getCenter(), map.getZoom(), map.getBearing(), map.getPitch()], cameraBeforeEscape); 
  const jumps = map.jumpCalls.length;
  all()[0].click();
  verify(map.jumpCalls.length === jumps + 1 && popups().length === 1, 'Повторный выбор точки открывает карточку сразу');
  verify(!map.popups.at(-1).options.focusAfterOpen, 'Мышь не запрашивает перенос фокуса');
  map.emit('moveend');
  verify(popups().length === 1 && map.listeners.get('moveend').size === 0, 'Обработчик завершения одноразовый');

  setGroup('Тест камеры и прерывания движения');
  // Жесты пользователя отменяют отложенную карточку и автоподбор на resize.
  for (const event of [{ type: 'pointerdown' }, { type: 'wheel' }, { type: 'keydown', key: 'ArrowLeft' }]) {
    overview.children[0].click();
    await pause();
    all()[1].click();
    verify(map.isMoving(), 'Начат перелёт перед ручным прерыванием');
    nodes.map.dispatchEvent(event);
    await pause();
    map.emit('moveend');
    verify(popups().length === 0 && !map.isMoving(), `${event.type} отменяет отложенную карточку`);
    verify(map.listeners.get('moveend').size === 0, 'При отмене удаляется подписка');
    const fits = map.fitCalls.length;
    map.emit('resize');
    verify(map.fitCalls.length === fits, 'Resize не отменяет ручное управление');
  }
  overview.children[0].click();
  await pause();
  all()[0].click();
  nodes.map.dispatchEvent({ type: 'pointerdown', target: all()[0] });
  verify(map.isMoving(), 'Нажатие на кнопку маркера не отменяет его перелёт');
  await pause();
  verify(popups().length === 1, 'Карточка открывается после нажатия на маркер');

  // Фильтрация во время перелёта не открывает устаревший Popup.
  all()[1].click();
  filterItem(faculty);
  await pause();
  map.emit('moveend');
  verify(popups().length === 0 && visible().length === 2, 'Фильтр отменяет карточку старой точки');
  nodes['reset-filters'].click();
  await pause();

  // Мгновенный перелёт и отсутствие moveend также завершают выбор.
  map.instantMovement = true;
  all()[2].click();
  verify(popups().length === 1 && !map.isMoving(), 'Мгновенное движение открывает карточку');
  map.suppressMoveEnd = true;
  all()[3].click();
  verify(popups().length === 1 && nodes['selection-address'].textContent === points[3].address, 'Отсутствие moveend не оставляет ожидание карточки');
  verify(map.listeners.get('moveend').size === 0, 'После мгновенного движения нет подписки');
  map.instantMovement = false;
  map.suppressMoveEnd = false;

  setGroup('Тест кнопок');
  // Сброс во время активного перелёта отменяет ожидающую карточку.
  nodes['reset-filters'].click();
  overview.children[0].click();
  await pause();
  filterItem('Международных экономических отношений');
  verify(map.isMoving(), 'Перед сбросом выполняется перелёт к кампусу');
  nodes['reset-filters'].click();
  verify(nodes['reset-filters'].disabled, 'Сброс сразу отключает свою кнопку');
  verify(visible().length === points.length, 'Сброс в полёте возвращает все маркеры');
  await pause();
  map.emit('moveend');
  verify(popups().length === 0 && nodes['selection-card'].hidden, 'После сброса устаревшая карточка не открывается');
  verify(!all().some(el => el.classList.contains('marker--selected')), 'Сброс снимает выделение');
  verify(map.listeners.get('moveend').size === 0, 'Сброс удаляет подписку ожидающей карточки');
  verify(nodes['filter-result-count'].textContent === `Показано объектов: ${points.length} из ${points.length}`, 'После сброса счётчик полный');

  setGroup('Тест карточек объектов');
  // Последовательная смена типов проверяет полную замену содержимого карточки.
  const cardPoints = [points.find(p => p.isTestData), points.find(p => p.kind === 'Общежитие'),
    points.find(p => p.kind === 'Кампус' && !p.isTestData), points.find(p => p.kind === 'Колледж')];
  for (const point of cardPoints) {
    verify(Boolean(point), 'Объект для проверки карточки существует');
    all()[points.indexOf(point)].click();
    await pause();
    verify(popups().length === 1, 'При смене типа остаётся одна карточка');
    verify(nodes['selection-kind'].textContent === point.kind, 'Тип объекта соответствует выбору');
    verify(nodes['selection-title'].textContent === (point.faculties?.join('\n') || point.kind), 'Заголовок содержит только текущие факультеты или тип');
    verify(nodes['selection-address'].textContent === point.address, 'Адрес соответствует выбору');
    const expected = [];
    if (point.dormitoryType) expected.push(`Тип общежития: ${point.dormitoryType}`);
    if (point.isTestData) expected.push('Тестовый объект');
    expected.push(`Координаты: ${point.coords[1].toFixed(6)}, ${point.coords[0].toFixed(6)}`);
    assert.deepEqual(nodes['selection-details'].children.map(el => el.textContent), expected); 
  }

  setGroup('Тест уведомлений');
  // Уведомление об общем здании не переживает сброс или выбор маркера.
  for (const action of ['reset', 'marker']) {
    nodes['reset-filters'].click();
    filterItem('Международных экономических отношений');
    await pause();
    filterItem('Социальных наук и массовых коммуникаций');
    await pause();
    verify(!nodes['filter-notice'].hidden && nodes['filter-notice'].textContent.includes(points[0].address), 'Уведомление содержит общий адрес');
    if (action === 'reset') nodes['reset-filters'].click();
    else all()[0].click();
    await pause();
    verify(nodes['filter-notice'].hidden && nodes['filter-notice'].textContent === '', `${action} очищает уведомление`);
  }
  nodes['reset-filters'].click();
  await pause();

  setGroup('Тест кнопок');
  const expanded = nodes['filter-toggle'].getAttribute('aria-expanded') === 'true';
  nodes['filter-toggle'].click();
  verify(nodes['filter-panel-content'].hidden === expanded, 'Кнопка переключает содержимое панели');
  verify(nodes['filter-toggle'].getAttribute('aria-expanded') === String(!expanded), 'aria-expanded соответствует панели');
  nodes['filter-toggle'].click();
  setGroup('Тест адаптивных отступов');
  assert.deepEqual(map.fitCalls[0].options.padding, mobile
    ? { top: 76, right: 72, bottom: 80, left: 80 }
    : { top: 100, right: 80, bottom: 80, left: 340 }); 


} finally {
  window.__fakeMap?.stop();
  nodes['reset-filters'].click();
  window.__fakeMap?.stop();
}

finish();

const emptyRun = spawnSync(process.execPath, [fileURLToPath(import.meta.url), '--empty', ...(mobile ? ['--mobile'] : [])], { stdio: 'inherit' });
if (emptyRun.error) throw emptyRun.error;
if (emptyRun.status !== 0) {
  console.error('Сценарий пустых данных не завершён успешно.');
  process.exitCode = 1;
}
