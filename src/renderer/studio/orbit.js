// Minimal orbit/pan/zoom camera controller with no damping, so a pen-down can never
// inherit leftover camera motion. The studio decides when a gesture is an orbit; this
// module only applies the deltas it is given.
import * as THREE from '../../../node_modules/three/build/three.module.js';

export class Orbit {
  constructor(camera, target = new THREE.Vector3()) {
    this.camera = camera;
    this.target = target.clone();
    this.spherical = new THREE.Spherical().setFromVector3(camera.position.clone().sub(this.target));
    this.minRadius = 1.2;
    this.maxRadius = 12;
    this.apply();
  }

  rotate(dxPx, dyPx) {
    this.spherical.theta -= dxPx * 0.008;
    this.spherical.phi = THREE.MathUtils.clamp(this.spherical.phi - dyPx * 0.008, 0.05, Math.PI - 0.05);
    this.apply();
  }

  pan(dxPx, dyPx, viewHeightPx) {
    const scale = (2 * this.spherical.radius * Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2))) / viewHeightPx;
    const right = new THREE.Vector3().setFromMatrixColumn(this.camera.matrix, 0);
    const up = new THREE.Vector3().setFromMatrixColumn(this.camera.matrix, 1);
    this.target.addScaledVector(right, -dxPx * scale).addScaledVector(up, dyPx * scale);
    this.apply();
  }

  zoom(factor) {
    this.spherical.radius = THREE.MathUtils.clamp(this.spherical.radius * factor, this.minRadius, this.maxRadius);
    this.apply();
  }

  reset() {
    this.target.set(0, 0, 0);
    this.spherical.set(4.2, Math.PI / 2.6, Math.PI / 5);
    this.apply();
  }

  apply() {
    this.spherical.makeSafe();
    this.camera.position.setFromSpherical(this.spherical).add(this.target);
    this.camera.lookAt(this.target);
    this.camera.updateMatrixWorld();
  }

  toJSON() {
    return { target: this.target.toArray(), radius: this.spherical.radius, phi: this.spherical.phi, theta: this.spherical.theta };
  }

  fromJSON(v) {
    this.target.fromArray(v.target);
    this.spherical.set(v.radius, v.phi, v.theta);
    this.apply();
  }
}
