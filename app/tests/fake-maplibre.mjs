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
    this.center = options.center;
    this.zoom = options.zoom;
    this.bearing = options.bearing;
    this.pitch = options.pitch;
    this.padding = { top: 0, right: 0, bottom: 0, left: 0 };
    this.moving = false;
    this.motion = null;
    this.fitCalls = [];
    window.__fakeMap = this;
    this.markers = [];
    this.popups = [];
    this.flyCalls = [];
    this.jumpCalls = [];
    this.instantMovement = false;
    this.suppressMoveEnd = false;
    // load и завершение движения вызывает тест явно.
  }
  addControl(control) {
    const node = control.onAdd(this);
    this.container.append(node);
  }
  getContainer() { return this.container; }
  getCenter() { return { lng: this.center[0], lat: this.center[1] }; }
  getZoom() { return this.zoom; }
  getBearing() { return this.bearing; }
  getPitch() { return this.pitch; }
  getPadding() { return this.padding; }
  isMoving() { return this.moving; }
  project(value) { const c = Array.isArray(value) ? { lng: value[0], lat: value[1] } : value; return { x: c.lng * 600, y: c.lat * 600 }; }
  stop() {
    this.motion = null;
    if (this.moving) { this.moving = false; this.emit('moveend'); }
  }
  _go(options) {
    if (options.center) this.center = options.center;
    if (options.zoom !== undefined) this.zoom = options.zoom;
    if (options.bearing !== undefined) this.bearing = options.bearing;
    if (options.pitch !== undefined) this.pitch = options.pitch;
    if (options.padding !== undefined) this.padding = options.padding;
    if (!options.duration || this.instantMovement) {
      this.moving = false;
      if (!this.suppressMoveEnd) this.emit('moveend');
      return;
    }
    this.moving = true;
  }
  finishMovement(event = {}) {
    if (!this.moving) return;
    this.moving = false;
    this.emit('moveend', event);
  }
  flyTo(options) { this.flyCalls.push({ ...options }); this._go(options); }
  jumpTo(options) { this.jumpCalls.push({ ...options }); this._go({ ...options, duration: 0 }); }
  fitBounds(bounds, options) {
    const points = bounds.points;
    if (points.length === 0 || points.some(coords => coords.length !== 2 || !coords.every(Number.isFinite))) {
      throw new Error('fitBounds требует непустые конечные координаты');
    }
    this.fitCalls.push({ points: points.map(p => [...p]), options: { ...options } });
    const longitudes = points.map(p => p[0]);
    const latitudes = points.map(p => p[1]);
    this._go({
      center: [(Math.min(...longitudes) + Math.max(...longitudes)) / 2, (Math.min(...latitudes) + Math.max(...latitudes)) / 2],
      zoom: options.maxZoom,
      ...options
    });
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
    map.markers.push(this);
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
    map.popups.push(this);
    this.element = document.createElement('div');
    this.element.className = `maplibregl-popup ${this.options.className ?? ''}`;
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
    if (this.options.focusAfterOpen && this.options.closeButton) inner.children[0].focus();
    return this;
  }
  getElement() { return this.element; }
  remove() {
    if (!this.element?.isConnected) return;
    this.element.remove();
    this.emit('close');
  }
}
