import { points } from './points.js';

const initialView = {
  center: [37.6176, 55.7558],
  zoom: 10.5,
  bearing: 0,
  pitch: 0
};

const map = new maplibregl.Map({
  container: 'map',
  style: 'https://tiles.openfreemap.org/styles/liberty',
  ...initialView,
  maxBounds: [[36.8, 55.3], [38.4, 56.1]]
});

map.addControl(new maplibregl.NavigationControl(), 'bottom-right');

const campuses = points.filter(point => point.kind === 'Кампус');
const filterPanel = document.querySelector('#filter-panel');
const filterToggle = document.querySelector('#filter-toggle');
const filterPanelContent = document.querySelector('#filter-panel-content');
const facultyList = document.querySelector('#faculty-list');
const buildingTypeList = document.querySelector('#building-type-list');
const selectionCard = document.querySelector('#selection-card');
const selectionKind = document.querySelector('#selection-kind');
const selectionTitle = document.querySelector('#selection-title');
const selectionAddress = document.querySelector('#selection-address');
const selectionDetails = document.querySelector('#selection-details');
const facultyButtons = new Map();
const buildingTypeButtons = new Map();
const markerElements = new Map();
const pointKinds = [...new Set(points.map(point => point.kind))];
let selectedPointId = null;
let selectionRequestId = 0;
let selectedFaculty = null;
let selectionOriginView = null;
let selectionWasAutoSelected = false;

function setFilterPanelExpanded(expanded) {
  filterPanel.classList.toggle('filter-panel--collapsed', !expanded);
  filterPanelContent.hidden = !expanded;
  filterToggle.setAttribute('aria-expanded', String(expanded));
  filterToggle.setAttribute(
    'aria-label',
    expanded ? 'Свернуть фильтры' : 'Развернуть фильтры'
  );
}

filterToggle.addEventListener('click', () => {
  setFilterPanelExpanded(filterPanelContent.hidden);
});

function selectPoint(point, faculty = null) {
  const isFacultySelection = faculty !== null;
  if (faculty !== null || selectedPointId !== null) {
    selectionWasAutoSelected = false;
  }
  if (selectedPointId === null && !isFacultySelection) {
    const center = map.getCenter();
    selectionOriginView = {
      center: [center.lng, center.lat],
      zoom: map.getZoom(),
      bearing: map.getBearing(),
      pitch: map.getPitch()
    };
  }

  selectedPointId = point.id;
  if (faculty !== null) {
    selectedFaculty = faculty;
  }
  const requestId = ++selectionRequestId;
  selectionCard.hidden = true;
  selectionKind.textContent = point.kind;
  selectionTitle.textContent = point.faculties?.join('\n') || point.kind;
  selectionAddress.textContent = point.address;

  const details = [];
  if (point.dormitoryType) {
    details.push(`Тип общежития: ${point.dormitoryType}`);
  }
  if (point.isTestData) {
    details.push('Тестовый объект');
  }
  details.push(`Координаты: ${point.coords[1].toFixed(6)}, ${point.coords[0].toFixed(6)}`);
  selectionDetails.replaceChildren(...details.map(detail => {
    const item = document.createElement('li');
    item.textContent = detail;
    return item;
  }));

  facultyButtons.forEach((button, faculty) => {
    button.setAttribute('aria-pressed', String(
      point.kind === 'Кампус' && faculty === selectedFaculty
    ));
  });
  markerElements.forEach((element, id) => {
    element.classList.toggle('marker--selected', id === selectedPointId);
  });
  applyActiveFilters({ fitMap: isFacultySelection, autoSelect: false });
  const filteredPoints = markerPoints.filter(point => pointMatchesActiveFilters(point));
  if (isFacultySelection && filteredPoints.length === 1) {
    selectionWasAutoSelected = true;
  }
  const shouldShowCard = !isFacultySelection || filteredPoints.length === 1;
  if (shouldShowCard) {
    map.once('moveend', () => {
      if (selectionRequestId === requestId && selectedPointId === point.id) {
        selectionCard.hidden = false;
      }
    });
  }
  if (!isFacultySelection || filteredPoints.length === 1) {
    map.flyTo({ center: point.coords, zoom: 15.5, duration: 900 });
  }
}

