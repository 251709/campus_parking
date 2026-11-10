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
  parkingClickMinZoom: 16, // Карточки парковок активны только при приближении чуть ближе стандартного зума кампуса (15.5).
  parkingHoverCloseDelay: 180, // Даём курсору перейти с линии на карточку, прежде чем закрыть её.
  parkingHitRadius: 8, // Для мыши ищем парковку непосредственно у курсора, не цепляем далёкие линии.
  parkingTouchHitRadius: 14, // На телефоне область касания шире для удобства.
  parkingMultiRadius: 5, // Список вариантов — лишь когда несколько геометрий действительно почти совпадают.
  parkingMultiTouchRadius: 8,
  parkingMultiMaxZoom: 18.5, // При большом приближении выбираем ближайшую парковку без списка.
  parkingHoverOpenDelay: 420, // Карточка по наведению открывается только после удержания курсора.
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
let parkingChoiceIds = new Set();            // Парковки, для которых сейчас открыт список выбора.
let parkingCloseTimer = null;
let parkingOpenTimer = null;               // Отложенное открытие карточки/списка при наведении.
let parkingPendingHoverKey = null;
// Одновременные варианты выбора используют постоянные цвета на карте и в кнопках.
const PARKING_CHOICE_COLORS = ['#cf3643', '#178451', '#d67b16', '#7952b3', '#d32986', '#008a9c', '#80601e', '#2564bc'];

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
    maxWidth: 'min(440px, calc(100vw - 24px))',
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

// Форматируем тарифы с привязкой к дням, часам и типу транспорта.
// Важно: 0 ₽/ч относится только к конкретному времени и ТС, а не ко всей парковке.
function formatParkingPrice(price) {
  if (price === null || price === undefined || price === '') return 'Цена не указана';
  const number = Number(price);
  if (!Number.isFinite(number)) return 'Цена не указана';
  return number === 0 ? 'Бесплатно' : `${number.toLocaleString('ru-RU')} ₽`;
}

function formatTariffTime(value) {
  if (!value) return 'Время не указано';
  return value === 'круглосуточно' ? 'Круглосуточно' : String(value).replace(/\s*-\s*/g, '–');
}

function formatTariffPeriod(value) {
  const names = { 'будни': 'Будни', 'выходные дни': 'Выходные', 'праздничные дни': 'Праздничные дни' };
  return names[value] ?? value ?? 'Дни не указаны';
}

function describeParkingTariff(tariff) {
  if (tariff.type === 'фиксированный тариф' && tariff.hourPrice !== null && tariff.hourPrice !== undefined) {
    const price = formatParkingPrice(tariff.hourPrice);
    return Number(tariff.hourPrice) === 0 ? price : `${price}/ч`;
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
    const price = formatParkingPrice(tariff.hourPrice);
    parts.push(Number(tariff.hourPrice) === 0 ? price : `${price}/ч`);
  }
  return parts.join('; ') || 'Стоимость не указана';
}

