// Builds an exact 3D maths figure (points, edges, faces, angle marks, North lines) from a
// validated figure (see main/figure-schema.js). Figure axes: x east, y north, z up; Three.js
// is y-up, so (x, y, z) maps to (x, z, -y). Every element is a mesh with userData.partId, so
// the existing focus/pick code works. Nothing here evaluates model-provided code.
import * as THREE from '../../../node_modules/three/build/three.module.js';
import { heightScale, floorRect, dashLayout } from './figure-scale.mjs';

const COLORS = Object.freeze({ floor: '#64748b', edge: '#e2e8f0', dashed: '#94a3b8', construction: '#f87171', point: '#fbbf24', angle: '#34d399', north: '#60a5fa' });
const toThree = (p, stretch = 1) => new THREE.Vector3(p.x, p.z * stretch, -p.y);

function material(color, opts = {}) {
  return new THREE.MeshStandardMaterial({ color: new THREE.Color(color), roughness: 0.5, metalness: 0.05, ...opts });
}

/** A thin cylinder from a to b. */
function rod(a, b, radius, mat) {
  const dir = b.clone().sub(a);
  const geo = new THREE.CylinderGeometry(radius, radius, dir.length(), 12);
  geo.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.clone().normalize()));
  geo.translate(...a.clone().add(b).multiplyScalar(0.5).toArray());
  return new THREE.Mesh(geo, mat);
}

/** A dashed line made of short rods (WebGL line widths are 1 px on Windows). */
function dashed(a, b, radius, mat, target) {
  const g = new THREE.Group();
  const len = a.distanceTo(b);
  const { count: n, dash } = dashLayout(len, target);
  for (let i = 0; i < n; i++) {
    const t0 = (i * 2 * dash) / len; const t1 = Math.min(1, ((i * 2 + 1) * dash) / len);
    g.add(rod(a.clone().lerp(b, t0), a.clone().lerp(b, t1), radius, mat));
  }
  return g;
}

/** Translucent polygon face (fan triangulation; faces are checked to be flat). */
function face(points, color) {
  const pos = [];
  for (let i = 1; i < points.length - 1; i++) pos.push(...points[0].toArray(), ...points[i].toArray(), ...points[i + 1].toArray());
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.computeVertexNormals();
  return new THREE.Mesh(geo, material(color, { transparent: true, opacity: 0.2, side: THREE.DoubleSide, depthWrite: false }));
}

/** Arc (or right-angle square) at vertex v between directions to p and q. */
function angleMark(v, p, q, r, right, radius, mat) {
  const u = p.clone().sub(v).normalize(); const w = q.clone().sub(v).normalize();
  if (right) {
    const a = v.clone().addScaledVector(u, r); const c = v.clone().addScaledVector(w, r);
    const b = a.clone().addScaledVector(w, r);
    const g = new THREE.Group();
    g.add(rod(a, b, radius, mat), rod(b, c, radius, mat));
    return { obj: g, labelAt: b.clone() };
  }
  const theta = u.angleTo(w);
  const pts = [];
  for (let i = 0; i <= 24; i++) {
    const t = (theta * i) / 24;
    // Rotate u towards w in their plane (slerp of unit vectors).
    const s = Math.sin(theta) || 1;
    pts.push(v.clone().add(u.clone().multiplyScalar(Math.sin(theta - t) / s).add(w.clone().multiplyScalar(Math.sin(t) / s)).multiplyScalar(r)));
  }
  const tube = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 32, radius, 8, false);
  const mid = pts[12].clone().sub(v).multiplyScalar(1.45).add(v);
  return { obj: new THREE.Mesh(tube, mat), labelAt: mid };
}

/** The horizontal floor (z = 0): a faint sheet with a grid, so heights read as standing on level ground. */
function floor(rect, toDisplay) {
  const g = new THREE.Group();
  const c = [[rect.minX, rect.minY], [rect.maxX, rect.minY], [rect.maxX, rect.maxY], [rect.minX, rect.maxY]].map(([x, y]) => toDisplay({ x, y, z: 0 }));
  const sheet = face(c, COLORS.floor);
  sheet.material.opacity = 0.12;
  sheet.renderOrder = -1;
  g.add(sheet);
  const pts = [];
  const lines = 8;
  for (let i = 0; i <= lines; i++) {
    const t = i / lines;
    pts.push(c[0].clone().lerp(c[1], t), c[3].clone().lerp(c[2], t), c[0].clone().lerp(c[3], t), c[1].clone().lerp(c[2], t));
  }
  const grid = new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color: COLORS.floor, transparent: true, opacity: 0.35 }));
  g.add(grid);
  g.userData.floor = true;
  return g;
}

function tag(obj, id, color) {
  obj.userData.partId = id;
  obj.traverse((m) => { if (m.isMesh) { m.userData.partId = id; m.userData.baseColor = color; } });
  return obj;
}

/**
 * @param {object} f validated figure
 * @param {number} targetSize model size in scene units
 * @returns {{ root:THREE.Group, parts:Map<string,THREE.Object3D>, meshes:THREE.Mesh[], labels:Array<{id:string,text:string,kind:string,at:THREE.Vector3}> }}
 */
