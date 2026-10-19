import * as maplibregl from 'https://unpkg.com/maplibre-gl@6.15.0/dist/maplibre-gl.mjs';
import { points } from './points.js';

// Все маркеры. Кампусы — подмножество этого массива для построения списка факультетов.
// Множество типов зданий, множество факультетов.
const markerPoints = points;
const campuses = markerPoints.filter(point => point.kind === 'Кампус');
const pointKinds = [...new Set(markerPoints.map(point => point.kind))];
const faculties = [...new Set(campuses.flatMap(campus => campus.faculties ?? []))];

// Настройки карты и анимаций.
const SETTINGS = {
  initialView: {
    center: [37.6176, 55.7558],
    zoom: 10.5,
    bearing: 0,
    pitch: 0
  },
  animationDuration: 900,
  // Короткий перелёт
  minPointAnimationDuration: 280,
  centerTolerancePixels: 0.5,
  zoomTolerance: 0.001,
  pointZoom: 15.5,
  groupMaxZoom: 14.5
};

// Создание пустой карты.
const map = new maplibregl.Map({
  container: 'map',
  style: 'https://tiles.openfreemap.org/styles/liberty',
  ...SETTINGS.initialView,
  maxBounds: [[36.8, 55.3], [38.4, 56.1]]
});
// Добавление элементов управления.
map.addControl(new maplibregl.NavigationControl(), 'bottom-right');

// Объект-сборник ссылок на элементы страницы, чтобы остальной код мог управлять интерфейсом через понятные имена.
const ui = {
  filterPanel: document.querySelector('#filter-panel'),                // Основная панель фильтров
  filterToggle: document.querySelector('#filter-toggle'),              // Кнопка сворачивания раскрытия фильтров
  filterPanelContent: document.querySelector('#filter-panel-content'), // Содержимое панели фильтров
  facultyList: document.querySelector('#faculty-list'),                // Фильтры факультетов
  buildingTypeList: document.querySelector('#building-type-list'),     // Фильтры типов здание
  selectionCard: document.querySelector('#selection-card'),            // Ссылка на карточку выбранного здания
  selectionKind: document.querySelector('#selection-kind'),            // Элемент, в который выводится тип выбранного объекта
  selectionTitle: document.querySelector('#selection-title'),          // Элемент для заголовка карточки
  selectionAddress: document.querySelector('#selection-address'),      // Элемент для адреса выбранной точки
  selectionDetails: document.querySelector('#selection-details'),      // Список подробной информации о выбранном объекте
  clearSelection: document.querySelector('#clear-selection')           // Ссылка на кнопку закрытия карточки или сброса выбранного объекта
};
// DOM-ссылки и связи «объект - элемент».
const facultyButtons = new Map();           // Кнопки фильтров по факультетам
const buildingTypeButtons = new Map();      // Кнопки фильтров по типу здания
const markerElements = new Map();           // Кнопки маркеров

// Текущее состояние приложения.
const activeFaculties = new Set();          // Выбранные факультеты
const activeBuildingTypes = new Set();      // Выбранные типы зданий
let selectedPoint = null;                   // Объект(ы) выбранной точки
let selectionWasAutoSelected = false;       // Точка выбрана автоматически 

// Состояния камеры: до выбора точки и до начала последовательности фильтров.
let selectionOriginView = null;             // Хранит положение карты до выбора точки
let filterOriginView = null;                // Хранит положение карты до начала фильтрации

// Текущая операция движения камеры с подпиской на moveend.
// Одновременно может ожидаться только одно завершение движения камеры.
// Снятие старой подписки не даёт прежней анимации открыть устаревшую карточку.
let pendingCameraMove = null;              // Объект операции и подписка MapLibre с методом unsubscribe


// Возвращает снимок фактического вида, без ссылок на изменяемые объекты камеры.
function captureMapView() {
  const center = map.getCenter();
  return {
    center: [center.lng, center.lat],
    zoom: map.getZoom(),
    bearing: map.getBearing(),
    pitch: map.getPitch()
  };
}

