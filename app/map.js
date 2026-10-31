import * as maplibregl from 'https://unpkg.com/maplibre-gl@6.15.0/dist/maplibre-gl.mjs';
import { points } from './points.js';
import { parkingPoints } from './parking_data/parking-points.js';
import { createFilterGroups, toggleFilterGroup, toggleFilterItem, matchesFilters } from './filters.js';

// Все маркеры и вложенные группы фильтров, построенные по данным объектов.
const markerPoints = points;
const parkingMapPoints = parkingPoints.features.map(feature => ({ coords: feature.properties.center }));   // Центры парковок используются для обзора; сами контуры отображаются отдельным слоем.
const allMapPoints = [...markerPoints, ...parkingMapPoints];   // Общий обзор включает парковки, но фильтры ниже применяются только к объектам университета.
const filterGroups = createFilterGroups(markerPoints);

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
  parkingClickMinZoom: 14.5, // Минимальный зум, при котором клик по парковке открывает карточку.
  groupMaxZoom: 14.5
};

// Создание пустой карты.
const map = new maplibregl.Map({
  container: 'map',
  style: 'https://tiles.openfreemap.org/styles/liberty',
  ...SETTINGS.initialView,
  // Подпись стандартного крестика Popup для экранных дикторов.
  locale: { 'Popup.Close': 'Закрыть карточку' },
  maxBounds: [[36.8, 55.3], [38.4, 56.1]]
});
// Добавление элементов управления.
map.addControl(new maplibregl.NavigationControl(), 'bottom-right');

// Объект-сборник ссылок на элементы страницы, чтобы остальной код мог управлять интерфейсом через понятные имена.
const ui = {
  filterPanel: document.querySelector('#filter-panel'),                // Основная панель фильтров
  filterToggle: document.querySelector('#filter-toggle'),              // Кнопка сворачивания раскрытия фильтров
  filterPanelContent: document.querySelector('#filter-panel-content'), // Содержимое панели фильтров
  filterGroups: document.querySelector('#filter-groups'),              // Типы зданий и их вложенные критерии
  resetFilters: document.querySelector('#reset-filters'),              // Сброс всей комбинации фильтров
  resultCount: document.querySelector('#filter-result-count'),         // Число видимых объектов
  singleFilterGroups: document.querySelector('#single-filter-groups'), // Отдельный блок фильтров без раскрытия
  filterNotice: document.querySelector('#filter-notice'),              // Уведомление об общем кампусе
  selectionCard: document.querySelector('#selection-card'),            // Ссылка на карточку выбранного здания
  selectionKind: document.querySelector('#selection-kind'),            // Элемент, в который выводится тип выбранного объекта
  selectionTitle: document.querySelector('#selection-title'),          // Элемент для заголовка карточки
  selectionAddress: document.querySelector('#selection-address'),      // Элемент для адреса выбранной точки
  selectionDetails: document.querySelector('#selection-details')       // Список подробной информации о выбранном объекте
};
// DOM-ссылки и связи «объект - элемент».
const filterControls = new Map();           // Тип здания → заголовок, кнопка «все» и вложенные кнопки
const markerElements = new Map();           // Кнопки маркеров

// Текущее состояние приложения.
let activeFilters = new Map();              // Выбранные ветки и их собственные критерии
let selectedPoint = null;                   // Текущий выбранный объект карты или null
let buildingPopup = null;                   // Текущий Popup; его жизненный цикл отделён от движения камеры

// Автоматический обзор пересчитывается при изменении размера окна, пока пользователь не двигает карту сам.
let autoFitOnResize = true;                 // Определяет, нужно ли автоматически подбирать масштаб карты при изменении размера окна браузера
let autoFitPoints = allMapPoints;           // Сохраняем текущую группу обзора, не снимки камеры
let hasInteracted = false;                  // Показывает, взаимодействовал ли пользователь с картой

// Таймер уведомления: новое сообщение отменяет прежнее скрытие.
let noticeTimeout = null;

