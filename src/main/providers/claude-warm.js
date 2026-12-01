'use strict';
// One spare Claude Code process for the streamed talk path. Started when the talk key goes down
// (the user is still speaking), it answers ~1 s sooner: median 0.86 s vs 1.85 s from sending the
// question to the first word, measured on the owner's laptop on 2026-11-05. Claude Code does its
// start-up work before reading stdin, and emits nothing until the message arrives.
//
// The spare has exactly the arguments of the call that will use it (same confinement flags from
// buildStreamArgs); a call of any other shape (model, prompt, web tools, folder) spawns fresh as
// before. streamClaude still verifies the init event (subscription, no tools) on every reply.

const { spawn } = require('node:child_process');
const { buildProviderEnv } = require('../cli-env');
const { buildStreamArgs } = require('./claude-stream');

const TTL_MS = 2 * 60 * 1000;

/** @typedef {{ command:string, cwd:string, model:string, systemPrompt:string, webSearch:boolean }} WarmSpec */

const keyOf = (s) => JSON.stringify([s.command, s.cwd, s.model || '', s.systemPrompt, Boolean(s.webSearch)]);

/**
 * @param {{ spawnProcess?:typeof spawn, now?:()=>number, ttlMs?:number, setTimer?:typeof setTimeout, clearTimer?:typeof clearTimeout, log?:(m:string)=>void }} deps
 */
function createWarmPool({ spawnProcess = spawn, now = Date.now, ttlMs = TTL_MS, setTimer = setTimeout, clearTimer = clearTimeout, log = () => {} } = {}) {
  let spare = null; // { key, child, at, timer }

  const alive = (child) => child && child.exitCode === null && !child.killed;
  function drop() {
    if (!spare) return;
    const { child, timer } = spare;
    spare = null;
    clearTimer(timer);
    try { child.kill(); } catch { /* already gone */ }
  }

  return {
    /** Starts a spare process for a call of this shape (no-op when one is already waiting). */
    prewarm(spec) {
      const key = keyOf(spec);
      if (spare && spare.key === key && alive(spare.child) && now() - spare.at < ttlMs) return;
      drop();
      let child;
      try {
        const { env } = buildProviderEnv(process.env);
        child = spawnProcess(spec.command, buildStreamArgs({ model: spec.model, systemPrompt: spec.systemPrompt, webSearch: spec.webSearch }),
          { cwd: spec.cwd, env, shell: false, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
      } catch (error) { log(`claude prewarm failed: ${error.message}`); return; }
      child.on('error', () => { if (spare?.child === child) spare = null; });
      child.on('exit', () => { if (spare?.child === child) { clearTimer(spare.timer); spare = null; } });
      child.stdin?.on?.('error', () => {});
      const timer = setTimer(() => { if (spare?.child === child) drop(); }, ttlMs);
      timer?.unref?.();
      spare = { key, child, at: now(), timer };
    },
    /** The spare process if it matches this call exactly; null means spawn as usual. */
    take(spec) {
      if (!spare || spare.key !== keyOf(spec)) return null;
      if (!alive(spare.child) || now() - spare.at >= ttlMs) { drop(); return null; }
      const { child, timer } = spare;
      spare = null;
      clearTimer(timer);
      return child;
    },
    dispose: drop,
  };
}

const warmPool = createWarmPool();

module.exports = { createWarmPool, warmPool, TTL_MS };
