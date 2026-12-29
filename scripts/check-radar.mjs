// Validates radar lead records and discovery files, and computes scores.
// Usage: node scripts/check-radar.mjs [--json]
//   --json also writes research/radar/summary.json (ranked leads with score ranges), used by the site build.
// Rules: research/radar/PROTOCOL.md. Record format: research/radar/SCHEMA.md. Exits 1 on any error.

import { readFileSync, readdirSync, writeFileSync, existsSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

// RADAR_ROOT: the staging folder scripts/radar.mjs assembles for one firm (shared leads + that firm's config).
const ROOT = process.env.RADAR_ROOT || join(dirname(fileURLToPath(import.meta.url)), '..');
const DIR = join(ROOT, 'research', 'radar');
const cfg = JSON.parse(readFileSync(join(DIR, 'themes.json'), 'utf8'));
const themes = cfg.themes.map((t) => t.id);
// lanes outside the call (themes.json `supplemental`): allowed on a lead, ranked separately on the page
const supplemental = (cfg.supplemental || []).map((t) => t.id);

export const DIMENSIONS = ['thesis', 'moat', 'founder', 'commercial', 'timing', 'novelty'];
export const DEFAULT_WEIGHTS = { thesis: 30, moat: 25, founder: 15, commercial: 15, timing: 10, novelty: 5 };
const STAGES = ['pre-seed', 'seed', 'safe', 'grant-only', 'undisclosed', 'pre-company', 'series-a'];
const FUNDING_KINDS = ['equity', 'safe', 'grant', 'prize', 'debt', 'unknown', 'loi']; // loi: a letter of intent, not money received
const TIMELINE_TYPES = ['paper', 'thesis', 'patent', 'grant', 'program', 'open_source', 'talk', 'tlo', 'press', 'company_web', 'filing', 'hire', 'product', 'customer'];
const CLAIM_STATUS = ['verified', 'company_reported', 'inferred', 'contradicted'];
const GATE_PARTS = ['theme', 'geography', 'stage', 'portfolio', 'recency'];
const DATE_RE = /^\d{4}(-\d{2}(-\d{2})?)?$/;

// Score: 100 * sum(w * r / 4) / sum(w). Unknown ratings give a range: low counts them as 0, high as 4.
export function score(ratings, weights = DEFAULT_WEIGHTS) {
  let total = 0, low = 0, high = 0, known = 0;
  for (const d of DIMENSIONS) {
    const w = Math.max(0, weights[d] || 0);
    total += w;
    const r = ratings[d] ? ratings[d].rating : null;
    if (r == null) high += w;
    else {
      low += (w * r) / 4;
      high += (w * r) / 4;
      known += w;
    }
  }
  if (!total) return null;
  return { low: Math.round((100 * low) / total), high: Math.round((100 * high) / total), coverage: Math.round((100 * known) / total) };
}

function checkLead(r, file) {
  const errors = [];
  const warnings = [];
  const req = (cond, msg) => { if (!cond) errors.push(msg); };
  req(r.id && file === `${r.id}.json`, `id must match file name (${file})`);
  req(r.name, 'name missing');
  req(['company', 'team'].includes(r.kind), 'kind must be company or team');
  req(r.oneLine && r.oneLine.split(/\s+/).length <= 24, 'oneLine missing or longer than about 20 words');
  const srcIds = new Set((r.sources || []).map((s) => s.id));
  const claimIds = new Set((r.claims || []).map((c) => c.id));
  const refs = (ids, where) => (ids || []).forEach((id) => { if (!srcIds.has(id)) errors.push(`${where} cites unknown source ${id}`); });
  for (const s of r.sources || []) {
    req(s.id && s.url && s.title, `source ${s.id || '?'} needs id, url and title`);
    req(s.retrievedAt && DATE_RE.test(s.retrievedAt), `source ${s.id} needs retrievedAt`);
  }
  if (r.hq) refs(r.hq.sourceIds, 'hq'); else errors.push('hq missing (use nulls inside if unknown)');
  if (r.founded && r.founded.date) { req(DATE_RE.test(r.founded.date), 'founded.date format'); refs(r.founded.sourceIds, 'founded'); }
  (r.founders || []).forEach((f, i) => refs(f.sourceIds, `founders[${i}]`));
  req((r.themes || []).length, 'themes missing');
  (r.themes || []).forEach((t, i) => {
    req(themes.includes(t.themeId) || supplemental.includes(t.themeId), `themes[${i}] unknown themeId ${t.themeId}`);
    req(['direct', 'adjacent'].includes(t.fit), `themes[${i}] fit must be direct or adjacent`);
  });
  req(r.stage && STAGES.includes(r.stage.value), `stage.value must be one of ${STAGES.join(', ')}`);
  if (r.stage) refs(r.stage.sourceIds, 'stage');
  (r.funding || []).forEach((f, i) => {
    req(FUNDING_KINDS.includes(f.kind), `funding[${i}] kind`);
    refs(f.sourceIds, `funding[${i}]`);
  });
  (r.timeline || []).forEach((t, i) => {
    req(TIMELINE_TYPES.includes(t.type), `timeline[${i}] type ${t.type}`);
    req(t.date && DATE_RE.test(t.date), `timeline[${i}] date`);
    refs(t.sourceIds, `timeline[${i}]`);
  });
  const tl = (r.timeline || []).map((t) => t.date);
  if (tl.join() !== [...tl].sort().join()) warnings.push('timeline is not oldest-first');
  req(r.discovery && r.discovery.source && r.discovery.url, 'discovery needs source and url');
  (r.claims || []).forEach((c, i) => {
    req(c.id && c.statement, `claims[${i}] needs id and statement`);
    req(CLAIM_STATUS.includes(c.status), `claims[${i}] status`);
    if (c.status !== 'inferred') req((c.sourceIds || []).length, `claims[${i}] (${c.id}) needs sources unless inferred`);
    refs(c.sourceIds, `claims[${i}]`);
  });
  const g = r.gate || {};
  GATE_PARTS.forEach((p) => req(['pass', 'fail', 'review'].includes(g[p]), `gate.${p} must be pass, fail or review`));
  req(['eligible', 'review', 'excluded'].includes(g.status), 'gate.status');
  const anyFail = GATE_PARTS.some((p) => g[p] === 'fail');
  const anyReview = GATE_PARTS.some((p) => g[p] === 'review');
  const implied = anyFail ? 'excluded' : anyReview ? 'review' : 'eligible';
  if (g.status && g.status !== implied) errors.push(`gate.status is ${g.status} but the parts imply ${implied}`);
  if (r.kind === 'team' && g.status === 'eligible') errors.push('a team can never be an eligible company');
  const a = r.assessment || {};
  const rt = a.ratings || {};
  DIMENSIONS.forEach((d) => {
    const x = rt[d];
    if (!x) return errors.push(`assessment.ratings.${d} missing`);
    req(x.rating === null || [0, 1, 2, 3, 4].includes(x.rating), `ratings.${d}.rating must be 0-4 or null`);
    req(x.why, `ratings.${d}.why missing`);
    if (x.rating !== null) req((x.claimIds || []).length, `ratings.${d} needs claimIds`);
    (x.claimIds || []).forEach((id) => { if (!claimIds.has(id)) errors.push(`ratings.${d} cites unknown claim ${id}`); });
  });
  if (r.kind === 'company') {
    req(a.whyNow, 'assessment.whyNow missing');
    req(a.countercase, 'assessment.countercase missing');
    req((a.diligenceQuestions || []).length >= 3, 'assessment needs 3 diligence questions');
  }
  req(['high', 'medium', 'low'].includes(r.confidence), 'confidence');
  req(['agent_draft', 'reviewed', 'disputed'].includes(r.reviewStatus), 'reviewStatus');
  return { errors, warnings };
}

const leadsDir = join(DIR, 'leads');
const rows = [];
let bad = 0;
for (const f of existsSync(leadsDir) ? readdirSync(leadsDir).filter((x) => x.endsWith('.json')).sort() : []) {
  let r;
  try { r = JSON.parse(readFileSync(join(leadsDir, f), 'utf8')); } catch (e) { console.log(`✗ ${f}: invalid JSON (${e.message})`); bad++; continue; }
  const { errors, warnings } = checkLead(r, f);
  const s = r.assessment && r.assessment.ratings ? score(r.assessment.ratings) : null;
  const ranked = r.kind === 'company' && r.gate && r.gate.status === 'eligible' && s && s.coverage >= 60 && r.confidence !== 'low';
  rows.push({
    id: r.id, name: r.name, kind: r.kind, themes: (r.themes || []).map((t) => `${t.themeId}:${t.fit}`).join(','),
    gate: r.gate && r.gate.status, stage: r.stage && r.stage.value, score: s, ranked, confidence: r.confidence,
    reviewStatus: r.reviewStatus, errors, warnings,
  });
  if (errors.length) bad++;
  const mark = errors.length ? '✗' : warnings.length ? '!' : '✓';
  const sc = s ? `${String(s.low).padStart(3)}–${String(s.high).padEnd(3)} cov ${s.coverage}%` : '–';
  console.log(`${mark} ${r.id.padEnd(30)} ${String(r.kind).padEnd(8)} ${String(r.gate && r.gate.status).padEnd(9)} ${sc}${ranked ? '  ranked' : ''}`);
  errors.forEach((e) => console.log(`    error: ${e}`));
  warnings.forEach((w) => console.log(`    warning: ${w}`));
}

// discovery files: parse and count
const discDir = join(DIR, 'discovery');
const disc = {};
for (const f of existsSync(discDir) ? readdirSync(discDir).filter((x) => x.endsWith('.json')).sort() : []) {
  try {
    const d = JSON.parse(readFileSync(join(discDir, f), 'utf8'));
    const c = d.candidates || [];
    disc[d.themeId] = { candidates: c.length, eligible: c.filter((x) => x.gate && x.gate.status === 'eligible').length, review: c.filter((x) => x.gate && x.gate.status === 'review').length, teams: c.filter((x) => x.kind === 'team').length };
  } catch (e) {
    console.log(`✗ discovery/${f}: invalid JSON (${e.message})`);
    bad++;
  }
}
if (Object.keys(disc).length) console.log('\ndiscovery: ' + Object.entries(disc).map(([k, v]) => `${k} ${v.candidates} (${v.eligible} eligible, ${v.review} review, ${v.teams} teams)`).join(' · '));

const rankedRows = rows.filter((r) => r.ranked).sort((a, b) => b.score.low - a.score.low || b.score.coverage - a.score.coverage || a.id.localeCompare(b.id));
console.log(`\n${rows.length} leads · ${rankedRows.length} ranked · ${bad} with errors`);
if (process.argv.includes('--json')) {
  writeFileSync(join(DIR, 'summary.json'), JSON.stringify({ generatedAt: new Date().toISOString(), weights: DEFAULT_WEIGHTS, rows, discovery: disc }, null, 1));
}
process.exit(bad ? 1 : 0);
