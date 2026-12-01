'use strict';
// Dock magnification: each icon grows as the pointer nears it and settles on a spring
// (the floating-dock feel: mass 0.1, stiffness 150, damping 12). Pure math, no DOM.

(function () {
  const BASE = 26;      // icon size far from the pointer (px)
  const PEAK = 36;      // icon size right under the pointer
  const REACH = 90;     // pointer distance at which an icon is back to BASE
  const SPRING = Object.freeze({ mass: 0.1, stiffness: 150, damping: 12 });
  const STEP = 1 / 240; // integration step (s); small enough to stay stable at these constants

  /** Size an icon wants for a pointer `distance` px from its centre (Infinity = pointer away). */
  function targetSize(distance) {
    const d = Math.abs(distance);
    if (!Number.isFinite(d) || d >= REACH) return BASE;
    return PEAK - (PEAK - BASE) * (d / REACH);
  }

  /** Advances one spring by `dt` seconds toward `target`; returns a new { size, velocity }. */
  function stepSpring(current, target, dt) {
    let { size, velocity } = current;
    for (let t = Math.min(dt, 0.1); t > 0; t -= STEP) {
      const h = Math.min(STEP, t);
      const accel = (-SPRING.stiffness * (size - target) - SPRING.damping * velocity) / SPRING.mass;
      velocity += accel * h;
      size += velocity * h;
    }
    return { size, velocity };
  }

  /** True once a spring is close enough to its target to stop animating. */
  function settled(current, target) {
    return Math.abs(current.size - target) < 0.05 && Math.abs(current.velocity) < 0.5;
  }

  const api = { BASE, PEAK, REACH, targetSize, stepSpring, settled };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else window.DockSpring = api;
})();
