// Validates research/radar/outcomes/<themeId>.json and research/radar/bets/<id>.json against BETS.md.
// Usage: node scripts/check-bets.mjs [--json]   Exit code 1 if any file has errors.

import { readFileSync, readdirSync, existsSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

// RADAR_ROOT: the staging folder scripts/radar.mjs assembles for one firm (shared leads + that firm's config).
const ROOT = process.env.RADAR_ROOT || join(dirname(fileURLToPath(import.meta.url)), '..');
const DIR = join(ROOT, 'research', 'radar');
const asJson = process.argv.includes('--json');

const OUT_TYPES = ['acquisition', 'ipo', 'market_cap', 'private_valuation', 'shutdown', 'small_exit'];
const BASIS = ['announced', 'filing', 'reported'];
const RISK_TYPES = ['technical', 'market', 'competition', 'dependency', 'team', 'capital'];
const DATE = /^\d{4}(-\d{2}(-\d{2})?)?$/;
const PREC = ['day', 'month', 'year'];
const IDS_IN_PROSE = /\b(src|c|k|b|s|t)\d+\b/;

const read = (f) => JSON.parse(readFileSync(f, 'utf8'));
const list = (d) => (existsSync(d) ? readdirSync(d).filter((f) => f.endsWith('.json')) : []);
const themes = read(join(DIR, 'themes.json'));
const themeIds = new Set([...themes.themes.map((t) => t.id), ...(themes.supplemental || []).map((t) => t.id)]);

const results = [];
const outcomes = {};

function prose(errs, where, s, { required = true, max = 0 } = {}) {
  if (s == null || s === '') { if (required) errs.push(`${where}: missing`); return; }
  if (typeof s !== 'string') { errs.push(`${where}: must be text`); return; }
  if (IDS_IN_PROSE.test(s)) errs.push(`${where}: contains an internal id (${s.match(IDS_IN_PROSE)[0]})`);
  if (max && s.length > max) errs.push(`${where}: ${s.length} chars, keep under ${max}`);
}
function sourcesOk(errs, where, sources, prefix) {
  const ids = new Set();
  if (!Array.isArray(sources)) { errs.push(`${where}: sources must be a list`); return ids; }
  sources.forEach((s, i) => {
    if (!s.id || !s.id.startsWith(prefix)) errs.push(`${where}[${i}]: id must start with "${prefix}"`);
    if (ids.has(s.id)) errs.push(`${where}[${i}]: duplicate id ${s.id}`);
    ids.add(s.id);
    if (!/^https?:\/\//.test(s.url || '')) errs.push(`${where} ${s.id}: url missing`);
    if (!s.title) errs.push(`${where} ${s.id}: title missing`);
    if (!s.retrievedAt) errs.push(`${where} ${s.id}: retrievedAt missing`);
    if (typeof s.independent !== 'boolean') errs.push(`${where} ${s.id}: independent must be true or false`);
  });
  return ids;
}

// outcomes
for (const f of list(join(DIR, 'outcomes'))) {
  const errs = [], warns = [];
  let o;
  try { o = read(join(DIR, 'outcomes', f)); } catch (e) { results.push({ file: `outcomes/${f}`, errors: [`invalid JSON: ${e.message}`], warnings: [] }); continue; }
  const where = `outcomes/${f}`;
  if (o.themeId + '.json' !== f) errs.push(`themeId ${o.themeId} does not match the file name`);
  if (!themeIds.has(o.themeId)) errs.push(`unknown themeId ${o.themeId}`);
  prose(errs, 'question', o.question);
  prose(errs, 'summary', o.summary, { max: 600 });
  if (!['acquisition', 'standalone', 'mixed'].includes(o.ends)) errs.push(`ends must be acquisition, standalone or mixed`);
  const sids = sourcesOk(errs, 'sources', o.sources, 's');
  const kids = new Set();
  if (!Array.isArray(o.comparables) || !o.comparables.length) errs.push('comparables: none');
  (o.comparables || []).forEach((k, i) => {
    const w = `comparables[${i}]${k.id ? ' ' + k.id : ''}`;
    if (!/^k\d+$/.test(k.id || '')) errs.push(`${w}: id must be k<number>`);
    if (kids.has(k.id)) errs.push(`${w}: duplicate id`);
    kids.add(k.id);
    if (!k.name) errs.push(`${w}: name missing`);
    prose(errs, `${w} job`, k.job);
    prose(errs, `${w} why`, k.why);
    if (!['direct', 'adjacent'].includes(k.relevance)) errs.push(`${w}: relevance must be direct or adjacent`);
    const oc = k.outcome || {};
    if (!OUT_TYPES.includes(oc.type)) errs.push(`${w}: outcome.type must be one of ${OUT_TYPES.join(', ')}`);
    if (!BASIS.includes(oc.basis)) errs.push(`${w}: outcome.basis must be one of ${BASIS.join(', ')}`);
    if (oc.amountUSD != null && !(typeof oc.amountUSD === 'number' && oc.amountUSD > 0)) errs.push(`${w}: amountUSD must be a positive number or null`);
    if (oc.amountUSD == null && !['shutdown', 'small_exit'].includes(oc.type) && !oc.original) warns.push(`${w}: no amount at all`);
    if (!DATE.test(oc.date || '')) errs.push(`${w}: outcome.date must be YYYY, YYYY-MM or YYYY-MM-DD`);
    if (!PREC.includes(oc.precision)) errs.push(`${w}: outcome.precision must be day, month or year`);
    if (oc.type === 'acquisition' && !oc.acquirer) errs.push(`${w}: acquisition needs an acquirer`);
    if (!Array.isArray(k.sourceIds) || !k.sourceIds.length) errs.push(`${w}: no sources`);
    (k.sourceIds || []).forEach((s) => { if (!sids.has(s)) errs.push(`${w}: unknown source ${s}`); });
  });
  const n = (o.comparables || []).length;
  if (n && n < 5) warns.push(`only ${n} comparables; aim for 5 to 10`);
  if (n && !(o.comparables || []).some((k) => ['shutdown', 'small_exit'].includes(k.outcome?.type) || (k.outcome?.amountUSD != null && k.outcome.amountUSD < 2e8))) warns.push('no small or failed outcomes listed');
  (o.acquirers || []).forEach((a, i) => {
    if (!a.name) errs.push(`acquirers[${i}]: name missing`);
    prose(errs, `acquirers[${i}] note`, a.note);
    (a.sourceIds || []).forEach((s) => { if (!sids.has(s)) errs.push(`acquirers[${i}]: unknown source ${s}`); });
  });
  if (!['agent_draft', 'checked', 'reviewed'].includes(o.reviewStatus)) errs.push('reviewStatus must be agent_draft, checked or reviewed');
  outcomes[o.themeId] = o;
  results.push({ file: where, errors: errs, warnings: warns });
}

// bets
for (const f of list(join(DIR, 'bets'))) {
  const errs = [], warns = [];
  let b;
  try { b = read(join(DIR, 'bets', f)); } catch (e) { results.push({ file: `bets/${f}`, errors: [`invalid JSON: ${e.message}`], warnings: [] }); continue; }
  const where = `bets/${f}`;
  if (b.id + '.json' !== f) errs.push(`id ${b.id} does not match the file name`);
  const leadFile = join(DIR, 'leads', `${b.id}.json`);
  const lead = existsSync(leadFile) ? read(leadFile) : null;
  if (!lead) errs.push(`no lead record leads/${b.id}.json`);
  const claimIds = new Set((lead?.claims || []).map((c) => c.id));
  const leadSrc = new Set((lead?.sources || []).map((s) => s.id));
  const own = sourcesOk(errs, 'sources', b.sources || [], 'b');
  const srcOk = (s) => own.has(s) || leadSrc.has(s);
  const refs = (w, x) => {
    (x?.claimIds || []).forEach((c) => { if (!claimIds.has(c)) errs.push(`${w}: unknown claim ${c}`); });
    (x?.sourceIds || []).forEach((s) => { if (!srcOk(s)) errs.push(`${w}: unknown source ${s}`); });
  };
  if (lead && !(lead.themes || []).some((t) => t.themeId === b.themeId)) errs.push(`themeId ${b.themeId} is not one of the lead's themes`);
  const oc = outcomes[b.themeId];
  if (!oc) errs.push(`no outcomes/${b.themeId}.json`);
  prose(errs, 'oneLine', b.oneLine, { max: 260 });

  const out = b.outcome || {};
  if (out.ceilingId != null) {
    const k = oc && oc.comparables.find((x) => x.id === out.ceilingId);
    if (oc && !k) errs.push(`outcome.ceilingId ${out.ceilingId} is not a comparable in outcomes/${b.themeId}.json`);
    else if (k && k.outcome.amountUSD == null) errs.push(`outcome.ceilingId ${out.ceilingId} has no USD amount`);
    else if (k && ['shutdown', 'small_exit'].includes(k.outcome.type)) warns.push(`outcome.ceilingId ${out.ceilingId} is a small or failed outcome`);
  }
  prose(errs, 'outcome.ceilingWhy', out.ceilingWhy);
  if (out.stretchId !== undefined) {
    prose(errs, 'outcome.stretchWhy', out.stretchWhy);
    if (out.stretchId != null) {
      const k = oc && oc.comparables.find((x) => x.id === out.stretchId);
      const c = oc && oc.comparables.find((x) => x.id === out.ceilingId);
      if (oc && !k) errs.push(`outcome.stretchId ${out.stretchId} is not a comparable in outcomes/${b.themeId}.json`);
      else if (k && k.outcome.amountUSD == null) errs.push(`outcome.stretchId ${out.stretchId} has no USD amount`);
      else if (k && c && c.outcome.amountUSD != null && k.outcome.amountUSD < c.outcome.amountUSD) errs.push('outcome.stretchId is smaller than the ceiling');
    }
  } else warns.push('outcome.stretchId not set (use null with a reason if none)');
  if (!['acquisition', 'standalone'].includes(out.path)) errs.push('outcome.path must be acquisition or standalone');
  if (!Array.isArray(out.likelyAcquirers)) errs.push('outcome.likelyAcquirers must be a list');
  if (!Array.isArray(out.caps) || !out.caps.length) errs.push('outcome.caps: list at least one');
  (out.caps || []).forEach((c, i) => prose(errs, `outcome.caps[${i}]`, c));

  for (const k of ['technical', 'commercial']) {
    const p = (b.proof || {})[k];
    if (!p) { errs.push(`proof.${k} missing`); continue; }
    if (![0, 1, 2].includes(p.rating)) errs.push(`proof.${k}.rating must be 0, 1 or 2`);
    prose(errs, `proof.${k}.why`, p.why);
    if (p.rating > 0 && !(p.claimIds || []).length && !(p.sourceIds || []).length) errs.push(`proof.${k}: a rating above 0 needs evidence`);
    refs(`proof.${k}`, p);
    if (p.rating === 2 && lead) {
      const indep = (p.claimIds || []).some((c) => (lead.claims.find((x) => x.id === c) || {}).status === 'verified') ||
        (p.sourceIds || []).some((s) => ((b.sources || []).find((x) => x.id === s) || (lead.sources || []).find((x) => x.id === s) || {}).independent);
      if (!indep) errs.push(`proof.${k}: 2 needs independent evidence (a verified claim or an independent source)`);
    }
  }

  if (!Array.isArray(b.risks) || b.risks.length < 2 || b.risks.length > 3) errs.push('risks: list two or three');
  (b.risks || []).forEach((r, i) => {
    const w = `risks[${i}]`;
    if (!RISK_TYPES.includes(r.type)) errs.push(`${w}: type must be one of ${RISK_TYPES.join(', ')}`);
    if (!['fatal', 'slowing'].includes(r.severity)) errs.push(`${w}: severity must be fatal or slowing`);
    prose(errs, `${w}.risk`, r.risk, { max: 320 });
    prose(errs, `${w}.retiredBy`, r.retiredBy, { max: 320 });
    refs(w, r);
  });
  const m = b.milestone || {};
  prose(errs, 'milestone.proves', m.proves, { max: 360 });
  prose(errs, 'milestone.signs', m.signs, { max: 360 });
  refs('milestone', m);
  if (!['agent_draft', 'checked', 'reviewed'].includes(b.reviewStatus)) errs.push('reviewStatus must be agent_draft, checked or reviewed');
  results.push({ file: where, errors: errs, warnings: warns });
}

const bad = results.filter((r) => r.errors.length);
if (asJson) console.log(JSON.stringify(results, null, 1));
else {
  for (const r of results) {
    if (!r.errors.length && !r.warnings.length) continue;
    console.log(r.file);
    r.errors.forEach((e) => console.log('  error   ' + e));
    r.warnings.forEach((w) => console.log('  warning ' + w));
  }
  console.log(`${results.filter((r) => r.file.startsWith('outcomes')).length} outcome files · ${results.filter((r) => r.file.startsWith('bets')).length} bets · ${bad.length} with errors`);
}
process.exit(bad.length ? 1 : 0);
