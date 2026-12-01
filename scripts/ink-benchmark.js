'use strict';
// CPU-only synthetic benchmark. No Electron, desktop, providers, speech or network.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { pathToFileURL } = require('node:url');
const { performance } = require('node:perf_hooks');

(async () => {
  const THREE = await import('three');
  const { Stroke, buildRibbonGeometry, inkMaterial } = await import(pathToFileURL(path.resolve(__dirname, '../src/renderer/studio/surface-ink.js')).href);
  const count = 2000;
  const samples = Array.from({ length: count }, (_, i) => [Math.sin(i * 0.013), Math.cos(i * 0.013), 0, 0, 0, 1, 0.5]);
  function oldPath() {
    let geometry, material;
    for (let i = 1; i <= count; i++) {
      geometry?.dispose(); material?.dispose();
      geometry = buildRibbonGeometry(samples.slice(0, i), 0.018, true);
      material = inkMaterial('#3366ff', 1);
    }
    geometry.dispose(); material.dispose();
    return { geometryAllocations: count, materialAllocations: count };
  }
  function newPath() {
    const parent = new THREE.Group();
    const stroke = new Stroke({ id: 'bench', color: '#3366ff', size: 3, opacity: 1, usePressure: true });
    const geometries = new Set(), materials = new Set();
    const point = new THREE.Vector3(), normal = new THREE.Vector3(0, 0, 1);
    for (const sample of samples) {
      stroke.addSample(point.fromArray(sample), normal, sample[6]);
      stroke.render(parent);
      geometries.add(stroke.meshes[0].geometry); materials.add(stroke.material);
    }
    if (stroke.sampleCount() !== count) throw new Error('benchmark sample spacing invalid');
    const result = { geometryAllocations: geometries.size, materialAllocations: materials.size };
    stroke.dispose(); return result;
  }
  oldPath(); newPath(); // Warm both paths before measuring.
  function measure(fn) {
    const times = []; let allocations;
    for (let i = 0; i < 5; i++) { const start = performance.now(); allocations = fn(); times.push(performance.now() - start); }
    times.sort((a, b) => a - b);
    return { medianMs: Number(times[2].toFixed(3)), trialsMs: times.map((n) => Number(n.toFixed(3))), ...allocations };
  }
  const baseline = measure(oldPath), incremental = measure(newPath);
  const result = { measuredAt: new Date().toISOString(), scope: 'CPU ribbon append/update only; no GPU upload, tablet, FPS or full-app latency measurement',
    environment: { node: process.version, three: THREE.REVISION, cpu: os.cpus()[0].model, platform: process.platform },
    samples: count, trials: 5, baseline, incremental, speedup: Number((baseline.medianMs / incremental.medianMs).toFixed(2)) };
  const output = path.resolve(__dirname, '../artifacts/review/ink-benchmark.json');
  fs.mkdirSync(path.dirname(output), { recursive: true }); fs.writeFileSync(output, JSON.stringify(result, null, 2) + '\n');
  console.log(JSON.stringify(result, null, 2));
})().catch((err) => { console.error(err); process.exitCode = 1; });