// Текущая операция движения камеры с подпиской на moveend.
// Одновременно может ожидаться только одно завершение движения камеры.
// Снятие старой подписки не даёт прежней анимации открыть устаревшую карточку.
let pendingCameraMove = null;               // Объект операции и подписка MapLibre с методом unsubscribe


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
  const finish = event => {
    // Отменённое или уже завершённое движение не должно повторно открывать карточку.
    if (pendingCameraMove !== movement) return;
    pendingCameraMove = null;
    movement.subscription.unsubscribe();
    // Ручное прерывание не считается успешным прибытием к выбранному объекту.
    if (event?.originalEvent) return;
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

// Отступы для общего вида.
function getMapPadding() {
  return window.matchMedia('(max-width: 700px)').matches
    ? { top: 76, right: 72, bottom: 80, left: 80 }    // Мобильные отступы: учитываем свёрнутые фильтры и кнопки карты
    : { top: 100, right: 80, bottom: 80, left: 340 };  // Отступы на большом экране
}

// Изменение положения камеры для отображения отфильтрованных точек с нужными настройками.
function fitMapToPoints(visiblePoints, options = {}) {
  if (visiblePoints.length === 0) {
    // При отсутствии данных ничего не двигаем, не показывая недостижимую для корректных фильтров ошибку.
    stopCameraMovement();
    return;
  }

  // Собираем границы всех видимых точек, включая случай одной точки.
  const bounds = new maplibregl.LngLatBounds();
  visiblePoints.forEach(point => bounds.extend(point.coords));

  const bearing = options.bearing ?? map.getBearing();    // Поворот карты
  const pitch = options.pitch ?? map.getPitch();          // Наклон карты
  autoFitOnResize = true;
  autoFitPoints = visiblePoints;

  // Показываем точки с учётом отступов и ограничения приближения.
  moveCamera(() => map.fitBounds(bounds, {
    padding: getMapPadding(),
    // Сохраняем пользовательские настройки
    bearing,
    pitch,
    maxZoom: SETTINGS.groupMaxZoom,
    duration: options.duration ?? SETTINGS.animationDuration
  }));
}

// Общий вид охватывает ВСЕ объекты и выравнивает карту, не меняя выбранные фильтры.
function resetMapCamera() {
  hasInteracted = true;
  clearPointSelection();
  hideFilterNotice();
  fitMapToPoints(allMapPoints, { bearing: 0, pitch: 0 });
}

// Управление картой= в штатной группе MapLibre рядом с кнопками масштаба.
const overviewControl = {
  onAdd() {
    const container = document.createElement('div');
    container.className = 'maplibregl-ctrl maplibregl-ctrl-group overview-control';
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'overview-control__button';
    button.title = 'Показать всю карту и сбросить наклон и поворот';
    button.setAttribute('aria-label', button.title);
    const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    icon.setAttribute('viewBox', '0 0 24 24');
    icon.setAttribute('width', '20');
    icon.setAttribute('height', '20');
    icon.setAttribute('fill', 'none');
    icon.setAttribute('stroke', 'currentColor');
    icon.setAttribute('stroke-width', '1.8');
    icon.setAttribute('stroke-linecap', 'round');
    icon.setAttribute('stroke-linejoin', 'round');
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', 'M9 3H3v6m12-6h6v6M3 15v6h6m12-6v6h-6M3 3l6 6m12-6-6 6M3 21l6-6m12 6-6-6');
    icon.append(path);
    button.append(icon);
    button.addEventListener('click', resetMapCamera);
    container.append(button);
    this.container = container;
    return container;
  },
  onRemove() {
    this.container.remove();
  }
};
map.addControl(overviewControl, 'bottom-right');

// Заполняет карточку выбранного объекта и показывает её пользователю.
function openBuildingCard(point, { keyboard = false } = {}) {
  // Close старого Popup.
  closeBuildingCard();
  ui.selectionKind.textContent = point.kind;
  ui.selectionTitle.textContent = point.cardTitle ?? (point.faculties?.join('\n') || point.kind);
  const address = point.cardAddress ?? point.address ?? '';
  ui.selectionAddress.textContent = address;
  ui.selectionAddress.hidden = address.length === 0;
  const details = point.cardDetails ?? [];
  if (point.cardDetails === undefined) {
    if (point.dormitoryType) details.push(`Тип общежития: ${point.dormitoryType}`);
    if (point.isTestData) details.push('Тестовый объект');
    details.push(`Координаты: ${point.coords[1].toFixed(6)}, ${point.coords[0].toFixed(6)}`);
  }
  ui.selectionDetails.replaceChildren(...details.map(detail => {
    const item = document.createElement('li');
    item.textContent = detail;
    return item;
  }));
  ui.selectionCard.hidden = false;

  // Popup привязан к координатам, а его открытие контролирует сценарий selectPoint.
  // Не используем Marker.setPopup: автоматическое переключение Popup конфликтовало бы с повторным выбором.
  const popup = new maplibregl.Popup({
    closeButton: true,
    closeOnClick: false,                    // Клик по маркеру не должен тут же закрыть открывшуюся карточку
    closeOnMove: false,                     // Ручное перемещение карты не снимает выбор
    // Мышь не переносит фокус на крестик; при выборе клавиатурой фокус входит в карточку.
    focusAfterOpen: keyboard,
    className: 'building-popup',
    maxWidth: 'min(360px, calc(100vw - 32px))',
    offset: 28
  });
  buildingPopup = popup;
  popup.on('close', () => handleBuildingCardClose(popup));
  popup.setLngLat(point.coords).setDOMContent(ui.selectionCard).addTo(map);    // Размещает Popup на карте
  // Escape закрывает карточку тем же способом, что крестик, и не управляет камерой.
  popup.getElement().addEventListener('keydown', event => {
    if (event.key !== 'Escape') return;
    event.preventDefault();    // Отменяет стандартное действие браузера для Escape
    event.stopPropagation();   // Останавливает дальнейшее распространение события
    popup.remove();
  });
}

// Карточка парковки использует общий шаблон и добавляет только заполненные поля.
function createParkingCard(feature, coordinates) {
  const properties = feature.properties;
  const tariffs = properties.tariffs;
  const details = [`ID записи: ${properties.id}`];

  // Нулевые значения оставляем: в источнике они могут означать бесплатную услугу или отсутствие мест.
  if (properties.capacity !== null && properties.capacity !== undefined) {
    details.push(`Вместимость: ${properties.capacity} мест`);
  }
  if (properties.disabledCapacity !== null && properties.disabledCapacity !== undefined) {
    details.push(`Места для людей с инвалидностью: ${properties.disabledCapacity}`);
  }
  if (tariffs.hourly.length > 0) {
    details.push(`Почасовой тариф: ${tariffs.hourly.map(price => `${price} ₽/ч`).join(', ')}`);
  }
  if (tariffs.firstMinutes.length > 0) {
    details.push(`Первые минуты: ${tariffs.firstMinutes.map(tariff => `${tariff.minutes} мин — ${tariff.price} ₽`).join('; ')}`);
  }
  if (tariffs.restOfDay.length > 0) {
    details.push(`До конца дня: ${tariffs.restOfDay.map(price => `${price} ₽`).join(', ')}`);
  }

  return {
    kind: 'Автостоянка',
    cardTitle: properties.zone ? `Парковочная зона №${properties.zone}` : `Парковка №${properties.id}`,
    cardDetails: details,
    coords: coordinates ?? properties.center
  };
}

function openParkingCard(feature, coordinates) {
  hasInteracted = true;
  autoFitOnResize = false;
  hideFilterNotice();
  clearPointSelection();
  openBuildingCard(createParkingCard(feature, coordinates));
}

// Находит середину самого длинного пути по длине в метрах и строит короткий сегмент вдоль него.
function getParkingOvalCoordinates(feature) {
  const paths = feature.geometry.coordinates;
  const segmentLength = (start, end) => {
    const latitude = (start[1] + end[1]) / 2;
    const longitudeScale = Math.cos(latitude * Math.PI / 180);
    return Math.hypot((end[0] - start[0]) * longitudeScale, end[1] - start[1]) * 111320;
  };
  const getPathLength = path => path.slice(1).reduce((length, point, index) => (
    length + segmentLength(path[index], point)
  ), 0);
  const path = paths.reduce((longest, candidate) => (
    getPathLength(candidate) > getPathLength(longest) ? candidate : longest
  ), paths[0]);
  const totalLength = getPathLength(path);
  let distanceToMiddle = totalLength / 2;
  let start = path[0];
  let end = path[1];

  for (let index = 1; index < path.length; index++) {
    const currentLength = segmentLength(path[index - 1], path[index]);
    if (distanceToMiddle <= currentLength) {
      start = path[index - 1];
      end = path[index];
      break;
    }
    distanceToMiddle -= currentLength;
  }

  const currentLength = segmentLength(start, end);
  const ratio = currentLength === 0 ? 0 : distanceToMiddle / currentLength;
  const middle = [
    start[0] + (end[0] - start[0]) * ratio,
    start[1] + (end[1] - start[1]) * ratio
  ];
  const latitude = middle[1] * Math.PI / 180;
  const longitudeScale = Math.cos(latitude);
  const east = (end[0] - start[0]) * longitudeScale;
  const north = end[1] - start[1];
  const directionLength = Math.hypot(east, north) || 1;
  // Половина длины сегмента ограничена длиной парковки, чтобы короткий объект не получил слишком длинный овал.
  const halfLength = Math.min(5, totalLength / 2);
  const longitudeOffset = halfLength * east / directionLength / (111320 * longitudeScale);
  const latitudeOffset = halfLength * north / directionLength / 111320;

  return [
    [middle[0] - longitudeOffset, middle[1] - latitudeOffset],
    [middle[0] + longitudeOffset, middle[1] + latitudeOffset]
  ];
}

// Закрытие карточки.
function closeBuildingCard() {
  // Очищаем ссылку ДО remove()
  const popup = buildingPopup;
  buildingPopup = null;
  popup?.remove();
  ui.selectionCard.hidden = true;
  ui.selectionKind.textContent = '';
  ui.selectionTitle.textContent = '';
  ui.selectionAddress.textContent = '';
  ui.selectionAddress.hidden = false;
  ui.selectionDetails.replaceChildren();
}

// Обрабатывает стандартный крестик Popup и внешнее закрытие текущего Popup через remove().
function handleBuildingCardClose(popup) {
  // Игнорируем close уже заменённой или программно закрытой карточки.
  if (buildingPopup !== popup) return;
  const point = selectedPoint;
  const restoreFocus = popup.getElement()?.contains(document.activeElement)
    || document.activeElement === document.body;
  buildingPopup = null;
  // Закрытие карточки не восстанавливает обзор и не меняет камеру.
  clearPointSelection();
  // После удаления Popup возвращаем клавиатурный фокус к его маркеру, не прокручивая страницу.
  if (restoreFocus && point !== null) markerElements.get(point.id)?.focus({ preventScroll: true });
}

// Выбранные маркеры.
function renderPointSelection() {
  markerElements.forEach((element, id) => {
    element.classList.toggle('marker--selected', id === selectedPoint?.id);
  });
}

// Обновление состояния кнопок фильтров в интерфейсе.
function renderFilterButtons() {
  filterControls.forEach(({ section, allButton, itemButtons }, kind) => {
    const active = activeFilters.has(kind);
    const selected = activeFilters.get(kind);    // null означает «все», Set — выбранные вложенные пункты
    allButton.setAttribute('aria-pressed', String(active && selected === null));     // Кнопка «Все»
    section.dataset.active = String(active);    // Контейнер группы
    itemButtons.forEach((button, value) => {
      button.setAttribute('aria-pressed', String(active && selected !== null && selected.has(value)));
    });     // Отдельные кнопки вариантов
  });
  ui.resetFilters.disabled = !hasActiveFilters();    // Кнопка сброса отключается, если активных фильтров нет
}

// Снимает выбор точки и закрывает Popup без изменения центра и масштаба карты.
// Остановка отменяет только незавершённое приближение и отложенное открытие карточки.
function clearPointSelection() {
  stopCameraMovement();
  selectedPoint = null;
  closeBuildingCard();
  renderPointSelection();
}

// СЦЕНАРИИ, составленные из базовых операций.

// Функция проверяет, подходит ли конкретная точка под выбранные фильтры.
// ИЛИ между типами и ИЛИ между вложенными пунктами; факультеты уточняют только кампусы.
function pointMatchesActiveFilters(point) {
  return matchesFilters(point, activeFilters, filterGroups);
}

// Проверка выбран ли хотя бы 1 фильтр.
function hasActiveFilters() {
  return activeFilters.size > 0;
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

// Полный сценарий выбора точки: выделить → приблизить → открыть карточку.
function selectPoint(point, { keyboard = false } = {}) {
  if (!pointMatchesActiveFilters(point)) return;

  hasInteracted = true;
  autoFitOnResize = false;
  hideFilterNotice();
  stopCameraMovement();
  selectedPoint = point;
  closeBuildingCard();        // Закрываем карточку
  renderPointSelection();     // Выделяем маркер
  zoomToPoint(point, () => {
    // Открытие карточки, если мы долетели до точки.
    if (selectedPoint === point) openBuildingCard(point, { keyboard });
  });
}

// Обновляет интерфейс фильтров и маркеров без автоматического движения камеры.
function renderFilterState() {
  renderFilterButtons();
  renderMarkerVisibility();
  const visiblePoints = getFilteredPoints();
  ui.resultCount.textContent = `Показано объектов: ${visiblePoints.length} из ${markerPoints.length}`;
  return visiblePoints;
}

// Применяет новое действие фильтрации: одна точка выбирается автоматически, несколько показываются группой.
function applyActiveFilters() {
  clearPointSelection();
  const visiblePoints = renderFilterState();
  if (visiblePoints.length === 1) {
    selectPoint(visiblePoints[0]);
  } else {
    fitMapToPoints(visiblePoints);
  }
}

// Показывает краткое уведомление, не препятствующее управлению картой.
function showFilterNotice(text) {
  hideFilterNotice();
  ui.filterNotice.textContent = text;
  ui.filterNotice.hidden = false;
  noticeTimeout = setTimeout(hideFilterNotice, 5000);
}

// Закрывает уведомление и отменяет отложенное скрытие предыдущего сообщения.
function hideFilterNotice() {
  if (noticeTimeout !== null) clearTimeout(noticeTimeout);
  noticeTimeout = null;
  ui.filterNotice.hidden = true;
  ui.filterNotice.textContent = '';
}

// Проверяет особую ситуацию: когда один объект может содержать несколько факультетов.
function sharedCampusNotice(kind, value, nextFilters) {
  if (kind !== 'Кампус' || value === undefined) return null;
  const previous = activeFilters.get(kind);
  const next = nextFilters.get(kind);
  if (!(previous instanceof Set) || !(next instanceof Set) || previous.has(value) || !next.has(value)) return null;
  const campus = markerPoints.find(point => point.kind === kind && point.faculties?.includes(value)
    && point.faculties.some(faculty => previous.has(faculty)));
  if (!campus) return null;
  return `Выбранные факультеты находятся в одном кампусе: ${campus.address}. Поэтому новая точка на карте не появляется.`;
}

// Изменение фильтров обновляет вид без снимков камеры или стека возврата.
function changeFilters(nextFilters, { kind, value } = {}) {
  const notice = sharedCampusNotice(kind, value, nextFilters);
  hasInteracted = true;
  hideFilterNotice();
  activeFilters = nextFilters;
  applyActiveFilters();
  if (notice !== null) showFilterNotice(notice);
}

// Сброс фильтров вновь показывает все объекты, сохраняя угол обзора пользователя.
function resetFilters() {
  if (!hasActiveFilters()) return;
  changeFilters(new Map());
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
ui.resetFilters.addEventListener('click', resetFilters);

// Кнопки создаются через textContent: адреса и названия из данных не становятся HTML.
function createFilterButton(label, onClick) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'filter-option';
  const text = document.createElement('span');
  text.textContent = label;
  button.append(text);
  button.setAttribute('aria-pressed', 'false');
  button.addEventListener('click', onClick);
  return button;
}

// Раскрытие раздела меняет только интерфейс; ветка включается кнопкой «все» или вложенным пунктом.
filterGroups.forEach(group => {
  const section = document.createElement(group.items.length > 0 ? 'details' : 'div');
  section.className = 'filter-section';
  section.dataset.kind = group.kind;
  const allButton = createFilterButton(group.items.length > 0 ? group.allLabel : group.label,
    () => changeFilters(toggleFilterGroup(activeFilters, group.kind)));
  allButton.dataset.filterAll = group.kind;
  const itemButtons = new Map();

  if (group.items.length > 0) {
    const summary = document.createElement('summary');
    const label = document.createElement('span');
    label.textContent = group.label;
    summary.append(label);
    const list = document.createElement('div');
    list.className = 'filter-options';
    list.setAttribute('role', 'group');
    list.setAttribute('aria-label', group.label);
    allButton.classList.add('filter-option--all');
    list.append(allButton);
    group.items.forEach(item => {
      const button = createFilterButton(item.value,
        () => changeFilters(toggleFilterItem(activeFilters, group.kind, item.value), { kind: group.kind, value: item.value }));
      button.dataset.filterKind = group.kind;
      button.dataset.filterValue = item.value;
      itemButtons.set(item.value, button);
      list.append(button);
    });
    section.append(summary, list);
    section.open = group.kind === 'Кампус';
  } else {
    section.classList.add('filter-section--single');
    section.append(allButton);
  }

  (group.items.length > 0 ? ui.filterGroups : ui.singleFilterGroups).append(section);
  filterControls.set(group.kind, { section, allButton, itemButtons });
});
// Если в будущем одиночных категорий не останется, пустой раздел скрывается.
ui.singleFilterGroups.parentElement.hidden = ui.singleFilterGroups.children.length === 0;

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
  marker.on('click', event => selectPoint(point, { keyboard: event.originalEvent?.detail === 0 }));
});

