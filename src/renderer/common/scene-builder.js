// Builds Three.js meshes from validated, declarative visual objects (see main/visual-schema.js).
// Sizes are baked into each part's geometry (mesh scale stays 1), so surface ink drawn on a
// part in the 3D Studio keeps true proportions. Nothing here evaluates model-provided code.
import * as THREE from '../../../node_modules/three/build/three.module.js';
import '../../shared/geometry-contract.js';

const DEG = Math.PI / 180;

function unitGeometry(shape) {
  switch (shape) {
    case 'cube':
    case 'box': return new THREE.BoxGeometry(1, 1, 1, 8, 8, 8);
    case 'sphere': return new THREE.SphereGeometry(0.5, 48, 32);
    case 'cylinder': return new THREE.CylinderGeometry(0.5, 0.5, 1, 48, 8);
    case 'cone': return new THREE.ConeGeometry(0.5, 1, 48, 8);
    case 'pyramid': return new THREE.ConeGeometry(0.5, 1, 4, 4);
    case 'capsule': return new THREE.CapsuleGeometry(0.25, 0.5, 12, 32).scale(2, 1, 2);
    case 'torus': return new THREE.TorusGeometry(0.38, 0.12, 24, 96);
    case 'ring': return new THREE.RingGeometry(0.3, 0.5, 64);
    case 'square':
    case 'plane': return new THREE.PlaneGeometry(1, 1, 8, 8);
    case 'circle': return new THREE.CircleGeometry(0.5, 64);
    case 'triangle': return new THREE.ShapeGeometry(trianglePath());
    case 'triangularPrism': return new THREE.ExtrudeGeometry(trianglePath(), { depth: 1, steps: 1, bevelEnabled: false }).translate(0, 0, -0.5);
    default: return null;
  }
}

function trianglePath() {
  return new THREE.Shape().moveTo(0, 0.5).lineTo(-0.5, -0.5).lineTo(0.5, -0.5).closePath();
}

function profilePath(o) {
  if (!globalThis.ReyGeometryContract.normalizeGeometry(o)) throw new Error('Invalid polygon profile.');
  const shape = new THREE.Shape(o.profile.map(([x, y]) => new THREE.Vector2(x, y)));
  for (const loop of o.holes || []) shape.holes.push(new THREE.Path(loop.map(([x, y]) => new THREE.Vector2(x, y))));
  return shape;
}

export const FLAT_SHAPES = Object.freeze(['plane', 'ring', 'square', 'triangle', 'circle', 'polygon']);

function makeMaterial(color, flat) {
  return new THREE.MeshStandardMaterial({
    color: new THREE.Color(color), roughness: 0.55, metalness: 0.08, side: flat ? THREE.DoubleSide : THREE.FrontSide,
  });
}

/** An arrow part: shaft + head along +Y, length h, thickness w. */
function makeArrow(o) {
  const g = new THREE.Group();
  const len = Math.max(0.1, o.h);
  const r = Math.max(0.02, o.w / 2);
  const mat = makeMaterial(o.color, false);
  const shaft = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.45, r * 0.45, len * 0.72, 24).translate(0, -len * 0.14, 0), mat);
  const head = new THREE.Mesh(new THREE.ConeGeometry(r, len * 0.28, 24).translate(0, len * 0.36, 0), mat);
  g.add(shaft, head);
  return g;
}

/**
 * Creates one part. Returns an Object3D whose userData.partId is set on every mesh inside.
 * @param {{id:string, shape:string, x:number,y:number,z:number, w:number,h:number,d:number, rx:number,ry:number,rz:number, color:string, label:string, animate:string}} o
 */
