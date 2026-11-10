import * as maplibregl from 'https://unpkg.com/maplibre-gl@6.15.0/dist/maplibre-gl.mjs';
import { points } from './points.js';
import { createFilterGroups, toggleFilterGroup, toggleFilterItem, matchesFilters } from './filters.js';

// Все маркеры и вложенные группы фильтров, построенные по данным объектов.
const markerPoints = points;
// Парковки загружаются асинхронно из API; до загрузки используется пустой список.
let parkingPoints = { type: 'FeatureCollection', features: [] };
let parkingMapPoints = [];
let allMapPoints = [...markerPoints];   // Обновится после загрузки парковок.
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
  parkingClickMinZoom: 14.5, // Минимальный зум, при котором доступны интерактивные парковки.
  parkingHoverCloseDelay: 180, // Даём курсору перейти с линии на карточку, прежде чем закрыть её.
  parkingHitRadius: 14, // Размер области выбора в экранных пикселях (для близко расположенных линий).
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
let parkingPopup = null;                    // Отдельная карточка парковки или список выбора.
let parkingPopupMode = null;                // hover, pinned или choice.
let parkingPopupKey = null;                 // Не создаём заново карточку при движении по той же линии.
let parkingCloseTimer = null;
const parkingFeaturesById = new Map();       // Исходные свойства: MapLibre может сериализовать вложенные тарифы в строки.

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
  closeParkingPopup();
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

// Форматируем тарифы с привязкой к дням, часам и виду транспорта.
// Нулевая стоимость действует только в соответствующий период, а не для всей зоны.
function formatParkingPrice(price) {
  if (price === null || price === undefined || price === '') return 'Цена не указана';
  const number = Number(price);
  if (!Number.isFinite(number)) return 'Цена не указана';
  return `${number.toLocaleString('ru-RU')} ₽`;
}

function formatTariffTime(value) {
  if (!value) return 'Время не указано';
  // Для круглосуточного тарифа также показываем конкретные часы.
  if (String(value).toLowerCase() === 'круглосуточно') return '00:00–24:00 · круглосуточно';
  return String(value).replace(/\s*-\s*/g, '–');
}

function formatTariffPeriod(value) {
  const names = { 'будни': 'Будни', 'выходные дни': 'Выходные', 'праздничные дни': 'Праздничные дни' };
  return names[value] ?? value ?? 'Дни не указаны';
}

// Сортируем внутри каждого дня по времени начала: ночь/утро → день → вечер.
// Круглосуточный интервал начинается в 00:00, неизвестное время идёт последним.
function tariffStartMinutes(value) {
  if (String(value).toLowerCase() === 'круглосуточно') return 0;
  const match = /^\s*(\d{1,2}):(\d{2})\s*[-–]/.exec(String(value ?? ''));
  if (!match) return Infinity;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  return hours <= 23 && minutes <= 59 ? hours * 60 + minutes : Infinity;
}

function tariffEndMinutes(value) {
  const match = /[-–]\s*(\d{1,2}):(\d{2})\s*$/.exec(String(value ?? ''));
  if (!match) return Infinity;
  return Number(match[1]) * 60 + Number(match[2]);
}

function sortParkingTariffs(tariffs) {
  const periodOrder = { 'будни': 0, 'выходные дни': 1, 'праздничные дни': 2 };
  return [...tariffs].sort((a, b) =>
    (periodOrder[a.period] ?? 3) - (periodOrder[b.period] ?? 3)
      || tariffStartMinutes(a.timeRange) - tariffStartMinutes(b.timeRange)
      || tariffEndMinutes(a.timeRange) - tariffEndMinutes(b.timeRange));
}

