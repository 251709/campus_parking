import * as maplibregl from 'https://unpkg.com/maplibre-gl@6.15.0/dist/maplibre-gl.mjs';
import { PARKING_VEHICLES, PARKING_DAYS, timeMinutes, initialTariffContext, parkingTariff, parkingPriceLabel } from './parking-tariffs.js';
import { loadPoints } from './points.js?v=api-20261111';
import { campusSearchCircle } from './parking-geometry.js?v=backend-rings-20261119';
import { createFilterGroups, toggleFilterGroup, toggleFilterItem, matchesFilters } from './filters.js';

// Все маркеры и вложенные группы фильтров, построенные по данным объектов.
let markerPoints = [];
let mapReady = false;
// Один словарь для всех объектов загружается из API и остаётся в памяти при смене выбора.
let parkingsByObjectId = new Map();
let parkingRadiusMeters = null; // Радиус приходит только из выгрузки на бэкенде.

// Возвращает пустую коллекцию гео-объектов GeoJSON FeatureCollection.
const emptyGeoJSON = () => ({ type: 'FeatureCollection', features: [] });
let allMapPoints = [...markerPoints]; // Общий обзор охватывает объекты университета.
let filterGroups = [];

// Настройки карты и анимаций.
const SETTINGS = {
  initialView: {
    center: [37.6176, 55.7558],
    zoom: 10.5,
    bearing: 0,
    pitch: 0
  },
  animationDuration: 900,
  panelAnimationDuration: 500, // Сдвиг панелей немного быстрее приближения к маршруту.
  // Короткий перелёт
  minPointAnimationDuration: 280,
  centerTolerancePixels: 0.5,
  zoomTolerance: 0.001,
  maxPointZoom: 15.5, // Предел для общего кадра парковки и вида до загрузки радиуса.
  selectionClearZoom: 14, // Верхний порог отмены на широких экранах.
  selectionCircleFraction: 0.8, // Диаметр круга относительно минимальной свободной стороны.
  mobileSelectionMinSideRatio: 0.75, // Нижняя граница опорной стороны на узких экранах.
  panelGap: 24,
  parkingHoverCloseDelay: 800, // Даём курсору дойти от парковки до карточки у края экрана.
  parkingHitRadius: 8, // Для мыши ищем парковку непосредственно у курсора, не цепляем далёкие линии.
  parkingTouchHitRadius: 14, // На телефоне область касания шире для удобства.
  parkingMultiRadius: 5, // Список вариантов — лишь когда несколько геометрий действительно почти совпадают.
  parkingMultiTouchRadius: 8,
  parkingMultiMaxZoom: 18.5, // При большом приближении выбираем ближайшую парковку без списка.
  parkingHoverMoveTolerance: 4, // Отсчёт удержания начинается заново после заметного сдвига.
  parkingHoverOpenDelay: 420, // Карточка по наведению открывается только после удержания курсора.
  selectionFadeDuration: 240,
  groupMaxZoom: 14.5
};

// Создание пустой карты.
const map = new maplibregl.Map({
  container: 'map',
  style: 'https://tiles.openfreemap.org/styles/liberty',
  ...SETTINGS.initialView,
  // Подпись стандартного крестика Popup для экранных дикторов.
  locale: { 'Popup.Close': 'Закрыть карточку' },
  attributionControl: { compact: true },
  maxBounds: [[36.8, 55.3], [38.4, 56.1]]
});
// Добавление элементов управления.
map.addControl(new maplibregl.NavigationControl(), 'bottom-right');