export function buildFigure(f, targetSize = 3) {
  const stretch = heightScale(f.points); // display only; checks use the true coordinates
  const P = new Map(f.points.map((p) => [p.id, toThree(p, stretch)]));
  const box = new THREE.Box3().setFromPoints([...P.values()]);
  const size = Math.max(...box.getSize(new THREE.Vector3()).toArray(), 1e-6);
  const k = targetSize / size;
  const centre = box.getCenter(new THREE.Vector3());
  for (const [id, v] of P) P.set(id, v.sub(centre).multiplyScalar(k)); // work in display units
  const unit = targetSize; // geometry sizes relative to the displayed figure
  // Thin enough that the shortest edge (a 45 m mast beside 2000 m of ground) is still a line when zoomed in.
  const shortest = Math.min(...f.edges.map((e) => P.get(e.from).distanceTo(P.get(e.to))), unit);
  const thin = Math.min(unit * 0.006, shortest * 0.03); const dash = Math.min(unit * 0.025, shortest * 0.12);
  const root = new THREE.Group();
  const parts = new Map();
  const labels = [];
  const pickables = []; // what a click can select, by screen position (see figure-pick.mjs)
  const add = (id, obj, color) => { root.add(tag(obj, id, color)); parts.set(id, obj); };

  for (const fc of f.faces) add(fc.id, face(fc.points.map((id) => P.get(id)), fc.color), fc.color);
  for (const e of f.edges) {
    const color = COLORS[e.style === 'solid' ? 'edge' : e.style === 'dashed' ? 'dashed' : 'construction'];
    const mat = material(color);
    const a = P.get(e.from); const b = P.get(e.to);
    add(e.id, e.style === 'solid' ? rod(a, b, thin, mat) : dashed(a, b, thin * 0.9, mat, dash), color);
    if (e.label) labels.push({ id: e.id, text: e.label, kind: 'edge', at: a.clone().add(b).multiplyScalar(0.5) });
  }
  for (const an of f.angles) {
    const v = P.get(an.at); const p = P.get(an.from); const q = P.get(an.to);
    const r = Math.min(v.distanceTo(p), v.distanceTo(q), unit) * 0.22;
    const mark = angleMark(v, p, q, r, an.right, thin * 0.8, material(COLORS.angle));
    add(an.id, mark.obj, COLORS.angle);
    if (an.label && !an.right) labels.push({ id: an.id, text: an.label, kind: 'angle', at: mark.labelAt });
    pickables.push({ id: an.id, kind: 'angle', at: mark.labelAt });
  }
  for (const n of f.norths) {
    const base = P.get(n.at);
    const len = unit * 0.22;
    const tip = base.clone().add(new THREE.Vector3(0, 0, -len)); // north = -z in Three.js
    const g = new THREE.Group();
    const mat = material(COLORS.north);
    g.add(rod(base, tip, thin, mat));
    const head = new THREE.Mesh(new THREE.ConeGeometry(thin * 4, thin * 10, 16), mat);
    head.position.copy(tip);
    head.rotation.x = -Math.PI / 2;
    g.add(head);
    add(n.id, g, COLORS.north);
    labels.push({ id: n.id, text: 'N', kind: 'north', at: tip.clone().add(new THREE.Vector3(0, 0, -thin * 8)) });
  }
  for (const p of f.points) {
    const dot = new THREE.Mesh(new THREE.SphereGeometry(thin * 2.6, 16, 12), material(COLORS.point));
    dot.position.copy(P.get(p.id));
    add(p.id, dot, COLORS.point);
    labels.push({ id: p.id, text: p.id, kind: 'point', at: P.get(p.id).clone() });
  }
  for (const p of f.points) pickables.push({ id: p.id, kind: 'point', at: P.get(p.id) });
  for (const e of f.edges) pickables.push({ id: e.id, kind: 'edge', a: P.get(e.from), b: P.get(e.to) });
  const meshes = [];
  root.traverse((m) => { if (m.isMesh) meshes.push(m); });
  // Added after collecting meshes: the floor is never highlighted or picked as a part.
  const rect = floorRect(f.points);
  if (rect) root.add(floor(rect, (p) => toThree(p, stretch).sub(centre).multiplyScalar(k)));
  return { root, parts, meshes, labels, pickables, stretch };
}

/** Faces keep their see-through look when focus changes (setFocus would make them opaque). */
export function setFigureFocus(meshes, ids) {
  const focus = new Set(ids || []);
  for (const m of meshes) {
    const on = focus.has(m.userData.partId);
    const isFace = m.material.side === THREE.DoubleSide;
    m.material.emissive = new THREE.Color(on ? m.userData.baseColor : '#000000');
    m.material.emissiveIntensity = on ? 0.6 : 0;
    m.material.transparent = isFace || (focus.size > 0 && !on);
    m.material.opacity = isFace ? (on ? 0.45 : focus.size > 0 ? 0.08 : 0.2) : focus.size > 0 && !on ? 0.3 : 1;
  }
}
