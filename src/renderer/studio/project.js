// Shape catalog and project (de)serialisation with strict validation.
// Projects are declarative data only: a whitelisted shape, colours, transforms, camera
// and ink samples. Nothing in a project file is ever executed.
import * as THREE from '../../../node_modules/three/build/three.module.js';
import '../../shared/geometry-contract.js';

export const FORMAT = 'rey-3d';
const LEGACY_FORMATS = ['screen-buddy-3d'];
export const VERSION = 2;
export const MAX_STROKES = 2000;
export const MAX_SEGMENTS = 20000;

function vaseGeometry() {
  const pts = [];
  for (let i = 0; i <= 24; i++) {
    const t = i / 24;
    const r = 0.35 + 0.35 * Math.sin(t * Math.PI * 1.1 + 0.3) + 0.12 * Math.sin(t * Math.PI * 4);
    pts.push(new THREE.Vector2(Math.max(0.05, r), t * 2 - 1));
  }
  return new THREE.LatheGeometry(pts, 96);
}

export const SHAPES = Object.freeze({
  sphere: { label: 'Sphere', make: () => new THREE.SphereGeometry(1, 96, 64) },
  torusKnot: { label: 'Torus knot', make: () => new THREE.TorusKnotGeometry(0.7, 0.24, 320, 48) },
  box: { label: 'Box', make: () => new THREE.BoxGeometry(1.5, 1.5, 1.5, 24, 24, 24) },
  cylinder: { label: 'Cylinder', make: () => new THREE.CylinderGeometry(0.7, 0.7, 1.8, 96, 24) },
  vase: { label: 'Vase', make: vaseGeometry },
  torus: { label: 'Ring', make: () => new THREE.TorusGeometry(0.8, 0.3, 64, 160) },
});

/** Geometry revision: strokes are only valid against the geometry they were drawn on. */
export function geometryRevision(shape) {
  return `${shape}@1`;
}

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const isColor = (v) => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v);
const isVec = (v, n) => Array.isArray(v) && v.length === n && v.every(isNum);

/**
 * Validates parsed project JSON. Returns a normalised copy or an error.
 * @returns {{ok:true, project:object} | {ok:false, error:string}}
 */
const SCENE_SHAPES = ['box', 'cube', 'sphere', 'cylinder', 'cone', 'torus', 'capsule', 'pyramid', 'plane', 'ring', 'arrow', 'square', 'triangle', 'circle', 'triangularPrism', 'polygon', 'extrusion', 'segment'];
const SCENE_NUMS = ['x', 'y', 'z', 'w', 'h', 'd', 'rx', 'ry', 'rz'];

/** Validates a multi-part model saved in a project (same rules as Rey's live visuals). */
function validateSceneObjects(list) {
  if (!Array.isArray(list) || !list.length || list.length > 40) return null;
  const out = [];
  const ids = new Set();
  for (const o of list) {
    if (!o || typeof o.id !== 'string' || !/^[\w-]{1,40}$/.test(o.id) || !SCENE_SHAPES.includes(o.shape)) return null;
    if (!SCENE_NUMS.every((k) => isNum(o[k]) && Math.abs(o[k]) <= 360) || !isColor(o.color)) return null;
    if (ids.has(o.id) || ['x', 'y', 'z'].some((k) => Math.abs(o[k]) > 20) || ['w', 'h', 'd'].some((k) => o[k] < 0.02 || o[k] > 10)) return null;
    ids.add(o.id);
    const geometry = globalThis.ReyGeometryContract.normalizeGeometry(o);
    if (!geometry) return null;
    out.push({
      ...Object.fromEntries(SCENE_NUMS.map((k) => [k, o[k]])),
      id: o.id, shape: o.shape, color: o.color,
      label: typeof o.label === 'string' ? o.label.slice(0, 40) : '',
      animate: 'none',
      ...geometry,
    });
  }
  return globalThis.ReyGeometryContract.triangleBudget(out) <= 100000 ? out : null;
}