// Функция отмены текущего перелёта карты.
// Используется для быстрого выбора другой точки, и для смены фильтра в полёте.
function stopCameraMovement() {
  // Сначала отменяем подписку: map.stop() может синхронно вызвать moveend старого полёта.
  const movement = pendingCameraMove;
  pendingCameraMove = null;
  movement?.subscription.unsubscribe();
  map.stop();
}

// Единая точка запуска анимаций. Новую подписку создаём только после stop().
// Завершение обрабатывается один раз, включая мгновенное движение при reduced
// motion и вызов, который не меняет вид и потому может не породить moveend.
// startMovement — функцию, которая запускает движение карты;
// onComplete — необязательную функцию, которая должна выполниться после завершения движения.
function moveCamera(startMovement, onComplete = null) {
  stopCameraMovement();

  if (onComplete === null) {
    startMovement();
    return;
  }

  // Объект отличает текущий полёт от отменённого, даже при повторном выборе одной точки.
  const movement = { subscription: null };
  // Если карта закончило свое дивижение, можно начать функцию onComplete.
  const finish = () => {
    // Отменённое или уже завершённое движение не должно повторно открывать карточку.
    if (pendingCameraMove !== movement) return;
    pendingCameraMove = null;
    movement.subscription.unsubscribe();
    onComplete();
  };

  pendingCameraMove = movement;
  // MapLibre возвращает подписку: для её снятия больше не нужно хранить функцию обработчика.
  movement.subscription = map.on('moveend', finish);
  try {
    startMovement();
  } catch (error) {
    // Не оставляем ожидающую карточку и подписку, если запуск движения завершился ошибкой.
    stopCameraMovement();
    throw error;
  }

  if (!map.isMoving()) {
    finish();
  }
}

// Длительность приближения зависит от расстояния на экране и изменения масштаба.
function getPointAnimationDuration(point) {
  const currentCenter = map.project(map.getCenter());
  const targetCenter = map.project(point.coords);
  const distance = Math.hypot(targetCenter.x - currentCenter.x, targetCenter.y - currentCenter.y);
  const zoomDifference = Math.abs(map.getZoom() - SETTINGS.pointZoom);

  // Повторный выбор уже показанной точки не запускает ожидание пустой анимации.
  if (distance <= SETTINGS.centerTolerancePixels && zoomDifference <= SETTINGS.zoomTolerance) {
    return 0;
  }

  // Перемещение на размер экрана или изменение масштаба на два уровня даёт полный перелёт.
  // Сравниваем экранные координаты, поскольку одинаковое расстояние в метрах выглядит по-разному при разном зуме.
  const container = map.getContainer();
  const screenSize = Math.max(1, container.clientWidth, container.clientHeight);
  const movement = Math.min(1, Math.max(distance / screenSize, zoomDifference / 2));
  return Math.round(Math.max(SETTINGS.minPointAnimationDuration, SETTINGS.animationDuration * movement));
}

// Приближение к выбранной точке.
function zoomToPoint(point, onComplete = null) {
  moveCamera(() => {
    // Считаем расстояние после остановки предыдущего движения камеры.
    const duration = getPointAnimationDuration(point);
    const targetView = {
      center: point.coords,
      zoom: SETTINGS.pointZoom
    };
    // Выбранная точка уже в центре
    if (duration === 0) {
      // Доводим координаты до точного значения сразу.
      map.jumpTo(targetView);
    } else {
      map.flyTo({ ...targetView, duration });
    }
  }, onComplete);
}

// Восстанавливает сохранённые центр, масштаб, поворот и наклон.
function restoreMapView(view = SETTINGS.initialView) {
  moveCamera(() => map.flyTo({ ...view, duration: SETTINGS.animationDuration }));
}

// Отступы для общего вида.
function getMapPadding() {
  return window.matchMedia('(max-width: 700px)').matches
    ? { top: 90, right: 24, bottom: 60, left: 24 }     // Мобильные отступы
    : { top: 100, right: 80, bottom: 80, left: 340 };  // Отступы на большом экране
}

