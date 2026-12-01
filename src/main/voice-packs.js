'use strict';
// Free, offline voice engines, downloaded on request and verified against pinned SHA-256
// hashes (computed from the official releases on 2026-11-01). Nothing unverified is kept.
//   Listening: whisper.cpp (MIT) + English-only and multilingual ggml models.
//   Speaking:  Piper (MIT, 2023.11.14-2 Windows build) + Piper voices.

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');
const { Readable, Transform } = require('node:stream');
const { pipeline } = require('node:stream/promises');

const HF = 'https://huggingface.co';
const voiceUrl = (name, ext) => `${HF}/rhasspy/piper-voices/resolve/main/en/en_US/${name}/medium/en_US-${name}-medium.onnx${ext}`;

const CATALOG = Object.freeze({
  // BLAS build: noticeably faster encoder on CPUs without a big GPU.
  'whisper-runtime': { kind: 'zip', label: 'whisper.cpp engine (BLAS)', url: 'https://github.com/ggml-org/whisper.cpp/releases/download/b5454/whisper-blas-bin-x64.zip', sha256: 'b1158bd10edf92c9799149a6fc5d3e58da3f495241d6fb3423088130e88ffbf3', bytes: 21715607 },
  'whisper-turbo': { kind: 'file', label: 'Speech model: large-v3-turbo (most accurate)', file: 'ggml-large-v3-turbo-q5_0.bin', url: `${HF}/ggerganov/whisper.cpp/resolve/main/ggml-large-v3-turbo-q5_0.bin`, sha256: '394221709cd5ad1f40c46e6031ca61bce88931e6e088c188294c6d5a55ffa7e2', bytes: 574041195 },
  'whisper-base': { kind: 'file', label: 'Speech model: base (multilingual, fast)', file: 'ggml-base-q5_1.bin', url: `${HF}/ggerganov/whisper.cpp/resolve/main/ggml-base-q5_1.bin`, sha256: '422f1ae452ade6f30a004d7e5c6a43195e4433bc370bf23fac9cc591f01a8898', bytes: 59707625 },
  // SHA-256 from the publisher's Hugging Face LFS metadata, checked 2026-11-08.
  'whisper-base.en': { kind: 'file', label: 'Speech model: base.en (English only, fast)', file: 'ggml-base.en-q5_1.bin', url: `${HF}/ggerganov/whisper.cpp/resolve/main/ggml-base.en-q5_1.bin`, sha256: '4baf70dd0d7c4247ba2b81fafd9c01005ac77c2f9ef064e00dcf195d0e2fdd2f', bytes: 59721011 },
  'whisper-small': { kind: 'file', label: 'Speech model: small (better for Bengali, slower)', file: 'ggml-small-q5_1.bin', url: `${HF}/ggerganov/whisper.cpp/resolve/main/ggml-small-q5_1.bin`, sha256: 'ae85e4a935d7a567bd102fe55afc16bb595bdb618e11b2fc7591bc08120411bb', bytes: 190000000 },
  'piper-runtime': { kind: 'zip', label: 'Piper voice engine', url: 'https://github.com/rhasspy/piper/releases/download/2023.11.14-2/piper_windows_amd64.zip', sha256: 'f3c58906402b24f3a96d92145f58acba6d86c9b5db896d207f78dc80811efcea', bytes: 22477236 },
});

const VOICES = Object.freeze({
  hfc_female: { label: 'Hannah (US, female)', onnx: '914c473788fc1fa8b63ace1cdcdb44588f4ae523d3ab37df1536616835a140b7', json: '03f1fa0622b80463283592d97aca9f6e89aec345a5c56b7257723e0093c58b6c' },
  amy: { label: 'Amy (US, female)', onnx: 'b3a6e47b57b8c7fbe6a0ce2518161a50f59a9cdd8a50835c02cb02bdd6206c18', json: '95a23eb4d42909d38df73bb9ac7f45f597dbfcde2d1bf9526fdeaf5466977d77' },
  hfc_male: { label: 'Henry (US, male)', onnx: 'd11e403a02bdf5a670c877b3dc56e0e1c8cece6fb30289586314dffdc0a78cb0', json: 'f66847424aed0bf99ecbb5d7cfde47c0a906f426a0daf7c46f305e7d21afd886' },
  joe: { label: 'Joe (US, male)', onnx: '58afce0321b8d9c46d7cdf9c16500cc55a793b4220212dba6b70fb788b3baf06', json: '3d6d5410b3795cb1950595247ef8f06190719e6fdbfa3a2356d8ec368e1aad33' },
  lessac: { label: 'Linda (US, female)', onnx: '5efe09e69902187827af646e1a6e9d269dee769f9877d17b16b1b46eeaaf019f', json: 'efe19c417bed055f2d69908248c6ba650fa135bc868b0e6abb3da181dab690a0' },
});