export function validateProject(data, { maxSamples = 200000 } = {}) {
  if (!data || typeof data !== 'object') return { ok: false, error: 'Not a project file.' };
  if (data.format !== FORMAT && !LEGACY_FORMATS.includes(data.format)) return { ok: false, error: 'This is not a Rey 3D project.' };
  if (data.version !== 1 && data.version !== VERSION) return { ok: false, error: `Unsupported project version ${data.version}.` };
  const obj = data.object;
  let sceneObjects = null;
  if (data.version >= 2 && data.scene) {
    sceneObjects = validateSceneObjects(data.scene.objects);
    if (!sceneObjects) return { ok: false, error: 'The model in this project is damaged.' };
  }
  if (!obj || (!sceneObjects && !Object.hasOwn(SHAPES, obj.shape))) return { ok: false, error: 'Unknown object shape.' };
  if (!isColor(obj.color) || !isVec(obj.rotation, 3)) return { ok: false, error: 'Object data is damaged.' };
  const cam = data.camera;
  if (!cam || !isVec(cam.target, 3) || !isNum(cam.radius) || !isNum(cam.phi) || !isNum(cam.theta)) {
    return { ok: false, error: 'Camera data is damaged.' };
  }
  if (cam.radius < 0.2 || cam.radius > 100 || cam.target.some((n) => Math.abs(n) > 100) || Math.abs(cam.phi) > Math.PI * 2 || Math.abs(cam.theta) > 10000 || obj.rotation.some((n) => Math.abs(n) > 10000)) return { ok: false, error: 'Camera or rotation exceeds limits.' };
  if (!Array.isArray(data.strokes) || data.strokes.length > MAX_STROKES) return { ok: false, error: 'Stroke data is damaged or too large.' };
  let total = 0;
  const strokes = [];
  const meshKeys = new Set();
  const legacyKeys = new Map();
  let globalMeshIndex = 0;
  for (const part of sceneObjects || []) for (let i = 0; i < (part.shape === 'arrow' ? 2 : 1); i++) {
    meshKeys.add(`${part.id}#${i}`);
    legacyKeys.set(`${part.id}#${globalMeshIndex++}`, `${part.id}#${i}`);
  }
  const strokeIds = new Set();
  let segmentCount = 0;
  for (const s of data.strokes) {
    if (!s || typeof s.id !== 'string' || !isColor(s.color) || !isNum(s.size) || !isNum(s.opacity) || typeof s.usePressure !== 'boolean' || !Array.isArray(s.segments)) {
      return { ok: false, error: 'A stroke is damaged.' };
    }
    if (s.segments.length > MAX_SEGMENTS) return { ok: false, error: 'Too many stroke segments.' };
    for (const seg of s.segments) {
      if (++segmentCount > MAX_SEGMENTS) return { ok: false, error: 'Too many stroke segments.' };
      if (!Array.isArray(seg)) return { ok: false, error: 'A stroke is damaged.' };
      for (const q of seg) {
        if (!isVec(q, 7)) return { ok: false, error: 'A stroke sample is damaged.' };
        total += 1;
        if (total > maxSamples || q.some((n) => Math.abs(n) > 10000)) return { ok: false, error: 'Project ink exceeds its limits.' };
      }
    }
    if (total > maxSamples) return { ok: false, error: 'Project has too many ink samples.' };
    const meshId = sceneObjects && data.geometryRev === 'scene@1' ? legacyKeys.get(s.meshId) : s.meshId;
    if (!/^[\w-]{1,64}$/.test(s.id) || strokeIds.has(s.id) || (sceneObjects && !meshKeys.has(meshId))) return { ok: false, error: 'Stroke identity or model attachment is invalid.' };
    strokeIds.add(s.id);
    strokes.push({
      id: s.id.slice(0, 64),
      meshId: typeof meshId === 'string' ? meshId.slice(0, 80) : null,
      color: s.color,
      size: Math.min(40, Math.max(0.5, s.size)),
      opacity: Math.min(1, Math.max(0.05, s.opacity)),
      usePressure: s.usePressure,
      segments: s.segments,
    });
  }
  const compatibleLegacy = sceneObjects && data.geometryRev === 'scene@1' && sceneObjects.every((o) => !['polygon', 'extrusion', 'segment'].includes(o.shape));
  const staleInk = !compatibleLegacy && data.geometryRev !== (sceneObjects ? globalThis.ReyGeometryContract.geometryRevision(sceneObjects) : geometryRevision(obj.shape));
  return {
    ok: true,
    project: {
      object: { shape: obj.shape, color: obj.color, rotation: obj.rotation },
      sceneObjects,
      title: typeof data.scene?.title === 'string' ? data.scene.title.slice(0, 80) : '',
      camera: { target: cam.target, radius: cam.radius, phi: cam.phi, theta: cam.theta },
      strokes,
      staleInk,
    },
  };
}

export function serializeProject({ shape, color, rotation, camera, strokes, sceneObjects = null, title = '' }) {
  return JSON.stringify({
    format: FORMAT,
    version: VERSION,
    savedAt: new Date().toISOString(),
    object: { shape, color, rotation },
    ...(sceneObjects ? { scene: { title, objects: sceneObjects } } : {}),
    geometryRev: sceneObjects ? globalThis.ReyGeometryContract.geometryRevision(sceneObjects) : geometryRevision(shape),
    camera,
    strokes,
  });
}