// Объект-сборник ссылок на элементы страницы, чтобы остальной код мог управлять интерфейсом через понятные имена.
const ui = {
  mobileSheet: document.querySelector('#mobile-sheet'),
  sheetHandle: document.querySelector('#sheet-handle'),
  parkingSheetSlot: document.querySelector('#parking-sheet-slot'),
  dataStatus: document.querySelector('#data-status'),
  filterPanel: document.querySelector('#filter-panel'),                // Основная панель фильтров
  filterToggle: document.querySelector('#filter-toggle'),              // Кнопка сворачивания раскрытия фильтров
  filterPanelContent: document.querySelector('#filter-panel-content'), // Содержимое панели фильтров
  filterBody: document.querySelector('#filter-body'), // Естественная высота содержимого, независимо от прокрутки.
  objectsMode: document.querySelector('#objects-mode'),
  parkingMode: document.querySelector('#parking-mode'),
  objectFilters: document.querySelector('#object-filters'),
  parkingFilters: document.querySelector('#parking-filters'),
  parkingObjectKind: document.querySelector('#parking-object-kind'),
  parkingObjectAddress: document.querySelector('#parking-object-address'),
  parkingSummary: document.querySelector('#parking-summary'),
  parkingPanelStatus: document.querySelector('#parking-panel-status'),
  parkingRetry: document.querySelector('#parking-retry'),
  parkingFilterControls: document.querySelector('#parking-filter-controls'),
  parkingDisabledOnly: document.querySelector('#parking-disabled-only'),
  parkingDistance: document.querySelector('#parking-distance'),
  parkingDistanceValue: document.querySelector('#parking-distance-value'),
  resetParkingFilters: document.querySelector('#reset-parking-filters'),
  parkingResults: document.querySelector('#parking-results'),
  parkingResultsCount: document.querySelector('#parking-results-count'),
  parkingResultsList: document.querySelector('#parking-results-list'),
  parkingSortDistance: document.querySelector('#parking-sort-distance'),
  parkingSortPrice: document.querySelector('#parking-sort-price'),
  parkingVehicle: document.querySelector('#parking-vehicle'),
  parkingDay: document.querySelector('#parking-day'),
  parkingTime: document.querySelector('#parking-time'),
  parkingPrice: document.querySelector('#parking-price'),
  parkingPriceValue: document.querySelector('#parking-price-value'),
  parkingPriceInfo: document.querySelector('#parking-price-info'),
  parkingPriceNote: document.querySelector('#parking-price-note'),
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
// Подсказка не меняет высоту панели и отступы карты.
const PRICE_HINT_OPEN_DELAY = 400;
const PRICE_HINT_CLOSE_DELAY = 180;
let priceHintTimer = null;

// Обновляет процент заполнения шкалы ползунка для отрисовки активной левой части трека.
function updateRangeProgress(input) {
  if (!input) return;
  const min = Number(input.min) || 0;
  const max = Number(input.max) || 100;
  const val = Number(input.value) || 0;
  const pct = max > min ? Math.max(0, Math.min(100, ((val - min) / (max - min)) * 100)) : 100;
  input.style.setProperty('--range-progress', `${pct}%`);
}

// Скрывает всплывающую подсказку с разъяснением правил расчёта тарифа.
function hidePriceHint() {
  clearTimeout(priceHintTimer);
  priceHintTimer = null;
  ui.parkingPriceNote.hidden = true;
  ui.parkingPriceInfo.setAttribute('aria-expanded', 'false');
}

// Отображает всплывающую подсказку по условиям учёта стоимости парковки.
function showPriceHint() {
  if (ui.parkingFilterControls.disabled) return;
  clearTimeout(priceHintTimer);
  priceHintTimer = null;
  ui.parkingPriceNote.hidden = false;
  ui.parkingPriceInfo.setAttribute('aria-expanded', 'true');
}

// Планирует отложенный показ подсказки стоимости при наведении курсора.
function schedulePriceHint() {
  clearTimeout(priceHintTimer);
  priceHintTimer = null;
  if (ui.parkingPriceNote.hidden) priceHintTimer = setTimeout(showPriceHint, PRICE_HINT_OPEN_DELAY);
}

// Планирует отложенное скрытие подсказки стоимости при уходе курсора с кнопки.
function schedulePriceHintClose() {
  clearTimeout(priceHintTimer);
  priceHintTimer = null;
  // Фокус с клавиатуры удерживает пояснение, пока пользователь не уйдёт с кнопки.
  if (ui.parkingPriceInfo.matches(':focus-visible')) return;
  if (!ui.parkingPriceNote.hidden) priceHintTimer = setTimeout(hidePriceHint, PRICE_HINT_CLOSE_DELAY);
}

// DOM-ссылки и связи «объект - элемент».
const filterControls = new Map();           // Тип здания → заголовок, кнопка «все» и вложенные кнопки
const markerElements = new Map();           // Кнопки маркеров

// Текущее состояние приложения.
let activeFilters = new Map();              // Выбранные ветки и их собственные критерии
// Выбор не определяется наличием Popup или подсветкой при наведении.
const selectionState = {
  objectId: null, parkingId: null, filtersMode: 'objects', route: null,
  parkingFilters: { disabledOnly: false, maxDistanceMeters: null, maxPrice: null, ...initialTariffContext() },
  parkingSort: 'distance'
};
const dataStates = new Map();

// Возвращает объект выбранной точки университета из массива markerPoints или null.
const selectedObject = () => markerPoints.find(point => point.id === selectionState.objectId) ?? null;
let selectionExit = null;
let selectionEntry = null;
let userZoomActive = false;
let userZoomStart = null;
let stoppingCamera = false;
let buildingPopup = null;                   // Текущий Popup; его жизненный цикл отделён от движения камеры
let parkingPopup = null;                    // Отдельная карточка парковки или список выбора.
let parkingPopupMode = null;                // hover, pinned или choice.
let parkingPopupKey = null;                 // Не создаём заново карточку при движении по той же линии.
let parkingChoiceIds = new Set();            // Парковки, для которых сейчас открыт список выбора.
let parkingCloseTimer = null;
let parkingOpenTimer = null;               // Отложенное открытие карточки/списка при наведении.
let parkingPendingHoverKey = null;
let parkingPendingHover = null;
let parkingChoiceFeatures = [];
let parkingFocusedId = null;
// Одновременные варианты выбора используют постоянные цвета на карте и в кнопках.
const PARKING_CHOICE_COLORS = ['#cf3643', '#178451', '#d67b16', '#7952b3', '#d32986', '#008a9c', '#80601e', '#2564bc'];

const parkingFeaturesById = new Map();       // Только прошедшие фильтры парковки: карта, карточки и hit-test.
const parkingPricesById = new Map();
const parkingDistancesById = new Map();     // Пешие расстояния текущего объекта из SQLite, до фильтрации.
const walkingMetricsByObject = new Map();   // Компактные ответы остаются в памяти до перезагрузки страницы.

// Возвращает кэшированные данные пешеходных метрик для текущего выбранного объекта.
const currentWalkingMetrics = () => walkingMetricsByObject.get(String(selectionState.objectId));
let renderedParkingFeatures = [];
let parkingFilterFade = null;

// Автоматический обзор пересчитывается при изменении размера окна, пока пользователь не двигает карту сам.
let autoFitOnResize = true;                 // Определяет, нужно ли автоматически подбирать масштаб карты при изменении размера окна браузера
let autoFitPoints = allMapPoints;           // Сохраняем текущую группу обзора, не снимки камеры
let hasInteracted = false;                  // Показывает, взаимодействовал ли пользователь с картой

// Идентификатор таймера для автоматического скрытия уведомления фильтра.
let noticeTimeout = null;

// Текущая операция движения камеры с подпиской на moveend.
// Одновременно может ожидаться только одно завершение движения камеры.
// Отмена подписки предотвращает открытие карточки после переключения на другой объект.
let lastCameraPadding = null;
let pendingCameraMove = null;               // Объект операции и подписка MapLibre с методом unsubscribe


// Функция отмены текущего перелёта карты.
// Используется для быстрого выбора другой точки, и для смены фильтра в полёте.
function cancelCameraCompletion() {
  const movement = pendingCameraMove;
  pendingCameraMove = null;
  movement?.subscription.unsubscribe();
}

// Функция принудительной остановки текущего перелёта карты.
// Сбрасывает состояние пользовательского зума, отменяет подписку и прерывает анимацию MapLibre.
function stopCameraMovement() {
  // Вызов map.stop() может синхронно породить завершающие события прерванного полёта.
  cancelCameraCompletion();
  userZoomActive = false;
  userZoomStart = null;
  stoppingCamera = true;
  try { map.stop(); } finally { stoppingCamera = false; }
}

// Единая точка запуска анимаций перемещения камеры с гарантированным выполнением колбэка.
// Новую подписку создаём только после остановки предыдущего движения.
// Завершение обрабатывается один раз, включая режим отключённых анимаций (reduced motion)
// и вызовы, не приводящие к фактическому смещению камеры.
// startMovement — функция, инициирующая перемещение камеры (flyTo, fitBounds, easeTo);
// onComplete — необязательная функция, выполняемая после успешного завершения анимации.
function moveCamera(startMovement, onComplete = null) {
  stopCameraMovement();

  // Объект отличает текущий полёт от отменённого, даже при повторном выборе одной точки.
  const movement = { subscription: null, onComplete };
  // Завершение движения может открыть карточку выбранного объекта.
  const finish = event => {
    // Отменённое или уже завершённое движение не должно повторно открывать карточку.
    if (pendingCameraMove !== movement) return;
    pendingCameraMove = null;
    movement.subscription.unsubscribe();
    // Ручное прерывание не считается успешным прибытием к выбранному объекту.
    if (event?.originalEvent) return;
    onComplete?.();
  };

  pendingCameraMove = movement;
  // MapLibre возвращает объект подписки с методом unsubscribe для снятия слушателя.
  movement.subscription = map.on('moveend', finish);
  try {
    startMovement();
    lastCameraPadding = JSON.stringify(getMapPadding());
  } catch (error) {
    // Не оставляем ожидающую карточку и подписку, если запуск движения завершился ошибкой.
    stopCameraMovement();
    throw error;
  }

  if (!map.isMoving()) {
    finish();
  }
}

// Единые отступы для обзора, выбранного объекта и маршрута.
// Рассчитывает внутренние отступы viewport карты (padding) с учётом геометрии
// открытых боковых панелей (фильтров) и всплывающих карточек парковок.
function getMapPadding() {
  const viewport = map.getContainer().getBoundingClientRect();
  const mobile = window.matchMedia('(max-width: 700px)').matches;
  const gap = SETTINGS.panelGap;
  if (mobile) {
    const bottom = Math.min(mobileSheetHeight({ forCamera: true }) + gap, Math.max(gap, viewport.height - 88));
    return { top: gap, right: gap, bottom, left: gap };
  }
  const padding = { top: gap, right: gap, bottom: gap, left: gap };
  if (!ui.filterPanelContent.hidden) {
    const panel = ui.filterPanel.getBoundingClientRect();
    if (mobile) padding.top = Math.max(gap, panel.bottom - viewport.top + gap);
    else padding.left = Math.max(gap, panel.right - viewport.left + gap);
  }
  if (parkingPopup && (parkingPopupMode === 'pinned' || parkingPopupMode === 'choice')) {
    const card = parkingPopup.getElement().getBoundingClientRect();
    if (mobile) padding.bottom = Math.max(gap, viewport.bottom - card.top + gap);
    else padding.right = Math.max(gap, viewport.right - card.left + gap);
  }
  // Даже в очень маленьком окне отступы не должны поглотить весь viewport.
  for (const [start, end, size] of [['left', 'right', viewport.width], ['top', 'bottom', viewport.height]]) {
    const sum = padding[start] + padding[end];
    const limit = Math.max(0, size - 64);
    if (sum > limit) {
      padding[start] *= limit / sum;
      padding[end] *= limit / sum;
    }
  }
  return padding;
}

// Кэш расчёта порогового зума для отмены выбора объекта.
let selectionZoomCache = null;

// Вычисляет пороговый масштаб карты (zoom), при ручном отдалении ниже которого
// выбор объекта университета и связанных парковок автоматически сбрасывается.
// Расчёт ведётся относительно теоретической свободной области экрана с раскрытыми панелями.
// radiusMeters — радиус круговой зоны поиска в метрах.
// Возвращает пороговое значение зума или null при невозможности расчёта.
function getSelectionClearZoom(radiusMeters = parkingRadiusMeters) {
  const point = selectedObject();
  if (!point || !Number.isFinite(radiusMeters) || radiusMeters <= 0) return null;
  const { width, height } = map.getContainer().getBoundingClientRect();
  if (width <= 0 || height <= 0) return null;
  const key = `${width}:${height}:${radiusMeters}:${point.coords[1]}`;
  if (selectionZoomCache?.key === key) return selectionZoomCache.zoom;

  const style = window.getComputedStyle(ui.filterPanel);
  const size = name => parseFloat(style.getPropertyValue(`--${name}`));
  const gap = SETTINGS.panelGap;
  let freeWidth = width - gap * 2;
  let freeHeight = height - gap * 2;
  const mobile = window.matchMedia('(max-width: 700px)').matches;
  if (mobile) {
    // Фильтры и карточка занимают одну панель. Берём её максимальную высоту,
    // даже если сейчас она свёрнута или закрыта.
    freeHeight = height - sheetHeightFor('filters', true) - gap * 2;
  } else {
    const filters = size('filter-panel-edge') + size('filter-panel-width') + 2;
    const card = size('parking-panel-edge')
      + Math.min(size('parking-panel-width'), width * size('parking-panel-width-limit') / 100);
    freeWidth = width - filters - card - gap * 2;
  }
  if (!Number.isFinite(freeWidth) || !Number.isFinite(freeHeight)) return null;
  // Для широкой раскладки сохраняем запас 64 px при очень маленькой свободной области.
  // На телефоне обе панели могут оставить слишком узкую полоску. Она не должна
  // разрешать отдаление до крошечного круга даже при закрытых панелях.
  const minimumSide = mobile ? Math.min(width, height) * SETTINGS.mobileSelectionMinSideRatio : 64;
  const side = Math.max(1, Math.min(width, height, Math.max(minimumSide, Math.min(freeWidth, freeHeight))));
  const bounds = new maplibregl.LngLatBounds();
  campusSearchCircle(point.coords, radiusMeters).geometry.coordinates[0].forEach(coord => bounds.extend(coord));
  const camera = map.cameraForBounds(bounds, {
    padding: {
      left: (width - side) / 2, right: (width - side) / 2,
      top: (height - side) / 2, bottom: (height - side) / 2
    },
    absolutePadding: true, bearing: 0, maxZoom: map.getMaxZoom()
  });
  if (!camera || !Number.isFinite(camera.zoom)) return null;
  const zoom = Math.min(SETTINGS.selectionClearZoom,
    camera.zoom + Math.log2(SETTINGS.selectionCircleFraction));
  selectionZoomCache = { key, zoom };
  return zoom;
}

// Состояние фильтров сохраняется, пока общая мобильная панель показывает карточку.
const sheetState = { filtersExpanded: false, parkingExpanded: false, saved: null, drag: null, ignoreClickUntil: 0 };
let sheetContentObserver = null;

// Проверяет, активен ли узкий экран мобильного устройства (ширина <= 700px).
const isMobileLayout = () => window.matchMedia('(max-width: 700px)').matches;

// Рассчитывает целевую высоту мобильной шторки в зависимости от режима (фильтры или парковка)
// и состояния раскрытия (expanded/compact) на основе CSS-переменных темы.
function sheetHeightFor(view, expanded) {
  const height = map.getContainer().getBoundingClientRect().height;
  const style = window.getComputedStyle(ui.filterPanel);
  const prefix = expanded ? 'expanded' : view === 'parking' ? 'card' : 'compact';
  const percent = parseFloat(style.getPropertyValue(`--sheet-${prefix}-vh`));
  const cap = parseFloat(style.getPropertyValue(`--sheet-${prefix}-cap`));
  return Math.max(80, Math.min(height * percent / 100, cap, height - 96));
}

// Возвращает высоту нижней панели на мобильных экранах.
// forCamera — флаг, указывающий, запрашивается ли высота для расчёта отступа камеры.
function mobileSheetHeight({ forCamera = false } = {}) {
  const card = parkingPopup && (!forCamera || parkingPopupMode === 'pinned' || parkingPopupMode === 'choice');
  if (card) return measuredSheetHeight('parking', sheetState.parkingExpanded);
  return ui.filterPanelContent.hidden ? sheetPeekHeight() : measuredSheetHeight('filters', sheetState.filtersExpanded);
}

// Возвращает размер безопасного отступа снизу (safe area inset) мобильной шторки в пикселях.
function sheetSafeInset() {
  return parseFloat(window.getComputedStyle(ui.mobileSheet).paddingBottom) || 0;
}

// Возвращает минимальную высоту свёрнутой мобильной панели (высоту язычка/ручки с отступом).
function sheetPeekHeight() {
  return 32 + sheetSafeInset();
}

// Находит корневой DOM-элемент содержимого карточки парковки или списка вариантов в переданном Popup.
function parkingSheetContent(popup = parkingPopup) {
  const element = popup?.getElement();
  return element?.querySelector('.parking-card') ?? element?.querySelector('.parking-choice');
}

// Измеряет фактическую высоту содержимого шторки для динамической адаптации высоты панели.
// view — режим отображения ('parking' или 'filters');
// expanded — флаг раскрытого состояния панели.
function measuredSheetHeight(view, expanded) {
  const body = view === 'parking' ? parkingSheetContent() : ui.filterBody;
  const content = body?.getBoundingClientRect().height ?? 0;
  const header = view === 'parking' ? 0 : ui.filterToggle.getBoundingClientRect().height + 12;
  return Math.ceil(Math.min(sheetHeightFor(view, expanded), 24 + header + content + sheetSafeInset()));
}

// Синхронизирует DOM-состояние, CSS-классы, высоту и ARIA-атрибуты мобильной панели.
// Перемещает содержимое всплывающих окон между шторкой и картой в зависимости от типа устройства.
function syncMobileSheet() {
  const mobile = isMobileLayout();
  const card = mobile && Boolean(parkingPopup);
  if (card) hidePriceHint();
  if (parkingPopup) {
    const element = parkingPopup.getElement();
    if (element) {
      const host = mobile ? ui.parkingSheetSlot : map.getContainer();
      if (element.parentElement !== host) host.append(element);
    }
  }
  if (card && !sheetState.saved) {
    sheetState.saved = {
      scrollTop: ui.filterPanelContent.scrollTop, scrollLeft: ui.parkingResultsList.scrollLeft,
      focus: ui.filterPanel.contains(document.activeElement) ? document.activeElement : null
    };
  }
  ui.filterPanel.inert = card;
  ui.filterPanel.setAttribute('aria-hidden', String(card));
  ui.mobileSheet.classList.toggle('mobile-sheet--card', card);
  ui.mobileSheet.classList.toggle('mobile-sheet--dragging', Boolean(sheetState.drag));
  const expanded = card ? sheetState.parkingExpanded : sheetState.filtersExpanded;
  ui.mobileSheet.classList.toggle('mobile-sheet--expanded', expanded);
  ui.mobileSheet.classList.toggle('mobile-sheet--closed', !card && ui.filterPanelContent.hidden);
  const height = mobile ? mobileSheetHeight() : 0;
  ui.mobileSheet.style.setProperty('--sheet-height', `${height}px`);
  ui.mobileSheet.style.setProperty('--filter-sheet-height', `${measuredSheetHeight('filters', sheetState.filtersExpanded)}px`);
  ui.mobileSheet.style.setProperty('--panel-duration', `${SETTINGS.panelAnimationDuration}ms`);
  map.getContainer().style.setProperty('--active-sheet-height', `${height}px`);
  map.getContainer().classList.toggle('map--sheet-expanded', mobile && map.getContainer().getBoundingClientRect().height - height < 240);
  ui.sheetHandle.setAttribute('aria-expanded', String(card ? expanded : !ui.filterPanelContent.hidden));
  ui.sheetHandle.setAttribute('aria-label', expanded ? 'Свернуть панель' : card ? 'Показать подробности парковки' : 'Раскрыть фильтры');
  if (!card && sheetState.saved) {
    const saved = sheetState.saved;
    sheetState.saved = null;
    ui.filterPanelContent.scrollTop = saved.scrollTop;
    ui.parkingResultsList.scrollLeft = saved.scrollLeft;
    if (saved.focus?.isConnected) saved.focus.focus({ preventScroll: true });
  }
}

// Разворачивает или сворачивает мобильную шторку для текущего активного вида.
function setSheetExpanded(expanded) {
  if (!isMobileLayout()) return;
  if (parkingPopup) sheetState.parkingExpanded = expanded;
  else if (ui.filterPanelContent.hidden) {
    if (!expanded) return;
    sheetState.filtersExpanded = false;
    setFilterPanelExpanded(true);
    return;
  }
  else sheetState.filtersExpanded = expanded;
  syncMobileSheet();
  updateMapPadding();
}

// Закрывает мобильную карточку парковки, возвращая панель к фильтрам.
function dismissMobileCard() {
  closeParkingPopup();
}
ui.sheetHandle.addEventListener('click', () => {
  if (Date.now() < sheetState.ignoreClickUntil) return;
  setSheetExpanded(ui.filterPanelContent.hidden && !parkingPopup || !(parkingPopup ? sheetState.parkingExpanded : sheetState.filtersExpanded));
});
ui.sheetHandle.addEventListener('keydown', event => {
  if (event.key === 'Escape') {
    event.preventDefault();
    if (parkingPopup) dismissMobileCard();
    else { setFilterPanelExpanded(false); ui.sheetHandle.focus({ preventScroll: true }); }
    return;
  }
  if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
  event.preventDefault();
  setSheetExpanded(event.key === 'ArrowUp');
});
ui.sheetHandle.addEventListener('pointerdown', event => {
  if (!isMobileLayout() || (event.button !== undefined && event.button !== 0)) return;
  sheetState.drag = { id: event.pointerId, startY: event.clientY, lastY: event.clientY, height: mobileSheetHeight() };
  ui.sheetHandle.setPointerCapture?.(event.pointerId);
  ui.mobileSheet.classList.add('mobile-sheet--dragging');
});
ui.sheetHandle.addEventListener('pointermove', event => {
  const drag = sheetState.drag;
  if (!drag || event.pointerId !== drag.id) return;
  drag.lastY = event.clientY;
  const height = Math.max(sheetPeekHeight(), Math.min(sheetHeightFor('filters', true), drag.height + drag.startY - event.clientY));
  ui.mobileSheet.style.setProperty('--sheet-height', `${height}px`);
  map.getContainer().style.setProperty('--active-sheet-height', `${height}px`);
});
// Завершает жест перетаскивания (drag/swipe) мобильной шторки.
// На основе пройденного расстояния (delta) переключает состояние панели (раскрыть/свернуть/закрыть).
function finishSheetDrag(event) {
  const drag = sheetState.drag;
  if (!drag || event.pointerId !== drag.id) return;
  sheetState.drag = null;
  ui.mobileSheet.classList.toggle('mobile-sheet--dragging', false);
  ui.sheetHandle.releasePointerCapture?.(event.pointerId);
  const delta = drag.startY - (event.clientY ?? drag.lastY);
  if (event.type !== 'pointercancel' && Math.abs(delta) > 32) {
    sheetState.ignoreClickUntil = Date.now() + 350;
    const expanded = parkingPopup ? sheetState.parkingExpanded : sheetState.filtersExpanded;
    if (delta < -80 && !expanded) {
      if (parkingPopup) dismissMobileCard();
      else setFilterPanelExpanded(false);
    } else setSheetExpanded(delta > 0);
  }
  syncMobileSheet();
}
ui.sheetHandle.addEventListener('pointerup', finishSheetDrag);
ui.sheetHandle.addEventListener('pointercancel', finishSheetDrag);

// Рассчитывает оптимальную длительность перелёта камеры до выбранного вида в миллисекундах.
// Учитывает расстояние между центрами, изменение масштаба и разницу внутренних отступов viewport.
// target — целевое состояние камеры { center, zoom, pitch, padding }.
// Возвращает длительность анимации в миллисекундах.
function getPointAnimationDuration(target) {
  const currentCenter = map.project(map.getCenter());
  const targetCenter = map.project(target.center);
  const distance = Math.hypot(targetCenter.x - currentCenter.x, targetCenter.y - currentCenter.y);
  const zoomDifference = Math.abs(map.getZoom() - target.zoom);
  const paddingDifference = Math.max(...Object.keys(target.padding).map(side =>
    Math.abs(map.getPadding()[side] - target.padding[side])));
  if (distance <= SETTINGS.centerTolerancePixels && zoomDifference <= SETTINGS.zoomTolerance
    && paddingDifference <= SETTINGS.centerTolerancePixels && map.getPitch() === target.pitch) return 0;
  const viewport = map.getContainer().getBoundingClientRect();
  const screenSize = Math.max(1, viewport.width, viewport.height);
  const movement = Math.min(1, Math.max(distance / screenSize, paddingDifference / screenSize, zoomDifference / 2));
  return Math.round(Math.max(SETTINGS.minPointAnimationDuration, SETTINGS.animationDuration * movement));
}

// Выполняет плавный перелёт камеры к выбранной точке объекта.
// Если радиус поиска известен, охватывает всю зону поиска; иначе центрирует объект с безопасным зумом.
// point — объект выбранной точки университета;
// onComplete — функция обратного вызова после остановки камеры;
// options.duration — принудительная длительность полёта.
function zoomToPoint(point, onComplete = null, { duration } = {}) {
  moveCamera(() => {
    const bounds = new maplibregl.LngLatBounds();
    const coordinates = parkingRadiusMeters === null ? [point.coords]
      : campusSearchCircle(point.coords, parkingRadiusMeters).geometry.coordinates[0];
    coordinates.forEach(coordinate => bounds.extend(coordinate));
    const target = map.cameraForBounds(bounds, {
      padding: getMapPadding(), absolutePadding: true, bearing: map.getBearing(),
      maxZoom: parkingRadiusMeters === null ? Math.min(map.getZoom(), SETTINGS.maxPointZoom) : map.getMaxZoom()
    });
    if (!target) return;
    target.pitch = 0;
    const flightDuration = window.matchMedia('(prefers-reduced-motion: reduce)').matches
      ? 0 : duration ?? getPointAnimationDuration(target);
    if (flightDuration === 0) map.jumpTo(target);
    else map.flyTo({ ...target, duration: flightDuration });
  }, onComplete);
}

// Пересчитывает положение и масштаб камеры в соответствии с текущим состоянием интерфейса.
// При активном маршруте центрирует маршрут, при выбранном объекте — точку и зону поиска,
// а в общем режиме пересчитывает границы всех объектов.
function refreshMapFrame({ duration = SETTINGS.minPointAnimationDuration } = {}) {
  if (!mapReady) return;
  if (selectionState.route) { fitSelectedParking({ duration }); return; }
  const point = selectedObject();
  if (point) zoomToPoint(point, pendingCameraMove?.onComplete ?? null, { duration });
  else if (autoFitOnResize) fitMapToPoints(autoFitPoints, { duration });
}

// Плавно корректирует внутренние отступы viewport карты (easeTo) при изменении геометрии панелей,
// сохраняя неизменными текущие географические координаты центра, наклон и масштаб.
function updateMapPadding() {
  if (!mapReady) return;
  const padding = getMapPadding();
  // Явный обработчик и ResizeObserver не должны запускать два одинаковых сдвига.
  if (JSON.stringify(padding) === lastCameraPadding) return;
  moveCamera(() => map.easeTo({
    padding,
    duration: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : SETTINGS.panelAnimationDuration
  }, { panelLayout: true }));
}

// Перемещает камеру так, чтобы в видимой области карты отображался весь переданный набор точек.
// visiblePoints — массив точек с координатами coords;
// options — параметры перелёта (bearing, pitch, duration).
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
    padding: getMapPadding(), absolutePadding: true,
    // Сохраняем пользовательские настройки
    bearing,
    pitch,
    maxZoom: SETTINGS.groupMaxZoom,
    duration: window.matchMedia('(prefers-reduced-motion: reduce)').matches
      ? 0 : options.duration ?? SETTINGS.animationDuration
  }));
}

