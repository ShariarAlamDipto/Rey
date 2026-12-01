'use strict';
const string = { type: 'string' };
const OBSERVATION_SCHEMA = {
  type: 'object', additionalProperties: false, required: ['status', 'entities', 'relations', 'unknowns'], properties: {
    status: { type: 'string', enum: ['observed', 'unclear', 'notVisible', 'notNeeded'] },
    entities: { type: 'array', maxItems: 64, items: { type: 'object', additionalProperties: false, required: ['id', 'label', 'bounds', 'parts'], properties: {
      id: string, label: string,
      bounds: { type: 'array', minItems: 4, maxItems: 4, items: { type: 'number' }, description: 'Visible source evidence [left,top,width,height], normalized 0..1 in attached image, not the generated card.' },
      parts: { type: 'array', maxItems: 40, items: string, description: 'Corresponding visual part IDs, or [] for an explanation without a visual.' },
    } } },
    relations: { type: 'array', maxItems: 128, items: { type: 'object', additionalProperties: false, required: ['from', 'to', 'kind'], properties: { from: string, to: string, kind: { type: 'string', enum: ['connected', 'partOf', 'above', 'below', 'causes', 'flowsTo', 'parallel', 'perpendicular'] } } } },
    unknowns: { type: 'array', maxItems: 8, items: string, description: 'Unreadable labels, inferred depth/scale, occluded parts or simplifications; never invent an exact hidden measurement.' },
  },
};
const text = (v, max) => typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, max) : '';
function sanitizeObservation(raw, visual) {
  if (!raw || !Array.isArray(raw.entities) || !Array.isArray(raw.relations) || !Array.isArray(raw.unknowns) || raw.entities.length > 64 || raw.relations.length > 128 || raw.unknowns.length > 8) return { ok: false };
  const ids = new Set(), partIds = new Set(visual?.objects.map((o) => o.id) || []), entities = [];
  for (const e of raw.entities) {
    if (!e || !/^[\w-]{1,40}$/.test(e.id) || ids.has(e.id) || !text(e.label, 100) || !Array.isArray(e.bounds) || e.bounds.length !== 4 || e.bounds.some((n) => typeof n !== 'number' || !Number.isFinite(n) || n < 0 || n > 1) || e.bounds[2] <= 0 || e.bounds[3] <= 0 || e.bounds[0] + e.bounds[2] > 1.000001 || e.bounds[1] + e.bounds[3] > 1.000001 || !Array.isArray(e.parts) || e.parts.length > 40 || e.parts.some((id) => !partIds.has(id))) return { ok: false };
    ids.add(e.id);
    entities.push(Object.freeze({ id: e.id, label: text(e.label, 100), bounds: Object.freeze([...e.bounds]), parts: Object.freeze([...new Set(e.parts)]) }));
  }
  const kinds = OBSERVATION_SCHEMA.properties.relations.items.properties.kind.enum;
  const relations = [];
  for (const r of raw.relations) {
    if (!r || !ids.has(r.from) || !ids.has(r.to) || r.from === r.to || !kinds.includes(r.kind)) return { ok: false };
    relations.push(Object.freeze({ from: r.from, to: r.to, kind: r.kind }));
  }
  if (raw.unknowns.some((s) => typeof s !== 'string')) return { ok: false };
  const status = raw.status || (entities.length ? 'observed' : 'notNeeded');
  if (!OBSERVATION_SCHEMA.properties.status.enum.includes(status) || (status === 'observed' && !entities.length) || (['notVisible', 'notNeeded'].includes(status) && entities.length)) return { ok: false };
  return { ok: true, observation: Object.freeze({ status, entities: Object.freeze(entities), relations: Object.freeze(relations), unknowns: Object.freeze(raw.unknowns.map((s) => text(s, 160)).filter(Boolean)), verification: 'model interpretation; not independently verified' }) };
}
module.exports = { OBSERVATION_SCHEMA, sanitizeObservation };