// Изменение положения камеры для отображения отфильтрованных точек.
function fitMapToPoints(visiblePoints) {
  if (visiblePoints.length === 0) {
    // Отменяем прежнее движение, сохраняя текущий вид.
    stopCameraMovement();
    return;
  }

  // Собираем границы всех видимых точек, включая случай одной точки.
  const bounds = new maplibregl.LngLatBounds();
  visiblePoints.forEach(point => bounds.extend(point.coords));

  // Показываем точки с учётом отступов и ограничения приближения.
  moveCamera(() => map.fitBounds(bounds, {
    padding: getMapPadding(),
    maxZoom: SETTINGS.groupMaxZoom,
    duration: SETTINGS.animationDuration
  }));
}

// Заполняет карточку выбранного объекта и показывает её пользователю.
function openBuildingCard(point) {
  ui.selectionKind.textContent = point.kind;
  ui.selectionTitle.textContent = point.faculties?.join('\n') || point.kind;
  ui.selectionAddress.textContent = point.address;
  const details = [];
  if (point.dormitoryType) details.push(`Тип общежития: ${point.dormitoryType}`);
  if (point.isTestData) details.push('Тестовый объект');
  details.push(`Координаты: ${point.coords[1].toFixed(6)}, ${point.coords[0].toFixed(6)}`);
  ui.selectionDetails.replaceChildren(...details.map(detail => {
    const item = document.createElement('li');
    item.textContent = detail;
    return item;
  }));
  ui.selectionCard.hidden = false;
}

// Закрытие карточки.
function closeBuildingCard() {
  ui.selectionCard.hidden = true;
  ui.selectionKind.textContent = '';
  ui.selectionTitle.textContent = '';
  ui.selectionAddress.textContent = '';
  ui.selectionDetails.replaceChildren();
}

// Выбранные маркеры.
function renderPointSelection() {
  markerElements.forEach((element, id) => {
    element.classList.toggle('marker--selected', id === selectedPoint?.id);
  });
}

// Обновление состояния кнопок фильтров в интерфейсе.
function renderFilterButtons() {
  facultyButtons.forEach((button, faculty) => {
    const active = activeFaculties.has(faculty);
    button.setAttribute('aria-pressed', String(active));
  });
  buildingTypeButtons.forEach((button, kind) => {
    const active = activeBuildingTypes.has(kind);
    button.setAttribute('aria-pressed', String(active));
    button.title = `${active ? 'Скрыть' : 'Показать'}: ${kind}`;
  });
}

// Снятие выбора маркера с возвратом к виду перед выбором.
// При смене фильтров возврат отключается: следующий вид определяет сам сценарий фильтрации.
function clearPointSelection({ restoreView = true } = {}) {
  stopCameraMovement();
  // Сначала запоминаем снимок для возврата, затем очищаем состояние завершённого выбора.
  const viewToRestore = selectionOriginView;
  selectedPoint = null;
  selectionWasAutoSelected = false;
  selectionOriginView = null;
  closeBuildingCard();
  renderPointSelection();
  if (restoreView && viewToRestore !== null) restoreMapView(viewToRestore);
}

// СЦЕНАРИИ, составленные из базовых операций.

// Функция проверяет, подходит ли конкретная точка под выбранные фильтры.
// Между типами действует ИЛИ, между факультетами — ИЛИ, между двумя группами — И.
function pointMatchesActiveFilters(point) {
  const matchesType = activeBuildingTypes.size === 0 || activeBuildingTypes.has(point.kind);
  const matchesFaculty = activeFaculties.size === 0
    || (point.faculties ?? []).some(faculty => activeFaculties.has(faculty));
  return matchesType && matchesFaculty;
}

// Проверка выбран ли хотя бы 1 фильтр.
function hasActiveFilters() {
  return activeBuildingTypes.size > 0 || activeFaculties.size > 0;
}

// Возвращает только те точки, которые подходят под активные фильтры.
function getFilteredPoints() {
  return markerPoints.filter(pointMatchesActiveFilters);
}