// Сбрасывает положение камеры к начальному общему виду всех объектов университета.
// Выравнивает карту строго на север (bearing: 0, pitch: 0) и закрывает открытые карточки.
function resetMapCamera() {
  closeParkingPopup({ adjustPadding: false });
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

// Заполняет карточку выбранного объекта университета данными и отображает её во всплывающем окне (Popup).
// Настраивает заголовок, адрес, перечень характеристик и доступность клавиатурного фокуса.
// point — объект выбранной точки;
// options.keyboard — признак открытия через клавиатуру для автоматического переноса фокуса.
function openBuildingCard(point, { keyboard = false } = {}) {
  // Закрываем предыдущую открытую карточку перед показом новой.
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

// Форматирует числовое значение стоимости в рублях для интерфейса.
// price — числовое или строковое значение цены.
// Возвращает строку вида "100 ₽", "Бесплатно" или "Цена не указана".
function formatParkingPrice(price) {
  if (price === null || price === undefined || price === '') return 'Цена не указана';
  const number = Number(price);
  if (!Number.isFinite(number)) return 'Цена не указана';
  return number === 0 ? 'Бесплатно' : `${number.toLocaleString('ru-RU')} ₽`;
}

// Форматирует строку временного диапазона действия тарифа с длинным тире или словом "Круглосуточно".
// value — исходная строка времени из тарифа.
// Возвращает нормализованную строку интервала.
function formatTariffTime(value) {
  if (!value) return 'Время не указано';
  return value === 'круглосуточно' ? 'Круглосуточно' : String(value).replace(/\s*-\s*/g, '–');
}

// Преобразует системное обозначение периода тарифа в читаемое название на русском языке.
// value — значение периода ('будни', 'выходные дни', 'праздничные дни').
// Возвращает нормализованное строковое название.
function formatTariffPeriod(value) {
  const names = { 'будни': 'Будни', 'выходные дни': 'Выходные', 'праздничные дни': 'Праздничные дни' };
  return names[value] ?? value ?? 'Дни не указаны';
}

// Формирует подробное текстовое описание тарифных условий с учётом ступеней оплаты.
// Описывает фиксированные ставки, первые льготные минуты/часы и последующую плату.
// tariff — объект тарифа парковки.
// Возвращает строку описания тарифных условий.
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
    parts.push(Number(tariff.restOfTheDayPrice) === 0 ? 'Далее — бесплатно'
      : `Далее — ${formatParkingPrice(tariff.restOfTheDayPrice)}/ч`);
  }
  if (parts.length === 0 && tariff.hourPrice != null) {
    const price = formatParkingPrice(tariff.hourPrice);
    parts.push(Number(tariff.hourPrice) === 0 ? price : `${price}/ч`);
  }
  return parts.join('; ') || 'Стоимость не указана';
}

// Создаёт DOM-элемент с безопасным заполнением текстового содержимого через свойство textContent.
// tag — имя HTML-тега;
// className — CSS-класс элемента;
// content — текстовое содержимое.
// Возвращает созданный DOM-элемент.
function parkingElement(tag, className, content) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (content !== undefined && content !== null) element.textContent = String(content);
  return element;
}

// Создаёт интерактивный DOM-компонент детальной карточки парковки.
// Формирует вкладки переключения по видам транспорта, блок адреса и вместимости,
// подробную сетку тарифов и текущую расчётную ставку в зависимости от активных фильтров.
// feature — GeoJSON-объект выбранной парковки.
// Возвращает DOM-элемент карточки section.parking-card.
// Начальную точку определяет выбранный картографический сервис.
function parkingDrivingLinks(feature) {
  const center = feature.properties?.center;
  if (!Array.isArray(center) || center.length !== 2 || !center.every(Number.isFinite)
    || Math.abs(center[0]) > 180 || Math.abs(center[1]) > 90) return [];
  const [longitude, latitude] = center;
  return [
    ['Яндекс Карты', `https://yandex.ru/maps/?rtext=~${latitude},${longitude}&rtt=auto`],
    ['2ГИС', `https://2gis.ru/directions/tab/car/points/%7C${longitude},${latitude}`],
    ['Google Maps', `https://www.google.com/maps/dir/?api=1&destination=${latitude},${longitude}&travelmode=driving`]
  ];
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

  const knownVehicles = PARKING_VEHICLES;
  const visibleVehicles = [
    ...knownVehicles,
    ...[...byVehicle.keys()].filter(vehicle => !knownVehicles.includes(vehicle))
  ];
  const defaultVehicle = selectionState.parkingFilters.vehicle;

  const tabs = parkingElement('div', 'parking-card__tabs');
  const tariffsBox = parkingElement('div', 'parking-card__tariffs');

  const info = parkingElement('div', 'parking-card__info');
  const addressItem = parkingElement('div', 'parking-card__info-item');
  addressItem.append(parkingElement('span', 'parking-card__icon parking-card__icon--pin'));
  const addressText = parkingElement('div', 'parking-card__info-text');
  addressText.append(parkingElement('p', 'parking-card__label', 'Адрес'));
  addressText.append(parkingElement('p', 'parking-card__value', properties.address || 'Адрес не указан'));
  addressItem.append(addressText);
  addressItem.classList.add('parking-card__address');
  const drivingButton = parkingElement('button', 'parking-card__driving-button', 'Маршрут');
  drivingButton.type = 'button';
  drivingButton.setAttribute('aria-label', 'Автомобильный маршрут до парковки');
  drivingButton.setAttribute('aria-expanded', 'false');
  const drivingOptions = parkingElement('div', 'parking-card__driving-options');
  drivingOptions.id = 'parking-driving-options';
  drivingOptions.hidden = true;
  drivingOptions.setAttribute('role', 'group');
  drivingOptions.setAttribute('aria-label', 'Выберите сервис для автомобильного маршрута');
  drivingButton.setAttribute('aria-controls', drivingOptions.id);
  const setDrivingOptions = visible => {
    drivingOptions.hidden = !visible;
    drivingButton.setAttribute('aria-expanded', String(visible));
    syncMobileSheet();
  };
  const drivingLinks = parkingDrivingLinks(feature);
  drivingButton.disabled = !drivingLinks.length;
  if (!drivingLinks.length) drivingButton.title = 'Координаты парковки недоступны';
  for (const [name, href] of drivingLinks) {
    const link = parkingElement('a', 'parking-card__driving-link', name);
    link.href = href;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.setAttribute('aria-label', `${name}: на машине до парковки (откроется отдельно)`);
    link.addEventListener('click', () => { setDrivingOptions(false); drivingButton.focus({ preventScroll: true }); });
    drivingOptions.append(link);
  }
  drivingButton.addEventListener('click', () => setDrivingOptions(drivingOptions.hidden));
  addressItem.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || drivingOptions.hidden) return;
    event.preventDefault();
    event.stopPropagation();
    setDrivingOptions(false);
    drivingButton.focus({ preventScroll: true });
  });
  addressItem.addEventListener('focusout', event => {
    if (!addressItem.contains(event.relatedTarget)) setDrivingOptions(false);
  });
  card.closeDrivingOptions = target => {
    if (!drivingOptions.hidden && !addressItem.contains(target)) setDrivingOptions(false);
  };
  addressItem.append(drivingButton, drivingOptions);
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

  const expand = parkingElement('button', 'parking-card__expand', 'Стоимость и подробности ↑');
  expand.type = 'button';
  expand.addEventListener('click', () => setSheetExpanded(true));
  card.append(expand);

  const currentPrice = parkingElement('p', 'parking-card__current-price');
  card.append(currentPrice);

  // Парсит строку времени в минуты для последующей сортировки тарифов.
  const parseMinutes = value => {
    if (!value || value === 'круглосуточно') return -1;
    const match = String(value).match(/(\d{2}):(\d{2})/);
    if (!match) return Number.MAX_SAFE_INTEGER;
    return Number(match[1]) * 60 + Number(match[2]);
  };
  // Весовой коэффициент для упорядочивания категорий дней.
  const periodWeight = value => ({ 'будни': 0, 'выходные дни': 1, 'праздничные дни': 2 }[value] ?? 9);
  // Функция сортировки тарифов по дню, времени и описанию.
  const sortTariffs = (left, right) => {
    const periodDiff = periodWeight(left.period) - periodWeight(right.period);
    if (periodDiff !== 0) return periodDiff;
    const timeDiff = parseMinutes(left.timeRange) - parseMinutes(right.timeRange);
    if (timeDiff !== 0) return timeDiff;
    return describeParkingTariff(left).localeCompare(describeParkingTariff(right), 'ru');
  };

  let activeVehicle = defaultVehicle;
  const buttons = new Map();

  // Отрисовывает строки тарифного плана для выбранного вида транспорта.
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

  // Переключает активный вид транспорта в карточке и обновляет строку текущей ставки.
  const setVehicle = vehicle => {
    activeVehicle = vehicle;
    for (const [name, button] of buttons.entries()) {
      button.classList.toggle('is-active', name === vehicle);
      button.setAttribute('aria-pressed', String(name === vehicle));
    }
    renderTariffs(vehicle);
    const context = selectionState.parkingFilters;
    currentPrice.textContent = `${parkingPriceLabel(parkingTariff(tariffs, context))} · ${context.vehicle} · ${formatTariffPeriod(context.day)}, ${context.time}`;
  };

  for (const vehicle of visibleVehicles) {
    const button = parkingElement('button', 'parking-card__tab');
    button.type = 'button';
    button.setAttribute('aria-pressed', 'false');
    button.append(parkingElement('span', 'parking-card__tab-label', vehicle));
    button.addEventListener('click', () => {
      // Клавиатура и мышь уже закрепляют предпросмотр через focusin; touch — здесь.
      if (parkingPopupMode === 'hover') {
        parkingPopupMode = 'pinned';
        closeObjectCardForParking();
        updateParkingPanelLayout();
        selectParking(feature);
      }
      selectionState.parkingFilters.vehicle = vehicle;
      setVehicle(vehicle);
      applyParkingFilters();
    });
    tabs.append(button);
    buttons.set(vehicle, button);
  }

  card.refreshTariffs = () => setVehicle(selectionState.parkingFilters.vehicle);
  setVehicle(activeVehicle);
  return card;
}

// Обновляет фильтры стилей слоёв MapLibre, предотвращая одновременную отрисовку одного объекта
// на базовом, выборном и активном слоях карты.
function updateParkingLayerFilters() {
  const ids = parkingChoiceFeatures.map(({ feature }) => parkingId(feature));
  const focused = parkingFocusedId === null ? [] : [parkingFocusedId];
  const excluded = [...new Set([...ids, ...focused])];
  const filters = {
    base: ['all', ['in', ['get', 'id'], ['literal', renderedParkingFeatures.map(parkingId)]],
      ['!', ['in', ['get', 'id'], ['literal', [...excluded, ...(parkingFilterFade?.enterIds ?? [])]]]]],
    choice: ['all', ['in', ['get', 'id'], ['literal', ids]],
      ['!', ['in', ['get', 'id'], ['literal', focused]]]],
    active: ['==', ['get', 'id'], parkingFocusedId ?? '__none__']
  };
  for (const prefix of ['parking-points', 'parking-areas']) {
    if (map.getLayer(prefix)) map.setFilter(prefix, filters.base);
    if (map.getLayer(`${prefix}-choice`)) map.setFilter(`${prefix}-choice`, filters.choice);
    if (map.getLayer(`${prefix}-active`)) map.setFilter(`${prefix}-active`, filters.active);
  }
  // Появляющаяся парковка не дублирует подсветку выбранного варианта.
  for (const id of ['parking-filter-enter-lines', 'parking-filter-enter-areas']) {
    if (map.getLayer(id)) map.setFilter(id, ['all', ['==', ['get', 'filterPhase'], 'enter'],
      ['!', ['in', ['get', 'id'], ['literal', excluded]]]]);
  }
}

// Сбрасывает подсветку парковок и восстанавливает их исходный цвет из брендбука (Pantone 647 C) на карте.
function clearParkingHighlight() {
  parkingChoiceFeatures = [];
  parkingFocusedId = null;
  updateParkingLayerFilters();
  if (map.getLayer('parking-points')) map.setPaintProperty('parking-points', 'line-color', '#236192');
  if (map.getLayer('parking-areas')) map.setPaintProperty('parking-areas', 'fill-color', '#236192');
}

// Возвращает уникальный цвет для элемента списка парковок по его порядковому номеру.
// Для первых вариантов использует предопределённую палитру, а далее рассчитывает контрастные оттенки в пространстве HSL.
// index — порядковый номер парковки в списке выбора (от 0).
// Возвращает шестнадцатеричный код цвета '#rrggbb'.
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

// Извлекает строковый или числовой идентификатор парковки из свойств GeoJSON Feature.
function parkingId(feature) {
  return feature.properties?.id;
}