// Отменяем ожидание Popup ДО того, как жест пользователя остановит анимацию и породит moveend.
const mapContainer = map.getContainer();
const interruptCamera = event => {
  // Нажатие на управляющие элементы и маркеры само обработает выбор или движение камеры.
  if (event?.target?.closest('button, input, textarea, select, [contenteditable="true"]')) return;
  hasInteracted = true;
  autoFitOnResize = false;
  stopCameraMovement();
};
mapContainer.addEventListener('pointerdown', interruptCamera, { capture: true });
mapContainer.addEventListener('wheel', interruptCamera, { capture: true, passive: true });
mapContainer.addEventListener('keydown', event => {
  if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', '+', '-', '=', 'PageUp', 'PageDown'].includes(event.key)) {
    interruptCamera(event);
  }
}, { capture: true });

// Обзор группы подстраивается под новый размер окна без открытия карточек.
map.on('resize', () => {
  if (autoFitOnResize && selectedPoint === null) {
    fitMapToPoints(autoFitPoints);
  }
});

// При первом открытии подбираем вид по реальным координатам ВСЕХ объектов, а не по фиксированному zoom.
map.on('load', () => {
  // Геометрии парковок живут в отдельном GeoJSON-источнике и не зависят от фильтров маркеров.
  map.addSource('parking-points', {
    type: 'geojson',
    data: parkingPoints
  });
  // Контуры парковок остаются видимыми при любом масштабе.
  map.addLayer({
    id: 'parking-points',
    type: 'line',
    source: 'parking-points',
    paint: {
      'line-color': '#2e83e4',
      'line-width': 4,
      'line-opacity': 0.9
    }
  });
  // Центральные сегменты служат заметной целью для клика, не меняя исходные контуры.
  const parkingOvals = {
    type: 'FeatureCollection',
    features: parkingPoints.features.map(feature => ({
      type: 'Feature',
      geometry: { type: 'LineString', coordinates: getParkingOvalCoordinates(feature) },
      properties: feature.properties
    }))
  };
  map.addSource('parking-center-ovals', { type: 'geojson', data: parkingOvals });
  // Белая подложка отделяет овал от линии парковки и подложки карты.
  map.addLayer({
    id: 'parking-center-oval-outline',
    type: 'line',
    source: 'parking-center-ovals',
    minzoom: SETTINGS.parkingClickMinZoom,
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: {
      'line-color': '#ffffff',
      'line-width': 8
    }
  });
  map.addLayer({
    id: 'parking-center-ovals',
    type: 'line',
    source: 'parking-center-ovals',
    minzoom: SETTINGS.parkingClickMinZoom,
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: {
      'line-color': '#2e83e4',
      'line-width': 8
    }
  });
  // Карточку открываем только по центральному овалу и только при достаточном приближении.
  map.on('click', event => {
    if (map.getZoom() < SETTINGS.parkingClickMinZoom) return;
    const feature = map.queryRenderedFeatures(event.point, { layers: ['parking-center-ovals'] })[0];
    if (feature) openParkingCard(feature, event.lngLat);
  });

  if (!hasInteracted) fitMapToPoints(allMapPoints, { bearing: 0, pitch: 0, duration: 0 });
});

// На узких экранах фильтры не закрывают почти всю карту при первом показе.
if (window.matchMedia('(max-width: 700px)').matches) setFilterPanelExpanded(false);

renderFilterState();