function describeParkingTariff(tariff) {
  if (tariff.type === 'фиксированный тариф' && tariff.hourPrice != null) {
    return `${formatParkingPrice(tariff.hourPrice)}/ч`;
  }

  const parts = [];
  if (tariff.firstMinutesNumber != null && tariff.firstMinutesPrice != null) {
    parts.push(`Первые ${tariff.firstMinutesNumber} мин — ${formatParkingPrice(tariff.firstMinutesPrice)}`);
  }
  if (tariff.firstHoursNumber != null && tariff.firstHoursPrice != null) {
    parts.push(`Первые ${tariff.firstHoursNumber} ч — ${formatParkingPrice(tariff.firstHoursPrice)}`);
  }
  if (tariff.followingHoursNumber != null && tariff.followingHoursPrice != null) {
    parts.push(`Следующие ${tariff.followingHoursNumber} ч — ${formatParkingPrice(tariff.followingHoursPrice)}`);
  }
  if (tariff.restOfTheDayPrice != null) {
    parts.push(`Остаток дня — ${formatParkingPrice(tariff.restOfTheDayPrice)}`);
  }
  if (parts.length === 0 && tariff.hourPrice != null) {
    parts.push(`${formatParkingPrice(tariff.hourPrice)}/ч`);
  }
  return parts.join('; ') || 'Стоимость не указана';
}

// Значения городского API помещаем только в textContent (никогда не в innerHTML).
function parkingElement(tag, className, content) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (content !== undefined && content !== null) element.textContent = String(content);
  return element;
}

// SVG-иконки создаём локально, без внешних библиотек или шрифтов.
const PARKING_VEHICLE_ICONS = {
  'Легковой автомобиль': ['M5 17h14', 'M5 17l-1 2v1', 'M19 17l1 2v1', 'M5 17V11l2-5h10l2 5v6', 'M5 11h14', 'M8 14h.01', 'M16 14h.01', 'M7 20v1', 'M17 20v1'],
  'Мотоцикл': ['M4.5 17.5a2.5 2.5 0 1 0 5 0 2.5 2.5 0 1 0-5 0', 'M14.5 17.5a2.5 2.5 0 1 0 5 0 2.5 2.5 0 1 0-5 0', 'M7 17.5l3-6h4l3 6', 'M11 17.5l-3-4', 'M14 11.5l2-2h2', 'M11 11.5H8'],
  'Грузовой автомобиль': ['M3 7h11v11H3z', 'M14 11h4l3 3v4h-7z', 'M5.5 18a2 2 0 1 0 4 0 2 2 0 0 0-4 0', 'M16.5 18a2 2 0 1 0 4 0 2 2 0 0 0-4 0']
};

function vehicleIcon(vehicle) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', '24');
  svg.setAttribute('height', '24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.8');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  const lines = PARKING_VEHICLE_ICONS[vehicle] ?? PARKING_VEHICLE_ICONS['Легковой автомобиль'];
  for (const d of lines) {
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', d);
    svg.append(path);
  }
  return svg;
}