// Устанавливает подсветку конкретной геометрии парковки заданным цветом на активных слоях карты.
// feature — объект парковки;
// color — HEX-код цвета подсветки (по умолчанию тёмно-бирюзовый '#0e7490').
function focusParkingGeometry(feature, color = '#0e7490') {
  const id = parkingId(feature);
  parkingFocusedId = id;
  updateParkingLayerFilters();
  if (map.getLayer('parking-points-active')) {
    map.setPaintProperty('parking-points-active', 'line-color', color);
  }
  if (map.getLayer('parking-areas-active')) {
    map.setPaintProperty('parking-areas-active', 'fill-color', color);
  }
}

// Назначает индивидуальные цвета для группы близко расположенных парковок на выборных слоях карты.
// candidates — массив объектов кандидатов [{ feature, distance }].
function showChoiceColors(candidates) {
  parkingChoiceFeatures = candidates;
  const ids = candidates.map(({ feature }) => parkingId(feature));
  const colors = ['match', ['get', 'id']];
  for (const [index, id] of ids.entries()) colors.push(id, parkingChoiceColor(index));
  colors.push('#236192');
  // Цвет сохраняется при переходе между слоями; hit-test учитывает все шесть слоёв.
  if (map.getLayer('parking-points')) map.setPaintProperty('parking-points', 'line-color', colors);
  if (map.getLayer('parking-areas')) map.setPaintProperty('parking-areas', 'fill-color', colors);
  for (const layerId of ['parking-points-choice', 'parking-areas-choice']) {
    if (!map.getLayer(layerId)) continue;
    map.setPaintProperty(layerId, layerId.includes('areas') ? 'fill-color' : 'line-color', colors);
  }
  updateParkingLayerFilters();
}

/**
 * Отменяет запланированное открытие карточки или списка вариантов по наведению курсора.
 */
function cancelParkingHoverOpen() {
  if (parkingOpenTimer !== null) clearTimeout(parkingOpenTimer);
  parkingOpenTimer = null;
  parkingPendingHoverKey = null;
  parkingPendingHover = null;
}

/**
 * Отменяет запланированное закрытие карточки парковки по таймеру ухода курсора.
 */
function cancelParkingHoverClose() {
  if (parkingCloseTimer !== null) clearTimeout(parkingCloseTimer);
  parkingCloseTimer = null;
}

/**
 * Закрывает всплывающее окно парковки (карточку или список вариантов) и очищает связанное состояние.
 * @param {Object} [options]
 * @param {boolean} [options.cancelOpen=true] Отменять ли запланированное открытие.
 * @param {boolean} [options.adjustPadding=true] Обновлять ли отступы карты при закрытии карточки.
 */
function closeParkingPopup({ cancelOpen = true, adjustPadding = true } = {}) {
  const releaseCardSpace = adjustPadding && (parkingPopupMode === 'pinned' || parkingPopupMode === 'choice');
  clearParkingSelection();
  if (cancelOpen) cancelParkingHoverOpen();
  cancelParkingHoverClose();
  const popup = parkingPopup;
  const content = parkingSheetContent(popup);
  if (content) sheetContentObserver?.unobserve(content);
  parkingPopup = null;
  updateParkingPanelLayout();
  parkingPopupKey = null;
  parkingPopupMode = null;
  parkingChoiceIds = new Set();
  clearParkingHighlight();
  // При закрытии штатным крестиком Popup уже удалён из DOM.
  if (popup?.getElement()?.isConnected) popup.remove();
  if (releaseCardSpace) updateMapPadding();
}

/**
 * Обновляет CSS-классы интерфейса и состояние мобильной шторки в зависимости от видимости карточки парковки.
 */
function updateParkingPanelLayout() {
  const visible = parkingPopup !== null;
  ui.filterPanel.classList.toggle('filter-panel--parking-open', visible
    && (parkingPopupMode === 'pinned' || parkingPopupMode === 'choice'));
  map.getContainer().classList.toggle('map--parking-open', visible);
  syncMobileSheet();
}

/**
 * Запускает таймер отложенного закрытия карточки парковки при уходе курсора мыши.
 */
function scheduleParkingHoverClose() {
  if (parkingPopupMode !== 'hover' && parkingPopupMode !== 'choice-hover') return;
  if (parkingCloseTimer !== null) return;
  parkingCloseTimer = setTimeout(() => {
    parkingCloseTimer = null;
    if (parkingPopupMode === 'hover' || parkingPopupMode === 'choice-hover') closeParkingPopup({ cancelOpen: false });
  }, SETTINGS.parkingHoverCloseDelay);
}

/**
 * Создаёт и отображает всплывающее окно парковки с заданным содержимым и координатами.
 * Карточки парковок независимы от карточек зданий: наведение на парковку не сбрасывает выбор объекта.
 * @param {HTMLElement} content DOM-элемент содержимого окна.
 * @param {[number, number]|maplibregl.LngLat} coordinates Координаты привязки всплывающего окна.
 * @param {'hover'|'pinned'|'choice'|'choice-hover'} mode Режим отображения карточки.
 * @param {string} key Уникальный ключ карточки (ID парковки или список ID).
 */
function showParkingPopup(content, coordinates, mode, key) {
  closeParkingPopup({ adjustPadding: false });
  const popup = new maplibregl.Popup({
    closeButton: true,
    closeOnClick: false,
    closeOnMove: false,
    focusAfterOpen: false,
    className: 'parking-popup parking-popup--docked',
    maxWidth: 'min(440px, calc(100vw - 24px))',
    offset: 18
  });
  sheetState.parkingExpanded = false;
  parkingPopup = popup;
  parkingPopupMode = mode;
  parkingPopupKey = key;
  // Подсветку назначает вызывающая функция: у одиночного объекта она бирюзовая, у списка — разноцветная.
  popup.on('close', () => {
    if (parkingPopup === popup) closeParkingPopup();
  });
  popup.setLngLat(coordinates).setDOMContent(content).addTo(map);
  sheetContentObserver?.observe(content);
  updateParkingPanelLayout();
  const element = popup.getElement();
  element.addEventListener('mouseenter', () => {
    cancelParkingHoverOpen();
    cancelParkingHoverClose();
  });
  // Работа с кнопками карточки закрепляет её и не передаёт клик карте под ней.
  const pin = event => {
    if (parkingPopup !== popup || event?.target?.closest('.maplibregl-popup-close-button')) return;
    hasInteracted = true;
    autoFitOnResize = false;
    hideFilterNotice();
    // Повторные действия внутри закреплённой карточки не прерывают её перелёт.
    if (parkingPopupMode === 'hover' || parkingPopupMode === 'choice-hover') closeObjectCardForParking();
    cancelParkingHoverOpen();
    cancelParkingHoverClose();
    if (parkingPopupMode === 'hover') {
      parkingPopupMode = 'pinned';
      updateParkingPanelLayout();
      selectParking(parkingFeaturesById.get(parkingPopupKey));
    }
    if (parkingPopupMode === 'choice-hover') {
      parkingPopupMode = 'choice';
      updateParkingPanelLayout();
      updateMapPadding();
    }
  };
  element.addEventListener('focusin', pin);
  element.addEventListener('click', event => { pin(event); event.stopPropagation(); });
  element.addEventListener('pointerdown', event => event.stopPropagation());
  element.addEventListener('mouseleave', scheduleParkingHoverClose);
  element.addEventListener('keydown', event => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    closeParkingPopup();
  });
}

/**
 * Возвращает исходный объект GeoJSON парковки из локального индекса или нормализует свойства объекта из карты.
 * @param {Object} feature Объект GeoJSON парковки.
 * @returns {Object} Исходный или нормализованный объект GeoJSON.
 */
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

/**
 * Открывает карточку выбранной парковки в режиме наведения или закрепления.
 * @param {Object} feature Объект GeoJSON парковки.
 * @param {[number, number]|maplibregl.LngLat} coordinates Координаты для размещения карточки.
 * @param {Object} [options]
 * @param {boolean} [options.hover=false] Флаг открытия по наведению курсора без закрепления.
 */
function openParkingCard(feature, coordinates, { hover = false } = {}) {
  if (!parkingFeaturesById.has(String(parkingId(feature)))) return;
  const original = getParkingFeature(feature);
  const key = String(original.properties?.id);
  const mode = hover ? 'hover' : 'pinned';
  if (hover && (parkingPopupMode === 'pinned' || parkingPopupMode === 'choice')) return;
  if (hover && parkingPopupMode === 'hover' && parkingPopupKey === key) {
    cancelParkingHoverClose();
    return;
  }
  if (!hover) {
    hasInteracted = true;
    autoFitOnResize = false;
    hideFilterNotice();
    if (selectionState.parkingId !== key) closeObjectCardForParking();
  }
  if (!hover && parkingPopupKey === key && parkingPopup) {
    parkingPopupMode = 'pinned';
    updateParkingPanelLayout();
    cancelParkingHoverOpen();
    cancelParkingHoverClose();
    selectParking(original);
    return;
  }
  showParkingPopup(createParkingCard(original), coordinates, mode, key);
  if (!hover) selectParking(original);
  focusParkingGeometry(original);
}

let walkingRequest = null;

/**
 * Сбрасывает выбор текущей парковки, прерывает загрузку маршрута и очищает слой маршрута на карте.
 */
function clearParkingSelection() {
  walkingRequest?.abort();
  walkingRequest = null;
  if (selectionState.route) stopCameraMovement();
  selectionState.parkingId = null;
  selectionState.route = null;
  updateParkingResultsSelection();
  map.getSource('parking-route')?.setData(emptyGeoJSON());
}

/**
 * Выбирает парковку для текущего объекта и запускает загрузку пешеходного маршрута через API.
 * Отображает статус загрузки, обновляет геометрию маршрута на карте и подстраивает границы камеры.
 * @param {Object} feature Объект GeoJSON выбранной парковки.
 */
function selectParking(feature) {
  const point = selectedObject();
  if (!point || !feature || !parkingPopup) return;
  const id = String(parkingId(feature));
  if (!parkingFeaturesById.has(id)) return;
  if (selectionState.parkingId === id && selectionState.route && selectionState.route.status !== 'error') return;
  walkingRequest?.abort();
  const route = {
    objectId: point.id, parkingId: id, distanceType: 'walking', status: 'loading'
  };
  selectionState.parkingId = id;
  selectionState.route = route;
  updateParkingResultsSelection();
  map.getSource('parking-route').setData(emptyGeoJSON());
  const card = parkingPopup.getElement().querySelector('.parking-card');
  card.querySelector('.parking-card__distance')?.remove();
  card.querySelector('.parking-card__walking')?.remove();
  const status = parkingElement('div', 'parking-card__walking');
  status.setAttribute('role', 'status');
  status.textContent = 'Загружаем пешеходный маршрут…';
  card.append(status);
  syncMobileSheet();
  const controller = new AbortController();
  walkingRequest = controller;
  const current = () => !controller.signal.aborted && selectionState.route === route;
  const load = async () => {
    const timeout = setTimeout(() => controller.abort(), 35000);
    try {
      const response = await fetch(
        `/api/v1/points/${encodeURIComponent(point.id)}/walking-route?parking_id=${encodeURIComponent(id)}`,
        { signal: controller.signal }
      );
      if (!response.ok) throw new Error(response.status === 404
        ? 'Пешеходный маршрут не найден.' : 'Не удалось построить пешеходный маршрут.');
      const data = await response.json();
      if (data.distanceType !== 'walking' || data.geometry?.type !== 'LineString'
        || !Array.isArray(data.geometry.coordinates) || data.geometry.coordinates.length < 2
        || !data.geometry.coordinates.every(p => Array.isArray(p) && p.length === 2
          && p.every(Number.isFinite) && Math.abs(p[0]) <= 180 && Math.abs(p[1]) <= 90)
        || !Number.isFinite(data.distanceMeters) || data.distanceMeters < 0
        || !Number.isFinite(data.durationSeconds) || data.durationSeconds < 0) {
        throw new Error('Сервис вернул некорректный маршрут.');
      }
      if (!current()) return;
      Object.assign(route, data, { status: 'ready' });
      map.getSource('parking-route').setData({
        type: 'FeatureCollection', features: [{
          type: 'Feature', geometry: route.geometry,
          properties: {
            objectId: point.id, parkingId: id, distanceType: 'walking',
            distanceMeters: route.distanceMeters, durationSeconds: route.durationSeconds
          }
        }]
      });
      status.textContent = `Пешком до входа: ${Math.round(data.distanceMeters)} м · ${Math.max(1, Math.ceil(data.durationSeconds / 60))} мин`;
      syncMobileSheet();
      if (route.followCamera !== false) fitSelectedParking();
    } catch (error) {
      // Отмена выбора отличается от таймаута активного запроса.
      if (selectionState.route !== route) return;
      route.status = 'error';
      status.textContent = controller.signal.aborted ? 'Превышено время ожидания маршрута. ' : `${error.message} `;
      const retry = parkingElement('button', 'reset-filters', 'Повторить');
      retry.type = 'button';
      retry.addEventListener('click', () => { if (selectionState.route === route) selectParking(feature); });
      status.append(retry);
      syncMobileSheet();
    } finally {
      clearTimeout(timeout);
      if (walkingRequest === controller) walkingRequest = null;
    }
  };
  void load();
}

/**
 * Плавно перемещает камеру карты так, чтобы в кадр поместились выбранный объект, парковка и весь пешеходный маршрут.
 * @param {Object} [options]
 * @param {number} [options.duration=SETTINGS.animationDuration] Длительность анимации камеры в миллисекундах.
 */
function fitSelectedParking({ duration = SETTINGS.animationDuration } = {}) {
  const route = selectionState.route;
  if (route?.status !== 'ready') return;
  const bounds = new maplibregl.LngLatBounds();
  route.geometry.coordinates.forEach(point => bounds.extend(point));
  const object = selectedObject();
  if (object) bounds.extend(object.coords); // Маркер здания тоже остаётся в кадре.
  const geometry = parkingFeaturesById.get(route.parkingId).geometry;
  const lines = geometry.type === 'LineString' ? [geometry.coordinates] : geometry.coordinates;
  // В кадр входит вся выбранная парковка, включая длинные линии и большие площадки.
  for (const line of lines) for (const point of line) bounds.extend(point);
  moveCamera(() => map.fitBounds(bounds, {
    padding: getMapPadding(), absolutePadding: true, maxZoom: SETTINGS.maxPointZoom, bearing: map.getBearing(), pitch: 0,
    duration: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : duration
  }));
}

/**
 * Формирует коллекцию GeoJSON полигонов (Polygon) из замкнутых контуров парковок для отображения заливки в MapLibre.
 * @param {Array<Object>} features Список GeoJSON-объектов парковок.
 * @returns {Object} FeatureCollection GeoJSON с полигональной геометрией.
 */
function parkingAreaGeoJSON(features) {
  return {
    type: 'FeatureCollection',
    features: features.flatMap(feature => (feature.properties?.areaRings ?? []).map(ring => ({
      type: 'Feature',
      // Формат заливки MapLibre требует замкнутую площадную геометрию.
      // В исходном parking-points объект остаётся MultiLineString.
      geometry: { type: 'Polygon', coordinates: [ring] },
      properties: { id: feature.properties?.id }
    })))
  };
}