// Только textContent: значения из городского API не должны трактоваться как HTML.
function parkingElement(tag, className, content) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (content !== undefined && content !== null) element.textContent = String(content);
  return element;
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

  const card = parkingElement('section', 'parking-card');
  card.append(parkingElement('h2', 'parking-card__title', properties.zone
    ? `Парковочная зона №${properties.zone}` : `Парковка №${properties.id ?? '—'}`));

  const knownVehicles = ['Легковой автомобиль', 'Мотоцикл', 'Грузовой автомобиль'];
  const visibleVehicles = [
    ...knownVehicles.filter(vehicle => byVehicle.has(vehicle)),
    ...[...byVehicle.keys()].filter(vehicle => !knownVehicles.includes(vehicle))
  ];
  const defaultVehicle = visibleVehicles[0] ?? 'Легковой автомобиль';

  const tabs = parkingElement('div', 'parking-card__tabs');
  const tariffsBox = parkingElement('div', 'parking-card__tariffs');

  const info = parkingElement('div', 'parking-card__info');
  const addressItem = parkingElement('div', 'parking-card__info-item');
  addressItem.append(parkingElement('span', 'parking-card__icon parking-card__icon--pin'));
  const addressText = parkingElement('div', 'parking-card__info-text');
  addressText.append(parkingElement('p', 'parking-card__label', 'Адрес'));
  addressText.append(parkingElement('p', 'parking-card__value', properties.address || 'Адрес не указан'));
  addressItem.append(addressText);
  info.append(addressItem);

  const capacityItem = parkingElement('div', 'parking-card__info-item');
  capacityItem.append(parkingElement('span', 'parking-card__icon parking-card__icon--parking'));
  const capacityText = parkingElement('div', 'parking-card__info-text');
  capacityText.append(parkingElement('p', 'parking-card__label parking-card__label--capacity', properties.capacity != null
    ? `Парковочных мест: ${properties.capacity}` : 'Количество мест не указано'));
  if (properties.disabledCapacity != null) {
    capacityText.append(parkingElement('p', 'parking-card__subvalue', `Из них для людей с инвалидностью: ${properties.disabledCapacity}`));
  }
  capacityItem.append(capacityText);
  info.append(capacityItem);
  card.append(tabs, info, parkingElement('h3', 'parking-card__section-heading', 'Стоимость парковки'), tariffsBox);

  if (!byVehicle.size) {
    tariffsBox.append(parkingElement('p', 'parking-card__empty', 'Информация о стоимости отсутствует'));
    return card;
  }

  const parseMinutes = value => {
    if (!value || value === 'круглосуточно') return -1;
    const match = String(value).match(/(\d{2}):(\d{2})/);
    if (!match) return Number.MAX_SAFE_INTEGER;
    return Number(match[1]) * 60 + Number(match[2]);
  };
  const periodWeight = value => ({ 'будни': 0, 'выходные дни': 1, 'праздничные дни': 2 }[value] ?? 9);
  const sortTariffs = (left, right) => {
    const periodDiff = periodWeight(left.period) - periodWeight(right.period);
    if (periodDiff !== 0) return periodDiff;
    const timeDiff = parseMinutes(left.timeRange) - parseMinutes(right.timeRange);
    if (timeDiff !== 0) return timeDiff;
    return describeParkingTariff(left).localeCompare(describeParkingTariff(right), 'ru');
  };

  let activeVehicle = defaultVehicle;
  const buttons = new Map();

  const renderTariffs = vehicle => {
    tariffsBox.replaceChildren();
    const vehicleTariffs = [...(byVehicle.get(vehicle) ?? [])].sort(sortTariffs);
    const uniqueRows = new Set();
    for (const tariff of vehicleTariffs) {
      const period = formatTariffPeriod(tariff.period);
      const time = formatTariffTime(tariff.timeRange);
      const price = describeParkingTariff(tariff);
      const rowKey = JSON.stringify([period, time, tariff.type, price]);
      if (uniqueRows.has(rowKey)) continue;
      uniqueRows.add(rowKey);
      const row = parkingElement('div', 'parking-card__tariff');
      row.append(
        parkingElement('span', 'parking-card__terms', `${period}, ${time}`),
        parkingElement('span', 'parking-card__price', price)
      );
      tariffsBox.append(row);
    }
    if (!vehicleTariffs.length) {
      tariffsBox.append(parkingElement('p', 'parking-card__empty', 'Для выбранного вида транспорта тарифы не указаны'));
    }
  };

  const setVehicle = vehicle => {
    activeVehicle = vehicle;
    for (const [name, button] of buttons.entries()) {
      button.classList.toggle('is-active', name === vehicle);
      button.setAttribute('aria-pressed', String(name === vehicle));
    }
    renderTariffs(vehicle);
  };

  for (const vehicle of visibleVehicles) {
    const button = parkingElement('button', 'parking-card__tab');
    button.type = 'button';
    button.setAttribute('aria-pressed', 'false');
    button.append(parkingElement('span', 'parking-card__tab-label', vehicle));
    button.addEventListener('click', () => setVehicle(vehicle));
    tabs.append(button);
    buttons.set(vehicle, button);
  }

  setVehicle(activeVehicle);
  return card;
}

// Очищаем подсветку при закрытии любого парковочного Popup.
function clearParkingHighlight() {
  for (const layerId of [
    'parking-points-active', 'parking-areas-active',
    'parking-points-choice', 'parking-areas-choice'
  ]) {
    if (map.getLayer(layerId)) map.setFilter(layerId, ['==', ['get', 'id'], '__none__']);
  }
  // Возвращаем обычный синий цвет после закрытия цветного списка.
  // Основные слои остаются доступными для queryRenderedFeatures при выборе парковок.
  if (map.getLayer('parking-points')) map.setPaintProperty('parking-points', 'line-color', '#2e83e4');
  if (map.getLayer('parking-areas')) map.setPaintProperty('parking-areas', 'fill-color', '#2e83e4');
}