function createParkingCard(feature) {
  const properties = feature.properties ?? {};
  const tariffs = Array.isArray(properties.tariffs) ? properties.tariffs : [];
  const byVehicle = new Map();
  for (const tariff of tariffs) {
    const vehicle = tariff.vehicleType || 'Тип транспорта не указан';
    if (!byVehicle.has(vehicle)) byVehicle.set(vehicle, []);
    byVehicle.get(vehicle).push(tariff);
  }
  const vehicles = [...byVehicle.keys()].sort((a, b) =>
    (a === 'Легковой автомобиль' ? -1 : b === 'Легковой автомобиль' ? 1 : a.localeCompare(b, 'ru')));

  const card = parkingElement('section', 'parking-card');
  const header = parkingElement('header', 'parking-card__header');
  const heading = parkingElement('div', 'parking-card__heading');
  heading.append(parkingElement('h2', 'parking-card__title', properties.zone
    ? `Парковочная зона №${properties.zone}` : `Парковка №${properties.id ?? '—'}`));
  const vehicleCaption = parkingElement('p', 'parking-card__subtitle', 'Городская парковка');
  heading.append(vehicleCaption);
  header.append(heading);

  const info = parkingElement('div', 'parking-card__info');
  if (properties.address) {
    const address = parkingElement('div', 'parking-card__detail');
    address.append(parkingElement('span', 'parking-card__detail-label', 'Адрес'));
    address.append(parkingElement('span', 'parking-card__detail-value', properties.address));
    info.append(address);
  }
  if (properties.capacity != null) {
    const capacity = parkingElement('div', 'parking-card__detail');
    capacity.append(parkingElement('span', 'parking-card__detail-label', 'Парковочных мест'));
    capacity.append(parkingElement('span', 'parking-card__detail-value', properties.capacity));
    info.append(capacity);
  }
  if (properties.disabledCapacity != null) {
    info.append(parkingElement('p', 'parking-card__accessibility',
      `Из них для людей с инвалидностью: ${properties.disabledCapacity}`));
  }

  const rates = parkingElement('section', 'parking-card__rates');
  rates.append(parkingElement('h3', 'parking-card__section-heading', 'Стоимость парковки'));
  const rateContent = parkingElement('div', 'parking-card__rate-content');
  rateContent.setAttribute('aria-live', 'polite');
  rates.append(rateContent);

  function showVehicle(vehicle) {
    vehicleCaption.textContent = vehicle;
    rateContent.replaceChildren();
    const uniqueRows = new Set();
    let currentPeriod = null;
    let dayRows = null;
    for (const tariff of sortParkingTariffs(byVehicle.get(vehicle) ?? [])) {
      const period = formatTariffPeriod(tariff.period);
      const time = formatTariffTime(tariff.timeRange);
      const price = describeParkingTariff(tariff);
      const rowKey = JSON.stringify([period, time, tariff.type, price]);
      if (uniqueRows.has(rowKey)) continue;
      uniqueRows.add(rowKey);
      if (currentPeriod !== period) {
        currentPeriod = period;
        const day = parkingElement('section', 'parking-card__day');
        day.append(parkingElement('h4', 'parking-card__day-title', period));
        dayRows = parkingElement('div', 'parking-card__tariffs');
        day.append(dayRows);
        rateContent.append(day);
      }
      const row = parkingElement('div', 'parking-card__tariff');
      if (tariff.type === 'дифференцированный тариф' || price.length > 22) {
        row.classList.add('parking-card__tariff--complex');
      }
      row.append(parkingElement('span', 'parking-card__time', time));
      const priceNode = parkingElement('span', 'parking-card__price', price);
      if (tariff.hourPrice != null && Number(tariff.hourPrice) === 0) {
        priceNode.title = 'Бесплатно в указанный период';
      }
      row.append(priceNode);
      dayRows.append(row);
    }
    if (!uniqueRows.size) rateContent.append(parkingElement('p', 'parking-card__empty', 'Тарифы для этого транспорта не указаны'));
  }

  // В правом углу — одна кнопка с текущим транспортом. Нажатие открывает
  // крупные варианты для выбора; крестик MapLibre остаётся отдельной кнопкой.
  if (vehicles.length > 1) {
    const toggle = parkingElement('button', 'parking-card__vehicle-toggle');
    toggle.type = 'button';
    toggle.setAttribute('aria-haspopup', 'true');
    toggle.setAttribute('aria-expanded', 'false');
    const menu = parkingElement('div', 'parking-card__vehicle-menu');
    menu.setAttribute('role', 'group');
    menu.setAttribute('aria-label', 'Выберите вид транспорта');
    menu.hidden = true;
    const closeMenu = () => {
      menu.hidden = true;
      toggle.setAttribute('aria-expanded', 'false');
    };
    function setVehicle(vehicle) {
      toggle.replaceChildren(vehicleIcon(vehicle));
      toggle.setAttribute('aria-label', `Транспорт: ${vehicle}. Выбрать другой`);
      toggle.title = `Транспорт: ${vehicle}. Нажмите, чтобы выбрать другой`;
      showVehicle(vehicle);
      for (const option of menu.children) {
        const selected = option.dataset.vehicle === vehicle;
        option.setAttribute('aria-pressed', String(selected));
      }
      closeMenu();
    }
    for (const vehicle of vehicles) {
      const option = parkingElement('button', 'parking-card__vehicle-option');
      option.type = 'button';
      option.dataset.vehicle = vehicle;
      option.append(vehicleIcon(vehicle), parkingElement('span', '', vehicle));
      option.addEventListener('click', event => {
        event.stopPropagation();
        setVehicle(vehicle);
        toggle.focus();
      });
      menu.append(option);
    }
    toggle.addEventListener('click', event => {
      event.stopPropagation();
      menu.hidden = !menu.hidden;
      toggle.setAttribute('aria-expanded', String(!menu.hidden));
    });
    card.addEventListener('keydown', event => {
      if (event.key !== 'Escape' || menu.hidden) return;
      event.preventDefault();
      event.stopPropagation();
      closeMenu();
      toggle.focus();
    });
    // Клик в другом месте карточки закрывает только меню выбора транспорта.
    card.addEventListener('click', event => {
      if (!menu.hidden && !menu.contains(event.target) && !toggle.contains(event.target)) closeMenu();
    });
    header.append(toggle, menu);
    setVehicle(vehicles[0]);
  } else if (vehicles.length === 1) {
    // Если есть только один вид транспорта, показываем иконку без ложной интерактивности.
    const icon = parkingElement('span', 'parking-card__vehicle-static');
    icon.title = vehicles[0];
    icon.append(vehicleIcon(vehicles[0]));
    header.append(icon);
    showVehicle(vehicles[0]);
  } else {
    rateContent.append(parkingElement('p', 'parking-card__empty', 'Информация о стоимости отсутствует'));
  }
  card.append(header);
  if (info.children.length) card.append(info);
  card.append(rates);
  return card;
}
function cancelParkingHoverClose() {
  if (parkingCloseTimer !== null) clearTimeout(parkingCloseTimer);
  parkingCloseTimer = null;
}