function clearSelection({
  resetView = true,
  preserveFilters = false,
  clearFilters = false
} = {}) {
  selectedPointId = null;
  const viewToRestore = selectionOriginView;
  selectionOriginView = null;
  selectionWasAutoSelected = false;
  if (!preserveFilters) {
    selectedFaculty = null;
  }
  selectionRequestId += 1;
  selectionCard.hidden = true;
  selectionKind.textContent = '';
  selectionTitle.textContent = '';
  selectionAddress.textContent = '';
  selectionDetails.replaceChildren();

  if (!preserveFilters) {
    facultyButtons.forEach(button => button.setAttribute('aria-pressed', 'false'));
  }
  if (clearFilters) {
    activeBuildingTypes.clear();
    buildingTypeButtons.forEach(button => {
      button.setAttribute('aria-pressed', 'false');
      button.title = `Показать: ${button.textContent}`;
    });
  }
  markerElements.forEach(element => element.classList.remove('marker--selected'));
  applyActiveFilters({ fitMap: false, autoSelect: false });
  if (resetView) {
    if (preserveFilters && (activeBuildingTypes.size > 0 || selectedFaculty)) {
      fitMapToFilteredPoints(
        markerPoints.filter(point => pointMatchesActiveFilters(point))
      );
    } else if (activeBuildingTypes.size > 0) {
      fitMapToFilteredPoints(
        markerPoints.filter(point => pointMatchesActiveFilters(point))
      );
    } else if (viewToRestore) {
      map.flyTo({ ...viewToRestore, duration: 900 });
    } else {
      map.flyTo({ ...initialView, duration: 900 });
    }
  }
}

const faculties = new Map();
campuses.forEach(campus => {
  (campus.faculties ?? []).forEach(faculty => {
    if (!faculties.has(faculty)) {
      faculties.set(faculty, campus);
    }
  });
});

faculties.forEach((campus, faculty) => {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'faculty-option';
  button.textContent = faculty;
  button.title = faculty;
  button.setAttribute('aria-pressed', 'false');
  button.addEventListener('click', () => {
    if (selectedFaculty === faculty) {
      clearSelection();
      return;
    }

    selectPoint(campus, faculty);
  });
  facultyList.append(button);
  facultyButtons.set(faculty, button);
});

const markerPoints = [
  ...points.filter(point => point.kind !== 'Кампус'),
  ...campuses
];
const markerPointById = new Map(markerPoints.map(point => [point.id, point]));
const activeBuildingTypes = new Set();

function pointMatchesActiveFilters(point) {
  const matchesType = activeBuildingTypes.size === 0 || activeBuildingTypes.has(point.kind);
  const matchesFaculty = !selectedFaculty
    || point.faculties?.includes(selectedFaculty);
  return matchesType && matchesFaculty;
}

function getMapPadding() {
  return window.matchMedia('(max-width: 700px)').matches
    ? { top: 90, right: 24, bottom: 60, left: 24 }
    : { top: 100, right: 80, bottom: 80, left: 340 };
}

function fitMapToFilteredPoints(filteredPoints) {

  if (filteredPoints.length === 0) {
    return;
  }

  if (filteredPoints.length === 1) {
    map.flyTo({
      center: filteredPoints[0].coords,
      zoom: 14.5,
      duration: 900
    });
    return;
  }

  const bounds = new maplibregl.LngLatBounds();
  filteredPoints.forEach(point => bounds.extend(point.coords));
  map.fitBounds(bounds, {
    padding: getMapPadding(),
    maxZoom: 14.5,
    duration: 900
  });
}

