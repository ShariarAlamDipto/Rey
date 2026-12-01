'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const url = (p) => pathToFileURL(path.resolve(__dirname, '..', p)).href;

test('disposing a model frees lines and shared resources too, each once', async () => {
  const THREE = await import(url('node_modules/three/build/three.module.js'));
  const { disposeModel } = await import(url('src/renderer/common/scene-builder.js'));
  const freed = [];
  const track = (r, name) => { r.dispose = () => freed.push(name); return r; };
  const shared = track(new THREE.MeshBasicMaterial(), 'shared material');
  const root = new THREE.Group();
  root.add(new THREE.Mesh(track(new THREE.BufferGeometry(), 'mesh geometry'), shared));
  root.add(new THREE.Mesh(track(new THREE.BufferGeometry(), 'mesh geometry 2'), shared));
  root.add(new THREE.LineSegments(track(new THREE.BufferGeometry(), 'grid geometry'), track(new THREE.LineBasicMaterial(), 'grid material')));
  const scene = new THREE.Scene(); scene.add(root);
  disposeModel(root);
  assert.deepEqual(freed.sort(), ['grid geometry', 'grid material', 'mesh geometry', 'mesh geometry 2', 'shared material']);
  assert.equal(root.parent, null);
});