function closeParkingPopup() {
  cancelParkingHoverClose();
  const popup = parkingPopup;
  parkingPopup = null;
  parkingPopupKey = null;
  parkingPopupMode = null;
  if (map.getLayer('parking-points-active')) {
    map.setFilter('parking-points-active', ['==', ['get', 'id'], '__none__']);
  }
  popup?.remove();
}

function scheduleParkingHoverClose() {
  if (parkingPopupMode !== 'hover') return;
  cancelParkingHoverClose();
  parkingCloseTimer = setTimeout(() => {
    parkingCloseTimer = null;
    if (parkingPopupMode === 'hover') closeParkingPopup();
  }, SETTINGS.parkingHoverCloseDelay);
}

// Карточки парковок живут отдельно от карточек зданий: наведение не снимает выбор кампуса.
function showParkingPopup(content, coordinates, mode, key) {
  closeParkingPopup();
  const popup = new maplibregl.Popup({
    closeButton: true,
    closeOnClick: false,
    closeOnMove: false,
    focusAfterOpen: false,
    className: 'parking-popup',
    maxWidth: 'min(430px, calc(100vw - 20px))',
    offset: 18
  });
  parkingPopup = popup;
  parkingPopupMode = mode;
  parkingPopupKey = key;
  if (key !== null && map.getLayer('parking-points-active')) {
    map.setFilter('parking-points-active', ['==', ['get', 'id'], Number.isNaN(Number(key)) ? key : Number(key)]);
  }
  popup.on('close', () => {
    if (parkingPopup === popup) {
      parkingPopup = null;
      parkingPopupMode = null;
      parkingPopupKey = null;
      cancelParkingHoverClose();
      if (map.getLayer('parking-points-active')) {
        map.setFilter('parking-points-active', ['==', ['get', 'id'], '__none__']);
      }
    }
  });
  popup.setLngLat(coordinates).setDOMContent(content).addTo(map);
  const element = popup.getElement();
  element.addEventListener('mouseenter', cancelParkingHoverClose);
  element.addEventListener('mouseleave', scheduleParkingHoverClose);
  element.addEventListener('keydown', event => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    closeParkingPopup();
  });
}