/**
 * Вычисляет расстояние в экранных пикселях от заданной точки экрана до геометрии парковки.
 * Если точка попадает внутрь замкнутого полигона парковки, возвращает 0.
 * @param {Object} feature Объект GeoJSON парковки.
 * @param {{x: number, y: number}} point Экранные координаты точки.
 * @returns {number} Расстояние в экранных пикселях.
 */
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
  if ((feature.properties?.areaRings ?? []).some(inRing)) return 0;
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

/**
 * Ищет парковки в окрестности заданной точки экрана с учётом радиуса попадания и площади полигонов.
 * @param {{x: number, y: number}} point Экранные координаты курсора или точки касания.
 * @param {Object} [options]
 * @param {boolean} [options.touch=false] Использовать ли увеличенный радиус для сенсорного ввода.
 * @returns {Array<{feature: Object, distance: number}>} Список найденных парковок-кандидатов.
 */
function getParkingCandidates(point, { touch = false } = {}) {
  if (selectionState.objectId === null) return [];
  const radius = touch ? SETTINGS.parkingTouchHitRadius : SETTINGS.parkingHitRadius;
  const bounds = [[point.x - radius, point.y - radius], [point.x + radius, point.y + radius]];
  // Учитываем заливку замкнутых парковочных контуров для нажатия внутри области.
  const layers = ['parking-points', 'parking-areas', 'parking-filter-enter-lines', 'parking-filter-enter-areas', 'parking-points-choice',
    'parking-areas-choice', 'parking-points-active', 'parking-areas-active'];
  const rendered = map.queryRenderedFeatures(bounds, { layers });
  const found = new Map();
  for (const candidate of rendered) {
    const feature = getParkingFeature(candidate);
    const key = String(feature.properties?.id);
    if (!parkingFeaturesById.has(key)) continue;
    if (found.has(key)) continue; // Тайловые копии и разные слои не требуют повторного расчёта.
    const distance = distanceToParkingLine(feature, point);
    if (distance > radius) continue;
    found.set(key, { feature, distance });
  }
  const candidates = [...found.values()].sort((a, b) => a.distance - b.distance
    || String(parkingId(a.feature)).localeCompare(String(parkingId(b.feature)), 'ru', { numeric: true }));
  if (candidates.length < 2 || map.getZoom() >= SETTINGS.parkingMultiMaxZoom) return candidates.slice(0, 1);
  const multiRadius = touch ? SETTINGS.parkingMultiTouchRadius : SETTINGS.parkingMultiRadius;
  // Второй вариант показываем лишь в непосредственной близости от курсора.
  // Так парковка в 10–14 пикселях от первой не вызывает лишний список.
  const close = candidates.filter(candidate => candidate.distance <= multiRadius);
  return close.length > 1 ? close : candidates.slice(0, 1);
}

/**
 * Планирует открытие карточки парковки или списка вариантов с задержкой при наведении курсора.
 * @param {Array<{feature: Object, distance: number}>} candidates Список парковок-кандидатов.
 * @param {maplibregl.LngLat} coordinates Географические координаты курсора.
 * @param {{x: number, y: number}} point Экранные координаты курсора.
 */
function scheduleParkingHoverOpen(candidates, coordinates, point) {
  const key = candidates.length > 1
    ? `choices:${candidates.map(({ feature }) => String(parkingId(feature))).sort().join('|')}`
    : `single:${parkingId(candidates[0].feature)}`;
  const previous = parkingPendingHover;
  if (parkingPendingHoverKey === key && previous
    && Math.hypot(point.x - previous.origin.x, point.y - previous.origin.y) <= SETTINGS.parkingHoverMoveTolerance) {
    // Даже при небольшом сдвиге открываем у ПОСЛЕДНЕГО положения курсора.
    previous.coordinates = coordinates;
    previous.candidates = candidates;
    return;
  }
  cancelParkingHoverOpen();
  parkingPendingHoverKey = key;
  parkingPendingHover = { candidates, coordinates, origin: { ...point } };
  parkingOpenTimer = setTimeout(() => {
    const pending = parkingPendingHover;
    cancelParkingHoverOpen();
    if (!pending || map.isMoving() || selectionState.objectId === null
      || parkingPopupMode === 'pinned' || parkingPopupMode === 'choice') return;
    if (pending.candidates.length > 1) openParkingChoice(pending.candidates, pending.coordinates, { hover: true });
    else openParkingCard(pending.candidates[0].feature, pending.coordinates, { hover: true });
  }, SETTINGS.parkingHoverOpenDelay);
}

/**
 * Открывает диалог выбора из нескольких близко расположенных парковок с цветовой дифференциацией.
 * @param {Array<{feature: Object, distance: number}>} candidates Список парковок-кандидатов.
 * @param {maplibregl.LngLat} coordinates Географические координаты для размещения окна.
 * @param {Object} [options]
 * @param {boolean} [options.hover=false] Флаг отображения при наведении без закрепления.
 */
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
    closeObjectCardForParking();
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
      if (parkingFocusedId === parkingId(feature)) {
        parkingFocusedId = null;
        updateParkingLayerFilters();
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
  if (!hover) updateMapPadding();
}

/**
 * Закрывает всплывающую или боковую карточку здания/объекта и очищает связанные поля в DOM.
 */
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

/**
 * Обрабатывает закрытие карточки здания через крестик всплывающего окна или программный вызов.
 * Сохраняет выбор объекта на карте и возвращает клавиатурный фокус на соответствующий маркер.
 * @param {maplibregl.Popup} popup Экземпляр закрываемого всплывающего окна.
 */
function handleBuildingCardClose(popup) {
  // Игнорируем close уже заменённой или программно закрытой карточки.
  if (buildingPopup !== popup) return;
  const point = selectedObject();
  const restoreFocus = popup.getElement()?.contains(document.activeElement)
    || document.activeElement === document.body;
  buildingPopup = null;
  // Крестик закрывает только представление; объект и его парковки остаются выбранными.
  cancelCameraCompletion();
  closeBuildingCard();
  // После удаления Popup возвращаем клавиатурный фокус к его маркеру, не прокручивая страницу.
  if (restoreFocus && point !== null) markerElements.get(point.id)?.focus({ preventScroll: true });
}

/**
 * Обновляет визуальное состояние DOM-маркеров на карте в соответствии с текущим выбранным объектом.
 */
function renderPointSelection() {
  markerElements.forEach((element, id) => {
    element.classList.toggle('marker--selected', id === selectionState.objectId);
  });
}

/**
 * Синхронизирует состояние кнопок категорий и фильтров объектов в DOM с активным набором фильтров.
 */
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

/**
 * Переключает режим панели фильтров между объектами и парковками с проверкой доступности.
 * @param {'objects'|'parking'} mode Целевой режим панели фильтров.
 */
function setFiltersMode(mode) {
  if (mode === 'parking' && selectionState.objectId === null) {
    showFilterNotice('Сначала выберите объект, чтобы управлять фильтрами парковок.');
    return;
  }
  hideFilterNotice();
  if (mode === 'parking') ui.parkingMode.classList.toggle('filter-mode--attention', false);
  selectionState.filtersMode = mode;
  renderFiltersMode();
}

/**
 * Активирует анимацию привлечения внимания к переключателю фильтров парковок при выборе объекта.
 */
function highlightParkingMode() {
  ui.parkingMode.classList.toggle('filter-mode--attention', false);
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  // Повторный выбор другого объекта перезапускает один плавный импульс.
  void ui.parkingMode.offsetWidth;
  ui.parkingMode.classList.add('filter-mode--attention');
}

/**
 * Обновляет атрибут aria-pressed у элементов списка найденных парковок в соответствии с выбранной парковкой.
 */
function updateParkingResultsSelection() {
  for (const item of ui.parkingResultsList.children) {
    const button = item.children[0];
    button.setAttribute('aria-pressed', String(button.dataset.parkingId === selectionState.parkingId));
  }
}

/**
 * Формирует и выводит в боковой панели отсортированный список подходящих парковок (до 5 позиций).
 */
function renderParkingResults() {
  const objectId = selectionState.objectId;
  // Ограничиваем только список: карта и фильтры используют всю подходящую выборку.
  const results = [...parkingFeaturesById.values()].map(feature => ({
    feature, id: String(parkingId(feature)),
    distance: parkingDistancesById.get(String(parkingId(feature))) ?? Infinity,
    rate: parkingPricesById.get(String(parkingId(feature))) ?? { price: null, afterIntro: false }
  })).sort((a, b) => (selectionState.parkingSort === 'price'
    ? (a.rate.price ?? Infinity) - (b.rate.price ?? Infinity) : 0)
    || a.distance - b.distance || a.id.localeCompare(b.id, 'ru', { numeric: true })).slice(0, 5);
  const hadFocus = ui.parkingResultsList.contains(document.activeElement);
  const focusedId = hadFocus ? document.activeElement.dataset.parkingId : null;
  ui.parkingResultsList.replaceChildren();
  ui.parkingResults.hidden = objectId === null || parkingRadiusMeters === null
    || currentWalkingMetrics()?.status !== 'ready' || results.length === 0;
  ui.parkingResultsCount.textContent = ui.parkingResults.hidden ? '' : `${results.length} из ${parkingFeaturesById.size}`;
  let focusedButton = null;
  for (const { feature, id, distance, rate } of results) {
    const properties = feature.properties;
    const item = document.createElement('li');
    const button = parkingElement('button', 'parking-result');
    button.type = 'button';
    button.dataset.parkingId = id;
    button.append(parkingElement('strong', '', properties.zone ? `Зона №${properties.zone}` : `Парковка №${id}`));
    if (properties.address) button.append(parkingElement('span', 'parking-result__address', properties.address));
    const metric = currentWalkingMetrics()?.metrics.get(id);
    button.append(parkingElement('span', 'parking-result__distance', Number.isFinite(distance)
      ? `${Math.round(distance)} м пешком · ${Math.max(1, Math.ceil(metric.durationSeconds / 60))} мин`
      : metric?.status === 'not_found' ? 'Пеший маршрут не найден' : 'Расстояние недоступно'));
    button.append(parkingElement('span', 'parking-result__price', parkingPriceLabel({ ...rate, afterIntro: false })));
    button.addEventListener('click', () => {
      if (selectionState.objectId !== objectId || !parkingFeaturesById.has(id)) return;
      const center = feature.properties?.center;
      if (Array.isArray(center) && center.length === 2 && center.every(Number.isFinite)) openParkingCard(feature, center);
    });
    if (id === focusedId) focusedButton = button;
    item.append(button);
    ui.parkingResultsList.append(item);
  }
  updateParkingResultsSelection();
  if (hadFocus) (focusedButton ?? (ui.parkingResults.hidden ? ui.parkingMode : ui.parkingSortDistance)).focus({ preventScroll: true });
}

/**
 * Синхронизирует элементы управления фильтрами парковок, счётчики, подсказки и статус загрузки в интерфейсе.
 */
function renderFiltersMode() {
  const point = selectedObject();
  const ready = Boolean(point) && parkingRadiusMeters !== null;
  const parkingMode = selectionState.filtersMode === 'parking';
  if (!parkingMode || !ready) hidePriceHint();
  const hiddenSection = parkingMode ? ui.objectFilters : ui.parkingFilters;
  const restoreFocus = hiddenSection.contains(document.activeElement)
    || (!ready && ui.parkingFilterControls.contains(document.activeElement))
    || ((!ready || parkingFeaturesById.size === 0) && ui.parkingResults.contains(document.activeElement));
  ui.objectFilters.hidden = parkingMode;
  ui.parkingFilters.hidden = !parkingMode;
  ui.objectsMode.setAttribute('aria-pressed', String(!parkingMode));
  ui.parkingMode.setAttribute('aria-pressed', String(parkingMode));
  ui.parkingMode.setAttribute('aria-disabled', String(!point));
  if (!point) ui.parkingMode.classList.toggle('filter-mode--attention', false);
  ui.parkingMode.title = point ? 'Парковки выбранного объекта' : 'Сначала выберите объект';
  if (restoreFocus) (parkingMode ? ui.parkingMode : ui.objectsMode).focus({ preventScroll: true });

  ui.parkingObjectKind.textContent = point?.kind ?? '';
  ui.parkingObjectAddress.textContent = point?.address ?? '';
  const total = point ? (parkingsByObjectId.get(String(point.id)) ?? []).length : 0;
  const count = point ? parkingFeaturesById.size : 0;
  const filters = selectionState.parkingFilters;
  ui.parkingFilterControls.disabled = !ready;
  const metrics = currentWalkingMetrics();
  ui.parkingDistance.disabled = !ready || metrics?.status !== 'ready';
  ui.parkingSortDistance.disabled = !ready || metrics?.status !== 'ready';
  ui.parkingDisabledOnly.checked = filters.disabledOnly;
  const limit = parkingDistanceLimit();
  ui.parkingDistance.max = String(limit);
  ui.parkingDistance.value = String(filters.maxDistanceMeters ?? limit);
  updateRangeProgress(ui.parkingDistance);
  const distanceLabel = filters.maxDistanceMeters === null ? 'Без ограничения' : `До ${filters.maxDistanceMeters} м`;
  ui.parkingDistanceValue.textContent = distanceLabel;
  ui.parkingDistance.setAttribute('aria-valuetext', distanceLabel);
  ui.parkingVehicle.value = filters.vehicle;
  ui.parkingDay.value = filters.day;
  ui.parkingTime.value = filters.time;
  const priceLimit = parkingPriceLimit();
  ui.parkingPrice.max = String(priceLimit);
  ui.parkingPrice.value = String(filters.maxPrice ?? priceLimit);
  updateRangeProgress(ui.parkingPrice);
  const priceLabel = filters.maxPrice === null ? 'Без ограничения' : `До ${filters.maxPrice} ₽/ч`;
  ui.parkingPriceValue.textContent = priceLabel;
  ui.parkingPrice.setAttribute('aria-valuetext', priceLabel);
  ui.parkingSortDistance.setAttribute('aria-pressed', String(selectionState.parkingSort === 'distance'));
  ui.parkingSortPrice.setAttribute('aria-pressed', String(selectionState.parkingSort === 'price'));
  ui.parkingSortPrice.disabled = !ready;
  ui.resetParkingFilters.disabled = !ready || (!filters.disabledOnly && filters.maxDistanceMeters === null && filters.maxPrice === null);
  const status = dataStates.get('parking');
  ui.parkingSummary.hidden = !point || parkingRadiusMeters === null;
  ui.parkingSummary.textContent = ui.parkingSummary.hidden ? ''
    : `Радиус поиска: ${parkingRadiusMeters} м.\nПоказано парковок: ${count} из ${total}.`;
  ui.parkingPanelStatus.textContent = !point ? 'Сначала выберите объект, чтобы управлять фильтрами парковок.' : status?.message
    ?? (parkingRadiusMeters === null ? 'Загружаем парковки…'
      : !total ? 'В этом радиусе парковки не найдены.'
        : metrics?.status === 'error' ? 'Не удалось загрузить пешие расстояния. Повторите попытку.'
          : metrics?.status !== 'ready' ? 'Загружаем пешие расстояния и время…'
            : count ? ''
              : 'Нет парковок по выбранным фильтрам. Измените условия или сбросьте фильтры.');
  ui.parkingPanelStatus.hidden = !ui.parkingPanelStatus.textContent;
  ui.parkingRetry.hidden = !point || (!status?.retry && metrics?.status !== 'error');
  renderParkingResults();
}

