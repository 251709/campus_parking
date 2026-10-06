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
const selectionCard = document.querySelector('#selection-card');
const selectionKind = document.querySelector('#selection-kind');
const selectionTitle = document.querySelector('#selection-title');
const selectionAddress = document.querySelector('#selection-address');
const selectionDetails = document.querySelector('#selection-details');
const facultyButtons = new Map();
const markerElements = new Map();
let selectedPointId = null;
let selectionRequestId = 0;
let selectedFaculty = null;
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
  selectedPointId = point.id;
  selectedFaculty = faculty;
  const requestId = ++selectionRequestId;
  selectionCard.hidden = true;
  selectionKind.textContent = point.kind;
  selectionTitle.textContent = point.faculties?.join('\n') || point.kind;
  selectionAddress.textContent = point.address;

  const details = [];
  if (point.dormitoryType) {
    details.push(`Тип общежития: ${point.dormitoryType}`);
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
  map.once('moveend', () => {
    if (selectionRequestId === requestId && selectedPointId === point.id) {
      selectionCard.hidden = false;
    }
  });
  map.flyTo({ center: point.coords, zoom: 15.5, duration: 900 });
}

function clearSelection() {
  selectedPointId = null;
  selectedFaculty = null;
  selectionRequestId += 1;
  selectionCard.hidden = true;
  selectionKind.textContent = '';
  selectionTitle.textContent = '';
  selectionAddress.textContent = '';
  selectionDetails.replaceChildren();

  facultyButtons.forEach(button => button.setAttribute('aria-pressed', 'false'));
  markerElements.forEach(element => element.classList.remove('marker--selected'));
  map.flyTo({ ...initialView, duration: 900 });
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
    if (selectedFaculty === faculty && selectedPointId === campus.id) {
      clearSelection();
      return;
    }

    selectPoint(campus, faculty);
  });
  facultyList.append(button);
  facultyButtons.set(faculty, button);
});

document.querySelector('#clear-selection').addEventListener('click', clearSelection);

const markerStyles = {
  'Кампус': { icon: '🎓', color: '#2563eb' },
  'Колледж': { icon: '📚', color: '#0f766e' },
  'Лицей': { icon: '📖', color: '#65a30d' },
  'Спортцентр': { icon: '🏃', color: '#ea580c' },
  'Военный учебный центр': { icon: '🪖', color: '#475569' },
  'Общежитие': { icon: '🏠', color: '#c2415c' }
};

const markerPoints = [
  ...points.filter(point => point.kind !== 'Кампус'),
  ...campuses
];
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

  element.addEventListener('click', () => selectPoint(point));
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