function getParkingFeature(feature) {
  const original = parkingFeaturesById.get(String(feature.properties?.id));
  if (original) return original;
  // Запасной путь для сторонних источников, в которых MapLibre превратил массив в JSON-строку.
  const properties = { ...feature.properties };
  if (typeof properties.tariffs === 'string') {
    try { properties.tariffs = JSON.parse(properties.tariffs); }
    catch { properties.tariffs = []; }
  }
  return { ...feature, properties };
}

function openParkingCard(feature, coordinates, { hover = false } = {}) {
  const original = getParkingFeature(feature);
  const key = String(original.properties?.id);
  const mode = hover ? 'hover' : 'pinned';
  if (hover && parkingPopupMode === 'pinned') return;
  if (hover && parkingPopupMode === 'hover' && parkingPopupKey === key) {
    cancelParkingHoverClose();
    return;
  }
  if (!hover) {
    hasInteracted = true;
    autoFitOnResize = false;
    hideFilterNotice();
    clearPointSelection();
  }
  showParkingPopup(createParkingCard(original), coordinates, mode, key);
}

// Вычисляем точное расстояние до линии в пикселях, а не выбираем случайный
// первый объект MapLibre: соседние парковки могут попадать в одну область клика.
function distanceToParkingLine(feature, point) {
  const geometry = feature.geometry ?? {};
  const paths = geometry.type === 'MultiLineString' ? geometry.coordinates
    : geometry.type === 'LineString' ? [geometry.coordinates] : [];
  let closest = Infinity;
  for (const path of paths) {
    for (let index = 1; index < path.length; index++) {
      const start = map.project(path[index - 1]);
      const end = map.project(path[index]);
      const dx = end.x - start.x;
      const dy = end.y - start.y;
      const ratio = dx * dx + dy * dy === 0 ? 0 : Math.max(0, Math.min(1,
        ((point.x - start.x) * dx + (point.y - start.y) * dy) / (dx * dx + dy * dy)));
      closest = Math.min(closest, Math.hypot(point.x - start.x - ratio * dx, point.y - start.y - ratio * dy));
    }
  }
  return closest;
}

function getParkingCandidates(point, { touch = false } = {}) {
  const radius = touch ? 20 : SETTINGS.parkingHitRadius;
  const bounds = [[point.x - radius, point.y - radius], [point.x + radius, point.y + radius]];
  // Выбираем геометрию видимой линии внутри расширенного прямоугольника.
  // Даже если курсор попал рядом с линией, расстояние уточняется в пикселях ниже.
  const rendered = map.queryRenderedFeatures(bounds, { layers: ['parking-points'] });
  const found = new Map();
  for (const candidate of rendered) {
    const feature = getParkingFeature(candidate);
    const key = String(feature.properties?.id);
    const distance = distanceToParkingLine(feature, point);
    if (distance > radius) continue;
    if (!found.has(key) || distance < found.get(key).distance) found.set(key, { feature, distance });
  }
  return [...found.values()].sort((a, b) => a.distance - b.distance);
}