/**
 * Закрывает карточку здания и останавливает движение камеры при переходе к просмотру парковки.
 */
function closeObjectCardForParking() {
  stopCameraMovement();
  closeBuildingCard();
}

/**
 * Сохраняет текущие значения прозрачности слоёв выделения для корректного управления плавными переходами.
 * @returns {Array<[string, string, number]>} Массив кортежей [идентификатор слоя, свойство, значение].
 */
function selectionLayerOpacities() {
  return [
    ['campus-search-fill', 'fill-opacity'],
    ['campus-search-outline', 'line-opacity'],
    ['parking-areas', 'fill-opacity'],
    ['parking-points', 'line-opacity'],
    ['parking-areas-choice', 'fill-opacity'],
    ['parking-points-choice', 'line-opacity'],
    ['parking-areas-active', 'fill-opacity'],
    ['parking-points-active', 'line-opacity']
  ].filter(([id]) => map.getLayer(id))
    .map(([id, property]) => [id, property, map.getPaintProperty(id, property)]);
}

/**
 * Отменяет запланированную анимацию плавного появления слоёв выделения и восстанавливает их исходную прозрачность.
 */
function cancelSelectionEntry() {
  const entry = selectionEntry;
  if (!entry) return;
  selectionEntry = null;
  entry.subscription?.unsubscribe();
  for (const [id, property, opacity] of entry.layers) {
    map.setPaintProperty(id, `${property}-transition`, { duration: 0 });
    map.setPaintProperty(id, property, opacity);
  }
}

/**
 * Подготавливает слои выделения к плавному появлению, временно обнуляя их прозрачность.
 * @returns {Object|null} Дескриптор анимации появления или null.
 */
function prepareSelectionEntry() {
  if (selectionState.objectId === null || parkingRadiusMeters === null
    || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return null;
  const entry = { objectId: selectionState.objectId, layers: selectionLayerOpacities(), subscription: null };
  selectionEntry = entry;
  for (const [id, property] of entry.layers) {
    map.setPaintProperty(id, `${property}-transition`, { duration: 0 });
    map.setPaintProperty(id, property, 0);
  }
  return entry;
}

/**
 * Дожидается завершения движения камеры и загрузки источников GeoJSON, затем плавно проявляет слои выделения.
 * @param {Object|null} entry Дескриптор анимации появления.
 */
function revealSelectionWhenReady(entry) {
  if (!entry) return;
  // Ждём и завершения движения камеры, и готовности GeoJSON. Иначе появление
  // закончится ещё на общем виде, до приближения к выбранному объекту.
  entry.subscription = map.on('render', () => {
    if (selectionEntry !== entry || selectionState.objectId !== entry.objectId) return;
    if (map.isMoving()) return;
    if (!['campus-search', 'parking-points', 'parking-areas'].every(id => map.isSourceLoaded(id))) return;
    entry.subscription.unsubscribe();
    selectionEntry = null;
    for (const [id, property, opacity] of entry.layers) {
      map.setPaintProperty(id, `${property}-transition`, { duration: SETTINGS.selectionFadeDuration });
      map.setPaintProperty(id, property, opacity);
    }
  });
  map.triggerRepaint();
}

/**
 * Завершает анимацию скрытия предыдущего выделения, удаляет устаревшие всплывающие окна и восстанавливает параметры слоёв.
 */
function finishSelectionExit() {
  const exit = selectionExit;
  if (!exit) return;
  selectionExit = null;
  clearTimeout(exit.timer);
  for (const popup of exit.popups) popup.remove();
  if (!buildingPopup) ui.selectionCard.hidden = true;
  for (const [id, property, opacity] of exit.layers) {
    map.setPaintProperty(id, `${property}-transition`, { duration: 0 });
    map.setPaintProperty(id, property, opacity);
  }
}

/**
 * Сбрасывает выбор текущего объекта и связанных парковок с возможностью плавной анимации исчезновения.
 * @param {Object} [options]
 * @param {boolean} [options.animate=false] Использовать ли плавную анимацию исчезновения.
 */
function clearPointSelection({ animate = false } = {}) {
  stopParkingFilterFade();
  cancelSelectionEntry();
  finishSelectionExit();
  stopCameraMovement();
  selectionState.objectId = null;
  selectionState.parkingId = null;
  resetParkingFilterValues();
  parkingDistancesById.clear();
  parkingPricesById.clear();
  parkingFeaturesById.clear();
  renderFiltersMode();
  cancelParkingHoverOpen();
  cancelParkingHoverClose();
  hideFilterNotice();
  map.getCanvas().style.cursor = '';
  renderPointSelection();

  const duration = animate && !window.matchMedia('(prefers-reduced-motion: reduce)').matches
    ? SETTINGS.selectionFadeDuration : 0;
  const popups = duration ? [buildingPopup, parkingPopup].filter(Boolean) : [];
  if (duration) {
    // Всплывающие окна плавно затухают перед удалением из DOM.
    buildingPopup = null;
    parkingPopup = null;
    for (const popup of popups) {
      const element = popup.getElement();
      element.style.setProperty('--selection-fade-duration', `${duration}ms`);
      element.classList.add('selection-exiting');
      element.setAttribute('aria-hidden', 'true');
      element.setAttribute('inert', '');
    }
  } else {
    closeBuildingCard();
  }
  closeParkingPopup();
  if (!duration) { updateObjectParking(); return; }

  const layers = selectionLayerOpacities();
  const exit = { popups, layers, timer: null };
  selectionExit = exit;
  for (const [id, property] of layers) {
    map.setPaintProperty(id, `${property}-transition`, { duration });
    map.setPaintProperty(id, property, 0);
  }
  exit.timer = setTimeout(() => {
    if (selectionExit !== exit) return;
    // Сначала убираем геометрию, затем восстанавливаем непрозрачность пустых слоёв.
    for (const id of ['campus-search', 'parking-points', 'parking-areas']) {
      map.getSource(id)?.setData(emptyGeoJSON());
    }
    renderedParkingFeatures = [];
    updateParkingLayerFilters();
    finishSelectionExit();
  }, duration);
}

// ==========================================
// Сценарии фильтрации и взаимодействия
// ==========================================

/**
 * Проверяет соответствие объекта университета активным критериям фильтрации.
 * Применяет логику ИЛИ между категориями и ИЛИ между вариантами одной категории.
 * @param {Object} point Объект точки университета.
 * @returns {boolean} True, если объект удовлетворяет условиям активных фильтров.
 */
function pointMatchesActiveFilters(point) {
  return matchesFilters(point, activeFilters, filterGroups);
}

/**
 * Проверяет, активен ли хотя бы один фильтр объектов университета.
 * @returns {boolean} True, если заданы активные фильтры.
 */
function hasActiveFilters() {
  return activeFilters.size > 0;
}

/**
 * Возвращает массив объектов университета, прошедших текущие активные фильтры.
 * @returns {Array<Object>} Отфильтрованный массив объектов.
 */
function getFilteredPoints() {
  return markerPoints.filter(pointMatchesActiveFilters);
}

/**
 * Обновляет видимость DOM-маркеров объектов на карте в соответствии с текущими фильтрами.
 */
function renderMarkerVisibility() {
  markerPoints.forEach(point => {
    markerElements.get(point.id).style.display = pointMatchesActiveFilters(point) ? '' : 'none';
  });
}

/**
 * Выполняет сценарий выбора объекта: подсвечивает маркер, перемещает камеру и открывает карточку.
 * @param {Object} point Выбранный объект университета.
 * @param {Object} [options]
 * @param {boolean} [options.keyboard=false] Флаг активации с клавиатуры для возврата фокуса.
 */
function selectPoint(point, { keyboard = false } = {}) {
  if (!pointMatchesActiveFilters(point)) return;
  finishSelectionExit();
  closeParkingPopup({ adjustPadding: false });

  hasInteracted = true;
  autoFitOnResize = false;
  hideFilterNotice();
  stopCameraMovement();
  const objectChanged = selectionState.objectId !== point.id;
  selectionState.objectId = point.id;
  if (objectChanged) resetParkingFilterValues();
  if (objectChanged) highlightParkingMode();
  updateObjectParking();
  closeBuildingCard();        // Закрываем карточку
  renderPointSelection();     // Выделяем маркер
  zoomToPoint(point, () => {
    // Открытие карточки, если мы долетели до точки.
    if (selectionState.objectId === point.id) openBuildingCard(point, { keyboard });
  });
}

/**
 * Обновляет состояние кнопок фильтров, видимость маркеров на карте и счётчик объектов.
 * @returns {Array<Object>} Массив видимых на карте объектов.
 */
function renderFilterState() {
  renderFilterButtons();
  renderMarkerVisibility();
  const visiblePoints = getFilteredPoints();
  ui.resultCount.textContent = `Показано объектов: ${visiblePoints.length} из ${markerPoints.length}`;
  return visiblePoints;
}

/**
 * Применяет изменения фильтров объектов: при одном результате центрирует на нём, иначе подбирает общий кадр.
 */
function applyActiveFilters() {
  closeParkingPopup({ adjustPadding: false });
  clearPointSelection();
  const visiblePoints = renderFilterState();
  if (visiblePoints.length === 1) {
    selectPoint(visiblePoints[0]);
  } else {
    fitMapToPoints(visiblePoints);
  }
}

/**
 * Отображает всплывающее информационное сообщение рядом с панелью фильтров на 5 секунд.
 * @param {string} text Текст уведомления для пользователя.
 */
function showFilterNotice(text) {
  hideFilterNotice();
  ui.filterNotice.textContent = text;
  ui.filterNotice.hidden = false;
  noticeTimeout = setTimeout(hideFilterNotice, 5000);
}

/**
 * Скрывает информационное сообщение панели фильтров и сбрасывает таймер.
 */
function hideFilterNotice() {
  if (noticeTimeout !== null) clearTimeout(noticeTimeout);
  noticeTimeout = null;
  ui.filterNotice.hidden = true;
  ui.filterNotice.textContent = '';
}

/**
 * Проверяет, относятся ли выбранные факультеты к одному кампусу, и формирует поясняющий текст.
 * @param {string} kind Категория фильтра.
 * @param {string} value Выбранное значение фильтра.
 * @param {Map<string, Set<string>|null>} nextFilters Новый набор активных фильтров.
 * @returns {string|null} Поясняющий текст уведомления или null.
 */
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

/**
 * Обновляет активные фильтры, перерисовывает карту и при необходимости выводит уведомление.
 * @param {Map<string, Set<string>|null>} nextFilters Новый набор фильтров.
 * @param {Object} [context]
 * @param {string} [context.kind] Категория фильтра.
 * @param {string} [context.value] Значение фильтра.
 */
function changeFilters(nextFilters, { kind, value } = {}) {
  const notice = sharedCampusNotice(kind, value, nextFilters);
  hasInteracted = true;
  hideFilterNotice();
  activeFilters = nextFilters;
  applyActiveFilters();
  if (notice !== null) showFilterNotice(notice);
}

/**
 * Сбрасывает все активные фильтры объектов университета и возвращает отображение всех точек.
 */
function resetFilters() {
  if (!hasActiveFilters()) return;
  changeFilters(new Map());
}

/**
 * Разворачивает или сворачивает панель фильтров и обновляет доступность для скринридеров.
 * @param {boolean} expanded True для разворачивания, false для сворачивания.
 */
function setFilterPanelExpanded(expanded) {
  if (!expanded) hidePriceHint();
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
  syncMobileSheet();
  updateMapPadding();
}

// СОЗДАНИЕ ИНТЕРФЕЙСА

// При клике по кнопке фильтров переключить состояние панели.
document.body.addEventListener('pointerdown', event => {
  parkingPopup?.getElement()?.querySelector('.parking-card')?.closeDrivingOptions?.(event.target);
}, { capture: true });
ui.filterToggle.addEventListener('click', () => setFilterPanelExpanded(ui.filterPanelContent.hidden));
ui.resetFilters.addEventListener('click', resetFilters);
ui.objectsMode.addEventListener('click', () => setFiltersMode('objects'));
ui.parkingMode.addEventListener('click', () => setFiltersMode('parking'));
ui.parkingMode.addEventListener('animationend', () => ui.parkingMode.classList.toggle('filter-mode--attention', false));
ui.parkingRetry.addEventListener('click', () => {
  const retry = dataStates.get('parking')?.retry;
  if (retry) retry();
  else if (selectionState.objectId !== null && currentWalkingMetrics()?.status === 'error') {
    walkingMetricsByObject.delete(String(selectionState.objectId));
    void loadWalkingMetrics(selectionState.objectId);
    renderFiltersMode();
  }
});
ui.parkingPriceInfo.addEventListener('pointerenter', event => {
  if (event.pointerType !== 'touch') schedulePriceHint();
});
ui.parkingPriceInfo.addEventListener('pointerleave', event => {
  if (event.pointerType !== 'touch') schedulePriceHintClose();
});
ui.parkingPriceInfo.addEventListener('focus', () => {
  if (ui.parkingPriceInfo.matches(':focus-visible')) schedulePriceHint();
});
ui.parkingPriceInfo.addEventListener('blur', hidePriceHint);
ui.parkingPriceInfo.addEventListener('click', event => {
  // Для мыши работает только задержанное наведение; на сенсорном экране — касание.
  if (event.detail === 0) showPriceHint(); // Enter / Space с клавиатуры.
  else if (event.pointerType === 'touch' || (!event.pointerType && window.matchMedia('(hover: none)').matches)) {
    if (ui.parkingPriceNote.hidden) showPriceHint();
    else hidePriceHint();
  }
});
document.body.addEventListener('keydown', event => {
  if (event.key !== 'Escape' || (ui.parkingPriceNote.hidden && priceHintTimer === null)) return;
  event.preventDefault();
  event.stopPropagation();
  hidePriceHint();
});
// Можно перевести курсор с кнопки на текст и спокойно дочитать пояснение.
ui.parkingPriceNote.addEventListener('pointerenter', event => {
  if (event.pointerType !== 'touch') {
    clearTimeout(priceHintTimer);
    priceHintTimer = null;
  }
});
ui.parkingPriceNote.addEventListener('pointerleave', event => {
  if (event.pointerType !== 'touch') schedulePriceHintClose();
});
document.body.addEventListener('pointerdown', event => {
  if (!ui.parkingPriceInfo.contains(event.target) && !ui.parkingPriceNote.contains(event.target)) hidePriceHint();
}, { capture: true });
ui.parkingDisabledOnly.addEventListener('change', () => {
  if (selectionState.objectId === null || parkingRadiusMeters === null) return;
  selectionState.parkingFilters.disabledOnly = ui.parkingDisabledOnly.checked;
  applyParkingFilters();
});
ui.parkingDistance.addEventListener('input', () => {
  updateRangeProgress(ui.parkingDistance);
  if (selectionState.objectId === null || parkingRadiusMeters === null || currentWalkingMetrics()?.status !== 'ready') return;
  const value = Number(ui.parkingDistance.value);
  if (!Number.isFinite(value)) return;
  selectionState.parkingFilters.maxDistanceMeters = value >= parkingDistanceLimit() ? null : Math.max(0, value);
  applyParkingFilters();
});
for (const [control, field, valid] of [
  [ui.parkingVehicle, 'vehicle', value => PARKING_VEHICLES.includes(value)],
  [ui.parkingDay, 'day', value => PARKING_DAYS.includes(value)],
  [ui.parkingTime, 'time', value => timeMinutes(value) !== null]
]) {
  const finishSheetTransition = () => {
    if (!isMobileLayout()) return;
    // Нативное меню привязывается к координатам поля при открытии.
    // Завершаем текущий сдвиг панели до стандартного действия pointerdown / focus.
    for (const animation of ui.mobileSheet.getAnimations?.() ?? []) {
      if (animation.transitionProperty === 'height') animation.finish();
    }
  };
  control.addEventListener('pointerdown', finishSheetTransition);
  control.addEventListener('focus', finishSheetTransition);
  control.addEventListener('change', () => {
    if (selectionState.objectId === null || parkingRadiusMeters === null) return;
    if (!valid(control.value)) { control.value = selectionState.parkingFilters[field]; return; }
    selectionState.parkingFilters[field] = control.value;
    applyParkingFilters();
  });
}
ui.parkingPrice.addEventListener('input', () => {
  updateRangeProgress(ui.parkingPrice);
  if (selectionState.objectId === null || parkingRadiusMeters === null) return;
  const value = Number(ui.parkingPrice.value);
  if (!Number.isFinite(value) || ui.parkingPrice.value === '') return;
  selectionState.parkingFilters.maxPrice = value >= Number(ui.parkingPrice.max) ? null : Math.max(0, value);
  applyParkingFilters();
});
for (const [button, sort] of [[ui.parkingSortDistance, 'distance'], [ui.parkingSortPrice, 'price']]) {
  button.addEventListener('click', () => {
    if (selectionState.objectId === null || selectionState.parkingSort === sort) return;
    selectionState.parkingSort = sort;
    ui.parkingSortDistance.setAttribute('aria-pressed', String(sort === 'distance'));
    ui.parkingSortPrice.setAttribute('aria-pressed', String(sort === 'price'));
    renderParkingResults();
    ui.parkingResultsList.scrollLeft = 0;
  });
}
ui.resetParkingFilters.addEventListener('click', () => {
  resetParkingFilterValues();
  applyParkingFilters();
});
renderFiltersMode();
updateRangeProgress(ui.parkingDistance);
updateRangeProgress(ui.parkingPrice);

/**
 * Создаёт кнопку фильтра со стандартными классами и обработчиком нажатия.
 * @param {string} label Текст на кнопке.
 * @param {Function} onClick Обработчик клика по кнопке.
 * @returns {HTMLButtonElement} Созданный элемент кнопки.
 */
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

/**
 * Генерирует DOM-элементы групп фильтров объектов университета на основе загруженных данных.
 */
function createFilterControls() {
  ui.filterGroups.replaceChildren();
  ui.singleFilterGroups.replaceChildren();
  filterControls.clear();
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

}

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

/**
 * Создаёт интерактивные DOM-маркеры объектов университета на карте MapLibre.
 */
function createMarkers() {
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

}

// Обработчик прерывания анимации камеры пользователем.
// Отменяет ожидание открытия карточки до того, как жест пользователя остановит анимацию.
const mapContainer = map.getContainer();
const interruptCamera = event => {
  hidePriceHint();
  // Нажатие на управляющие элементы и маркеры само обработает выбор или движение камеры.
  if (event?.target?.closest('button, input, textarea, select, [contenteditable="true"]')) return;
  hasInteracted = true;
  autoFitOnResize = false;
  if (selectionState.route?.status === 'loading') selectionState.route.followCamera = false;
  cancelParkingHoverOpen();
  if (parkingPopupMode === 'hover' || parkingPopupMode === 'choice-hover') closeParkingPopup({ adjustPadding: false });
  // Прерываем перелёт приложения один раз. Следующие wheel/pointerdown принадлежат
  // текущему жесту: stop() сбросил бы его начало и остановил обработчики MapLibre.
  if (pendingCameraMove) stopCameraMovement();
};
mapContainer.addEventListener('pointerdown', interruptCamera, { capture: true });
mapContainer.addEventListener('wheel', interruptCamera, { capture: true, passive: true });
mapContainer.addEventListener('keydown', event => {
  if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', '+', '-', '=', 'PageUp', 'PageDown'].includes(event.key)) {
    interruptCamera(event);
  }
}, { capture: true });

