'use strict';

/** Session-only choice; monitor IDs, not their current ordering, identify a pinned screen. */
class DisplaySelection {
  constructor(screen) { this.screen = screen; this.selected = 'pointer'; }

  status() {
    const primary = this.screen.getPrimaryDisplay().id;
    const displays = this.screen.getAllDisplays();
    return { selected: this.selected, displays: displays.map((d, i) => ({
      id: String(d.id), name: `Screen ${i + 1}${d.label ? ` — ${d.label}` : ''}${d.id === primary ? ' (primary)' : ''}`,
      bounds: { ...d.bounds }, scaleFactor: d.scaleFactor,
    })) };
  }

  select(id) {
    if (typeof id !== 'string' || (id !== 'pointer' && !this.screen.getAllDisplays().some((d) => String(d.id) === id))) {
      return { ok: false, error: 'That screen is no longer connected. Choose a connected screen.' };
    }
    this.selected = id;
    return { ok: true, capture: this.status() };
  }

  resolve() {
    const point = this.screen.getCursorScreenPoint();
    const display = this.selected === 'pointer' ? this.screen.getDisplayNearestPoint(point)
      : this.screen.getAllDisplays().find((d) => String(d.id) === this.selected);
    if (!display) return null;
    const b = display.bounds;
    const inside = point.x >= b.x && point.x < b.x + b.width && point.y >= b.y && point.y < b.y + b.height;
    return { display, cursor: inside ? { x: (point.x - b.x) / b.width, y: (point.y - b.y) / b.height } : null };
  }

  reconcile() {
    if (this.selected !== 'pointer' && !this.screen.getAllDisplays().some((d) => String(d.id) === this.selected)) {
      this.selected = 'pointer';
      return true;
    }
    return false;
  }
}

module.exports = { DisplaySelection };
