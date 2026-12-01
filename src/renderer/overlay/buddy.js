'use strict';
/* global overlay, origin */
// Cursor buddy: a small blue pointer that follows the mouse with a springy lag, shows a
// waveform while listening and a spinner while thinking, and flies along a curved arc to
// whatever Rey is talking about, with a label bubble, then flies back.
// Flight maths (quadratic Bézier, smoothstep easing, tangent rotation, scale pulse) is
// adapted from Clicky by Farza (MIT): https://github.com/farzaa/clicky
// Animation only runs while something is moving, so an idle buddy costs no CPU.

(function () {
  const el = document.getElementById('buddy');
  const bubble = document.getElementById('bubble');
  const tri = el.querySelector('.tri');
  const FOLLOW_OFFSET = { x: 16, y: 20 };
  const REST_ROTATION = -12; // the pointer path already leans like a cursor

  const b = { x: -200, y: -200, tx: -200, ty: -200, rot: REST_ROTATION, scale: 1, mode: 'follow', cursor: null };
  const queue = [];
  let raf = 0;
  let flight = null;
  let holdTimer = 0;

  function paint() {
    el.style.transform = `translate(${b.x}px, ${b.y}px) scale(${b.scale})`;
    tri.style.setProperty('--rot', `${b.rot}deg`);
  }

  function frame(now) {
    raf = 0;
    let moving = false;
    if (flight) {
      const lin = Math.min(1, (now - flight.start) / flight.duration);
      const t = lin * lin * (3 - 2 * lin); // smoothstep
      const u = 1 - t;
      const { p0, p1, p2 } = flight;
      b.x = u * u * p0.x + 2 * u * t * p1.x + t * t * p2.x;
      b.y = u * u * p0.y + 2 * u * t * p1.y + t * t * p2.y;
      const dx = 2 * u * (p1.x - p0.x) + 2 * t * (p2.x - p1.x);
      const dy = 2 * u * (p1.y - p0.y) + 2 * t * (p2.y - p1.y);
      b.rot = (Math.atan2(dy, dx) * 180) / Math.PI + 45; // point the tip along the path
      b.scale = 1 + Math.sin(lin * Math.PI) * 0.3;
      moving = lin < 1;
      if (!moving) { const done = flight.done; flight = null; b.scale = 1; b.rot = REST_ROTATION; done(); }
    } else if (b.mode === 'follow') {
      const dx = b.tx - b.x;
      const dy = b.ty - b.y;
      b.x += dx * 0.32;
      b.y += dy * 0.32;
      moving = Math.abs(dx) > 0.4 || Math.abs(dy) > 0.4;
      if (!moving) { b.x = b.tx; b.y = b.ty; }
    }
    paint();
    if (moving || flight) kick();
  }

  function kick() { if (!raf) raf = requestAnimationFrame(frame); }

  function flyTo(target, done) {
    const p0 = { x: b.x, y: b.y };
    const dist = Math.hypot(target.x - p0.x, target.y - p0.y);
    const arc = Math.min(dist * 0.2, 80);
    flight = {
      p0, p2: target, p1: { x: (p0.x + target.x) / 2, y: (p0.y + target.y) / 2 - arc },
      start: performance.now(), duration: Math.min(Math.max(dist / 800, 0.6), 1.4) * 1000, done,
    };
    kick();
  }

  function showBubble(text, at) {
    if (!text) return;
    bubble.textContent = '';
    bubble.hidden = false;
    const left = Math.min(at.x + 18, window.innerWidth - 12 - Math.min(320, text.length * 9 + 24));
    bubble.style.transform = `translate(${left}px, ${at.y + 6}px) scale(0.5)`;
    bubble.style.opacity = '1';
    let i = 0;
    const step = () => {
      if (b.mode !== 'pointing') return;
      bubble.textContent = text.slice(0, ++i);
      if (i === 1) bubble.style.transform = `translate(${left}px, ${at.y + 6}px) scale(1)`;
      if (i < text.length) setTimeout(step, 30 + Math.random() * 30);
    };
    step();
  }

  function hideBubble() {
    bubble.style.opacity = '0';
    setTimeout(() => { if (b.mode !== 'pointing') bubble.hidden = true; }, 300);
  }

  /** Points at the next queued target; afterwards returns to the mouse. */
  function nextPoint() {
    clearTimeout(holdTimer);
    const p = queue.shift();
    if (!p) {
      b.mode = 'return';
      hideBubble();
      const home = b.cursor ? { x: b.cursor.x + FOLLOW_OFFSET.x, y: b.cursor.y + FOLLOW_OFFSET.y } : { x: b.x, y: b.y };
      flyTo(home, () => { b.mode = 'follow'; if (b.cursor) { b.tx = b.cursor.x + FOLLOW_OFFSET.x; b.ty = b.cursor.y + FOLLOW_OFFSET.y; } kick(); });
      return;
    }
    b.mode = 'flying';
    hideBubble();
    const target = {
      x: Math.max(20, Math.min(p.x + 8, window.innerWidth - 20)),
      y: Math.max(20, Math.min(p.y + 12, window.innerHeight - 20)),
    };
    flyTo(target, () => {
      b.mode = 'pointing';
      showBubble(p.label || 'Right here', target);
      holdTimer = setTimeout(nextPoint, queue.length ? 2200 : 3200);
    });
  }

  overlay.onBuddy('cursor', (p) => {
    b.cursor = p;
    if (b.mode !== 'follow') return;
    b.tx = p.x + FOLLOW_OFFSET.x;
    b.ty = p.y + FOLLOW_OFFSET.y;
    if (b.x < -100) { b.x = b.tx; b.y = b.ty; } // first appearance: no long slide
    kick();
  });

  overlay.onBuddy('state', (state) => {
    el.dataset.state = state;
    if (state === 'listening' || state === 'idle') { queue.length = 0; if (b.mode === 'pointing') nextPoint(); }
  });

  overlay.onBuddy('point', (p) => {
    if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) return;
    // Points are display-local; the buddy moves in window coordinates (see `origin` in overlay.js).
    queue.push({ x: p.x - origin.x, y: p.y - origin.y, label: String(p.label || '').slice(0, 40) });
    if (b.mode === 'follow') nextPoint();
  });

  overlay.onBuddy('visible', (on) => { el.hidden = !on; if (!on) { bubble.hidden = true; queue.length = 0; } });

  window.__buddy = { state: b, queue }; // smoke test hook
})();