// Один и тот же цвет используется у кнопки и у соответствующей геометрии.
// Для больших групп вычисляем дополнительные оттенки без повторения готовой палитры.
function parkingChoiceColor(index) {
  if (index < PARKING_CHOICE_COLORS.length) return PARKING_CHOICE_COLORS[index];
  const hue = (index * 137.508) % 360;
  const saturation = 0.70;
  const lightness = index % 2 ? 0.36 : 0.46;
  const chroma = (1 - Math.abs(2 * lightness - 1)) * saturation;
  const segment = hue / 60;
  const secondary = chroma * (1 - Math.abs(segment % 2 - 1));
  const channel = segment < 1 ? [chroma, secondary, 0]
    : segment < 2 ? [secondary, chroma, 0]
    : segment < 3 ? [0, chroma, secondary]
    : segment < 4 ? [0, secondary, chroma]
    : segment < 5 ? [secondary, 0, chroma] : [chroma, 0, secondary];
  const offset = lightness - chroma / 2;
  return `#${channel.map(value => Math.round((value + offset) * 255).toString(16).padStart(2, '0')).join('')}`;
}

function parkingId(feature) {
  return feature.properties?.id;
}

function focusParkingGeometry(feature, color = '#0e7490') {
  const id = parkingId(feature);
  if (map.getLayer('parking-points-active')) {
    map.setFilter('parking-points-active', ['==', ['get', 'id'], id]);
    map.setPaintProperty('parking-points-active', 'line-color', color);
  }
  if (map.getLayer('parking-areas-active')) {
    map.setFilter('parking-areas-active', ['==', ['get', 'id'], id]);
    map.setPaintProperty('parking-areas-active', 'fill-color', color);
  }
}

function showChoiceColors(candidates) {
  const ids = candidates.map(({ feature }) => parkingId(feature));
  const colors = ['match', ['get', 'id']];
  for (const [index, id] of ids.entries()) colors.push(id, parkingChoiceColor(index));
  colors.push('#2e83e4');
  // Перекрашиваем и базовые слои для выбранных ID: даже при наложении
  // линий/контуров под активной парковкой не проступает синяя подложка.
  // Не скрываем базовые слои: по ним выполняется поиск соседних парковок.
  if (map.getLayer('parking-points')) map.setPaintProperty('parking-points', 'line-color', colors);
  if (map.getLayer('parking-areas')) map.setPaintProperty('parking-areas', 'fill-color', colors);
  for (const layerId of ['parking-points-choice', 'parking-areas-choice']) {
    if (!map.getLayer(layerId)) continue;
    map.setFilter(layerId, ['in', ['get', 'id'], ['literal', ids]]);
    map.setPaintProperty(layerId, layerId.includes('areas') ? 'fill-color' : 'line-color', colors);
  }
}

function cancelParkingHoverOpen() {
  if (parkingOpenTimer !== null) clearTimeout(parkingOpenTimer);
  parkingOpenTimer = null;
  parkingPendingHoverKey = null;
}

function cancelParkingHoverClose() {
  if (parkingCloseTimer !== null) clearTimeout(parkingCloseTimer);
  parkingCloseTimer = null;
}

function closeParkingPopup() {
  cancelParkingHoverOpen();
  cancelParkingHoverClose();
  const popup = parkingPopup;
  parkingPopup = null;
  parkingPopupKey = null;
  parkingPopupMode = null;
  parkingChoiceIds = new Set();
  clearParkingHighlight();
  popup?.remove();
}

