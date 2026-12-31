// Builds the data file for the radar page from the checked lead records, discovery files, theme config and firm config.
// Usage: node scripts/check-radar.mjs && node scripts/build-radar.mjs
// Writes site/data.js (window.RADAR = {...}). Scores are recomputed in the page from the ratings, using the same
// formula as check-radar.mjs, so the weight sliders can re-rank live. Records with checker errors are left out.

import { readFileSync, readdirSync, writeFileSync, existsSync, mkdirSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { execFileSync } from 'child_process';

// RADAR_ROOT: the staging folder scripts/radar.mjs assembles for one firm (shared leads + that firm's config).
const ROOT = process.env.RADAR_ROOT || join(dirname(fileURLToPath(import.meta.url)), '..');
const SCRIPTS = dirname(fileURLToPath(import.meta.url));
const DIR = join(ROOT, 'research', 'radar');
const cfg = JSON.parse(readFileSync(join(DIR, 'themes.json'), 'utf8'));
// research/firm.json: every firm-specific word the pages print (firm, call, round-fit label, portfolio list, author).
const FIRM_FILE = join(ROOT, 'research', 'firm.json');
if (!existsSync(FIRM_FILE)) { console.error('research/firm.json is missing: copy the example firm.json and replace every value'); process.exit(1); }
const { _about, ...firm } = JSON.parse(readFileSync(FIRM_FILE, 'utf8'));
const WHO = firm.firm.short;

// run the checker to learn which records have errors
let summary;
try {
  execFileSync(process.execPath, [join(SCRIPTS, 'check-radar.mjs'), '--json'], { stdio: 'pipe' });
} catch (e) {
  /* exits 1 when some record has errors; summary.json is still written */
}
summary = JSON.parse(readFileSync(join(DIR, 'summary.json'), 'utf8'));
const okIds = new Set(summary.rows.filter((r) => !r.errors.length).map((r) => r.id));
const excluded = summary.rows.filter((r) => r.errors.length).map((r) => r.name);

const readJson = (p) => { try { return JSON.parse(readFileSync(p, 'utf8')); } catch (e) { return null; } };
// curation.json holds the coordinator's choices: per-theme findings, hand-picked teams, and `ready`, the lead ids
// whose research is finished. Only ready leads that pass the checker go on the page, so drafts never show.
const curation = readJson(join(DIR, 'curation.json')) || {};
const ready = Array.isArray(curation.ready) ? new Set(curation.ready) : null;
let inProgress = 0;
const SNAPSHOT = curation.snapshot || new Date().toISOString().slice(0, 10);
const daysBefore = (d, n) => new Date(Date.parse(d) - n * 864e5).toISOString().slice(0, 10);
const fmtM = (a) => `$${a >= 1e6 ? +(a / 1e6).toFixed(a >= 1e8 ? 0 : 1) + 'M' : Math.round(a / 1e3) + 'K'}`;
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const monYr = (d) => (d && d.length >= 7 ? `${MON[+d.slice(5, 7) - 1]} ${d.slice(0, 4)}` : d ? d.slice(0, 4) : 'an undated round');

// Round fit: can the firm still lead the next round? Uses disclosed money in (grants and prizes excluded) against
// the firm's public check size (curation.checkSize.rule). No judgment beyond these thresholds.
// Thresholds come from curation.checkSize: closedAt (a recent round this big means the seed has closed), pastAt (this
// much in total means the next round is past what the firm leads) and range (the firm's typical lead check, as text).
const CS = curation.checkSize || {};
const CLOSED_AT = CS.closedAt ?? 5e6, PAST_AT = CS.pastAt ?? 20e6, RANGE = CS.range || 'seed';
function roundFit(r) {
  const money = (r.funding || []).filter((f) => !['grant', 'prize', 'loi'].includes(f.kind));
  const known = money.filter((f) => f.amount != null);
  const total = known.reduce((s, f) => s + f.amount, 0);
  // Firm-specific bands (curation.checkSize.bands): [{below, key, label, note}] on total disclosed equity, first match
  // wins; key is open | closed | past (the page's colours). {total} and {range} are filled in. Without bands, the
  // seed-lead rule below applies.
  if (Array.isArray(CS.bands)) {
    if (!CS.anySize && !known.length && money.length && !(r.stage && r.stage.value === 'grant-only')) return { key: 'unknown', label: 'Round size undisclosed', note: `It has raised money, but no amount is public, so the fit with a ${RANGE} is unknown.` };
    const b = CS.bands.find((x) => x.below == null || total < x.below);
    const fill = (s) => String(s || '').replace(/\{total\}/g, total ? fmtM(total) : 'no equity').replace(/\{range\}/g, RANGE);
    return { key: b.key, label: b.key === 'open' ? firm.leadLabel : b.label, note: fill(b.note) };
  }
  const recent = known.filter((f) => f.amount >= CLOSED_AT && (!f.date || f.date >= daysBefore(SNAPSHOT, 730)))
    .sort((a, b) => String(b.date).localeCompare(String(a.date)))[0];
  if (total >= PAST_AT) return { key: 'past', label: 'Past seed', note: `More than ${fmtM(PAST_AT)} disclosed, so the next round is likely a Series A, which ${WHO} does not lead.` };
  if (recent) return { key: 'closed', label: 'Seed closed', note: `Raised ${fmtM(recent.amount)} in ${monYr(recent.date)}, so ${WHO} could only join an extension before a Series A.` };
  if (!known.length && money.length && !(r.stage && r.stage.value === 'grant-only')) return { key: 'unknown', label: 'Round size undisclosed', note: `It has raised money, but no amount is public, so the fit with a ${RANGE} lead is unknown.` };
  return { key: 'open', label: firm.leadLabel, note: total ? `${fmtM(total)} disclosed so far, small enough for a ${RANGE} lead.` : 'No equity raised yet, so a pre-seed or seed lead fits.' };
}
// New this week: a dated event (paper, patent, filing, release, code, press, grant) in the 7 days to the snapshot.
// Website observations and hires dated by when we looked are not events, so they are left out.
// A website observation or a job post dated by when we looked is not an event; a dated company publication is.
const OBS = /archiv|wayback|current site|^site |\bsite (now|lists|rebuilt|sells|shows)|redirect|still says|expired|as seen|when checked|\bold on\b|terms of use|seen on|undated| founded$/i;
const isEvent = (t) => !t.context && !t.quiet && !/retriev/i.test(`${t.title} ${t.what || ''}`) && !(['company_web', 'hire'].includes(t.type) && OBS.test(`${t.title} ${t.what || ''}`));
const newThisWeek = (r) => (r.timeline || []).filter((t) => isEvent(t) && t.date && t.date.length === 10 && t.date > daysBefore(SNAPSHOT, 7) && t.date <= SNAPSHOT).map((t) => ({ date: t.date, title: t.title }));

const humanUrl = (u, title) => {
  if (!u) return u;
  let m;
  // an awards query whose record names one award links to that award's page
  if (/^https:\/\/api\.nsf\.gov\/services\/v1\/awards\.json/.test(u) && (m = /^NSF award (\d{7})\b/.exec(title || ''))) return `https://www.nsf.gov/awardsearch/showAward?AWD_ID=${m[1]}`;
  if ((m = /^https:\/\/api\.usaspending\.gov\/api\/v2\/awards\/([^/?]+)\/?$/.exec(u))) return `https://www.usaspending.gov/award/${m[1]}`;
  if ((m = /^https:\/\/api\.nsf\.gov\/services\/v1\/awards\/(\d+)\.json$/.exec(u))) return `https://www.nsf.gov/awardsearch/showAward?AWD_ID=${m[1]}`;
  if ((m = /^https:\/\/api\.nsf\.gov\/services\/v1\/awards\.json\?id=(\d+)(&|$)/.exec(u))) return `https://www.nsf.gov/awardsearch/showAward?AWD_ID=${m[1]}`;
  if ((m = /^https:\/\/api\.crossref\.org\/works\/(10\.[^?]+)$/.exec(u))) return `https://doi.org/${m[1]}`;
  if ((m = /^https:\/\/api\.semanticscholar\.org\/graph\/v1\/paper\/DOI:(10\.[^?]+)/.exec(u))) return `https://doi.org/${m[1]}`;
  return webUrl(u);
};
// Data-feed (API/JSON) links become the human page a reader can open: the same search or record on the public site.
function webUrl(u) {
  if (typeof u !== 'string' || !/^https?:\/\//.test(u)) return u;
  let url; try { url = new URL(u); } catch (e) { return u; }
  const q = url.searchParams, enc = encodeURIComponent, h = url.hostname, p = url.pathname;
  let m;
  if (h === 'api.nsf.gov') {
    if ((m = /\/awards\/(\d+)\.json$/.exec(p))) return `https://www.nsf.gov/awardsearch/show-award/?AWD_ID=${m[1]}`;
    const id = (q.get('id') || '').split(',').filter(Boolean);
    if (id.length === 1) return `https://www.nsf.gov/awardsearch/show-award/?AWD_ID=${id[0]}`;
    const term = id.length ? id.join(' ') : (q.get('awardeeName') || q.get('keyword') || q.get('pdPIName') || '').replace(/^"|"$/g, '');
    return term ? `https://www.nsf.gov/awardsearch/search-results/?queryText=${enc(term)}` : 'https://www.nsf.gov/awardsearch/';
  }
  if (h === 'patents.google.com' && p.startsWith('/xhr/')) {
    if ((m = /^patent\/([^/]+)/.exec(q.get('id') || ''))) return `https://patents.google.com/patent/${m[1]}/en`;
    const qs = q.get('url');
    return qs ? `https://patents.google.com/?${qs}` : 'https://patents.google.com/';
  }
  if (h === 'www.sec.gov' && /\/Archives\/edgar\/data\/\d+\/\d+\/primary_doc\.xml$/.test(p)) return u.replace(/\/primary_doc\.xml$/, '/xslFormDX01/primary_doc.xml');
  if (h === 'efts.sec.gov') {
    const parts = [];
    if (q.get('q')) parts.push(`q=${enc(q.get('q'))}`);
    if (q.get('forms')) parts.push(`forms=${enc(q.get('forms'))}`);
    if (q.get('startdt') && q.get('enddt')) parts.push(`dateRange=custom&startdt=${q.get('startdt')}&enddt=${q.get('enddt')}`);
    return `https://www.sec.gov/edgar/search/#/${parts.join('&')}`;
  }
  if (h === 'web.archive.org' && p.startsWith('/cdx/')) return q.get('url') ? `https://web.archive.org/web/*/${q.get('url')}` : 'https://web.archive.org/';
  if (h === 'api.crossref.org') {
    if ((m = /^\/works\/(10\..+)$/.exec(p))) return `https://doi.org/${decodeURIComponent(m[1])}`;
    const term = [q.get('query.author'), q.get('query.bibliographic'), q.get('query')].filter(Boolean).join(' ');
    return `https://search.crossref.org/search/works?q=${enc(term)}&from_ui=yes`;
  }
  if (h === 'api.semanticscholar.org') {
    if ((m = /\/graph\/v1\/author\/(\d+)/.exec(p))) return `https://www.semanticscholar.org/author/${m[1]}`;
    if ((m = /\/graph\/v1\/paper\/DOI:(10\..+)$/.exec(p))) return `https://doi.org/${m[1]}`;
    return `https://www.semanticscholar.org/search?q=${enc(q.get('query') || '')}`;
  }
  if (h === 'export.arxiv.org') {
    const sq = (q.get('search_query') || '').replace(/"/g, '');
    if ((m = /^au:(.+)$/.exec(sq))) return `https://arxiv.org/search/?query=${enc(m[1].replace(/,\s*/g, ' '))}&searchtype=author`;
    return `https://arxiv.org/search/?query=${enc(sq.replace(/^\w+:/, ''))}&searchtype=all`;
  }
  if (h === 'api.github.com') {
    if (p === '/search/issues') return `https://github.com/search?q=${enc(q.get('q') || '')}&type=issues`;
    if (p === '/search/repositories') return `https://github.com/search?q=${enc(q.get('q') || '')}&type=repositories`;
    if ((m = /^\/repos\/([^/]+)\/([^/]+)\/contributors$/.exec(p))) return `https://github.com/${m[1]}/${m[2]}/graphs/contributors`;
    if ((m = /^\/repos\/([^/]+)\/([^/]+)(\/.*)?$/.exec(p))) return `https://github.com/${m[1]}/${m[2]}`;
    if ((m = /^\/orgs\/([^/]+)\/(public_)?members$/.exec(p))) return `https://github.com/orgs/${m[1]}/people`;
    if ((m = /^\/(?:orgs|users)\/([^/]+)/.exec(p))) return `https://github.com/${m[1]}`;
  }
  if (/europepmc/.test(h) || (h === 'www.ebi.ac.uk' && /europepmc/.test(p))) {
    if ((m = /(PMC\d+)/.exec(p))) return `https://europepmc.org/article/PMC/${m[1]}`;
  }
  if (h === 'api.openalex.org') return `https://openalex.org${p}${url.search}`;
  if (h === 'api.usaspending.gov') {
    if ((m = /\/awards\/([^/?]+)\/?$/.exec(p))) return `https://www.usaspending.gov/award/${m[1]}`;
    return 'https://www.usaspending.gov/search';
  }
  return u;
}
const isTool = (u) => /efts\.sec\.gov|web\.archive\.org\/cdx|api\.github\.com\/search|export\.arxiv\.org\/api|\/graph\/v1\/author\/search|api\.crossref\.org\/works\?|api\.nsf\.gov\/services\/v1\/awards\.json|api\.usaspending\.gov\/api\/v2\/search/.test(u || '');
const LOGOS = (() => { const p = process.env.RADAR_LOGOS || join(ROOT, 'site', 'logos', 'logos.json'); return existsSync(p) ? JSON.parse(readFileSync(p, 'utf8')).logos : {}; })();
const logoOf = (id) => (LOGOS[id] ? { file: LOGOS[id].file, fit: LOGOS[id].fit } : null);
const leads = [];
const leadsDir = join(DIR, 'leads');
for (const f of existsSync(leadsDir) ? readdirSync(leadsDir).filter((x) => x.endsWith('.json')) : []) {
  const r = readJson(join(leadsDir, f));
  if (!r) continue;
  // Leads excluded after profiling are finished, just not shown, so they do not count as in progress.
  if (ready && !ready.has(r.id)) { if (!(curation.excludedAfterProfile || {})[r.id]) inProgress++; continue; }
  if (!okIds.has(r.id)) continue;
  const src = Object.fromEntries((r.sources || []).map((s) => [s.id, s]));
  const a = r.assessment || {};
  leads.push({
    id: r.id,
    name: r.name,
    logo: logoOf(r.id),
    kind: r.kind,
    website: r.website || null,
    oneLine: r.oneLine,
    hq: r.hq ? [r.hq.city, r.hq.region].filter(Boolean).join(', ') || r.hq.country : null,
    country: r.hq ? r.hq.country : null,
    founded: r.founded ? r.founded.date : null,
    founders: (r.founders || []).map((x) => ({ name: x.name, role: x.role, background: x.background })),
    themes: (r.themes || []).map((t) => ({ id: t.themeId, fit: t.fit, mechanism: t.mechanism })),
    stage: r.stage ? { value: r.stage.value, note: r.stage.note || '' } : null,
    funding: (r.funding || []).map((x) => ({ kind: x.kind, stage: x.stage, amount: x.amount, currency: x.currency, date: x.date, precision: x.precision, investors: x.investors || [] })),
    timeline: (r.timeline || []).map((t) => ({ date: t.date, precision: t.precision, type: t.type, title: t.title, url: t.url ? humanUrl(t.url) : humanUrl((src[(t.sourceIds || [])[0]] || {}).url || null, (src[(t.sourceIds || [])[0]] || {}).title), what: t.what, ...(t.context ? { context: true } : {}), ...(t.quiet ? { quiet: true } : {}) })),
    discovery: r.discovery ? { ...r.discovery, url: humanUrl(r.discovery.url || null) } : r.discovery,
    ratings: Object.fromEntries(Object.entries(a.ratings || {}).map(([k, v]) => [k, { rating: v.rating, why: v.why }])),
    whyNow: a.whyNow || null,
    pitch: a.pitch || null,
    countercase: a.countercase || null,
    questions: a.diligenceQuestions || [],
    kill: a.killCriteria || [],
    competitors: a.competitors || [],
    claims: (r.claims || []).reduce((m, c) => ((m[c.status] = (m[c.status] || 0) + 1), m), {}),
    sources: (r.sources || []).map((s) => ({ title: s.title, publisher: s.publisher, url: humanUrl(s.url, s.title), publishedAt: s.publishedAt, independent: !!s.independent, kind: s.kind, ...(isTool(s.url) ? { tool: true } : {}) })),
    gate: r.gate,
    confidence: r.confidence,
    reviewStatus: r.reviewStatus,
    roundFit: roundFit(r),
    raising: (curation.raising || {})[r.id] || null,
    newThisWeek: newThisWeek(r),
  });
}

// discovery: per-theme counts and teams to watch
const discovery = {};
const screenedNames = new Set(); // a candidate can sit in two themes: the firm total counts each once
const nameKey = (n) => String(n || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const teams = [];
const discDir = join(DIR, 'discovery');
for (const f of existsSync(discDir) ? readdirSync(discDir).filter((x) => x.endsWith('.json')) : []) {
  const d = readJson(join(discDir, f));
  if (!d || !d.themeId) continue;
  const c = d.candidates || [];
  for (const x of c) screenedNames.add(nameKey(x.name));
  discovery[d.themeId] = {
    considered: c.length,
    eligible: c.filter((x) => x.kind === 'company' && x.gate && x.gate.status === 'eligible').length,
    excluded: c.filter((x) => x.gate && x.gate.status === 'excluded').length,
    searches: (d.searchLog || []).length,
  };
  // Teams shown on the page are hand-picked in curation.json (only those with a commercialization signal);
  // without a curation entry for the theme, every non-excluded team is shown.
  const picks = curation.themes && curation.themes[d.themeId] && curation.themes[d.themeId].teams;
  for (const t of c.filter((x) => x.kind === 'team' && !(x.gate && x.gate.status === 'excluded'))) {
    const pick = picks ? picks.find((p) => p.name === t.name) : {};
    if (!pick) continue;
    teams.push({ themeId: d.themeId, name: pick.label || t.name, oneLine: pick.why || t.oneLine, url: (t.foundBy && t.foundBy.url) || (t.urls || [])[0] || null, signal: t.foundBy || null });
  }
  if (picks) for (const p of picks) if (!c.some((x) => x.name === p.name)) console.warn(`curation: team "${p.name}" not found in discovery/${f}`);
}

// The bet (BETS.md): outcomes per theme and one bet per lead. Only bets listed in curation `betsReady` are shown,
// and only if check-bets.mjs passes for their files. Sources are resolved to links here.
const betResults = (() => {
  try { return JSON.parse(execFileSync(process.execPath, [join(SCRIPTS, 'check-bets.mjs'), '--json'], { stdio: ['ignore', 'pipe', 'ignore'] }).toString()); }
  catch (e) { try { return JSON.parse(e.stdout.toString()); } catch (_) { return []; } }
})();
const betBad = new Set(betResults.filter((r) => r.errors.length).map((r) => r.file));
// Bets are sized against the fund (curation.fundMath, sourced). Without it no bet is shown, rather than a guessed fund size.
if ((curation.betsReady || []).length && !curation.fundMath) console.warn('curation.fundMath is missing: bets left out until the fund size is sourced');
const betsReady = new Set(curation.fundMath ? curation.betsReady || [] : []);
const outcomes = {};
const outDir = join(DIR, 'outcomes');
for (const f of existsSync(outDir) ? readdirSync(outDir).filter((x) => x.endsWith('.json')) : []) {
  if (betBad.has(`outcomes/${f}`)) { console.warn(`outcomes/${f} has checker errors; left out`); continue; }
  const o = readJson(join(outDir, f));
  const src = Object.fromEntries((o.sources || []).map((x) => [x.id, x]));
  outcomes[o.themeId] = {
    question: o.question, summary: o.summary, ends: o.ends, reviewStatus: o.reviewStatus,
    comparables: o.comparables.map((k) => ({ id: k.id, name: k.name, job: k.job, relevance: k.relevance, why: k.why, outcome: k.outcome,
      sources: (k.sourceIds || []).map((i) => src[i]).filter(Boolean).map((x) => ({ title: x.title, url: x.url, publisher: x.publisher })) })),
    acquirers: (o.acquirers || []).map((a) => ({ name: a.name, note: a.note })),
  };
}
let betCount = 0;
for (const l of leads) {
  if (!betsReady.has(l.id)) continue;
  const f = join(DIR, 'bets', `${l.id}.json`);
  if (!existsSync(f) || betBad.has(`bets/${l.id}.json`) || !outcomes[readJson(f).themeId]) { console.warn(`bet ${l.id}: missing or has checker errors; left out`); continue; }
  const b = readJson(f);
  const lead = readJson(join(leadsDir, `${l.id}.json`));
  const src = Object.fromEntries([...(lead.sources || []), ...(b.sources || [])].map((x) => [x.id, x]));
  const links = (x) => [...new Set([...(x.sourceIds || []), ...(x.claimIds || []).flatMap((c) => ((lead.claims || []).find((y) => y.id === c) || {}).sourceIds || [])])]
    .map((i) => src[i]).filter(Boolean).map((s) => ({ title: s.title, url: humanUrl(s.url, s.title), independent: !!s.independent }));
  const ceiling = b.outcome.ceilingId ? outcomes[b.themeId].comparables.find((k) => k.id === b.outcome.ceilingId) : null;
  const stretch = b.outcome.stretchId ? outcomes[b.themeId].comparables.find((k) => k.id === b.outcome.stretchId) : null;
  l.bet = {
    themeId: b.themeId, oneLine: b.oneLine, reviewStatus: b.reviewStatus,
    outcome: { ceiling, ceilingWhy: b.outcome.ceilingWhy, stretch, stretchWhy: b.outcome.stretchWhy || null, path: b.outcome.path, likelyAcquirers: b.outcome.likelyAcquirers, caps: b.outcome.caps },
    proof: Object.fromEntries(['technical', 'commercial'].map((k) => [k, { rating: b.proof[k].rating, why: b.proof[k].why, links: links(b.proof[k]) }])),
    risks: b.risks.map((r) => ({ type: r.type, severity: r.severity, risk: r.risk, retiredBy: r.retiredBy, links: links(r) })),
    milestone: { proves: b.milestone.proves, signs: b.milestone.signs, links: links(b.milestone) },
  };
  betCount++;
}

// The brief (brief.json): three hand-picked leads with short copy. Every `src` id is resolved against that lead's
// record, and an unknown id stops the build. Upside comparables are shown only for leads whose bet is in `betsReady`.
let brief = null;
const briefRaw = readJson(join(DIR, 'brief.json'));
if (briefRaw) {
  const problems = [];
  const resolve = (lead, ids, where) => (ids || []).map((i) => {
    const s = (lead.sources || []).find((x) => x.id === i);
    if (!s) problems.push(`${lead.id}: ${where} cites unknown source ${i}`);
    return s ? { title: s.title, url: humanUrl(s.url, s.title), publisher: s.publisher || null, date: s.publishedAt || null, independent: !!s.independent } : null;
  }).filter(Boolean);
  const blk = (lead, x, where) => (x ? { text: x.text, links: resolve(lead, x.src, where) } : null);
  const picks = briefRaw.picks.map((p) => {
    const lead = readJson(join(leadsDir, `${p.id}.json`));
    if (!lead) { problems.push(`${p.id}: no lead record`); return null; }
    const l = leads.find((x) => x.id === p.id);
    if (!l) problems.push(`${p.id}: not on the radar`);
    const themeId = (lead.themes && lead.themes[0] && (lead.themes[0].id || lead.themes[0].themeId)) || null;
    const out = themeId && outcomes[themeId];
    const comparables = (p.comparables || []).map((id) => {
      const k = out && out.comparables.find((c) => c.id === id);
      if (out && !k) problems.push(`${p.id}: comparable ${id} not in outcomes/${themeId}.json`);
      return k ? { name: k.name, type: k.outcome.type, date: k.outcome.date, acquirer: k.outcome.acquirer || null, sources: k.sources } : null;
    }).filter(Boolean);
    const ev = (x, where) => ({ date: x.date, lane: x.lane, text: x.text, links: resolve(lead, x.src, where) });
    const LANES = ['research', 'ip', 'money', 'traction'];
    for (const [i, x] of (p.trajectory || []).entries()) if (!LANES.includes(x.lane)) problems.push(`${p.id}: trajectory ${i + 1} has unknown lane ${x.lane}`);
    // "How it works": a diagram drawn by the page (by lead id) plus short, sourced step captions
    const how = p.how ? {
      title: p.how.title,
      steps: (p.how.steps || []).map((s, i) => ({ label: s.label || null, text: s.text, links: resolve(lead, s.src, `how step ${i + 1}`) })),
      note: blk(lead, p.how.note, 'how note'),
    } : null;
    // "Team": who is building it, full-time or not, and what the team can and can't yet deliver
    const team = p.team ? {
      count: p.team.count, countText: p.team.countText, countLinks: resolve(lead, p.team.countSrc, 'team count'),
      people: (p.team.people || []).map((x, i) => ({ name: x.name, role: x.role, core: !!x.core, text: x.text, links: resolve(lead, x.src, `team person ${i + 1}`) })),
      bench: blk(lead, p.team.bench, 'team bench'), strength: blk(lead, p.team.strength, 'team strength'), gap: blk(lead, p.team.gap, 'team gap'),
    } : null;
    if (!team) problems.push(`${p.id}: no team block`);
    return {
      id: p.id, tag: p.tag, headline: p.headline, stage: p.stage || null, raisedShort: p.raisedShort || null, raisedNote: p.raisedNote || null, intro: p.intro || null,
      onePager: p.onePager || null, hook: p.hook || null, roundCheck: p.roundCheck || null, against: blk(lead, p.against, 'against'), foundVia: p.foundVia && p.foundVia.text ? { text: p.foundVia.text, short: p.foundVia.short || null, date: p.foundVia.date || null, url: humanUrl(p.foundVia.url || null) } : null,
      website: lead.website || null, how, team,
      raised: blk(lead, p.raised, 'raised'), edge: blk(lead, p.edge, 'edge'), goRight: blk(lead, p.goRight, 'goRight'), early: blk(lead, p.early, 'early'), why: blk(lead, p.why, 'why now'),
      angle: p.angle ? { text: p.angle.text, links: [...resolve(lead, p.angle.src, 'angle'), ...(p.angle.extra || []).map((x) => ({ title: x.title, url: x.url, publisher: x.publisher || null, date: x.date || null, independent: true }))] } : null,
      trajectory: (p.trajectory || []).map((x, i) => ev(x, `trajectory ${i + 1}`)),
      next: p.next ? ev(p.next, 'next') : null,
      comparables: out && out.reviewStatus === 'reviewed' ? comparables : [],
      comparablesPending: !!(p.comparables && p.comparables.length && !(out && out.reviewStatus === 'reviewed')),
    };
  }).filter(Boolean);
  for (const n of briefRaw.next || []) if (!leads.some((l) => l.id === n.id)) problems.push(`next: ${n.id} not on the radar`);
  if (problems.length) { console.error(`brief.json:\n  ${problems.join('\n  ')}`); process.exit(1); }
  brief = { snapshot: briefRaw.snapshot, title: briefRaw.title, author: briefRaw.author || null, newsletterCheck: briefRaw.newsletterCheck, dekNote: briefRaw.dekNote || null, angleLabel: briefRaw.angleLabel || null, market: briefRaw.market || null, picks, next: briefRaw.next || [], nextExclude: briefRaw.nextExclude || [] };
}

const out = {
  generatedAt: new Date().toISOString(),
  // the firm config minus what is only for the author's own use (the role and the local port never reach a page)
  firm: (({ role, project, author, ...f }) => ({ ...f, project: project ? { name: project.name, tagline: project.tagline } : undefined,
    author: author ? (({ email, mx, ...a }) => ({ ...a, mx: mx || (email ? Buffer.from(email).toString('base64').split('').reverse().join('') : undefined) }))(author) : undefined }))(firm),
  brief,
  fundMath: curation.fundMath || null,
  // the backtest of the firm's public portfolio list; null when firm.json has no list
  backtest: (() => { const p = join(ROOT, 'research', 'origin-stories', 'summary.json'); if (!firm.portfolioList || !existsSync(p)) return null; const s = JSON.parse(readFileSync(p, 'utf8')); const rows = s.rows.filter((r) => !r.errors.length); return { universe: s.rows.length + (s.missing || []).length, total: rows.length, trail: rows.filter((r) => r.grade === 'A' || r.grade === 'B').length, strong: rows.filter((r) => r.grade === 'A').length }; })(),
  outcomes,
  snapshot: SNAPSHOT,
  checkSize: curation.checkSize || null,
  build: curation.build || null,
  thesis: cfg.thesis,
  policy: cfg.policy,
  themes: cfg.themes.map((t) => ({ id: t.id, label: t.label, short: t.short || t.label, wants: t.wants, summary: t.summary, askQuote: t.askQuote || null, finding: (curation.themes && curation.themes[t.id] && curation.themes[t.id].finding) || null, tile: (curation.themes && curation.themes[t.id] && curation.themes[t.id].tile) || null })),
  supplemental: (cfg.supplemental || []).map((t) => ({ id: t.id, label: t.label, short: t.short || t.label, wants: t.wants, summary: t.summary, source: t.source, sourceTitle: t.sourceTitle })),
  phase: curation.phase || 'final',
  weights: summary.weights,
  leads,
  screenedTotal: screenedNames.size,
  inProgress,
  teams,
  discovery,
  excluded,
};
mkdirSync(join(ROOT, 'site'), { recursive: true });
// visible prose reads one way everywhere: dates as "1 Aug 2023", one style for units and currency
const MONS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const KEEP = new Set(['id', 'url', 'file', 'currency', 'date', 'publishedAt', 'accessedAt', 'generatedAt', 'snapshot', 'kind', 'stage', 'status', 'key', 'fit', 'lane', 'precision', 'themeId', 'type']);
function prose(v) {
  if (/^\d{4}-\d{2}-\d{2}$/.test(v)) return v;
  return v
    .replace(/\b(\d{4})-(\d{2})-(\d{2})\b/g, (m, y, mo, d) => (+mo >= 1 && +mo <= 12 ? `${+d} ${MONS[+mo - 1]} ${y}` : m))
    .replace(/(\d)\s?(k?)(?:Vdc|VDC)\b/g, '$1 $2V DC').replace(/\bV DC DC transformer/g, 'V DC transformer')
    .replace(/(?<![-\w.,/])(\d[\d,.]*)-(\d[\d,.]*)(?![\w-])/g, (m, a, b) => (/^\d{4}$/.test(a) && /^\d{2}$/.test(b) ? m : `${a}–${b}`))
    .replace(/\b(nano|micro|milli|centi)?metre(s?)\b/g, (m, a, b) => `${a || ''}meter${b}`).replace(/\baluminium\b/g, 'aluminum').replace(/\bfavour(s|ed|ing|able)?\b/g, 'favor$1').replace(/\bcatalogue(s?)\b/g, 'catalog$1').replace(/(\S)\u2019(?=\w)/g, "$1'").replace(/(\d)x\b/g, '$1×').replace(/\b(normal|optim|organ|initial|util|character|standard|summar|recogn|real)is(e|ed|es|ing|ation|ations)\b/g, '$1iz$2').replace(/\bmodelling\b/g, 'modeling').replace(/\bbehaviour(s?)\b/g, 'behavior$1').replace(/\bcolour(s?)\b/g, 'color$1').replace(/\bprogramme(s?)\b/g, 'program$1').replace(/\bcentre(s?)\b/g, 'center$1').replace(/\blicence\b/g, 'license')
    .replace(/W\/m-K\b/g, 'W/m·K')
    .replace(/\bstart-ups\b/g, 'startups').replace(/\bstart-up\b/g, 'startup')
    .replace(/\bUSD\s?(\d)/g, '$$$1');
}
writeFileSync(join(ROOT, 'site', 'data.js'), `window.RADAR = ${JSON.stringify(out, (k, v) => (typeof v !== 'string' ? v : /^https?:\/\//.test(v) ? webUrl(v) : KEEP.has(k) ? v : prose(v)))};\n`);
console.log(`wrote site/data.js: ${leads.length} leads (${inProgress} in progress), ${betCount} bets, ${teams.length} teams, ${Object.keys(discovery).length} discovery files${excluded.length ? `, left out with errors: ${excluded.join(', ')}` : ''}`);
