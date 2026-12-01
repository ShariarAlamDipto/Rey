// Surface-anchored ink. Each stroke stores samples in the OBJECT'S LOCAL space
// (position + surface normal + pressure), so the ink is parented to the mesh and stays
// on the same spot through camera orbits and object rotations. Strokes are separate,
// editable data; the object's geometry and material are never modified.
import * as THREE from '../../../node_modules/three/build/three.module.js';

export const MAX_SAMPLES_PER_STROKE = 4000;
export const MAX_TOTAL_SAMPLES = 200000;
const MIN_SPACING = 0.004;   // local units; skip samples closer than this
const MAX_JUMP = 0.18;       // local units; a larger jump splits the stroke
const NORMAL_OFFSET = 0.0025;

/** Width multiplier from pen pressure; mouse/pressure-less input uses constant width. */
export function pressureWidth(pressure, usePressure) {
  if (!usePressure) return 1;
  const p = Math.min(1, Math.max(0, pressure));
  return 0.2 + 0.8 * p;
}

/** Builds a ribbon (triangle strip) lying on the surface along the samples. */
export function buildRibbonGeometry(samples, widthLocal, usePressure) {
  const n = samples.length;
  const positions = new Float32Array(Math.max(n, 2) * 2 * 3);
  const indices = [];
  const p = new THREE.Vector3();
  const nrm = new THREE.Vector3();
  const prev = new THREE.Vector3();
  const next = new THREE.Vector3();
  const tangent = new THREE.Vector3();
  const side = new THREE.Vector3();
  const lastSide = new THREE.Vector3(1, 0, 0);
  for (let i = 0; i < n; i++) {
    const s = samples[i];
    p.set(s[0], s[1], s[2]);
    nrm.set(s[3], s[4], s[5]).normalize();
    const a = samples[Math.max(0, i - 1)];
    const b = samples[Math.min(n - 1, i + 1)];
    prev.set(a[0], a[1], a[2]);
    next.set(b[0], b[1], b[2]);
    tangent.subVectors(next, prev);
    side.crossVectors(nrm, tangent);
    if (side.lengthSq() < 1e-12) side.copy(lastSide); else side.normalize();
    lastSide.copy(side);
    const half = (widthLocal / 2) * pressureWidth(s[6], usePressure);
    const lift = nrm.clone().multiplyScalar(NORMAL_OFFSET);
    const l = p.clone().addScaledVector(side, half).add(lift);
    const r = p.clone().addScaledVector(side, -half).add(lift);
    positions.set([l.x, l.y, l.z, r.x, r.y, r.z], i * 6);
    if (i > 0) {
      const k = i * 2;
      indices.push(k - 2, k - 1, k, k - 1, k + 1, k);
    }
  }
  if (n === 1) {
    // A single dab: duplicate with a tiny offset so it is visible.
    positions.set([positions[0] + 0.001, positions[1], positions[2], positions[3] + 0.001, positions[4], positions[5]], 6);
    indices.push(0, 1, 2, 1, 3, 2);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.computeBoundingSphere();
  return geo;
}

export function inkMaterial(color, opacity) {
  return new THREE.MeshBasicMaterial({
    color: new THREE.Color(color),
    transparent: opacity < 1,
    opacity,
    side: THREE.DoubleSide,
    depthTest: true,
    depthWrite: opacity >= 1,
    polygonOffset: true,
    polygonOffsetFactor: -4,
    polygonOffsetUnits: -4,
  });
}

// Grow geometrically, update only the changed tail, and keep conservative bounds for picking.
// The last existing pair changes when a new point supplies its forward tangent.
class RibbonBuffer {
  constructor() { this.capacity = 0; this.count = 0; this.geometry = null; this.box = new THREE.Box3(); this.style = ''; }

  update(samples, width, pressure) {
    const n = samples.length;
    const needed = Math.max(2, n);
    let rebuilt = false;
    if (needed > this.capacity) {
      let capacity = Math.max(32, this.capacity);
      while (capacity < needed) capacity *= 2;
      this.geometry?.dispose();
      this.capacity = capacity;
      this.geometry = new THREE.BufferGeometry();
      this.geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(capacity * 6), 3).setUsage(THREE.DynamicDrawUsage));
      const indices = capacity * 2 > 65535 ? new Uint32Array((capacity - 1) * 6) : new Uint16Array((capacity - 1) * 6);
      for (let i = 1; i < capacity; i++) { const k = i * 2; indices.set([k - 2, k - 1, k, k - 1, k + 1, k], (i - 1) * 6); }
      this.geometry.setIndex(new THREE.BufferAttribute(indices, 1));
      this.box.makeEmpty();
      rebuilt = true;
    }
    const style = `${width}|${pressure}`;
    if (!rebuilt && n === this.count && style === this.style) return this.geometry;
    const from = rebuilt || n < this.count || style !== this.style ? 0 : Math.max(0, this.count - 1);
    if (from === 0) this.box.makeEmpty();
    const values = this.geometry.attributes.position.array;
    const normal = new THREE.Vector3(), tangent = new THREE.Vector3(), side = new THREE.Vector3();
    const point = new THREE.Vector3();
    for (let i = from; i < n; i++) {
      const s = samples[i], a = samples[Math.max(0, i - 1)], b = samples[Math.min(n - 1, i + 1)];
      normal.set(s[3], s[4], s[5]).normalize();
      tangent.set(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
      side.crossVectors(normal, tangent);
      if (side.lengthSq() < 1e-12) {
        if (i) { const previous = (i - 1) * 6; side.set(values[previous] - values[previous + 3], values[previous + 1] - values[previous + 4], values[previous + 2] - values[previous + 5]).normalize(); }
        else side.set(1, 0, 0);
      } else side.normalize();
      const half = width * pressureWidth(s[6], pressure) / 2;
      for (let j = 0; j < 2; j++) {
        point.set(s[0], s[1], s[2]).addScaledVector(normal, NORMAL_OFFSET).addScaledVector(side, j ? -half : half);
        values.set([point.x, point.y, point.z], i * 6 + j * 3);
        this.box.expandByPoint(point.fromArray(values, i * 6 + j * 3));
      }
    }
    if (n === 1) {
      values.set([values[0] + 0.001, values[1], values[2], values[3] + 0.001, values[4], values[5]], 6);
      this.box.expandByPoint(point.fromArray(values, 6)); this.box.expandByPoint(point.fromArray(values, 9));
    }
    const attribute = this.geometry.attributes.position;
    const start = Math.min(from * 6, attribute.updateRanges[0]?.start ?? Infinity);
    const end = Math.max(Math.max(n, 2) * 6, attribute.updateRanges[0] ? attribute.updateRanges[0].start + attribute.updateRanges[0].count : 0);
    attribute.clearUpdateRanges(); attribute.addUpdateRange(start, end - start); attribute.needsUpdate = true;
    this.geometry.setDrawRange(0, n === 1 ? 6 : Math.max(0, n - 1) * 6);
    this.geometry.boundingBox = this.box.clone();
    this.geometry.boundingSphere = this.box.getBoundingSphere(this.geometry.boundingSphere || new THREE.Sphere());
    this.count = n; this.style = style;
    return this.geometry;
  }

  dispose() { this.geometry?.dispose(); }
}