function openParkingChoice(candidates, coordinates) {
  hasInteracted = true;
  autoFitOnResize = false;
  hideFilterNotice();
  clearPointSelection();
  const content = parkingElement('section', 'parking-choice');
  content.append(parkingElement('h2', 'parking-choice__title', 'Здесь несколько парковок'));
  content.append(parkingElement('p', 'parking-choice__hint', 'Выберите нужную парковку:'));
  const list = parkingElement('div', 'parking-choice__list');
  for (const { feature } of candidates) {
    const properties = feature.properties;
    const label = properties.zone
      ? `Зона №${properties.zone}` : `Парковка №${properties.id ?? '—'}`;
    const button = parkingElement('button', 'parking-choice__option');
    button.type = 'button';
    button.append(parkingElement('strong', '', label));
    if (properties.address) button.append(parkingElement('span', '', properties.address));
    button.addEventListener('click', event => {
      event.stopPropagation();
      openParkingCard(feature, coordinates);
    });
    list.append(button);
  }
  content.append(list);
  showParkingPopup(content, coordinates, 'choice', null);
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
  closeParkingPopup();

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
  // Показываем всю линию парковки, без прежних овалов по центру.
  map.addLayer({
    id: 'parking-points',
    type: 'line',
    source: 'parking-points',
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: {
      'line-color': '#2e83e4',
      'line-width': ['interpolate', ['linear'], ['zoom'], 10, 3, 14, 6, 16, 8],
      'line-opacity': 0.86
    }
  });
  // Выделенная линия использует фильтр по ID и не перекрывает соседние парковки.
  map.addLayer({
    id: 'parking-points-active',
    type: 'line',
    source: 'parking-points',
    minzoom: SETTINGS.parkingClickMinZoom,
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    filter: ['==', ['get', 'id'], '__none__'],
    paint: { 'line-color': '#0e7490', 'line-width': 11, 'line-opacity': 0.9 }
  });

  const resetParkingCursor = () => { map.getCanvas().style.cursor = ''; };
  map.on('mousemove', event => {
    if (map.getZoom() < SETTINGS.parkingClickMinZoom) {
      resetParkingCursor();
      scheduleParkingHoverClose();
      return;
    }
    const candidates = getParkingCandidates(event.point);
    map.getCanvas().style.cursor = candidates.length ? 'pointer' : '';
    if (parkingPopupMode === 'pinned' || parkingPopupMode === 'choice') return;
    if (candidates.length === 0) {
      scheduleParkingHoverClose();
      return;
    }
    openParkingCard(candidates[0].feature, event.lngLat, { hover: true });
  });
  map.on('mouseout', () => {
    resetParkingCursor();
    scheduleParkingHoverClose();
  });
  map.on('zoomstart', () => {
    resetParkingCursor();
    scheduleParkingHoverClose();
  });
  map.on('click', event => {
    if (map.getZoom() < SETTINGS.parkingClickMinZoom) return;
    const candidates = getParkingCandidates(event.point, {
      touch: event.originalEvent?.pointerType === 'touch'
        || Boolean(event.originalEvent?.sourceCapabilities?.firesTouchEvents)
        || window.matchMedia('(pointer: coarse)').matches
    });
    if (candidates.length === 1) openParkingCard(candidates[0].feature, event.lngLat);
    else if (candidates.length > 1) openParkingChoice(candidates, event.lngLat);
  });

  if (!hasInteracted) fitMapToPoints(allMapPoints, { bearing: 0, pitch: 0, duration: 0 });

  // Загружаем парковки из API и обновляем карту после первичной отрисовки.
  fetch('/api/v1/parking-zones/geojson')
    .then(response => {
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return response.json();
    })
    .then(data => {
      parkingPoints = data;
      parkingMapPoints = data.features.map(feature => ({ coords: feature.properties.center }));
      allMapPoints = [...markerPoints, ...parkingMapPoints];

      // Обновляем слои с геометрией.
      parkingFeaturesById.clear();
      for (const feature of parkingPoints.features) {
        parkingFeaturesById.set(String(feature.properties?.id), feature);
      }
      map.getSource('parking-points').setData(parkingPoints);

      // Пересчитываем обзор с учётом загруженных парковок.
      if (!hasInteracted) fitMapToPoints(allMapPoints, { bearing: 0, pitch: 0, duration: 0 });
    })
    .catch(error => {
      console.warn('Не удалось загрузить парковочные зоны:', error);
    });
});

// На узких экранах фильтры не закрывают почти всю карту при первом показе.
if (window.matchMedia('(max-width: 700px)').matches) setFilterPanelExpanded(false);

renderFilterState();
