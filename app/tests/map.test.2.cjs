// Проверки сценариев через реальные обработчики кнопок из map.js.
// Запуск: node tests/map.test.2.cjs [путь-к-map.js]
// Для варианта с fitBounds() и адаптивным duration: от 280 до 900 мс.
// MapLibre и DOM заменены управляемыми моделями, чтобы воспроизводить гонки
// анимаций без сети, таймеров и загрузки картографических тайлов.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

// При явном пути к map.js ищем остальные файлы рядом с ним.
const project = process.argv[2]
  ? path.dirname(path.resolve(process.argv[2]))
  : path.resolve(__dirname, '..');
const scriptPath = process.argv[2] || path.join(project, 'map.js');
// Проверяем именно данные, приложенные к обновляемой версии проекта.
const pointsPath = process.argv[3] || path.join(project, 'points.js');
const points = vm.runInNewContext(fs.readFileSync(pointsPath, 'utf8')
  .replace('export const points =', ''));
const source = fs.readFileSync(scriptPath, 'utf8').replace(/^import .*;\s*/gm, '');
let assertionCount = 0;

// Достаточная для данного проекта модель DOM: атрибуты, классы и клики.
class Element {
  constructor() {
    this.hidden = false;
    this.textContent = '';
    this.children = [];
    this.attributes = {};
    this.handlers = new Map();
    this.style = { setProperty() {} };
    const classes = new Set();
    this.classList = {
      toggle(name, enabled) { enabled ? classes.add(name) : classes.delete(name); },
      remove(name) { classes.delete(name); },
      contains(name) { return classes.has(name); }
    };
  }
  setAttribute(name, value) { this.attributes[name] = value; }
  addEventListener(name, callback) { this.handlers.set(name, callback); }
  append(child) { this.children.push(child); }
  replaceChildren(...children) { this.children = children; }
  click() { this.handlers.get('click')?.(); }
}

