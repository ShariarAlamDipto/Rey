'use strict';
// A visual renderer exists only while a visual is open. Keep only the newest pre-load state.
class LazyVisual {
  constructor({ create, place, send, onWindow = () => {} }) {
    Object.assign(this, { create, place, send, onWindow });
    this.window = null; this.ready = false; this.payload = null; this.focus = [];
    this.bounds = null;
  }

  update(action, payload) {
    if (action === 'hide') {
      const win = this.window;
      this.window = null; this.ready = false; this.payload = null; this.focus = [];
      this.onWindow(null);
      if (win && !win.isDestroyed()) { this.bounds = win.getBounds(); win.destroy(); }
      return;
    }
    if (action === 'focus') { this.focus = payload; if (this.ready) this.send(this.window, 'visual:focus', payload); return; }
    if (action !== 'show') return;
    this.payload = payload; this.focus = [];
    if (!this.window) {
      const win = this.create(); this.window = win; this.onWindow(win);
      win.on('close', () => { if (!win.isDestroyed()) this.bounds = win.getBounds(); });
      win.once('closed', () => { if (this.window === win) { this.window = null; this.ready = false; this.payload = null; this.onWindow(null); } });
      win.webContents.once('did-finish-load', () => {
        if (this.window !== win || win.isDestroyed()) return;
        this.ready = true; this.place(win, this.bounds); this.present();
      });
    } else if (this.ready) this.present();
  }

  present() {
    if (!this.payload || !this.window || this.window.isDestroyed()) return;
    this.send(this.window, 'visual:show', this.payload);
    this.send(this.window, 'visual:focus', this.focus);
    if (!this.window.isVisible()) this.window.showInactive();
  }
}
module.exports = { LazyVisual };
