import { points } from './points.js';

const map = new maplibregl.Map({
  container: 'map',
  style: 'https://tiles.openfreemap.org/styles/liberty',
  center: [37.6176, 55.7558],
  zoom: 10.5,
  maxBounds: [[36.8, 55.3], [38.4, 56.1]]
});

map.addControl(new maplibregl.NavigationControl(), 'top-right');

const markerStyles = {
  'Кампус': { icon: '🎓', color: '#2563eb' },
  'Колледж': { icon: '📚', color: '#0f766e' },
  'Лицей': { icon: '📖', color: '#65a30d' },
  'Спортцентр': { icon: '🏃', color: '#ea580c' },
  'Военный учебный центр': { icon: '🪖', color: '#475569' },
  'Общежитие': { icon: '🏠', color: '#c2415c' }
};

points.forEach(point => {
  const element = document.createElement('button');
  const markerStyle = markerStyles[point.kind] ?? { icon: '📍', color: '#64748b' };
  element.type = 'button';
  element.className = 'marker';
  element.textContent = markerStyle.icon;
  element.style.setProperty('--marker-color', markerStyle.color);

  const markerTitle = `${point.faculties ? point.faculties.join(', ') : point.kind}: ${point.address}`;
  element.title = markerTitle;
  element.setAttribute('aria-label', markerTitle);

  const popup = new maplibregl.Popup({ offset: 14 })
    .setHTML(`
      <div class="popup">
        <h3>${point.faculties ? point.faculties.map(faculty => `<span>${faculty}</span>`).join('') : point.kind}</h3>
        <p><b>${point.address}</b></p>
        ${point.dormitoryType ? `<p>Тип общежития: ${point.dormitoryType}</p>` : ''}
        <p class="kind">Координаты: ${point.coords[1].toFixed(6)}, ${point.coords[0].toFixed(6)}</p>
      </div>
    `);

  new maplibregl.Marker({ element })
    .setLngLat(point.coords)
    .setPopup(popup)
    .addTo(map);
});