function setup(mode = 'animated') {
  const dom = new Map();
  const markers = [];
  let camera;
  const document = {
    querySelector(selector) {
      if (!dom.has(selector)) dom.set(selector, new Element());
      return dom.get(selector);
    },
    createElement() { return new Element(); }
  };
  document.querySelector('#selection-card').hidden = true;
  class FakeMap {
    constructor(options) {
      camera = this;
      this.view = { center: [...options.center], zoom: options.zoom, bearing: 0, pitch: 0 };
      this.handlers = new Map();
      this.moving = false;
      this.mode = mode;
      this.destination = null;
      this.movements = [];
      this.boundsCalls = []; // Вызовы публичного fitBounds, независимо от движения камеры.
    }
    addControl() {}
    getCenter() { return { lng: this.view.center[0], lat: this.view.center[1] }; }
    getZoom() { return this.view.zoom; }
    getBearing() { return this.view.bearing; }
    getPitch() { return this.view.pitch; }
    getContainer() { return { clientWidth: 1024, clientHeight: 768 }; }
    // Проекция Меркатора позволяет проверить зависимость времени от расстояния на экране.
    project(coords) {
      const lng = Array.isArray(coords) ? coords[0] : coords.lng;
      const lat = Array.isArray(coords) ? coords[1] : coords.lat;
      const scale = 512 * 2 ** this.view.zoom;
      const sin = Math.sin(lat * Math.PI / 180);
      return { x: (lng + 180) / 360 * scale,
        y: (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * scale };
    }
    isMoving() { return this.moving; }
    on(type, callback) {
      if (!this.handlers.has(type)) this.handlers.set(type, new Set());
      this.handlers.get(type).add(callback);
      return { unsubscribe: () => this.off(type, callback) };
    }
    off(type, callback) {
      // MapLibre позволяет снять once-подписку по исходной функции, а не только по обёртке.
      for (const listener of this.handlers.get(type) || []) {
        if (listener === callback || listener.original === callback) this.handlers.get(type).delete(listener);
      }
    }
    once(type, callback) {
      const once = () => { this.off(type, once); callback(); };
      once.original = callback;
      this.on(type, once);
    }
    emit(type) { [...(this.handlers.get(type) || [])].forEach(callback => callback()); }
    // Остановка прежней анимации синхронно порождает moveend — важный
    // пограничный случай при подписке до запуска следующего flyTo.
    stop() {
      if (this.moving) {
        this.moving = false;
        this.destination = null;
        this.emit('moveend');
      }
    }
    flyTo(options) {
      this.stop();
      this.movements.push({ method: 'flyTo', ...options });
      const destination = { center: [...options.center], zoom: options.zoom ?? this.view.zoom,
        bearing: options.bearing ?? this.view.bearing, pitch: options.pitch ?? this.view.pitch };
      if (this.mode === 'no-event') {
        this.view = destination;
        return;
      }
      this.destination = destination;
      this.moving = true;
      if (this.mode === 'instant') this.complete();
    }
    // Мгновенный переход тоже порождает moveend синхронно, как MapLibre.
    jumpTo(options) {
      this.stop();
      this.movements.push({ method: 'jumpTo', ...options });
      this.view = { ...this.view, ...options, center: [...options.center] };
      this.emit('moveend');
    }
    fitBounds(bounds, options) {
      // Фиксируем переданные границы и настройки, не воспроизводя алгоритм самой MapLibre.
      this.boundsCalls.push({
        coords: bounds.coords.map(coords => [...coords]),
        options: JSON.parse(JSON.stringify(options))
      });
      // Модель успешного перехода нужна для проверок следующих пользовательских действий.
      const coords = bounds.coords;
      const center = [0, 1].map(axis => (Math.min(...coords.map(p => p[axis]))
        + Math.max(...coords.map(p => p[axis]))) / 2);
      this.flyTo({ center, zoom: options.maxZoom, bearing: 0, duration: options.duration });
      return this;
    }
    complete() {
      if (!this.moving) return;
      this.view = this.destination;
      this.destination = null;
      this.moving = false;
      this.emit('moveend');
    }
  }
  class Marker {
    constructor({ element }) {
      this.element = element;
      this.handlers = new Map();
      markers.push(this);
    }
    // Реальный Marker пересылает DOM-click в собственное событие click.
    on(type, callback) {
      this.handlers.set(type, callback);
      return { unsubscribe: () => this.handlers.delete(type) };
    }
    setOffset(offset) { this.offset = offset; return this; }
    setLngLat(coords) { this.coords = coords; return this; }
    addTo() {
      this.element.addEventListener('click', () => this.handlers.get('click')?.({ target: this }));
      return this;
    }
  }
  class Bounds {
    constructor() { this.coords = []; }
    extend(coords) { this.coords.push(coords); }
  }
  const context = vm.createContext({
    points, document, window: { matchMedia: () => ({ matches: false }) },
    maplibregl: { Map: FakeMap, Marker, LngLatBounds: Bounds, NavigationControl: class {} }
  });
  vm.runInContext(source, context);
  // Доступ к базовым операциям нужен для проверки их контрактов независимо от сценариев UI.
  const api = vm.runInContext('({ clearPointSelection, stopCameraMovement, selectPoint, moveCamera, captureMapView, fitMapToPoints, getPointAnimationDuration })', context);
  const button = (selector, text) => dom.get(selector).children.find(item => item.textContent === text);
  return {
    camera, markers, dom, api,
    type: kind => button('#building-type-list', kind).click(),
    faculty: faculty => button('#faculty-list', faculty).click(),
    marker: point => markers.find(item => item.element.title.endsWith(': ' + point.address)
      && item.element.textContent === ({ Кампус: '🎓', Колледж: '📚', Общежитие: '🏠', Лицей: '📖',
        Спортцентр: '🏃', 'Военный учебный центр': '🪖' }[point.kind])).element,
    close: () => dom.get('#clear-selection').click(),
    card: () => dom.get('#selection-card')
  };
}

function checkPoint(app, point) {
  assert.equal(app.card().hidden, false, `Карточка: ${point.kind}, ${point.address}`);
  assert.equal(app.dom.get('#selection-address').textContent, point.address);
  assert.deepEqual([...app.camera.view.center], [...point.coords]);
  assert.equal(app.camera.view.zoom, 15.5);
  assert.equal(app.markers.filter(marker => marker.element.classList.contains('marker--selected')).length, 1);
  assertionCount += 5;
}

const tests = [];
const test = (name, run) => tests.push({ name, run });

test('Любая точка после фильтра по типу, включая выбор во время полёта', () => {
  for (const kind of new Set(points.map(point => point.kind))) {
    const app = setup();
    app.type(kind);
    for (const point of points.filter(point => point.kind === kind)) {
      app.marker(point).click();
      app.camera.complete();
      checkPoint(app, point);
    }
  }
});

test('Точка → фильтр её типа → та же точка снова открывает карточку', () => {
  for (const kind of ['Кампус', 'Колледж', 'Общежитие']) {
    const point = points.find(point => point.kind === kind);
    const app = setup();
    app.marker(point).click();
    app.camera.complete();
    app.type(kind);
    app.camera.complete();
    app.marker(point).click();
    app.camera.complete();
    checkPoint(app, point);
  }
});

test('Первый кампус ИТиАБД приближается и открывается после фильтра', () => {
  const app = setup();
  app.faculty('Информационных технологий и анализа больших данных');
  app.camera.complete();
  const point = points.find(point => point.address.includes('Вешняковский'));
  app.marker(point).click();
  app.camera.complete();
  checkPoint(app, point);
});

test('Факультет с двумя кампусами не выбирает первый; обе точки доступны', () => {
  const faculty = 'Информационных технологий и анализа больших данных';
  const app = setup();
  app.faculty(faculty);
  assert.equal(app.card().hidden, true);
  assert.equal(app.markers.some(marker => marker.element.classList.contains('marker--selected')), false);
  for (const point of points.filter(point => point.faculties?.includes(faculty))) {
    app.marker(point).click();
    app.camera.complete();
    checkPoint(app, point);
  }
});

test('Все сочетания типов и факультетов: видимость и выбор каждого результата', () => {
  const kinds = [...new Set(points.map(point => point.kind))];
  const faculties = [null, ...new Set(points.flatMap(point => point.faculties || []))];
  for (let mask = 0; mask < 2 ** kinds.length; mask++) {
    for (const faculty of faculties) {
      const app = setup();
      const active = kinds.filter((_, index) => mask & (1 << index));
      active.forEach(app.type);
      if (faculty !== null) app.faculty(faculty);
      const visible = points.filter(point => (active.length === 0 || active.includes(point.kind))
        && (faculty === null || point.faculties?.includes(faculty)));
      for (const point of points) {
        assert.equal(app.marker(point).style.display !== 'none', visible.includes(point));
        assertionCount++;
      }
      if (visible.length > 1 && (active.length > 0 || faculty !== null)) {
        assert.equal(app.markers.some(marker => marker.element.classList.contains('marker--selected')), false);
      }
      for (const point of visible) {
        app.marker(point).click();
        app.camera.complete();
        checkPoint(app, point);
      }
    }
  }
});

test('Быстрый выбор A → B открывает только B, старые обработчики удаляются', () => {
  const app = setup();
  app.marker(points[0]).click();
  app.marker(points[1]).click();
  assert.equal(app.card().hidden, true);
  app.camera.complete();
  checkPoint(app, points[1]);
  assert.equal(app.camera.handlers.get('moveend').size, 0);
});

test('Смена фильтра и закрытие во время приближения не открывают старую карточку', () => {
  const app = setup();
  app.marker(points[0]).click();
  app.type('Общежитие');
  app.camera.complete();
  assert.equal(app.card().hidden, true);
  app.marker(points.find(point => point.kind === 'Общежитие')).click();
  app.close();
  app.camera.complete();
  assert.equal(app.card().hidden, true);
  assert.equal(app.camera.handlers.get('moveend').size, 0);
});

test('Повторный выбор возвращает масштаб, не перезаписывает сохранённый вид', () => {
  const app = setup();
  const saved = { center: [37.6, 55.77], zoom: 12, bearing: 32, pitch: 20 };
  app.camera.view = saved;
  app.marker(points[0]).click();
  app.camera.complete();
  app.camera.view = { ...saved, zoom: 11 };
  app.marker(points[0]).click();
  app.camera.complete();
  checkPoint(app, points[0]);
  app.marker(points[1]).click();
  app.camera.complete();
  app.close();
  app.camera.complete();
  assert.deepEqual(app.camera.view, saved);
});

test('Автоподбор закрывается со сбросом фильтров, ручной выбор сохраняет их', () => {
  const point = points.find(point => point.kind === 'Лицей');
  const app = setup();
  const saved = { center: [37.6, 55.77], zoom: 12, bearing: 32, pitch: 20 };
  app.camera.view = saved;
  app.type(point.kind);
  app.camera.complete();
  checkPoint(app, point);
  app.close();
  app.camera.complete();
  assert.deepEqual(app.camera.view, saved);
  assert.equal(app.markers.every(marker => marker.element.style.display !== 'none'), true);
  app.type(point.kind);
  app.marker(point).click();
  app.camera.complete();
  app.close();
  app.camera.complete();
  assert.equal(app.dom.get('#building-type-list').children.find(b => b.textContent === point.kind)
    .attributes['aria-pressed'], 'true');
  assert.equal(app.camera.view.zoom, 14.5);
});

test('Мгновенные переходы и движение без moveend открывают карточку', () => {
  for (const mode of ['instant', 'no-event']) {
    const app = setup(mode);
    app.type('Кампус');
    app.marker(points[0]).click();
    checkPoint(app, points[0]);
    app.close();
    assert.equal(app.card().hidden, true);
    assert.equal(app.camera.handlers.get('moveend').size, 0);
  }
});

test('Несовместимые фильтры дают пустой результат и снимают предыдущий выбор', () => {
  const app = setup();
  app.faculty(points[0].faculties[0]);
  app.camera.complete();
  checkPoint(app, points[0]);
  app.type('Колледж');
  app.camera.complete();
  assert.equal(app.markers.every(marker => marker.element.style.display === 'none'), true);
  assert.equal(app.card().hidden, true);
  app.type('Колледж');
  app.camera.complete();
  checkPoint(app, points[0]);
});

test('Факультет не снимается при переключении типов, панель сворачивается', () => {
  const app = setup();
  const faculty = points[0].faculties[0];
  app.type('Кампус');
  app.faculty(faculty);
  app.type('Колледж');
  app.camera.complete();
  checkPoint(app, points[0]);
  app.faculty(faculty);
  app.camera.complete();
  assert.equal(app.card().hidden, true);
  app.dom.get('#filter-toggle').click();
  assert.equal(app.dom.get('#filter-panel-content').hidden, true);
  assert.equal(app.dom.get('#filter-toggle').attributes['aria-expanded'], 'false');
});

test('Снятие последнего фильтра возвращает ручной центр, масштаб, поворот и наклон', () => {
  for (const mode of ['animated', 'instant', 'no-event']) {
    const app = setup(mode);
    const saved = { center: [37.65, 55.79], zoom: 12.7, bearing: 47, pitch: 31 };
    app.camera.view = saved;
    app.type('Кампус');
    app.camera.complete();
    app.type('Кампус');
    app.camera.complete();
    assert.deepEqual(app.camera.view, saved);
  }
});

test('Изменения комбинации фильтров и ручной выбор не перезаписывают исходный вид', () => {
  const app = setup();
  const saved = { center: [37.66, 55.78], zoom: 11.8, bearing: 12, pitch: 16 };
  app.camera.view = saved;
  app.type('Кампус');
  app.camera.complete();
  app.marker(points[0]).click();
  app.camera.complete();
  app.type('Колледж');
  app.camera.complete();
  app.type('Кампус');
  app.type('Колледж');
  app.camera.complete();
  assert.deepEqual(app.camera.view, saved);
});

test('Новая последовательность фильтров сохраняет новый вид, в том числе во время полёта', () => {
  const app = setup();
  app.type('Кампус');
  app.type('Кампус');
  app.camera.complete();
  const saved = { center: [37.69, 55.77], zoom: 13, bearing: -30, pitch: 25 };
  app.camera.view = saved;
  app.type('Кампус');
  app.type('Колледж');
  app.type('Кампус');
  app.type('Колледж');
  app.camera.complete();
  assert.deepEqual(app.camera.view, saved);
});

test('Первый фильтр сохраняет фактический вид после ручного перемещения выбранной точки', () => {
  const app = setup();
  app.marker(points[0]).click();
  app.camera.complete();
  const saved = { center: [37.63, 55.79], zoom: 13.4, bearing: 15, pitch: 30 };
  app.camera.view = saved;
  app.type('Кампус');
  app.camera.complete();
  app.type('Кампус');
  app.camera.complete();
  assert.deepEqual(app.camera.view, saved);
});

test('Базовое снятие выбора возвращает вид, внутренний сброс может отключить возврат', () => {
  const app = setup();
  const saved = { center: [37.63, 55.79], zoom: 13.4, bearing: 15, pitch: 30 };
  app.camera.view = saved;
  app.marker(points[0]).click();
  app.camera.complete();
  app.api.clearPointSelection();
  app.camera.complete();
  assert.deepEqual(app.camera.view, saved);
  assert.equal(app.card().hidden, true);
  app.marker(points[0]).click();
  app.camera.complete();
  const selectedView = app.api.captureMapView();
  app.api.clearPointSelection({ restoreView: false });
  assert.equal(app.camera.isMoving(), false);
  assert.deepEqual(app.api.captureMapView(), selectedView);
  const count = app.camera.movements.length;
  app.api.clearPointSelection();
  app.close();
  assert.equal(app.camera.movements.length, count);
});

test('Все пары факультетов и комбинации типов: ИЛИ внутри групп и И между группами', () => {
  const kinds = [...new Set(points.map(point => point.kind))];
  const faculties = [...new Set(points.filter(p => p.kind === 'Кампус').flatMap(p => p.faculties || []))];
  for (let first = 0; first < faculties.length; first++) {
    for (let second = first + 1; second < faculties.length; second++) {
      for (let mask = 0; mask < 2 ** kinds.length; mask++) {
        const app = setup('instant');
        const activeKinds = kinds.filter((_, index) => mask & (1 << index));
        activeKinds.forEach(app.type);
        app.faculty(faculties[first]);
        app.faculty(faculties[second]);
        const selected = [faculties[first], faculties[second]];
        for (const point of points) {
          const expected = (activeKinds.length === 0 || activeKinds.includes(point.kind))
            && (point.faculties || []).some(f => selected.includes(f));
          assert.equal(app.marker(point).style.display !== 'none', expected);
          assertionCount++;
        }
        for (const name of selected) {
          assert.equal(app.dom.get('#faculty-list').children.find(b => b.textContent === name)
            .attributes['aria-pressed'], 'true');
        }
        app.faculty(faculties[first]);
        assert.equal(app.dom.get('#faculty-list').children.find(b => b.textContent === faculties[second])
          .attributes['aria-pressed'], 'true');
      }
    }
  }
});

test('Три факультета выбираются независимо и последний сброс возвращает сохранённый вид', () => {
  const app = setup();
  const saved = { center: [37.63, 55.79], zoom: 13.4, bearing: 15, pitch: 30 };
  app.camera.view = saved;
  const selected = [...new Set(points.filter(p => p.kind === 'Кампус').flatMap(p => p.faculties || []))].slice(0, 3);
  selected.forEach(app.faculty);
  app.camera.complete();
  for (const point of points) {
    assert.equal(app.marker(point).style.display !== 'none',
      (point.faculties || []).some(f => selected.includes(f)));
  }
  selected.forEach(app.faculty);
  app.camera.complete();
  assert.deepEqual(app.camera.view, saved);
});

test('Закрытие автоподбора очищает все факультеты и возвращает вид до фильтров', () => {
  const app = setup();
  const saved = { center: [37.63, 55.79], zoom: 13.4, bearing: 15, pitch: 30 };
  app.camera.view = saved;
  const point = points[0];
  point.faculties.forEach(app.faculty);
  app.camera.complete();
  checkPoint(app, point);
  app.close();
  app.camera.complete();
  assert.deepEqual(app.camera.view, saved);
  assert.equal(app.dom.get('#faculty-list').children.every(b => b.attributes['aria-pressed'] === 'false'), true);
});

test('Повторный клик по уже показанной точке открывает карточку сразу', () => {
  const app = setup();
  app.marker(points[0]).click();
  app.camera.complete();
  app.marker(points[0]).click();
  checkPoint(app, points[0]);
  assert.equal(app.camera.isMoving(), false);
  assert.equal(app.camera.movements.at(-1).method, 'jumpTo');
  assert.equal(app.camera.handlers.get('moveend').size, 0);
});

test('Близкая точка получает duration 280 мс, точка в тех же координатах открывается мгновенно', () => {
  const app = setup();
  app.marker(points[0]).click();
  app.camera.complete();
  const nearby = { ...points[1], coords: [points[0].coords[0] + 0.00001, points[0].coords[1]] };
  app.api.selectPoint(nearby);
  assert.equal(app.camera.movements.at(-1).duration, 280);
  assert.equal('screenSpeed' in app.camera.movements.at(-1), false);
  app.camera.complete();
  checkPoint(app, nearby);
  const colocated = { ...points[0], coords: [...nearby.coords] };
  app.api.selectPoint(colocated);
  checkPoint(app, colocated);
  assert.equal(app.camera.isMoving(), false);
});

test('Повторный выбор после ручного отдаления действительно возвращает нужный масштаб', () => {
  const app = setup();
  app.marker(points[0]).click();
  app.camera.complete();
  app.camera.view.zoom = 14;
  app.marker(points[0]).click();
  assert.ok(app.camera.movements.at(-1).duration > 280);
  assert.ok(app.camera.movements.at(-1).duration <= 900);
  assert.equal('screenSpeed' in app.camera.movements.at(-1), false);
  assert.equal(app.card().hidden, true);
  app.camera.complete();
  checkPoint(app, points[0]);
});

test('Остановка движения не закрывает уже открытую карточку', () => {
  const app = setup();
  app.marker(points[0]).click();
  app.camera.complete();
  app.api.stopCameraMovement();
  checkPoint(app, points[0]);
});

test('Синхронный moveend и отсутствие события завершают операцию строго один раз', () => {
  for (const mode of ['instant', 'no-event']) {
    const app = setup(mode);
    let count = 0;
    app.api.moveCamera(() => app.camera.flyTo({ center: [37.6, 55.7], zoom: 13 }), () => count++);
    assert.equal(count, 1);
    app.camera.emit('moveend');
    assert.equal(count, 1);
  }
});

test('Даже сохранённая ссылка на отменённое завершение не открывает устаревшую карточку', () => {
  const app = setup();
  app.marker(points[0]).click();
  const stale = [...app.camera.handlers.get('moveend')][0];
  app.marker(points[1]).click();
  stale();
  assert.equal(app.card().hidden, true);
  app.camera.complete();
  checkPoint(app, points[1]);
});

test('Ошибка запуска движения снимает подписку и не выполняет завершение', () => {
  const app = setup();
  let completed = false;
  assert.throws(() => app.api.moveCamera(() => { throw new Error('camera failure'); },
    () => { completed = true; }), /camera failure/);
  assert.equal(app.camera.handlers.get('moveend').size, 0);
  app.camera.emit('moveend');
  assert.equal(completed, false);
});

test('Отсутствие движения при fitBounds не сбрасывает вид и не ломает фильтры', () => {
  const app = setup();
  const saved = { center: [37.63, 55.79], zoom: 13.4, bearing: 15, pitch: 30 };
  app.camera.view = saved;
  // Ситуацию, когда библиотека не запускает движение, моделируем на уровне её публичного API.
  app.camera.fitBounds = () => app.camera;
  app.type('Кампус');
  assert.equal(app.camera.isMoving(), false);
  assert.deepEqual(app.camera.view, saved);
  for (const point of points) assert.equal(app.marker(point).style.display !== 'none', point.kind === 'Кампус');
});

test('fitBounds получает все точки, отступы, предельный зум и длительность', () => {
  const app = setup();
  const group = points.slice(0, 3);
  app.api.fitMapToPoints(group);
  assert.equal(app.camera.boundsCalls.length, 1);
  assert.deepEqual(app.camera.boundsCalls[0].coords, Array.from(group, point => [...point.coords]));
  assert.deepEqual(app.camera.boundsCalls[0].options, {
    padding: {top:100, right:80, bottom:80, left:340},
    maxZoom:14.5,
    duration:900
  });
  assert.equal(app.camera.isMoving(), true);
});

test('Одна точка проходит через тот же fitBounds', () => {
  const app = setup();
  app.api.fitMapToPoints([points[0]]);
  assert.equal(app.camera.boundsCalls.length, 1);
  assert.deepEqual(app.camera.boundsCalls[0].coords, [[...points[0].coords]]);
  app.camera.complete();
  assert.equal(app.camera.view.zoom, 14.5);
});

test('Пустая группа отменяет прежнее приближение без fitBounds и устаревшей карточки', () => {
  const app = setup();
  const saved = app.api.captureMapView();
  app.marker(points[0]).click();
  app.api.fitMapToPoints([]);
  assert.equal(app.camera.boundsCalls.length, 0);
  assert.equal(app.camera.isMoving(), false);
  assert.deepEqual(app.api.captureMapView(), saved);
  app.camera.emit('moveend');
  assert.equal(app.card().hidden, true);
});

test('Показ группы отменяет обработчик карточки предыдущего приближения', () => {
  const app = setup();
  app.marker(points[0]).click();
  app.api.fitMapToPoints(points.slice(1, 4));
  app.camera.complete();
  assert.equal(app.camera.boundsCalls.length, 1);
  assert.equal(app.card().hidden, true);
  assert.equal(app.camera.handlers.get('moveend').size, 0);
});

test('Адаптивный duration соблюдает минимум, промежуточное значение и максимум', () => {
  // Задаём наблюдаемые расстояния проекции; проверяем результат через запуск реального zoomToPoint.
  const cases = [
    {distance:10, zoom:15.5, duration:280},
    {distance:512, zoom:15.5, duration:450},
    {distance:2048, zoom:15.5, duration:900},
    {distance:0, zoom:13.5, duration:900}
  ];
  for (const scenario of cases) {
    const app = setup();
    app.camera.view.zoom = scenario.zoom;
    app.camera.project = coords => Array.isArray(coords)
      ? {x:scenario.distance, y:0}
      : {x:0, y:0};
    app.marker(points[0]).click();
    assert.equal(app.camera.movements.at(-1).method, 'flyTo');
    assert.equal(app.camera.movements.at(-1).duration, scenario.duration);
    assert.equal('screenSpeed' in app.camera.movements.at(-1), false);
    assert.equal(app.card().hidden, true);
    app.camera.complete();
    checkPoint(app, points[0]);
  }
});

test('В пределах допуска позиции и масштаба используется мгновенный переход', () => {
  const app = setup();
  app.camera.view.zoom = 15.5005;
  app.camera.project = coords => Array.isArray(coords) ? {x:0.4, y:0} : {x:0, y:0};
  app.marker(points[0]).click();
  assert.equal(app.camera.movements.at(-1).method, 'jumpTo');
  assert.equal(app.camera.isMoving(), false);
  checkPoint(app, points[0]);
});

test('За пределами допуска даже маленькое движение получает минимум 280 мс', () => {
  const app = setup();
  app.camera.view.zoom = 15.5;
  app.camera.project = coords => Array.isArray(coords) ? {x:0.6, y:0} : {x:0, y:0};
  app.marker(points[0]).click();
  assert.equal(app.camera.movements.at(-1).duration, 280);
  assert.equal(app.card().hidden, true);
});

test('Отменённая подписка не выполняется даже при вызове старого обработчика', () => {
  const app = setup();
  let oldCount = 0;
  let newCount = 0;
  app.api.moveCamera(() => app.camera.flyTo({ center: [37.5, 55.7], zoom: 14 }), () => oldCount++);
  const oldFinish = [...app.camera.handlers.get('moveend')][0];
  app.api.moveCamera(() => app.camera.flyTo({ center: [37.6, 55.8], zoom: 15 }), () => newCount++);
  oldFinish();
  app.camera.complete();
  assert.equal(oldCount, 0);
  assert.equal(newCount, 1);
  assert.equal(app.camera.handlers.get('moveend').size, 0);
});

test('HTML и модуль используют одну версию MapLibre и действительные локальные импорты', () => {
  const html = fs.readFileSync(path.join(project, 'index.html'), 'utf8');
  const moduleSource = fs.readFileSync(scriptPath, 'utf8');
  assert.match(html, /maplibre-gl@6\.15\.0\/dist\/maplibre-gl\.css/);
  assert.match(html, /<script type="module" src="\.\/map\.js"><\/script>/);
  assert.doesNotMatch(html, /<script src="[^"]*maplibre/);
  assert.match(moduleSource, /import \* as maplibregl from 'https:\/\/unpkg\.com\/maplibre-gl@6\.15\.0\/dist\/maplibre-gl\.mjs'/);
  assert.match(moduleSource, /import \{ points \} from '\.\/points\.js'/);
  assert.doesNotMatch(moduleSource, /import \{\s*Map[,\s}]/);
});

let failures = 0;
for (const { name, run } of tests) {
  try { run(); console.log(`PASS ${name}`); }
  catch (error) { failures++; console.error(`FAIL ${name}\n${error.stack}`); }
}
console.log(`${tests.length - failures}/${tests.length} сценариев; ${assertionCount} проверок данных и состояния`);
process.exitCode = failures ? 1 : 0;
