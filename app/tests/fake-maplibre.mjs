// Контролируемое API MapLibre для проверки приложения без сети и WebGL.
class Evented {
  constructor() { this.listeners = new globalThis.Map(); }
  on(type, listener) {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type).add(listener);
    return { unsubscribe: () => this.listeners.get(type)?.delete(listener) };
  }
  emit(type, event = {}) {
    for (const listener of [...(this.listeners.get(type) || [])]) listener({ type, ...event });
  }
}

export class Map extends Evented {
  constructor(options) {
    super();
    this.container = document.querySelector('#map');
    this.options = options;
    const attribution = document.createElement('details');
    attribution.className = 'maplibregl-ctrl-attrib maplibregl-compact maplibregl-compact-show';
    attribution.setAttribute('open', '');
    this.container.append(attribution);
    this.center = options.center;
    this.zoom = options.zoom;
    this.bearing = options.bearing;
    this.pitch = options.pitch;
    this.padding = { top: 0, right: 0, bottom: 0, left: 0 };
    this.moving = false;
    this.motion = null;
    this.fitCalls = [];
    this.easeCalls = [];
    this.sources = new globalThis.Map();
    this.layers = [{ id: 'map-labels', type: 'symbol' }];
    this.parkingQueryFeatures = [];
    window.__fakeMap = this;
    setTimeout(() => this.emit('load'), 0);
  }
  addControl(control) {
    const node = control.onAdd(this);
    this.container.append(node);
  }
  getContainer() { return this.container; }
  getCenter() { return { lng: this.center[0], lat: this.center[1] }; }
  getZoom() { return this.zoom; }
  getMaxZoom() { return 22; }
  getBearing() { return this.bearing; }
  getPitch() { return this.pitch; }
  getPadding() { return this.padding; }
  isMoving() { return this.moving; }
  addSource(id, source) {
    const map = this;
    const stored = { ...source, loaded: true, revision: 0, setData(data) {
      this.data = data;
      this.loaded = false;
      const revision = ++this.revision;
      setTimeout(() => {
        if (revision !== this.revision) return;
        this.loaded = true;
        map.emit('render');
      }, map.sourceDelay ?? 10);
    } };
    this.sources.set(id, stored);
  }
  isSourceLoaded(id) { return this.sources.get(id)?.loaded ?? false; }
  triggerRepaint() { setTimeout(() => this.emit('render'), 0); }
  getSource(id) { return this.sources.get(id); }
  getStyle() { return { layers: this.layers }; }
  addLayer(layer, beforeId) {
    const index = this.layers.findIndex(item => item.id === beforeId);
    if (index < 0) this.layers.push(layer); else this.layers.splice(index, 0, layer);
  }
  getLayer(id) { return this.layers.find(layer => layer.id === id); }
  setFilter(id, filter) { this.getLayer(id).filter = filter; }
  getPaintProperty(id, property) { return this.getLayer(id).paint[property]; }
  setPaintProperty(id, property, value) { this.getLayer(id).paint[property] = value; }
  getCanvas() { return this.container; }
  queryRenderedFeatures(_bounds, { layers } = {}) {
    return layers?.includes('parking-points') ? this.parkingQueryFeatures : [];
  }
  project(value) { const c = Array.isArray(value) ? { lng: value[0], lat: value[1] } : value; return { x: c.lng * 600, y: c.lat * 600 }; }
  stop() {
    this.stopCalls = (this.stopCalls ?? 0) + 1;
    if (this.motion !== null) clearTimeout(this.motion);
    this.motion = null;
    if (this.moving) {
      this.moving = false;
      if (this.zooming) this.emit('zoomend', this.motionEventData);
      this.zooming = false;
      this.emit('moveend', this.motionEventData);
    }
  }
  _go(options, eventData = {}, applyBeforeStart = false) {
    this.motionEventData = eventData;
    this.zooming = options.zoom !== undefined && options.zoom !== this.zoom;
    this.moving = true;
    const apply = () => {
      if (options.center) this.center = options.center;
      if (options.zoom !== undefined) this.zoom = options.zoom;
      if (options.bearing !== undefined) this.bearing = options.bearing;
      if (options.pitch !== undefined) this.pitch = options.pitch;
      if (options.padding !== undefined) this.padding = options.padding;
    };
    // jumpTo, как и первый кадр touch/wheel в MapLibre, обновляет transform до zoomstart.
    if (applyBeforeStart) apply();
    this.emit('movestart', eventData);
    if (this.zooming) this.emit('zoomstart', eventData);
    if (!applyBeforeStart) apply();
    if (this.zooming) this.emit('zoom', eventData);
    const finish = () => {
      this.moving = false;
      this.motion = null;
      if (this.zooming) this.emit('zoomend', eventData);
      this.zooming = false;
      this.emit('moveend', eventData);
    };
    if (!options.duration) { finish(); return; }
    this.motion = setTimeout(finish, this.cameraDelay ?? 8);
  }
  flyTo(options, eventData) { this._go(options, eventData); }
  easeTo(options, eventData) { this.easeCalls.push({ ...options }); this._go(options, eventData); }
  jumpTo(options, eventData) { this._go({ ...options, duration: 0 }, eventData, true); }
  cameraForBounds(bounds, options = {}) {
    const points = bounds.points;
    const xs = points.map(p => (p[0] + 180) / 360);
    const ys = points.map(p => (1 - Math.log(Math.tan(Math.PI / 4 + p[1] * Math.PI / 360)) / Math.PI) / 2);
    const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
    const padding = options.padding ?? { top: 0, right: 0, bottom: 0, left: 0 };
    const viewport = this.container.getBoundingClientRect();
    const angle = (options.bearing ?? 0) * Math.PI / 180;
    const w = Math.abs(Math.cos(angle)) * (maxX - minX) + Math.abs(Math.sin(angle)) * (maxY - minY);
    const h = Math.abs(Math.sin(angle)) * (maxX - minX) + Math.abs(Math.cos(angle)) * (maxY - minY);
    const zoom = Math.min(options.maxZoom ?? 22,
      Math.log2((viewport.width - padding.left - padding.right) / (512 * w)),
      Math.log2((viewport.height - padding.top - padding.bottom) / (512 * h)));
    return {
      center: [(minX + maxX) * 180 - 180, Math.atan(Math.sinh(Math.PI * (1 - minY - maxY))) * 180 / Math.PI],
      zoom, bearing: options.bearing ?? 0, padding: { ...padding }
    };
  }
  fitBounds(bounds, options) {
    this.fitCalls.push({ points: bounds.points.map(p => [...p]), options: { ...options } });
    this._go({ ...options, ...this.cameraForBounds(bounds, options) });
  }

}