function scheduleParkingHoverClose() {
  if (parkingPopupMode !== 'hover' && parkingPopupMode !== 'choice-hover') return;
  cancelParkingHoverClose();
  parkingCloseTimer = setTimeout(() => {
    parkingCloseTimer = null;
    if (parkingPopupMode === 'hover' || parkingPopupMode === 'choice-hover') closeParkingPopup();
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
    maxWidth: 'min(440px, calc(100vw - 24px))',
    offset: 18
  });
  parkingPopup = popup;
  parkingPopupMode = mode;
  parkingPopupKey = key;
  // Подсветку назначает вызывающая функция: у одиночного объекта она бирюзовая, у списка — разноцветная.
  popup.on('close', () => {
    if (parkingPopup === popup) {
      parkingPopup = null;
      parkingPopupMode = null;
      parkingPopupKey = null;
      cancelParkingHoverClose();
      clearParkingHighlight();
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
  focusParkingGeometry(original);
}

// Из MultiLineString формируем замкнутые контуры для отображения заливки.
// Исходная геометрия парковки не изменяется: контуры существуют только в отдельном слое карты.
// Не замыкаем произвольные разрозненные линии — иначе появятся ложные закрашенные области.
function parkingAreaRings(geometry) {
  if (geometry?.type !== 'MultiLineString') return [];
  const paths = geometry.coordinates.filter(path => Array.isArray(path) && path.length >= 2);
  const samePoint = (a, b) => Math.abs(a[0] - b[0]) < 1e-7 && Math.abs(a[1] - b[1]) < 1e-7;
  const validRing = path => path.length >= 4 && samePoint(path[0], path.at(-1));
  const rings = [];
  const remaining = [];
  for (const path of paths) {
    if (validRing(path)) rings.push(path);
    else remaining.push([...path]);
  }
  // При разбивке границы на несколько LineString соединяем лишь совпадающие концы.
  while (remaining.length) {
    let chain = remaining.shift();
    let attached = true;
    while (attached && !validRing(chain)) {
      attached = false;
      for (let index = 0; index < remaining.length; index++) {
        const path = remaining[index];
        let combined = null;
        if (samePoint(chain.at(-1), path[0])) combined = [...chain, ...path.slice(1)];
        else if (samePoint(chain.at(-1), path.at(-1))) combined = [...chain, ...path.slice(0, -1).reverse()];
        else if (samePoint(chain[0], path.at(-1))) combined = [...path.slice(0, -1), ...chain];
        else if (samePoint(chain[0], path[0])) combined = [...path.slice(1).reverse(), ...chain];
        if (!combined) continue;
        chain = combined;
        remaining.splice(index, 1);
        attached = true;
        break;
      }
    }
    if (validRing(chain)) rings.push(chain);
  }
  return rings;
}

function parkingAreaGeoJSON(features) {
  return {
    type: 'FeatureCollection',
    features: features.flatMap(feature => parkingAreaRings(feature.geometry).map(ring => ({
      type: 'Feature',
      // Формат заливки MapLibre требует замкнутую площадную геометрию.
      // В исходном parking-points объект остаётся MultiLineString.
      geometry: { type: 'Polygon', coordinates: [ring] },
      properties: { id: feature.properties?.id }
    })))
  };
}

// Вычисляем точное расстояние до MultiLineString в пикселях, а не выбираем случайный
// первый объект MapLibre. Замкнутый контур доступен для нажатия также внутри заливки.
function distanceToParkingLine(feature, point) {
  const geometry = feature.geometry ?? {};
  const lines = geometry.type === 'MultiLineString' ? geometry.coordinates
    : geometry.type === 'LineString' ? [geometry.coordinates] : [];
  const inRing = ring => {
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const a = map.project(ring[i]);
      const b = map.project(ring[j]);
      if ((a.y > point.y) !== (b.y > point.y)
          && point.x < (b.x - a.x) * (point.y - a.y) / (b.y - a.y) + a.x) inside = !inside;
    }
    return inside;
  };
  if (parkingAreaRings(geometry).some(inRing)) return 0;
  let closest = Infinity;
  for (const path of lines) {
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
  const radius = touch ? SETTINGS.parkingTouchHitRadius : SETTINGS.parkingHitRadius;
  const bounds = [[point.x - radius, point.y - radius], [point.x + radius, point.y + radius]];
  // Учитываем заливку замкнутых парковочных контуров для нажатия внутри области.
  const rendered = map.queryRenderedFeatures(bounds, { layers: ['parking-points', 'parking-areas'] });
  const found = new Map();
  for (const candidate of rendered) {
    const feature = getParkingFeature(candidate);
    const key = String(feature.properties?.id);
    const distance = distanceToParkingLine(feature, point);
    if (distance > radius) continue;
    if (!found.has(key) || distance < found.get(key).distance) found.set(key, { feature, distance });
  }
  const candidates = [...found.values()].sort((a, b) => a.distance - b.distance);
  if (candidates.length < 2 || map.getZoom() >= SETTINGS.parkingMultiMaxZoom) return candidates.slice(0, 1);
  const multiRadius = touch ? SETTINGS.parkingMultiTouchRadius : SETTINGS.parkingMultiRadius;
  // Второй вариант показываем лишь в непосредственной близости от курсора.
  // Так парковка в 10–14 пикселях от первой не вызывает лишний список.
  const close = candidates.filter(candidate => candidate.distance <= multiRadius);
  return close.length > 1 ? close : candidates.slice(0, 1);
}

function scheduleParkingHoverOpen(candidates, coordinates) {
  // При движении вдоль одной и той же парковки не перезапускаем отсчёт.
  const key = candidates.length > 1
    ? `choices:${candidates.map(({ feature }) => String(parkingId(feature))).sort().join('|')}`
    : `single:${parkingId(candidates[0].feature)}`;
  if (parkingPendingHoverKey === key) return;
  cancelParkingHoverOpen();
  parkingPendingHoverKey = key;
  parkingOpenTimer = setTimeout(() => {
    parkingOpenTimer = null;
    parkingPendingHoverKey = null;
    if (parkingPopupMode === 'pinned' || parkingPopupMode === 'choice') return;
    if (candidates.length > 1) openParkingChoice(candidates, coordinates, { hover: true });
    else openParkingCard(candidates[0].feature, coordinates, { hover: true });
  }, SETTINGS.parkingHoverOpenDelay);
}

function openParkingChoice(candidates, coordinates, { hover = false } = {}) {
  // Фиксируем порядок ID, чтобы при небольшом движении мыши цвета не менялись местами.
  const ordered = [...candidates].sort((a, b) => String(parkingId(a.feature)).localeCompare(String(parkingId(b.feature)), 'ru', { numeric: true }));
  const key = `choices:${ordered.map(({ feature }) => String(parkingId(feature))).join('|')}`;
  const mode = hover ? 'choice-hover' : 'choice';
  if (hover && parkingPopupMode === 'choice-hover' && parkingPopupKey === key) {
    cancelParkingHoverClose();
    return;
  }
  if (!hover) {
    hasInteracted = true;
    autoFitOnResize = false;
    hideFilterNotice();
    clearPointSelection();
  }
  const content = parkingElement('section', 'parking-choice');
  content.append(parkingElement('h2', 'parking-choice__title', 'Здесь несколько парковок'));
  content.append(parkingElement('p', 'parking-choice__hint', 'Цвет кнопки соответствует парковке на карте. Наведите курсор или выберите вариант.'));
  const list = parkingElement('div', 'parking-choice__list');
  const buttons = [];
  for (const [index, { feature }] of ordered.entries()) {
    const properties = feature.properties;
    const label = properties.zone
      ? `Зона №${properties.zone}` : `Парковка №${properties.id ?? '—'}`;
    const button = parkingElement('button', 'parking-choice__option');
    button.type = 'button';
    const color = parkingChoiceColor(index);
    button.style.setProperty('--parking-choice-color', color);
    button.append(parkingElement('span', 'parking-choice__swatch'));
    const labels = parkingElement('span', 'parking-choice__option-text');
    labels.append(parkingElement('strong', '', label));
    if (properties.address) labels.append(parkingElement('span', 'parking-choice__address', properties.address));
    button.append(labels);

    const highlight = () => {
      for (const option of buttons) option.classList.toggle('is-highlighted', option === button);
      focusParkingGeometry(feature, color);
    };
    const unhighlight = () => {
      button.classList.toggle('is-highlighted', false);
      for (const layerId of ['parking-points-active', 'parking-areas-active']) {
        if (map.getLayer(layerId)) map.setFilter(layerId, ['==', ['get', 'id'], '__none__']);
      }
    };
    button.addEventListener('mouseenter', highlight);
    button.addEventListener('mouseleave', unhighlight);
    button.addEventListener('focus', highlight);
    button.addEventListener('blur', unhighlight);
    button.addEventListener('click', event => {
      event.stopPropagation();
      openParkingCard(feature, coordinates);
    });
    buttons.push(button);
    list.append(button);
  }
  content.append(list);
  showParkingPopup(content, coordinates, mode, key);
  parkingChoiceIds = new Set(ordered.map(({ feature }) => String(parkingId(feature))));
  showChoiceColors(ordered);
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
  // Для замкнутых MultiLineString строим отдельную геометрию только для заливки.
  map.addSource('parking-areas', {
    type: 'geojson',
    data: parkingAreaGeoJSON(parkingPoints.features)
  });
  map.addLayer({
    id: 'parking-areas',
    type: 'fill',
    source: 'parking-areas',
    paint: { 'fill-color': '#2e83e4', 'fill-opacity': 0.20 }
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
  // В режиме выбора все совпадающие парковки получают собственные цвета.
  map.addLayer({
    id: 'parking-areas-choice',
    type: 'fill',
    source: 'parking-areas',
    filter: ['==', ['get', 'id'], '__none__'],
    paint: { 'fill-color': '#2e83e4', 'fill-opacity': .29 }
  });
  map.addLayer({
    id: 'parking-points-choice',
    type: 'line',
    source: 'parking-points',
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    filter: ['==', ['get', 'id'], '__none__'],
    paint: { 'line-color': '#2e83e4', 'line-width': 10, 'line-opacity': .95 }
  });
  // Наведение на вариант усиливает именно его заливку и обводку.
  map.addLayer({
    id: 'parking-areas-active',
    type: 'fill',
    source: 'parking-areas',
    filter: ['==', ['get', 'id'], '__none__'],
    paint: { 'fill-color': '#0e7490', 'fill-opacity': .45 }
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
      cancelParkingHoverOpen();
      scheduleParkingHoverClose();
      return;
    }
    const candidates = getParkingCandidates(event.point);
    map.getCanvas().style.cursor = candidates.length ? 'pointer' : '';
    if (parkingPopupMode === 'pinned' || parkingPopupMode === 'choice') {
      cancelParkingHoverOpen();
      return;
    }
    if (candidates.length === 0) {
      cancelParkingHoverOpen();
      scheduleParkingHoverClose();
      return;
    }
    // Открытый список не скачет между вариантами, если курсор чуть сдвинулся.
    if (parkingPopupMode === 'choice-hover'
        && candidates.some(({ feature }) => parkingChoiceIds.has(String(parkingId(feature))))) {
      cancelParkingHoverOpen();
      cancelParkingHoverClose();
      return;
    }
    // Открытую карточку той же парковки не пересоздаём.
    if (parkingPopupMode === 'hover' && candidates.length === 1
        && parkingPopupKey === String(parkingId(candidates[0].feature))) {
      cancelParkingHoverOpen();
      cancelParkingHoverClose();
      return;
    }
    // Отображение только после задержки, а не при каждом mousemove.
    scheduleParkingHoverOpen(candidates, event.lngLat);
  });
  map.on('mouseout', () => {
    resetParkingCursor();
    cancelParkingHoverOpen();
    scheduleParkingHoverClose();
  });
  map.on('zoomstart', () => {
    resetParkingCursor();
    cancelParkingHoverOpen();
    // При изменении масштаба пересчитываем кандидатов с нуля.
    // Иначе старый множественный список мог оставаться на крупном зуме.
    if (parkingPopupMode === 'hover' || parkingPopupMode === 'choice-hover') closeParkingPopup();
  });
  map.on('click', event => {
    cancelParkingHoverOpen();
    if (map.getZoom() < SETTINGS.parkingClickMinZoom) return;
    const candidates = getParkingCandidates(event.point, {
      touch: event.originalEvent?.pointerType === 'touch'
        || Boolean(event.originalEvent?.sourceCapabilities?.firesTouchEvents)
        || window.matchMedia('(pointer: coarse)').matches
    });
    // Клик рядом с несколькими парковками закрепляет показанный список,
    // даже если курсор уже чуть сместился и под ним видна одна линия.
    if (parkingPopupMode === 'choice-hover'
        && candidates.some(({ feature }) => parkingChoiceIds.has(String(parkingId(feature))))) {
      parkingPopupMode = 'choice';
      cancelParkingHoverClose();
      hasInteracted = true;
      autoFitOnResize = false;
      hideFilterNotice();
      clearPointSelection();
      return;
    }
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
      map.getSource('parking-areas').setData(parkingAreaGeoJSON(parkingPoints.features));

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