/**
 * A user stroke = one or more segments (split at misses/jumps) sharing brush settings.
 * Undo/redo and erase operate on whole strokes.
 */
export class Stroke {
  constructor({ id, color, size, opacity, usePressure, segments = [], meshId = null, maxSegments = Infinity }) {
    this.id = id;
    this.meshId = meshId; // which part of the object this ink is attached to
    this.color = color;
    this.size = size;
    this.opacity = opacity;
    this.usePressure = usePressure;
    this.maxSegments = maxSegments;
    this.segments = segments.map((s) => s.slice());
    this.meshes = [];
    this.buffers = [];
    this.material = null;
    this.materialKey = '';
    this.count = this.segments.reduce((n, s) => n + s.length, 0);
  }

  get widthLocal() { return this.size * 0.006; }

  sampleCount() { return this.count; }

  /** Adds an object-local sample. Returns false when the stroke is full. */
  addSample(local, normal, pressure) {
    if (this.sampleCount() >= MAX_SAMPLES_PER_STROKE) return false;
    let seg = this.segments[this.segments.length - 1];
    if (seg && !seg.length && this.segments.length - 1 >= this.maxSegments) return false;
    if (seg && seg.length) {
      const last = seg[seg.length - 1];
      const d = Math.hypot(local.x - last[0], local.y - last[1], local.z - last[2]);
      if (d < MIN_SPACING) return true;
      if (d > MAX_JUMP) seg = null;
    }
    if (!seg) {
      if (this.segments.length >= this.maxSegments) return false;
      seg = []; this.segments.push(seg);
    }
    seg.push([local.x, local.y, local.z, normal.x, normal.y, normal.z, pressure]);
    this.count += 1;
    return true;
  }

  /** Ends the current segment (pointer left the object or hit a different surface). */
  breakSegment() {
    const seg = this.segments[this.segments.length - 1];
    if (seg && seg.length) this.segments.push([]);
  }

  /** (Re)builds the meshes under `parent` (the object mesh). */
  render(parent) {
    if (!parent) return;
    const key = `${this.color}|${this.opacity}`;
    if (key !== this.materialKey || !this.material) {
      this.material?.dispose(); this.material = inkMaterial(this.color, this.opacity); this.materialKey = key;
      for (const mesh of this.meshes) mesh.material = this.material;
    }
    for (let i = 0; i < this.segments.length; i++) {
      const seg = this.segments[i];
      if (!seg.length) continue;
      let entry = this.buffers[i];
      if (!entry) {
        entry = { buffer: new RibbonBuffer(), mesh: null }; this.buffers[i] = entry;
      }
      const geometry = entry.buffer.update(seg, this.widthLocal, this.usePressure);
      if (!entry.mesh) {
        entry.mesh = new THREE.Mesh(geometry, this.material);
        entry.mesh.userData.strokeId = this.id; entry.mesh.renderOrder = 2; this.meshes.push(entry.mesh);
      } else entry.mesh.geometry = geometry;
      if (entry.mesh.parent !== parent) parent.add(entry.mesh);
    }
  }

  dispose() {
    for (const m of this.meshes) {
      m.parent?.remove(m);
    }
    for (const entry of this.buffers) entry?.buffer.dispose();
    this.material?.dispose(); this.material = null;
    this.buffers = [];
    this.meshes = [];
  }

  toJSON() {
    const round = (v) => Math.round(v * 1e5) / 1e5;
    return {
      id: this.id,
      meshId: this.meshId,
      color: this.color,
      size: this.size,
      opacity: this.opacity,
      usePressure: this.usePressure,
      segments: this.segments.filter((s) => s.length).map((s) => s.map((q) => q.map(round))),
    };
  }
}