/** Compact default (~167 MB), matching the base model used by the default settings. */
const STARTER = Object.freeze(['whisper-runtime', 'whisper-base', 'piper-runtime', 'voice:hfc_female']);
const STATUS_CACHE_MS = 1000;

function findFile(dir, name, depth = 3) {
  if (depth < 0 || !fs.existsSync(dir)) return null;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name);
    if (entry.isFile() && entry.name.toLowerCase() === name) return p;
    if (entry.isDirectory()) { const f = findFile(p, name, depth - 1); if (f) return f; }
  }
  return null;
}

const STALL_MS = 30000; // no bytes for this long: the download is abandoned
const EXTRACT_MS = 5 * 60 * 1000;
const PROGRESS_MS = 200; // progress IPC at most ~5 times a second
/** Hard cap for a download: catalog sizes are approximate, but a hash-pinned file can't be much bigger. */
const maxBytesFor = (bytes) => Math.max(bytes * 1.5, bytes + 10_000_000);

class VoicePacks {
  constructor(root, log = () => {}, { stallMs = STALL_MS, extractMs = EXTRACT_MS } = {}) {
    this.root = root;
    this.log = log;
    this.stallMs = stallMs;
    this.extractMs = extractMs;
    this.busy = false;
    this.cachedStatus = null;
    fs.mkdirSync(root, { recursive: true });
  }

  dir(id) { return path.join(this.root, id); }

  /** What is installed and usable right now. */
  status({ refresh = false } = {}) {
    if (!refresh && this.cachedStatus && Date.now() < this.cachedStatus.until) return this.cachedStatus.value;
    const whisperCli = findFile(this.dir('whisper-runtime'), 'whisper-cli.exe');
    const models = ['whisper-turbo', 'whisper-small', 'whisper-base', 'whisper-base.en']
      .map((id) => ({ id, file: path.join(this.dir(id), CATALOG[id].file) }))
      .filter((m) => fs.existsSync(m.file));
    const piperExe = findFile(this.dir('piper-runtime'), 'piper.exe');
    const voices = Object.keys(VOICES).filter((v) => fs.existsSync(this.voicePath(v)) && fs.existsSync(`${this.voicePath(v)}.json`));
    const value = Object.freeze({ whisperCli, whisperModels: Object.freeze(models.map(Object.freeze)), piperExe, voices: Object.freeze(voices) });
    this.cachedStatus = { value, until: Date.now() + STATUS_CACHE_MS };
    return value;
  }

  voicePath(name) { return path.join(this.dir('voices'), `en_US-${name}-medium.onnx`); }

  /**
   * Downloads to a temp file while hashing; renames into place only if the hash matches. One
   * pipeline carries backpressure and errors (network, disk full, stall, oversize) to a single
   * await, and the partial file is always removed on failure.
   */
  async download(url, dest, sha256, onBytes, maxBytes = Infinity) {
    const tmp = `${dest}.part`;
    const name = path.basename(dest);
    const abort = new AbortController();
    let stall = null;
    const touch = () => {
      clearTimeout(stall);
      stall = setTimeout(() => abort.abort(new Error(`download of ${name} stalled (no data for ${Math.round(this.stallMs / 1000)} s)`)), this.stallMs);
    };
    const hash = crypto.createHash('sha256');
    let received = 0;
    touch();
    try {
      const res = await fetch(url, { redirect: 'follow', signal: abort.signal });
      if (!res.ok || !res.body) throw new Error(`download failed (${res.status}) for ${name}`);
      const meter = new Transform({
        transform(chunk, _enc, done) {
          received += chunk.length;
          if (received > maxBytes) { done(new Error(`${name} is larger than expected; nothing was installed`)); return; }
          hash.update(chunk); touch(); onBytes(chunk.length);
          done(null, chunk);
        },
      });
      await pipeline(Readable.fromWeb(res.body), meter, fs.createWriteStream(tmp), { signal: abort.signal });
    } catch (err) {
      fs.rmSync(tmp, { force: true });
      throw abort.signal.reason instanceof Error ? abort.signal.reason : err;
    } finally {
      clearTimeout(stall);
    }
    const got = hash.digest('hex');
    if (got !== sha256) {
      fs.rmSync(tmp, { force: true });
      throw new Error(`${name} failed verification (hash mismatch); nothing was installed`);
    }
    fs.renameSync(tmp, dest);
  }