export function buildPart(o) {
  let obj;
  if (o.shape === 'arrow') {
    obj = makeArrow(o);
  } else if (o.shape === 'segment') {
    if (!globalThis.ReyGeometryContract.normalizeGeometry(o)) throw new Error('Invalid segment endpoints.');
    const start = new THREE.Vector3(...o.start), end = new THREE.Vector3(...o.end);
    const direction = end.clone().sub(start);
    const geo = new THREE.CylinderGeometry(o.w / 2, o.w / 2, direction.length(), 24);
    geo.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), direction.normalize()));
    geo.translate(...start.add(end).multiplyScalar(0.5).toArray());
    obj = new THREE.Mesh(geo, makeMaterial(o.color, false));
  } else {
    const geo = o.shape === 'polygon' ? new THREE.ShapeGeometry(profilePath(o)) : o.shape === 'extrusion' ? new THREE.ExtrudeGeometry(profilePath(o), { depth: 1, steps: 1, bevelEnabled: false }).translate(0, 0, -0.5) : unitGeometry(o.shape);
    if (!geo) return null;
    const flat = FLAT_SHAPES.includes(o.shape);
    const h = ['triangle', 'triangularPrism'].includes(o.shape) ? o.w * Math.sqrt(3) / 2 : ['square', 'circle', 'cube'].includes(o.shape) ? o.w : o.h;
    geo.scale(o.w, h, flat ? 1 : o.shape === 'cube' ? o.w : o.d);
    geo.computeBoundingSphere();
    obj = new THREE.Mesh(geo, makeMaterial(o.color, flat));
  }
  obj.position.set(o.x, o.y, o.z);
  obj.rotation.set(o.rx * DEG, o.ry * DEG, o.rz * DEG);
  obj.userData.partId = o.id;
  obj.userData.label = o.label;
  obj.userData.animate = o.animate;
  obj.traverse((m) => { if (m.isMesh) { m.userData.partId = o.id; m.userData.baseColor = o.color; } });
  return obj;
}

/**
 * Builds the whole model, centred at the origin and scaled to about `targetSize` units.
 * @returns {{ root: THREE.Group, parts: Map<string, THREE.Object3D>, meshes: THREE.Mesh[] }}
 */
export function buildModel(objects, targetSize = 3) {
  if (!Array.isArray(objects) || objects.length > 40 || globalThis.ReyGeometryContract.triangleBudget(objects) > 100000) throw new Error('Scene exceeds its geometry budget.');
  const content = new THREE.Group();
  const parts = new Map();
  for (const o of objects) {
    const part = buildPart(o);
    if (!part) { disposeModel(content); throw new Error(`Unsupported model part: ${o.shape}`); }
    content.add(part);
    parts.set(o.id, part);
  }
  const box = new THREE.Box3().setFromObject(content);
  const size = box.getSize(new THREE.Vector3());
  const centre = box.getCenter(new THREE.Vector3());
  const k = targetSize / Math.max(size.x, size.y, size.z, 0.001);
  content.position.sub(centre);
  const root = new THREE.Group();
  root.add(content);
  root.scale.setScalar(k);
  const meshes = [];
  root.traverse((m) => { if (m.isMesh) meshes.push(m); });
  return { root, parts, meshes };
}

/** Glows the focused parts and dims the rest; empty list restores everything. */
export function setFocus(meshes, ids) {
  const focus = new Set(ids || []);
  for (const m of meshes) {
    const on = focus.has(m.userData.partId);
    m.material.emissive = new THREE.Color(on ? m.userData.baseColor : '#000000');
    m.material.emissiveIntensity = on ? 0.55 : 0;
    m.material.transparent = focus.size > 0 && !on;
    m.material.opacity = focus.size > 0 && !on ? 0.35 : 1;
  }
}

/** Frees the GPU resources of everything under root (meshes, lines, points), each once. */
export function disposeModel(root) {
  const owned = new Set();
  root?.traverse((m) => {
    if (m.geometry) owned.add(m.geometry);
    for (const mat of [m.material].flat()) if (mat) owned.add(mat);
  });
  for (const r of owned) r.dispose();
  root?.parent?.remove(root);
}