// Видимость маркеров на карте в соответствии с активными фильтрами.
function renderMarkerVisibility() {
  markerPoints.forEach(point => {
    markerElements.get(point.id).style.display = pointMatchesActiveFilters(point) ? '' : 'none';
  });
}

// Полный сценарий выбора точки: сохранить вид → выделить → приблизить → открыть карточку.
function selectPoint(point, { automatic = false } = {}) {
  if (!pointMatchesActiveFilters(point)) return;

  stopCameraMovement();

  // Сохраняем вид карты.
  // Если пользователь повторно выбирает другую точку, старый снимок не перезаписывается.
  if (selectedPoint === null) {
    // Для automatic = true возвращаемся к виду перед фильтрами, 
    // а не к кадру предыдущего приближения.
    selectionOriginView = automatic && filterOriginView !== null
      ? filterOriginView
      : captureMapView();
  }

  selectedPoint = point;
  selectionWasAutoSelected = automatic;
  closeBuildingCard();        // Закрываем карточку
  renderPointSelection();     // Выделяем маркер
  zoomToPoint(point, () => {
    // Открытие карточки, если мы долетели до точки.
    if (selectedPoint === point) openBuildingCard(point);
  });
}

// Применяет текущие фильтры и решает, что делать с картой после их изменения.
// Единственный результат выбираетсямавтоматически; несколько показываются группой.
function applyActiveFilters() {
  clearPointSelection({ restoreView: false });
  renderFilterButtons();
  renderMarkerVisibility();
  const visiblePoints = getFilteredPoints();
  if (!hasActiveFilters()) {
    // Используем снимок до его очистки; начальный вид нужен только при отсутствии сохранения.
    const viewToRestore = filterOriginView ?? SETTINGS.initialView;
    filterOriginView = null;
    restoreMapView(viewToRestore);
  } else if (visiblePoints.length === 1) {
    selectPoint(visiblePoints[0], { automatic: true });
  } else {
    fitMapToPoints(visiblePoints);
  }
}

// Сохраняем вид перед первым включением фильтра. 
// Последующие изменения комбинации фильтров не перезаписывают этот снимок видом приближенной точки.
function saveViewBeforeFiltering() {
  if (!hasActiveFilters()) {
    stopCameraMovement();
    // Сохраняем фактический вид перед фильтром.
    filterOriginView = captureMapView();
  }
}

// Фильтры по факультетам.
function toggleFacultyFilter(faculty) {
  saveViewBeforeFiltering();
  // Каждый факультет переключается независимо; остальные выбранные факультеты остаются активными.
  if (activeFaculties.has(faculty)) activeFaculties.delete(faculty);
  else activeFaculties.add(faculty);
  applyActiveFilters();
}

// Фильтры по типам.
function toggleBuildingTypeFilter(kind) {
  saveViewBeforeFiltering();
  if (activeBuildingTypes.has(kind)) activeBuildingTypes.delete(kind);
  else activeBuildingTypes.add(kind);
  applyActiveFilters();
}

// Закрывает выбранную точку и решает, что делать с фильтрами и камерой.
// Закрытие ручного выбора сохраняет фильтры и показывает их группу.
// Закрытие автоподбора снимает фильтры и возвращает сохранённый вид.
function dismissSelection() {
  // Закрытие без выбранной точки не меняет фильтры и положение карты.
  if (selectedPoint === null) return;
  const wasAutomatic = selectionWasAutoSelected;
  if (wasAutomatic) {
    activeFaculties.clear();
    activeBuildingTypes.clear();
    filterOriginView = null;
  }
  // При активных фильтрах ниже покажем группу; в остальных случаях базовая операция сама вернёт вид.
  const showFilteredGroup = hasActiveFilters();
  clearPointSelection({ restoreView: !showFilteredGroup });
  renderFilterButtons();
  renderMarkerVisibility();
  if (showFilteredGroup) fitMapToPoints(getFilteredPoints());
}