  extract(zip, destDir) {
    return new Promise((resolve, reject) => {
      // .NET ZipFile refuses entries that would escape destDir.
      const script = '& { param($z, $d) Add-Type -AssemblyName System.IO.Compression.FileSystem; [IO.Compression.ZipFile]::ExtractToDirectory($z, $d) }';
      const name = path.basename(zip);
      let settled = false;
      const finish = (err) => { if (settled) return; settled = true; clearTimeout(deadline); if (err) reject(err); else resolve(); };
      const p = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script, zip, destDir], { windowsHide: true, shell: false, stdio: ['ignore', 'ignore', 'pipe'] });
      const deadline = setTimeout(() => { p.kill(); finish(new Error(`unpacking ${name} took too long`)); }, this.extractMs);
      let err = '';
      p.stderr.on('data', (d) => { err = (err + d).slice(-2000); }); // only the tail is reported
      p.on('error', (e) => finish(new Error(`could not unpack ${name}: ${e.message}`)));
      p.on('close', (code) => finish(code === 0 ? null : new Error(`could not unpack ${name}: ${err.trim().slice(-200)}`)));
    });
  }

  /** Expands ids like 'voice:amy' into concrete download jobs. */
  jobs(ids) {
    const list = [];
    for (const id of ids) {
      if (id.startsWith('voice:')) {
        const name = id.slice(6);
        const v = VOICES[name];
        if (!v) throw new Error(`unknown voice ${name}`);
        const base = this.voicePath(name);
        if (!fs.existsSync(base)) list.push({ label: `Voice ${v.label}`, url: voiceUrl(name, ''), dest: base, sha256: v.onnx, bytes: 63_500_000 });
        if (!fs.existsSync(`${base}.json`)) list.push({ label: `Voice ${v.label} settings`, url: voiceUrl(name, '.json'), dest: `${base}.json`, sha256: v.json, bytes: 5000 });
        continue;
      }
      const item = CATALOG[id];
      if (!item) throw new Error(`unknown pack ${id}`);
      const dir = this.dir(id);
      if (item.kind === 'zip') {
        if (fs.existsSync(dir) && fs.readdirSync(dir).length) continue;
        list.push({ label: item.label, url: item.url, dest: path.join(this.root, `${id}.zip`), sha256: item.sha256, bytes: item.bytes, unzipTo: dir });
      } else {
        const dest = path.join(dir, item.file);
        if (!fs.existsSync(dest)) list.push({ label: item.label, url: item.url, dest, sha256: item.sha256, bytes: item.bytes });
      }
    }
    return list;
  }

  /**
   * Installs packs, reporting {done, total, label} progress. One install at a time.
   * @param {string[]} ids
   * @param {(p:{doneBytes:number,totalBytes:number,label:string})=>void} onProgress
   */
  async install(ids, onProgress = () => {}) {
    if (this.busy) throw new Error('A voice download is already running.');
    this.busy = true;
    try {
      const list = this.jobs(ids);
      const totalBytes = list.reduce((n, j) => n + j.bytes, 0);
      let doneBytes = 0;
      let lastProgress = 0;
      for (const job of list) {
        fs.mkdirSync(path.dirname(job.dest), { recursive: true });
        onProgress({ doneBytes, totalBytes, label: job.label });
        await this.download(job.url, job.dest, job.sha256, (n) => {
          doneBytes += n;
          if (Date.now() - lastProgress < PROGRESS_MS) return;
          lastProgress = Date.now();
          onProgress({ doneBytes, totalBytes, label: job.label });
        }, maxBytesFor(job.bytes));
        if (job.unzipTo) {
          onProgress({ doneBytes, totalBytes, label: `Unpacking ${job.label}` });
          const staging = `${job.unzipTo}.unpacking`;
          fs.rmSync(staging, { recursive: true, force: true });
          fs.mkdirSync(staging, { recursive: true });
          try {
            await this.extract(job.dest, staging);
            fs.rmSync(job.unzipTo, { recursive: true, force: true });
            fs.renameSync(staging, job.unzipTo);
          } finally {
            fs.rmSync(staging, { recursive: true, force: true });
            fs.rmSync(job.dest, { force: true });
          }
        }
        this.log(`voice pack installed: ${job.label}`);
      }
      return this.status({ refresh: true });
    } finally {
      this.busy = false;
      this.cachedStatus = null;
    }
  }
}

module.exports = { VoicePacks, CATALOG, VOICES, STARTER };
