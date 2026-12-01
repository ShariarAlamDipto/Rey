'use strict';
// The graph turn: capture the screen, let the model read the axes and choose what to draw,
// sharpen the axis reading against the gridlines, compute every point with Rey's calculator,
// and draw it on the screen while Rey explains (computed values are spoken by Rey, not the model).
const { nativeImage } = require('electron');
const { captureDisplay } = require('../capture');
const { askGraphProvider } = require('../providers');
const { usageText } = require('../providers/usage');
const { plotGraph } = require('./graph-plot');
const { refineAxes, grayFromBGRA } = require('./graph-refine');

const beat = (say, overlay = []) => ({ say, marks: [], focus: [], overlay });

/** Image-pixel primitives -> overlay items in display coordinates (like annotationToOverlay). */
function toOverlay(primitives, imageSize, display, region) {
  const frame = region || { x: 0, y: 0, width: display.bounds.width, height: display.bounds.height };
  const map = ([px, py]) => [frame.x + (px / imageSize.width) * frame.width, frame.y + (py / imageSize.height) * frame.height];
  return primitives.map((p) => {
    if (p.kind === 'cross') { const [cx, cy] = map(p.at); return { kind: 'cross', cx, cy, color: p.color, label: p.label }; }
    if (p.kind === 'text') { const [cx, cy] = map(p.at); return { kind: 'tag', cx, cy, color: p.color, label: p.label }; }
    if (p.kind === 'fill') {
      const polygons = p.polygons.map((poly) => poly.map(map));
      const [cx, cy] = polygons[0][0];
      return { kind: 'fill', polygons, color: p.color, label: '', cx, cy };
    }
    const segments = p.segments.map((s) => s.map(map));
    const [cx, cy] = segments[0][0];
    return { kind: 'plot', segments, dashed: p.dashed, color: p.color, label: p.label, cx, cy };
  });
}

/**
 * Spoken lines with the drawing: each model line draws its items, followed by Rey's own
 * computed facts for them. Items no line mentions are drawn with the first line.
 */
function graphBeats(graph, plotted, overlayFor) {
  const shown = new Set(graph.beats.flatMap((b) => b.show));
  const orphans = graph.items.map((i) => i.id).filter((id) => !shown.has(id) && plotted.byItem.has(id));
  const lines = graph.beats.length ? graph.beats : [{ say: 'Here it is on your graph.', show: [] }];
  const out = [];
  lines.forEach((b, i) => {
    const ids = [...(i === 0 ? orphans : []), ...b.show].filter((id) => plotted.byItem.has(id));
    out.push(beat(b.say, ids.flatMap(overlayFor)));
    for (const id of ids) for (const fact of plotted.byItem.get(id).facts) out.push(beat(fact));
  });
  if (plotted.errors.length) out.push(beat(`I could not draw ${plotted.errors.length === 1 ? 'one part' : `${plotted.errors.length} parts`}: ${plotted.errors[0].error}.`));
  return out;
}

/** Grayscale copy of the JPEG the model saw, for gridline snapping. */
function grayOf(jpeg) {
  const img = nativeImage.createFromBuffer(jpeg);
  const { width, height } = img.getSize();
  return width && height ? grayFromBGRA(img.toBitmap(), width, height) : null;
}

/**
 * @param {object} ctrl the Controller
 * @param {string} question
 * @param {{spoken:boolean, fallback:(q:string, o:object)=>Promise<void>}} opts
 */
async function runGraphAsk(ctrl, question, { spoken, fallback }) {
  const session = ctrl.session;
  const settings = ctrl.store.settings;
  if (!session?.display) return fallback(question, { spoken });
  ctrl.clearOverlay();
  ctrl.abort = new AbortController();
  const signal = ctrl.abort.signal;
  ctrl.setState('thinking', { text: 'Reading the graph…' });
  ctrl.ui.card('reply', { question, spoken, pending: true, hasImage: true, captureError: session.captureError });
  // A fresh capture at the model's full resolution, with its exact pixel size.
  const shot = await captureDisplay(session.display, session.region || null);
  if (signal.aborted || ctrl.session !== session) return;
  if (!shot.ok) { ctrl.setState('error', { error: shot.error }); ctrl.ui.card('reply', { question, spoken, error: shot.error }); return; }
  const started = Date.now();
  const res = await askGraphProvider({ provider: settings.provider, question, jpeg: shot.jpeg, imageSize: shot.size, history: ctrl.historyForModel(), settings, cwd: ctrl.workDir, signal });
  if (signal.aborted || ctrl.session !== session) return;
  ctrl.abort = null;
  if (!res.ok) {
    ctrl.log(`graph provider=${settings.provider} ok=false notFound=${Boolean(res.notFound)} error=${String(res.error).slice(0, 200)}`);
    if (res.notFound) return fallback(question, { spoken });
    ctrl.setState('error', { error: res.error }); ctrl.ui.card('reply', { question, spoken, error: res.error }); return;
  }

  let { graph } = res;
  const gray = grayOf(shot.jpeg);
  const refined = gray ? refineAxes(graph.axes, gray) : { axes: graph.axes, moved: [] };
  graph = { ...graph, axes: refined.axes };
  const plotted = plotGraph(graph, shot.size);
  ctrl.log(`graph provider=${settings.provider} ok=${plotted.ok} ms=${Date.now() - started} items=${graph.items.length} snapped=${refined.moved.map((m) => `${m.tick}:${Math.round(m.from)}->${m.to}`).join(',') || 'none'}${plotted.ok ? ` errors=${plotted.errors.length}` : ` error=${plotted.error}`} ${usageText(res.meta)}`);
  if (!plotted.ok) {
    const error = `I could not draw on this graph: ${plotted.error}. Try selecting just the graph with the capture button.`;
    ctrl.setState('error', { error }); ctrl.ui.card('reply', { question, spoken, error }); return;
  }

  const overlayFor = (id) => toOverlay(plotted.byItem.get(id).primitives, shot.size, session.display, session.region);
  const beats = graphBeats(graph, plotted, overlayFor);
  const facts = [...plotted.byItem.values()].flatMap((v) => v.facts);
  const speech = beats.map((b) => b.say).join(' ');
  const details = [...facts, ...graph.notes.map((n) => `Note: ${n}`)].join('\n');
  session.longMarks = true; // a student copies a drawn graph: keep it up
  ctrl.store.addHistory({ kind: 'ask', question, answer: `${speech}${details ? `\n${details}` : ''}`, provider: settings.provider });
  ctrl.ui.card('reply', { question, spoken, reply: { speech, details, task: '', beats, annotations: [], visual: null },
    meta: { ...res.meta, drivingBlocked: true }, ms: Date.now() - started, hasImage: true, autoTask: false });
  await ctrl.playBeats(session, beats, settings.speak);
  if (ctrl.session !== session) return;
  ctrl.setState('idle', { notice: 'Drawn on your graph' });
}

module.exports = { runGraphAsk, graphBeats, toOverlay };
