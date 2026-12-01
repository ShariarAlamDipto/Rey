'use strict';
// Fixed policy, enforced below the UI. A checkbox/model reply cannot certify a native executor.
const DRIVE_BLOCK_REASON = 'Desktop driving is unavailable: independent native takeover, target-bound grants and provider confinement have not been verified. Rey can explain steps and create local models.';
const POLICY = Object.freeze({ version: 3, desktopDriving: true /* session grant required at dispatch */, automaticTaskStart: false, codexInference: true, maxVisualParts: 40, maxProfileVertices: 256, maxProfileHoles: 8, maxSceneTriangles: 100000, maxSourceEntities: 64, maxSourceRelations: 128, maxConstraints: 128, maxInkSamples: 200000, maxImageBytes: 8 * 1024 * 1024, maxImagePixels: 16 * 1024 * 1024, maxImageEdge: 8192, maxProviderOutputBytes: 8 * 1024 * 1024, maxStreamTextChars: 24000 });
const CODEX_BLOCK_REASON = 'Codex inference is disabled by application policy.';
const drivingDenied = () => ({ ok: false, error: DRIVE_BLOCK_REASON });
function effectiveSafety(settings = {}) {
  return { ...POLICY, mode: POLICY.desktopDriving ? 'supervised' : 'teach', reason: POLICY.desktopDriving ? 'Desktop control requires a session PC access grant. The stop shortcut revokes it; quitting resets it.' : DRIVE_BLOCK_REASON, provider: settings.provider,
    historyPersistence: Boolean(settings.saveHistory), sessionContext: settings.useSessionContext !== false,
    longTermMemory: false, providerInference: 'network via selected official CLI sign-in',
    studioDrawing: 'local; image shared only by Ask AI', runtimeValidation: 'pending',
    provenance: 'fixed application policy; not model-editable' };
}
module.exports = { POLICY, DRIVE_BLOCK_REASON, CODEX_BLOCK_REASON, drivingDenied, effectiveSafety };