// Новый размер окна обновляет текущий кадр: обзор, круг объекта или выбранную парковку.
map.on('resize', () => {
  sheetState.drag = null;
  syncMobileSheet();
  if (parkingPopupMode === 'hover' || parkingPopupMode === 'choice-hover') closeParkingPopup({ adjustPadding: false });
  refreshMapFrame({ duration: 0 });
});

// Размер панели меняется и без resize окна (загрузка данных, раздел фильтров).
// Реагируем только на изменение занимаемого ею места, а не на каждую перерисовку.
if (typeof ResizeObserver !== 'undefined') {
  sheetContentObserver = new ResizeObserver(() => {
    if (sheetState.drag) return;
    syncMobileSheet();
    const padding = JSON.stringify(getMapPadding());
    if (padding === lastCameraPadding || (map.isMoving() && !pendingCameraMove)) return;
    updateMapPadding();
  });
  sheetContentObserver.observe(ui.filterPanel);
  sheetContentObserver.observe(ui.filterBody);
}

/**
 * Сбрасывает значения фильтров парковок (для маломобильных, расстояние, цена) к исходному состоянию.
 */
function resetParkingFilterValues() {
  selectionState.parkingFilters.disabledOnly = false;
  selectionState.parkingFilters.maxDistanceMeters = null;
  selectionState.parkingFilters.maxPrice = null;
}

/**
 * Вычисляет верхнюю границу для ползунка фильтрации по цене на основе актуальных тарифов парковок.
 * @returns {number} Максимальное значение цены для шкалы фильтра.
 */
function parkingPriceLimit() {
  const rates = [...parkingPricesById.values()].map(rate => rate.price ?? 0);
  // Последняя позиция — «Без ограничения», отдельная от нуля даже для бесплатных парковок.
  return Math.ceil(Math.max(0, selectionState.parkingFilters.maxPrice ?? 0, ...rates)) + 1;
}

/**
 * Вычисляет верхнюю границу для ползунка фильтрации по расстоянию на основе реальных пеших маршрутов.
 * @returns {number} Максимальное значение расстояния в метрах для шкалы фильтра.
 */
function parkingDistanceLimit() {
  // Пешеходный путь может быть длиннее радиуса поиска. Последняя позиция снимает ограничение.
  let limit = selectionState.parkingFilters.maxDistanceMeters ?? 0;
  for (const distance of parkingDistancesById.values()) limit = Math.max(limit, distance);
  return Math.ceil(limit) + 1;
}

/**
 * Применяет текущие фильтры парковок (цена, расстояние, места для инвалидов, время), фильтрует геометрию и обновляет карту.
 * @param {Object} [options]
 * @param {boolean} [options.animate=true] Использовать ли плавную анимацию обновления парковок.
 */
function applyParkingFilters({ animate = true } = {}) {
  cancelParkingHoverOpen();
  cancelParkingHoverClose();
  const point = selectedObject();
  const { disabledOnly, maxDistanceMeters, maxPrice } = selectionState.parkingFilters;
  const allFeatures = point ? parkingsByObjectId.get(String(point.id)) ?? [] : [];
  parkingPricesById.clear();
  for (const feature of allFeatures) parkingPricesById.set(String(parkingId(feature)),
    parkingTariff(feature.properties.tariffs, selectionState.parkingFilters));
  const features = allFeatures.filter(feature => {
    const rate = parkingPricesById.get(String(parkingId(feature)));
    if (maxPrice !== null && (rate.price === null || rate.price > maxPrice)) return false;
    const capacity = Number(feature.properties.disabledCapacity);
    if (disabledOnly && !(Number.isFinite(capacity) && capacity > 0)) return false;
    if (maxDistanceMeters === null) return true;
    const distance = parkingDistancesById.get(String(parkingId(feature)));
    return distance !== undefined && distance <= maxDistanceMeters;
  });
  parkingFeaturesById.clear();
  for (const feature of features) parkingFeaturesById.set(String(parkingId(feature)), feature);
  // Проверяем, входит ли текущая выбранная парковка в отфильтрованный список.
  const selectedStillMatches = parkingFeaturesById.has(selectionState.parkingId);
  if (!selectedStillMatches) closeParkingPopup();
  else if (parkingPopupMode !== 'pinned') closeParkingPopup();
  parkingSheetContent()?.refreshTariffs?.();
  renderParkingFeatures(features, { animate });
  renderFiltersMode();
}

/**
 * Записывает GeoJSON-данные парковок в линейный и полигональный источники карты MapLibre.
 * @param {Array<Object>} features Полный набор геометрий парковок.
 * @param {Array<Object>} [displayed=features] Набор отображаемых парковок для фильтрации слоёв.
 */
function setParkingSources(features, displayed = features) {
  renderedParkingFeatures = displayed;
  map.getSource('parking-points')?.setData({ type: 'FeatureCollection', features });
  map.getSource('parking-areas')?.setData(parkingAreaGeoJSON(features));
  updateParkingLayerFilters();
}

/**
 * Устанавливает прозрачность для временных слоёв анимации появления и исчезновения парковок.
 * @param {'enter'|'exit'} phase Фаза анимации (появление или исчезновение).
 * @param {number} opacity Множитель целевой прозрачности от 0 до 1.
 * @param {number} [duration=0] Длительность перехода в миллисекундах.
 */
function setFilterFadeOpacity(phase, opacity, duration = 0) {
  for (const [kind, property, base] of [['lines', 'line-opacity', .86], ['areas', 'fill-opacity', .20]]) {
    const id = `parking-filter-${phase}-${kind}`;
    if (!map.getLayer(id)) continue;
    map.setPaintProperty(id, `${property}-transition`, { duration });
    map.setPaintProperty(id, property, base * opacity);
  }
}

/**
 * Немедленно останавливает анимацию перехода фильтрации парковок и очищает временные слои.
 */
function stopParkingFilterFade() {
  const fade = parkingFilterFade;
  if (!fade) return;
  parkingFilterFade = null;
  fade.subscription?.unsubscribe();
  clearTimeout(fade.timer);
  setFilterFadeOpacity('enter', 0);
  setFilterFadeOpacity('exit', 0);
  map.getSource('parking-filter-lines')?.setData(emptyGeoJSON());
  map.getSource('parking-filter-areas')?.setData(emptyGeoJSON());
  updateParkingLayerFilters();
}

/**
 * Отрисовывает парковки на карте с плавной анимацией появления новых и исчезновения исключённых объектов.
 * @param {Array<Object>} features Список отображаемых парковок.
 * @param {Object} [options]
 * @param {boolean} [options.animate=true] Использовать ли плавную анимацию перехода.
 */
function renderParkingFeatures(features, { animate = true } = {}) {
  if (!animate || !mapReady || selectionEntry || selectionExit
    || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    stopParkingFilterFade();
    setParkingSources(features);
    return;
  }
  if (parkingFilterFade) {
    // Пока идёт переход, запоминаем только последнюю выдачу. Быстрые движения
    // ползунка не обрывают прозрачность и не создают очередь старых фильтров.
    parkingFilterFade.next = features;
    return;
  }
  const previousIds = new Set(renderedParkingFeatures.map(f => String(parkingId(f))));
  const nextIds = new Set(features.map(f => String(parkingId(f))));
  const entering = features.filter(f => !previousIds.has(String(parkingId(f))));
  const exiting = renderedParkingFeatures.filter(f => !nextIds.has(String(parkingId(f))));
  if (!entering.length && !exiting.length) return;
  const phaseFeatures = (items, phase) => items.map(f => ({ ...f, properties: { ...f.properties, filterPhase: phase } }));
  const fade = { enterIds: entering.map(parkingId), subscription: null, timer: null, next: null, prepared: false };
  parkingFilterFade = fade;
  setFilterFadeOpacity('enter', 0);
  setFilterFadeOpacity('exit', 0);
  map.getSource('parking-filter-lines').setData({
    type: 'FeatureCollection', features: [
      ...phaseFeatures(entering, 'enter'), ...phaseFeatures(exiting, 'exit')
    ]
  });
  map.getSource('parking-filter-areas').setData({
    type: 'FeatureCollection', features: [
      ...phaseFeatures(parkingAreaGeoJSON(entering).features, 'enter'),
      ...phaseFeatures(parkingAreaGeoJSON(exiting).features, 'exit')
    ]
  });
  // Выбывающие парковки остаются в базовом источнике до готовности обоих временных
  // слоёв. Это исключает мигание между асинхронными обновлениями GeoJSON.
  setParkingSources([...features, ...exiting], renderedParkingFeatures);
  fade.subscription = map.on('render', () => {
    if (parkingFilterFade !== fade || !['parking-points', 'parking-areas', 'parking-filter-lines', 'parking-filter-areas']
      .every(id => map.isSourceLoaded(id))) return;
    if (!fade.prepared) {
      renderedParkingFeatures = features;
      updateParkingLayerFilters();
      setFilterFadeOpacity('exit', 1);
      fade.prepared = true;
      map.triggerRepaint();
      return;
    }
    fade.subscription.unsubscribe();
    setFilterFadeOpacity('enter', 1, SETTINGS.selectionFadeDuration);
    setFilterFadeOpacity('exit', 0, SETTINGS.selectionFadeDuration);
    fade.timer = setTimeout(() => {
      if (parkingFilterFade !== fade) return;
      const next = fade.next;
      stopParkingFilterFade();
      setParkingSources(features);
      if (next) renderParkingFeatures(next);
    }, SETTINGS.selectionFadeDuration);
  });
  map.triggerRepaint();
}

/**
 * Извлекает рассчитанные пешие расстояния для текущего объекта из кэша и обновляет локальный индекс расстояний.
 */
function useWalkingMetrics() {
  parkingDistancesById.clear();
  const entry = currentWalkingMetrics();
  if (entry?.status !== 'ready') return;
  for (const [id, metric] of entry.metrics) {
    if (metric.status === 'ready') parkingDistancesById.set(id, metric.distanceMeters);
  }
}

/**
 * Асинхронно загружает матрицу пеших расстояний и длительностей от выбранного объекта до парковок.
 * @param {string|number} objectId Идентификатор объекта университета.
 */