// Разворачивает или сворачивает панель фильтров.
function setFilterPanelExpanded(expanded) {
  ui.filterPanel.classList.toggle(
    'filter-panel--collapsed',
    !expanded
  );                                        // Переключение CSS-класса

  ui.filterPanelContent.hidden = !expanded; // Скрытие содержимого

  ui.filterToggle.setAttribute(
    'aria-expanded',
    String(expanded)
  );                                        // Обновление aria-expanded

  ui.filterToggle.setAttribute(
    'aria-label',
    expanded ? 'Свернуть фильтры' : 'Развернуть фильтры'
  );                                        // Обновление доступного названия кнопки
}

// СОЗДАНИЕ ИНТЕРФЕЙСА

// При клике по кнопке фильтров переключить состояние панели.
ui.filterToggle.addEventListener('click', () => setFilterPanelExpanded(ui.filterPanelContent.hidden));
// При клике на кнопку закрытия выбора вызвать функцию dismissSelection.
ui.clearSelection.addEventListener('click', dismissSelection);

// Создание кнопок фильтров по факультетам.
// Каждый фильтр ищет все соответствующие точки.
faculties.forEach(faculty => {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'faculty-option';
  button.textContent = faculty;
  button.title = faculty;
  button.setAttribute('aria-pressed', 'false');
  button.addEventListener('click', () => toggleFacultyFilter(faculty));
  ui.facultyList.append(button);
  facultyButtons.set(faculty, button);
});

// Создание кнопок фильтров по типам зданий.
// Каждый фильтр ищет все соответствующие точки.
pointKinds.forEach(kind => {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'faculty-option';
  button.textContent = kind;
  button.title = `Показать: ${kind}`;
  button.setAttribute('aria-pressed', 'false');
  button.addEventListener('click', () => toggleBuildingTypeFilter(kind));
  ui.buildingTypeList.append(button);
  buildingTypeButtons.set(kind, button);
});

// Оформление маркеров.
const markerStyles = {
  'Кампус': { icon: '🎓', color: '#2563eb' },
  'Колледж': { icon: '📚', color: '#0f766e' },
  'Лицей': { icon: '📖', color: '#65a30d' },
  'Спортцентр': { icon: '🏃', color: '#ea580c' },
  'Военный учебный центр': { icon: '🪖', color: '#475569' },
  'Общежитие': { icon: '🏠', color: '#c2415c' }
};
// Связывает координаты с количеством уже созданных маркеров,
// чтобы маркеры в одной точке не перекрывали друг друга.
const markerPositionCounts = new Map();

// Создание кнопок маркеров.
markerPoints.forEach(point => {
  // Создание кнопки
  const element = document.createElement('button');

  // Стиль кнопки
  const markerStyle = markerStyles[point.kind] ?? { icon: '📍', color: '#64748b' };
  element.type = 'button';
  element.className = 'marker';
  element.textContent = markerStyle.icon;
  element.style.setProperty('--marker-color', markerStyle.color);

  // Заголовок маркера
  const markerTitle = `${point.faculties ? point.faculties.join(', ') : point.kind}: ${point.address}`;
  element.title = markerTitle;                         // Подсказка при наведении
  element.setAttribute('aria-label', markerTitle);     // Имя маркера

  // Сохранение маркера в Map
  markerElements.set(point.id, element);   // id точки → DOM-маркер

  // Совпадающие координаты получают горизонтальный сдвиг. 
  // Порядок: первая точка по адресу остаётся без сдвига.
  const positionKey = point.coords.join(',');                                  // Ключи вида: "долгота,ширина"
  const positionIndex = markerPositionCounts.get(positionKey) ?? 0;            // Счетчик
  markerPositionCounts.set(positionKey, positionIndex + 1);                    // Счетчик
  const offset = positionIndex === 0 ? [0, 0] : [positionIndex * 18, 0];       // Сдвиг

  // Добавление маркера MapLibre
  const marker = new maplibregl.Marker({ element })
    .setOffset(offset)
    .setLngLat(point.coords)
    .addTo(map);

  // Обработчик клика Marker
  marker.on('click', () => selectPoint(point));
});