export class LngLatBounds {
  constructor() { this.points = []; }
  extend(coords) { this.points.push(coords); return this; }
}

export class NavigationControl {
  onAdd() { const element = document.createElement('div'); element.className = 'maplibregl-ctrl navigation-control'; return element; }
}

export class Marker extends Evented {
  constructor({ element }) { super(); this.element = element; this.element.classList.add('maplibregl-marker'); }
  setOffset(offset) { this.offset = offset; return this; }
  setLngLat(coords) { this.coords = coords; return this; }
  addTo(map) {
    map.getContainer().append(this.element);
    this.element.addEventListener('click', event => this.emit('click', { originalEvent: event }));
    return this;
  }
}

export class Popup extends Evented {
  constructor(options) { super(); this.options = options; }
  setLngLat(coords) { this.coords = coords; return this; }
  setDOMContent(content) { this.content = content; return this; }
  addTo(map) {
    this.element = document.createElement('div');
    this.element.popup = this;
    this.element.className = `maplibregl-popup ${this.options.className ?? 'building-popup'}`;
    const inner = document.createElement('div');
    inner.className = 'maplibregl-popup-content';
    if (this.options.closeButton) {
      const button = document.createElement('button');
      button.className = 'maplibregl-popup-close-button';
      button.textContent = '×';
      button.addEventListener('click', () => this.remove());
      inner.append(button);
    }
    inner.append(this.content);
    this.element.append(inner);
    map.getContainer().append(this.element);
    return this;
  }
  getElement() { return this.element; }
  remove() {
    if (!this.element?.isConnected) return;
    this.element.remove();
    this.emit('close');
  }
}
