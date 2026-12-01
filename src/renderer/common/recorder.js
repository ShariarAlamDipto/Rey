'use strict';
// Microphone capture to 16 kHz mono 16-bit WAV with simple voice-activity detection:
// it learns the room's noise floor, notices when you start talking, and (with autoStop)
// finishes by itself after you pause. The stream is open only while recording.

(function () {
  const SAMPLE_RATE = 16000;
  const FRAME = 1024; // 64 ms
  const MAX_SECONDS = 45;
  const END_SILENCE_MS = 1100;
  const CALIBRATE_MS = 250;
  // Windows' mic gain starts low and ramps up, so first words are often quiet: a low floor for
  // "this is a voice", and generous padding before the first loud frame so they are kept.
  const MIN_VOICE_LEVEL = 0.008;
  const LEAD_PAD_FRAMES = 24; // ~1.5 s kept before the first voiced frame
  const TAIL_PAD_FRAMES = 8;  // ~0.5 s kept after the last one

  /** close() rejects on an already-closed context: that is not an error worth surfacing. */
  function closeContext(ctx) {
    if (ctx && ctx.state !== 'closed') Promise.resolve(ctx.close()).catch(() => {});
  }

  function encodeWav(chunks, sampleRate) {
    const total = chunks.reduce((n, c) => n + c.length, 0);
    const buffer = new ArrayBuffer(44 + total * 2);
    const view = new DataView(buffer);
    const writeStr = (o, s) => { for (let i = 0; i < s.length; i++) view.setUint8(o + i, s.charCodeAt(i)); };
    writeStr(0, 'RIFF'); view.setUint32(4, 36 + total * 2, true); writeStr(8, 'WAVE');
    writeStr(12, 'fmt '); view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
    view.setUint32(24, sampleRate, true); view.setUint32(28, sampleRate * 2, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true);
    writeStr(36, 'data'); view.setUint32(40, total * 2, true);
    let o = 44;
    for (const chunk of chunks) {
      for (let i = 0; i < chunk.length; i++, o += 2) {
        const s = Math.max(-1, Math.min(1, chunk[i]));
        view.setInt16(o, s < 0 ? s * 0x8000 : s * 0x7fff, true);
      }
    }
    return new Uint8Array(buffer);
  }

  class Recorder {
    /**
     * @param {{ onLevel?:(v:number)=>void, onAutoStop?:()=>void, onNoSpeech?:()=>void }} cb
     */
    constructor({ onLevel = () => {}, onAutoStop = () => {}, onNoSpeech = () => {} } = {}) {
      this.onLevel = onLevel;
      this.onAutoStop = onAutoStop;
      this.onNoSpeech = onNoSpeech;
      this.active = false;
    }

    /** @param {{ autoStop?: boolean, maxSilentMs?: number }} opts */
    /** @returns {Promise<boolean>} whether this start went live (false: replaced or cancelled meanwhile) */
    async start({ autoStop = true, maxSilentMs = 9000 } = {}) {
      if (this.active) return false;
      const token = {};
      this.starting = token; // cancel() or a newer start() while the device opens voids this one
      this.chunks = [];
      this.samples = 0;
      this.autoStop = autoStop;
      this.maxSilentMs = maxSilentMs;
      this.floor = 0;
      this.floorFrames = 0;
      this.speaking = false;
      this.heardSpeech = false;
      this.lastVoiceMs = 0;
      this.voicedFrames = 0;
      this.firstVoicedChunk = -1;
      this.lastVoicedChunk = -1;
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
      if (this.starting !== token) { stream.getTracks().forEach((t) => t.stop()); return false; }
      this.starting = null;
      // Built locally and published only when complete: a failure part-way (an unsupported
      // sample rate, a node that won't connect) must not leave the microphone on.
      let ctx = null; let proc = null;
      try {
        ctx = new AudioContext({ sampleRate: SAMPLE_RATE });
        const source = ctx.createMediaStreamSource(stream);
        proc = ctx.createScriptProcessor(FRAME, 1, 1);
        proc.onaudioprocess = (e) => this.frame(new Float32Array(e.inputBuffer.getChannelData(0)));
        source.connect(proc);
        proc.connect(ctx.destination);
      } catch (error) {
        try { proc?.disconnect(); } catch { /* never connected */ }
        stream.getTracks().forEach((t) => t.stop());
        closeContext(ctx);
        throw error;
      }
      this.stream = stream; this.ctx = ctx; this.proc = proc;
      this.active = true;
      return true;
    }

    frame(data) {
      if (!this.active) return;
      this.chunks.push(data);
      this.samples += data.length;
      const ms = (this.samples / SAMPLE_RATE) * 1000;
      let sum = 0;
      for (let i = 0; i < data.length; i++) sum += data[i] * data[i];
      const rms = Math.sqrt(sum / data.length);
      this.onLevel(Math.min(1, rms * 8));

      // Noise floor = the quietest recent level (slowly rising), so speech that starts the
      // instant the talk key goes down is never mistaken for background noise.
      this.floor = this.floorFrames === 0 ? Math.min(rms, 0.006) : Math.min(rms, this.floor * 1.01 + 0.00005);
      this.floorFrames += 1;
      const threshold = Math.max(MIN_VOICE_LEVEL, this.floor * 2.5);
      if (ms <= CALIBRATE_MS && rms <= threshold) return;
      if (rms > threshold) {
        this.lastVoiceMs = ms;
        this.voicedFrames += 1;
        if (this.firstVoicedChunk < 0) this.firstVoicedChunk = this.chunks.length - 1;
        this.lastVoicedChunk = this.chunks.length - 1;
        if (!this.heardSpeech && rms > threshold * 1.2) this.heardSpeech = true;
      }
      if (ms >= MAX_SECONDS * 1000) { this.onAutoStop(); return; }
      if (!this.heardSpeech && ms > this.maxSilentMs) { this.onNoSpeech(); return; }
      if (this.autoStop && this.heardSpeech && ms - this.lastVoiceMs > END_SILENCE_MS) this.onAutoStop();
    }

    teardown() {
      this.active = false;
      this.starting = null;
      try { if (this.proc) this.proc.disconnect(); } catch { /* already disconnected */ }
      if (this.stream) this.stream.getTracks().forEach((t) => t.stop());
      closeContext(this.ctx);
      this.stream = null; this.ctx = null; this.proc = null;
      this.onLevel(0);
    }

    /** @returns {Uint8Array} WAV bytes */
    stop() {
      return this.stopTrimmed().wav;
    }

    /**
     * Stops and returns the voiced part with generous padding (quiet first words are kept),
     * plus whether speech was clearly heard and how long the press lasted. When nothing was
     * clearly heard the whole recording comes back, so recognition can still decide.
     * @returns {{ wav: Uint8Array, heardSpeech: boolean, voicedMs: number, ms: number }}
     */
    stopTrimmed() {
      const chunks = this.chunks || [];
      const first = this.firstVoicedChunk < 0 ? 0 : Math.max(0, this.firstVoicedChunk - LEAD_PAD_FRAMES);
      const last = this.lastVoicedChunk < 0 ? chunks.length - 1 : Math.min(chunks.length - 1, this.lastVoicedChunk + TAIL_PAD_FRAMES);
      const voicedMs = Math.round(((this.voicedFrames || 0) * FRAME * 1000) / SAMPLE_RATE);
      const heardSpeech = Boolean(this.heardSpeech) && voicedMs >= 150;
      const ms = Math.round(((this.samples || 0) * 1000) / SAMPLE_RATE);
      this.teardown();
      this.chunks = [];
      const keep = heardSpeech ? chunks.slice(first, last + 1) : chunks;
      return { wav: encodeWav(keep, SAMPLE_RATE), heardSpeech, voicedMs, ms };
    }

    cancel() {
      this.teardown();
      this.chunks = [];
    }
  }

  window.Recorder = Recorder;
  window.encodeWavForTest = encodeWav;
})();