function applyActiveFilters({ fitMap = true, autoSelect = true } = {}) {
  markerElements.forEach((element, pointId) => {
    const point = markerPointById.get(pointId);
    const visible = pointMatchesActiveFilters(point);
    element.style.display = visible ? '' : 'none';
  });

  if (selectedPointId !== null) {
    const selectedPoint = markerPointById.get(selectedPointId);
    if (selectedPoint && !pointMatchesActiveFilters(selectedPoint)) {
      clearSelection({ resetView: false, preserveFilters: true });
    }
  }

  const filteredPoints = markerPoints.filter(point => pointMatchesActiveFilters(point));
  if (selectedPointId !== null
    && (selectedFaculty || activeBuildingTypes.size > 0)
    && filteredPoints.length !== 1) {
    selectionCard.hidden = true;
  }

  if (autoSelect
    && selectedPointId === null
    && (activeBuildingTypes.size > 0 || selectedFaculty)
    && filteredPoints.length === 1) {
    selectionWasAutoSelected = true;
    selectPoint(filteredPoints[0]);
    return;
  }

  if (fitMap && (activeBuildingTypes.size > 0 || selectedFaculty)) {
    fitMapToFilteredPoints(filteredPoints);
  } else if (fitMap) {
    map.flyTo({ ...initialView, duration: 900 });
  }
}

pointKinds.forEach(kind => {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'faculty-option';
  button.textContent = kind;
  button.title = `Показать: ${kind}`;
  button.setAttribute('aria-pressed', 'false');
  button.addEventListener('click', () => {
    if (activeBuildingTypes.has(kind)) {
      activeBuildingTypes.delete(kind);
    } else {
      activeBuildingTypes.add(kind);
    }

    button.setAttribute('aria-pressed', String(activeBuildingTypes.has(kind)));
    button.title = activeBuildingTypes.has(kind) ? `Скрыть: ${kind}` : `Показать: ${kind}`;
    applyActiveFilters();
  });
  buildingTypeList.append(button);
  buildingTypeButtons.set(kind, button);
});

document.querySelector('#clear-selection').addEventListener('click', () => {
  clearSelection({
    preserveFilters: !selectionWasAutoSelected,
    clearFilters: selectionWasAutoSelected
  });
});

const markerStyles = {
  'Кампус': { icon: '🎓', color: '#2563eb' },
  'Колледж': { icon: '📚', color: '#0f766e' },
  'Лицей': { icon: '📖', color: '#65a30d' },
  'Спортцентр': { icon: '🏃', color: '#ea580c' },
  'Военный учебный центр': { icon: '🪖', color: '#475569' },
  'Общежитие': { icon: '🏠', color: '#c2415c' }
};

const markerPositionCounts = new Map();

markerPoints.forEach(point => {
  const element = document.createElement('button');
  const markerStyle = markerStyles[point.kind] ?? { icon: '📍', color: '#64748b' };
  element.type = 'button';
  element.className = 'marker';
  element.textContent = markerStyle.icon;
  element.style.setProperty('--marker-color', markerStyle.color);

  const markerTitle = `${point.faculties ? point.faculties.join(', ') : point.kind}: ${point.address}`;
  element.title = markerTitle;
  element.setAttribute('aria-label', markerTitle);

  element.addEventListener('click', () => {
    if (selectedPointId === point.id) {
      return;
    }
    selectPoint(point);
  });
  markerElements.set(point.id, element);

  const positionKey = point.coords.join(',');
  const positionIndex = markerPositionCounts.get(positionKey) ?? 0;
  markerPositionCounts.set(positionKey, positionIndex + 1);
  const offset = positionIndex === 0 ? [0, 0] : [positionIndex * 18, 0];

  new maplibregl.Marker({ element })
    .setOffset(offset)
    .setLngLat(point.coords)
    .addTo(map);
});