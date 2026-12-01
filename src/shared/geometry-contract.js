// Pure, bounded geometry data validation shared by the main process and renderers.
(function () {
  'use strict';
  const EPS = 1e-8;
  const finite = (v) => typeof v === 'number' && Number.isFinite(v);
  const vec = (v, n, limit = 20) => Array.isArray(v) && v.length === n && v.every((x) => finite(x) && Math.abs(x) <= limit);
  const cross = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  function onEdge(a, b, p) { return Math.abs(cross(a, b, p)) < EPS && p[0] >= Math.min(a[0], b[0]) - EPS && p[0] <= Math.max(a[0], b[0]) + EPS && p[1] >= Math.min(a[1], b[1]) - EPS && p[1] <= Math.max(a[1], b[1]) + EPS; }
  function intersects(a, b, c, d) {
    const abC = cross(a, b, c), abD = cross(a, b, d), cdA = cross(c, d, a), cdB = cross(c, d, b);
    return (abC * abD < 0 && cdA * cdB < 0) || onEdge(a, b, c) || onEdge(a, b, d) || onEdge(c, d, a) || onEdge(c, d, b);
  }
  function inside(p, loop) {
    let yes = false;
    for (let i = 0, j = loop.length - 1; i < loop.length; j = i++) {
      const a = loop[i], b = loop[j];
      if (onEdge(a, b, p)) return false;
      if ((a[1] > p[1]) !== (b[1] > p[1]) && p[0] < (b[0] - a[0]) * (p[1] - a[1]) / (b[1] - a[1]) + a[0]) yes = !yes;
    }
    return yes;
  }
  function validLoop(loop) {
    if (!Array.isArray(loop) || loop.length < 3 || loop.length > 256 || !loop.every((p) => vec(p, 2, 0.5))) return false;
    let area = 0;
    for (let i = 0; i < loop.length; i++) {
      const a = loop[i], b = loop[(i + 1) % loop.length];
      if (Math.hypot(a[0] - b[0], a[1] - b[1]) < EPS) return false;
      area += a[0] * b[1] - b[0] * a[1];
      for (let j = i + 1; j < loop.length; j++) {
        if (j === i + 1 || (i === 0 && j === loop.length - 1)) continue;
        if (intersects(a, b, loop[j], loop[(j + 1) % loop.length])) return false;
      }
    }
    return Math.abs(area) > EPS;
  }
  function loopsIntersect(a, b) {
    return a.some((p, i) => b.some((q, j) => intersects(p, a[(i + 1) % a.length], q, b[(j + 1) % b.length])));
  }
  function validProfile(profile, holes = []) {
    if (!validLoop(profile) || !Array.isArray(holes) || holes.length > 8) return false;
    let count = profile.length;
    for (let i = 0; i < holes.length; i++) {
      const h = holes[i];
      if (!validLoop(h) || (count += h.length) > 256 || !inside(h[0], profile) || loopsIntersect(h, profile)) return false;
      for (let j = 0; j < i; j++) if (loopsIntersect(h, holes[j]) || inside(h[0], holes[j]) || inside(holes[j][0], h)) return false;
    }
    return true;
  }
  function normalizeGeometry(o) {
    const result = { profile: [], holes: [], start: [], end: [] };
    if (['polygon', 'extrusion'].includes(o.shape)) {
      if (!validProfile(o.profile, o.holes || [])) return null;
      result.profile = o.profile.map((p) => [...p]);
      result.holes = (o.holes || []).map((loop) => loop.map((p) => [...p]));
    } else if (o.shape === 'segment') {
      if (!vec(o.start, 3, 10) || !vec(o.end, 3, 10) || Math.hypot(...o.end.map((v, i) => v - o.start[i])) < 0.02) return null;
      result.start = [...o.start]; result.end = [...o.end];
    }
    return result;
  }
  function geometryRevision(objects) {
    return 'scene@2:' + JSON.stringify([...objects].sort((a, b) => a.id.localeCompare(b.id)).map((o) => [o.id, o.shape, o.w, o.h, o.d, o.profile || [], o.holes || [], o.start || [], o.end || []]));
  }
  function triangleBudget(objects) {
    const base = { box: 768, cube: 768, sphere: 3072, cylinder: 864, cone: 864, torus: 4608, capsule: 4096, pyramid: 48, plane: 128, ring: 128, arrow: 200, square: 128, triangle: 1, circle: 64, triangularPrism: 8, segment: 96 };
    return objects.reduce((sum, o) => sum + (o.shape === 'polygon' || o.shape === 'extrusion' ? 4 * ((o.profile?.length || 0) + (o.holes || []).reduce((n, loop) => n + loop.length, 0)) + 4 * (o.holes?.length || 0) : base[o.shape] || 0), 0);
  }
  const api = Object.freeze({ validProfile, normalizeGeometry, geometryRevision, triangleBudget });
  globalThis.ReyGeometryContract = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