async function loadWalkingMetrics(objectId) {
  const key = String(objectId);
  if (walkingMetricsByObject.has(key)) return;
  const entry = { status: 'loading', metrics: new Map() };
  walkingMetricsByObject.set(key, entry);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15000);
  try {
    const response = await fetch(`/api/v1/points/${encodeURIComponent(key)}/walking-metrics`, { signal: controller.signal });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const data = await response.json();
    const metrics = data?.metricsByParkingId;
    if (data?.objectId !== key || data.distanceType !== 'walking' || !metrics
      || typeof metrics !== 'object' || Array.isArray(metrics)
      || Object.values(metrics).some(metric => !metric || (metric.status === 'not_found'
        ? metric.distanceMeters !== null || metric.durationSeconds !== null
        : metric.status !== 'ready' || !Number.isFinite(metric.distanceMeters) || metric.distanceMeters < 0
        || !Number.isFinite(metric.durationSeconds) || metric.durationSeconds < 0))) {
      throw new Error('Некорректные пешие расстояния');
    }
    entry.metrics = new Map(Object.entries(metrics));
    entry.status = 'ready';
  } catch {
    entry.status = 'error';
  } finally {
    clearTimeout(timeout);
  }
  // Поздний ответ сохраняем только в кэше. Чужие фильтры, камеру и круг он не меняет.
  if (String(selectionState.objectId) !== key) return;
  useWalkingMetrics();
  applyParkingFilters();
}

/**
 * Обновляет отображение парковочной зоны и поискового круга вокруг выбранного объекта университета.
 */
function updateObjectParking() {
  if (selectionExit) return;
  const parkingObject = selectedObject();
  if (parkingObject) void loadWalkingMetrics(parkingObject.id);
  useWalkingMetrics();
  stopParkingFilterFade();
  cancelSelectionEntry();
  const entry = mapReady ? prepareSelectionEntry() : null;
  applyParkingFilters({ animate: false });
  if (!mapReady || !map.getSource('campus-search')) return;
  map.getSource('campus-search').setData({
    type: 'FeatureCollection', features: parkingObject && parkingRadiusMeters !== null
      ? [campusSearchCircle(parkingObject.coords, parkingRadiusMeters)] : []
  });
  revealSelectionWhenReady(entry);
}

// Инициализация источников и слоёв парковок и пешеходного маршрута при загрузке карты.
map.on('load', () => {
  // Compact сохраняет доступ к источникам через кнопку i. Закрываем подпись только
  // при первом показе: последующее раскрытие пользователем не переопределяем.
  const attribution = map.getContainer().querySelector('.maplibregl-ctrl-attrib');
  attribution?.classList.toggle('maplibregl-compact-show', false);
  attribution?.removeAttribute('open');
  mapReady = true;
  // Источники пусты, пока пользователь не выбрал объект и API не передал радиус.
  map.addSource('parking-points', {
    type: 'geojson',
    data: emptyGeoJSON()
  });
  const beforeLabels = map.getStyle().layers.find(layer => layer.type === 'symbol')?.id;
  map.addSource('parking-route', { type: 'geojson', data: emptyGeoJSON() });
  map.addLayer({
    id: 'parking-route', type: 'line', source: 'parking-route',
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: {
      'line-color': '#dd4b42',
      'line-width': 4,
      'line-opacity': 0.9,
      'line-dasharray': [2, 1.5]
    }
  }, beforeLabels);
  map.addSource('campus-search', { type: 'geojson', data: emptyGeoJSON() });
  map.addLayer({
    id: 'campus-search-fill', type: 'fill', source: 'campus-search',
    paint: { 'fill-color': '#8b5cf6', 'fill-opacity': 0.07 }
  }, beforeLabels);
  map.addLayer({
    id: 'campus-search-outline', type: 'line', source: 'campus-search',
    paint: { 'line-color': '#8b5cf6', 'line-opacity': 0.35, 'line-width': 1.5 }
  }, beforeLabels);
  // Для замкнутых MultiLineString строим отдельную геометрию только для заливки.
  map.addSource('parking-areas', {
    type: 'geojson',
    data: emptyGeoJSON()
  });
  map.addLayer({
    id: 'parking-areas',
    type: 'fill',
    source: 'parking-areas',
    minzoom: 12,
    paint: { 'fill-color': '#236192', 'fill-opacity': 0.22, 'fill-antialias': false }
  }, beforeLabels);
  // Отображение линий парковочных зон (Pantone 647 C).
  map.addLayer({
    id: 'parking-points',
    minzoom: 12,
    type: 'line',
    source: 'parking-points',
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: {
      'line-color': '#236192',
      'line-width': ['interpolate', ['linear'], ['zoom'], 12, 1.5, 16, 3, 19, 4],
      'line-opacity': 0.86
    }
  }, beforeLabels);
  // В режиме выбора все совпадающие парковки получают собственные цвета.
  map.addLayer({
    id: 'parking-areas-choice',
    type: 'fill',
    source: 'parking-areas',
    filter: ['==', ['get', 'id'], '__none__'],
    minzoom: 0, // Выбранные парковки доступны и после программного отдаления.
    paint: { 'fill-color': '#236192', 'fill-opacity': .29, 'fill-antialias': false }
  }, beforeLabels);
  map.addLayer({
    id: 'parking-points-choice',
    type: 'line',
    source: 'parking-points',
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    filter: ['==', ['get', 'id'], '__none__'],
    minzoom: 0, // Выбранные парковки доступны и после программного отдаления.
    paint: { 'line-color': '#236192', 'line-width': 5, 'line-opacity': 1 }
  }, beforeLabels);
  // Наведение на вариант усиливает именно его заливку и обводку.
  map.addLayer({
    id: 'parking-areas-active',
    type: 'fill',
    source: 'parking-areas',
    filter: ['==', ['get', 'id'], '__none__'],
    minzoom: 0, // Общий кадр может отдалиться ниже 14; выбранная парковка остаётся видимой.
    paint: { 'fill-color': '#0e7490', 'fill-opacity': .35, 'fill-antialias': false }
  }, beforeLabels);
  // Выделенная линия использует фильтр по ID и не перекрывает соседние парковки.
  map.addLayer({
    id: 'parking-points-active',
    type: 'line',
    source: 'parking-points',
    minzoom: 0,
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    filter: ['==', ['get', 'id'], '__none__'],
    paint: { 'line-color': '#0e7490', 'line-width': 7, 'line-opacity': 1 }
  }, beforeLabels);

  // Временные слои содержат только изменившиеся парковки. Круг, активная
  // парковка и остальные линии продолжают использовать обычные слои.
  for (const kind of ['areas', 'lines']) {
    const line = kind === 'lines';
    const source = `parking-filter-${kind}`;
    map.addSource(source, { type: 'geojson', data: emptyGeoJSON() });
    for (const phase of ['enter', 'exit']) {
      map.addLayer({
        id: `parking-filter-${phase}-${kind}`, source, type: line ? 'line' : 'fill', minzoom: 12,
        ...(line ? { layout: { 'line-cap': 'round', 'line-join': 'round' } } : {}),
        filter: ['==', ['get', 'filterPhase'], phase],
        paint: line ? {
          'line-color': '#236192', 'line-opacity': 0,
          'line-width': map.getPaintProperty('parking-points', 'line-width')
        } : { 'fill-color': '#236192', 'fill-opacity': 0, 'fill-antialias': false }
      }, 'parking-areas-choice');
    }
  }

  const resetParkingCursor = () => { map.getCanvas().style.cursor = ''; };
  const overControl = event => event.originalEvent?.target?.closest(
    '.maplibregl-popup, .maplibregl-marker, .maplibregl-ctrl, button, input, select');
  map.on('mousemove', event => {
    if (overControl(event)) { cancelParkingHoverOpen(); return; }
    if (map.isMoving() || selectionState.objectId === null) {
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
    // Уход курсора с карточки запускает таймер её закрытия при перемещении к другой парковке.
    scheduleParkingHoverClose();
    scheduleParkingHoverOpen(candidates, event.lngLat, event.point);
  });
  map.on('mouseout', () => {
    resetParkingCursor();
    cancelParkingHoverOpen();
    scheduleParkingHoverClose();
  });
  map.on('movestart', event => {
    // Сдвиг из-за панели не закрывает только что показанный предпросмотр.
    if (event.panelLayout) return;
    if (event.originalEvent) {
      hasInteracted = true;
      autoFitOnResize = false;
      cancelCameraCompletion();
    }
    resetParkingCursor();
    cancelParkingHoverOpen();
    // Любое движение камеры отменяет отложенное наведение, включая pan/rotate/pitch.
    if (parkingPopupMode === 'hover' || parkingPopupMode === 'choice-hover') closeParkingPopup({ adjustPadding: false });
  });
  map.on('moveend', () => {
    // Если данные пришли во время перелёта, проверяем готовность снова после остановки.
    if (selectionEntry) map.triggerRepaint();
  });
  let previousZoom = map.getZoom();
  const trackUserZoom = event => {
    if (event.originalEvent) {
      // У pinch/wheel первый кадр уже применён к моменту zoomstart.
      // Начало жеста — последний известный масштаб ДО этого кадра.
      if (!userZoomActive) userZoomStart = previousZoom;
      userZoomActive = true;
      cancelCameraCompletion();
    }
    if (event.type === 'zoom') previousZoom = map.getZoom();
  };
  map.on('zoomstart', trackUserZoom);
  // Пользователь может перехватить уже идущий программный перелёт без нового zoomstart.
  map.on('zoom', trackUserZoom);
  map.on('zoomend', event => {
    if (stoppingCamera) { userZoomActive = false; userZoomStart = null; previousZoom = map.getZoom(); return; }
    const fromUser = userZoomActive || Boolean(event.originalEvent);
    const zoomedOut = map.getZoom() < (userZoomStart ?? previousZoom) - SETTINGS.zoomTolerance;
    userZoomActive = false;
    userZoomStart = null;
    previousZoom = map.getZoom();
    // Порог не зависит от открытых панелей. Проверяем только завершённое ручное отдаление.
    const clearZoom = fromUser && zoomedOut ? getSelectionClearZoom() : null;
    if (clearZoom !== null && map.getZoom() < clearZoom - SETTINGS.zoomTolerance
      && selectionState.objectId !== null) {
      hasInteracted = true;
      autoFitOnResize = false;
      clearPointSelection({ animate: true });
    }
  });
  map.on('click', event => {
    if (overControl(event)) return;
    cancelParkingHoverOpen();
    if (selectionState.objectId === null) return;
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
      updateParkingPanelLayout();
      cancelParkingHoverClose();
      hasInteracted = true;
      autoFitOnResize = false;
      hideFilterNotice();
      closeObjectCardForParking();
      updateMapPadding();
      return;
    }
    if (candidates.length === 1) openParkingCard(candidates[0].feature, event.lngLat);
    else if (candidates.length > 1) openParkingChoice(candidates, event.lngLat);
  });

  if (!hasInteracted) fitMapToPoints(allMapPoints, { bearing: 0, pitch: 0, duration: 0 });

  updateObjectParking();
  loadParkingData();
});

// На узких экранах фильтры не закрывают почти всю карту при первом показе.
setFilterPanelExpanded(!isMobileLayout());

/**
 * Обновляет статус загрузки данных в интерфейсе с возможностью отображения кнопки повтора запроса.
 * @param {string} key Ключ источника данных ('points'|'parking').
 * @param {string|null} message Текст сообщения о статусе или ошибке (null для скрытия).
 * @param {Function|null} [retry=null] Функция повтора операции при ошибке.
 */
function setDataStatus(key, message, retry = null) {
  if (!message) dataStates.delete(key);
  else dataStates.set(key, { message, retry });
  ui.dataStatus.replaceChildren();
  for (const { message: text, retry: action } of dataStates.values()) {
    const row = parkingElement('div', 'data-status__row');
    row.append(parkingElement('span', '', text));
    if (action) {
      const button = parkingElement('button', 'data-status__retry', 'Повторить');
      button.type = 'button';
      button.addEventListener('click', action);
      row.append(button);
    }
    ui.dataStatus.append(row);
  }
  ui.dataStatus.hidden = dataStates.size === 0;
  renderFiltersMode();
}

let pointsLoading = false;
/**
 * Загружает данные объектов университета через API, инициализирует маркеры и группы фильтров.
 */
async function loadUniversityData() {
  if (pointsLoading) return;
  pointsLoading = true;
  ui.resultCount.textContent = 'Загружаем объекты…';
  setDataStatus('points', 'Загружаем объекты университета…');
  try {
    markerPoints = await loadPoints();
    filterGroups = createFilterGroups(markerPoints);
    createFilterControls();
    createMarkers();
    allMapPoints = [...markerPoints];
    renderFilterState();
    setDataStatus('points', markerPoints.length ? null : 'В списке пока нет объектов университета.');
    if (mapReady && !hasInteracted) fitMapToPoints(allMapPoints, { bearing: 0, pitch: 0, duration: 0 });
  } catch (error) {
    ui.resultCount.textContent = 'Объекты не загружены';
    setDataStatus('points', 'Не удалось загрузить объекты университета.', loadUniversityData);
    console.warn('Ошибка загрузки объектов:', error);
  } finally {
    pointsLoading = false;
  }
}

let parkingLoading = false;
/**
 * Загружает данные парковочных зон и радиус поиска для объектов университета через API.
 */
async function loadParkingData() {
  if (parkingLoading) return;
  parkingLoading = true;
  setDataStatus('parking', 'Загружаем парковки…');
  try {
    const response = await fetch('/api/v1/parking-zones/by-object');
    if (!response.ok) {
      throw new Error(`Не удалось загрузить парковки: HTTP ${response.status}`);
    }
    const data = await response.json();
    const groups = data?.parkingsByObjectId;
    if (!groups || typeof groups !== 'object' || Array.isArray(groups)
      || Object.values(groups).some(features => !Array.isArray(features)
        || features.some(feature => !feature?.geometry
          || !['LineString', 'MultiLineString'].includes(feature.geometry.type)
          || feature.properties?.id == null))) throw new Error('Некорректный ответ API парковок');
    if (!Number.isFinite(data.searchRadiusMeters) || data.searchRadiusMeters <= 0) {
      throw new Error('API не передал корректный радиус поиска парковок. Обновите выгрузку на бэкенде.');
    }
    parkingsByObjectId = new Map(Object.entries(groups));
    parkingRadiusMeters = data.searchRadiusMeters;
    updateObjectParking();
    setDataStatus('parking', Object.values(groups).some(features => features.length) ? null : 'В данных пока нет парковок.');
    if (selectionState.objectId !== null) refreshMapFrame();
    else if (!hasInteracted) fitMapToPoints(allMapPoints, { bearing: 0, pitch: 0, duration: 0 });
  } catch (error) {
    setDataStatus('parking', 'Не удалось загрузить парковки.', loadParkingData);
    console.warn('Ошибка загрузки парковок:', error);
  } finally {
    parkingLoading = false;
  }
}

loadUniversityData();
