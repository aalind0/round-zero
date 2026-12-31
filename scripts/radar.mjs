// One repo, many firms. Shared company research lives in research/leads; each firm keeps only its own config in
// firms/<firm>/ (firm.json, themes.json, curation.json, fit.json, brief.json). This script stages one firm at a time
// (shared leads merged with that firm's fit) in .build/<firm>/, runs the proven checker and builder there, and writes
// the firm's pages to site/<firm>/ (radar) and site/<firm>/brief/ (brief) from the shared templates in site/_template.
//
//   node scripts/radar.mjs check <firm> [leadId ...]   validate that firm's leads (plus any ids named)
//   node scripts/radar.mjs build [firm ...]            check, build data and pages (all firms by default)
//
// fit.json overrides, per lead id, only what is firm-specific: { themes, gate, thesis, whyNow, pitch }.
// Firm pages are never linked from the home page and carry noindex, so firms do not see each other.

import { readFileSync, writeFileSync, existsSync, mkdirSync, readdirSync, rmSync, cpSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { execFileSync } from 'child_process';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SCRIPTS = join(ROOT, 'scripts');
const readJson = (p) => JSON.parse(readFileSync(p, 'utf8'));
const [cmd, ...args] = process.argv.slice(2);
const allFirms = readdirSync(join(ROOT, 'firms')).filter((f) => existsSync(join(ROOT, 'firms', f, 'firm.json')));
const GOAT = '<script data-goatcounter="https://lavlanche.goatcounter.com/count" async src="//gc.zgo.at/count.js"></script>';

function stage(firm, extraIds = []) {
  const F = join(ROOT, 'firms', firm);
  const B = join(ROOT, '.build', firm);
  rmSync(B, { recursive: true, force: true });
  const R = join(B, 'research', 'radar');
  mkdirSync(join(R, 'leads'), { recursive: true });
  mkdirSync(join(B, 'site'), { recursive: true });
  writeFileSync(join(B, 'research', 'firm.json'), readFileSync(join(F, 'firm.json')));
  for (const f of ['themes.json', 'curation.json', 'brief.json']) if (existsSync(join(F, f))) writeFileSync(join(R, f), readFileSync(join(F, f)));
  for (const d of ['discovery', 'outcomes', 'bets']) if (existsSync(join(F, d))) cpSync(join(F, d), join(R, d), { recursive: true });
  const cur = existsSync(join(F, 'curation.json')) ? readJson(join(F, 'curation.json')) : {};
  const fit = existsSync(join(F, 'fit.json')) ? readJson(join(F, 'fit.json')) : {};
  const ids = new Set([...(cur.ready || []), ...extraIds]);
  const missing = [];
  for (const id of ids) {
    const p = join(ROOT, 'research', 'leads', `${id}.json`);
    if (!existsSync(p)) { missing.push(id); continue; }
    const r = readJson(p);
    const o = fit[id] || {};
    if (o.themes) r.themes = o.themes;
    if (o.gate) r.gate = { ...(r.gate || {}), ...o.gate };
    r.assessment = r.assessment || {};
    if (o.thesis) r.assessment.ratings = { ...(r.assessment.ratings || {}), thesis: o.thesis };
    for (const k of ['whyNow', 'pitch', 'countercase']) if (o[k]) r.assessment[k] = o[k];
    writeFileSync(join(R, 'leads', `${id}.json`), JSON.stringify(scrubRecord(r, otherFirms(firm)), null, 2));
  }
  if (missing.length) console.warn(`${firm}: no lead record yet for ${missing.join(', ')}`);
  deriveDiscovery(firm, R);
  return B;
}

// Firm discovery files come from the shared screen, re-cut by firms/<firm>/screen.json: each candidate counts for
// the first firm theme whose rule it matches. The shared screen's gate was set for another firm, so it is dropped;
// only the geography rule is re-applied (a known HQ outside the firm's region counts as ruled out).
const STATES = 'AL AK AZ AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY'.split(' ');
const STATE_NAMES = /Alabama|Alaska|Arizona|Arkansas|California|Colorado|Connecticut|Delaware|Florida|Georgia|Hawaii|Idaho|Illinois|Indiana|Iowa|Kansas|Kentucky|Louisiana|Maine|Maryland|Massachusetts|Michigan|Minnesota|Mississippi|Missouri|Montana|Nebraska|Nevada|New Hampshire|New Jersey|New Mexico|New York|North Carolina|North Dakota|Ohio|Oklahoma|Oregon|Pennsylvania|Rhode Island|South Carolina|South Dakota|Tennessee|Texas|Utah|Vermont|Virginia|Washington|West Virginia|Wisconsin|Wyoming/;
function isUS(hq) {
  if (/\b(US|USA|U\.S\.|United States)\b/.test(hq) || STATE_NAMES.test(hq)) return true;
  return hq.split(/[,;()\s]+/).some((w) => STATES.includes(w));
}
function deriveDiscovery(firm, R) {
  const p = join(ROOT, 'firms', firm, 'screen.json');
  if (!existsSync(p) || existsSync(join(ROOT, 'firms', firm, 'discovery'))) return;
  const cfg = readJson(p);
  const region = ((readJson(join(ROOT, 'firms', firm, 'themes.json')).policy || {}).region || '').toUpperCase();
  const src = join(ROOT, cfg.from);
  const out = {};
  for (const f of readdirSync(src).filter((x) => x.endsWith('.json'))) {
    const d = readJson(join(src, f));
    for (const c of d.candidates || []) {
      const text = [c.name, c.oneLine, c.themeFit && c.themeFit.mechanism].join(' ');
      const rule = cfg.rules.find((r) => (!r.from || r.from.includes(d.themeId)) && (!r.match || new RegExp(r.match, 'i').test(text)));
      if (!rule) continue;
      const hq = (c.hq && c.hq.value) || '';
      const abroad = region === 'US' && hq && !isUS(hq);
      const { gate, ...rest } = c;
      const x = scrubRecord({ ...rest, themeFit: { ...(c.themeFit || {}), themeId: rule.theme, screenTheme: d.themeId } }, otherFirms(firm));
      if (abroad) x.gate = { status: 'excluded', reason: `Headquartered outside the US (${hq}).` };
      (out[rule.theme] = out[rule.theme] || { themeId: rule.theme, derivedFrom: cfg.from, candidates: [] }).candidates.push(x);
    }
  }
  mkdirSync(join(R, 'discovery'), { recursive: true });
  for (const [t, d] of Object.entries(out)) writeFileSync(join(R, 'discovery', `${t}.json`), JSON.stringify(d, null, 1));
}

// Each firm sees only itself. Shared records carry portfolio checks and thesis notes written for other firms
// ("not on True Ventures' companies page", Primary sources), so a firm's copy drops every source, claim, timeline
// entry and sentence that names another firm, and every reference to what was dropped.
const FIRM_TERMS = {
  primary: [/Primary Venture/, /primary\.vc/i, /Primary['’]s/, /Compute 100/i, /\bPrimary (says|names|lists|wants|asks|call|thesis|portfolio|involvement|link)\b/, /\b(in|to|from|with|by|no|not) Primary\b/],
  true: [/True Ventures/i, /trueventures/i],
  triatomic: [/Triatomic/i],
  spc: [/South Park Commons/i, /southparkcommons/i, /\bSPC\b/],
  hof: [/HOF Capital/i, /hofcapital/i, /\bHOF\b/],
  'samsung-next': [/Samsung Next/i, /samsungnext/i],
  mighty: [/Mighty Capital/i, /mighty\.capital/i, /\bMighty\b/],
};
function otherFirms(firm) {
  const res = Object.entries(FIRM_TERMS).filter(([k]) => k !== firm).flatMap(([, v]) => v);
  return (s) => typeof s === 'string' && res.some((re) => re.test(s));
}
function scrubText(s, bad) {
  if (!bad(s)) return s;
  let t = s.replace(/\s*\([^()]*\)/g, (m) => (bad(m) ? '' : m));
  if (!bad(t)) return t;
  return t.split(/(?<=[.;])\s+/).filter((x) => !bad(x)).join(' ').trim();
}
const ID = /^(src|c|t)\d+[a-z]?$/;
function scrubRecord(r, bad) {
  const gone = new Set();
  const srcText = (x) => [x.title, x.publisher, x.url, x.note].join(' ');
  if (Array.isArray(r.sources)) r.sources = r.sources.filter((x) => (bad(srcText(x)) ? (gone.add(x.id), false) : true));
  const live = (ids) => (ids || []).filter((i) => !gone.has(i));
  if (Array.isArray(r.claims)) r.claims = r.claims.filter((c) => {
    const had = (c.sourceIds || []).length;
    if (bad(c.statement) || (had && !live(c.sourceIds).length)) { gone.add(c.id); return false; }
    return true;
  });
  if (Array.isArray(r.timeline)) r.timeline = r.timeline.filter((t) => {
    const had = (t.sourceIds || []).length;
    return !(bad([t.title, t.what].join(' ')) || (had && !live(t.sourceIds).length));
  });
  const walk = (o) => {
    if (Array.isArray(o)) {
      const out = [];
      for (const v of o) {
        if (typeof v === 'string' && ID.test(v)) { if (!gone.has(v)) out.push(v); continue; }
        const w = walk(v);
        if (w !== '' && w !== undefined) out.push(w);
      }
      return out;
    }
    if (o && typeof o === 'object') { for (const k of Object.keys(o)) { if (k !== 'id') o[k] = walk(o[k]); } return o; }
    return typeof o === 'string' ? scrubText(o, bad) : o;
  };
  return walk(r);
}

const env = (B) => ({ ...process.env, RADAR_ROOT: B, RADAR_LOGOS: join(ROOT, 'site', 'logos', 'logos.json') });

// link previews (Slack, LinkedIn, mail): crawlers don't run the page's script, so the title and description go in the html
const escAttr = (s) => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
function metaFor(tpl, firm) {
  const cfg = readJson(join(ROOT, 'firms', firm, 'firm.json'));
  const who = (cfg.author && cfg.author.name) || cfg.project.name;
  if (tpl === 'brief.html' && existsSync(join(ROOT, 'firms', firm, 'brief.json'))) {
    const b = readJson(join(ROOT, 'firms', firm, 'brief.json'));
    const names = b.picks.map((p) => { const f = join(ROOT, 'research', 'leads', `${p.id}.json`); return existsSync(f) ? readJson(f).name : p.id; });
    return { title: `${b.title.replace(/\.$/, '')} · ${who}`, description: `${names.join(', ')}. Found by screening papers, patents and federal grants against ${cfg.call.noun || `${cfg.firm.possessive} ${cfg.call.short}`}. Independent research by ${who}.` };
  }
  if (tpl === 'onepager.html' && existsSync(join(ROOT, 'firms', firm, 'brief.json'))) {
    const b = readJson(join(ROOT, 'firms', firm, 'brief.json'));
    return { title: `${b.title.replace(/\.$/, '')} · one-pager · ${who}`, description: `The three picks for ${cfg.firm.name} on one page: what each does, money in, why now, team, the case against and the next proof point. Independent research by ${who}.` };
  }
  if (tpl === 'memo.html') return { title: `Company memo · ${who}`, description: `A one-page memo on a company screened against ${cfg.call.noun || `${cfg.firm.possessive} ${cfg.call.short}`}: the case, the case against, team, questions to ask first and every source. Independent research by ${who}.` };
  return { title: `${cfg.project.tagline} · ${cfg.project.name}`, description: `Every company screened against ${cfg.call.noun || `${cfg.firm.possessive} ${cfg.call.short}`}, ranked for diligence, with whether ${cfg.firm.short} can still ${cfg.leadVerb || 'lead'} the round. Independent research by ${who}.` };
}

function page(tpl, firm, out) {
  let s = readFileSync(join(ROOT, 'site', '_template', tpl), 'utf8');
  const m = metaFor(tpl, firm);
  const tags = `<meta name="description" content="${escAttr(m.description)}">\n<meta property="og:type" content="website">\n<meta property="og:title" content="${escAttr(m.title)}">\n<meta property="og:description" content="${escAttr(m.description)}">\n<meta name="twitter:card" content="summary">\n<link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Crect width='32' height='32' rx='8' fill='%2308090a'/%3E%3Cg transform='translate(16 16) scale(.78) translate(-17.2 -16.6)'%3E%3Cdefs%3E%3CclipPath id='c'%3E%3Crect width='32' height='27'/%3E%3C/clipPath%3E%3C/defs%3E%3Cg clip-path='url(%23c)' fill='none' stroke='%23f2f2ed' stroke-width='3.6'%3E%3Cpath d='M6.6 30V6.4h6.2a5 5 0 0 1 0 10H6.6'/%3E%3Cpath d='M12.2 16.4l6.4 11.6'/%3E%3C/g%3E%3Cellipse cx='25.4' cy='23.6' rx='3.1' ry='4.1' fill='none' stroke='%23d4e35b' stroke-width='2.5'/%3E%3C/g%3E%3C/svg%3E">`;
  s = s.replace(/<title>[^<]*<\/title>/, `<title>${escAttr(m.title)}</title>`);
  s = s.includes('<!--META-->') ? s.replace('<!--META-->', tags) : s.replace('</title>', `</title>\n${tags}`);
  // shared logos live once at site/logos, one level above every firm folder
  s = s.split('${base}logos/').join('${base}../logos/');
  if (!s.includes('name="robots"')) s = s.replace('<head>', '<head>\n<meta name="robots" content="noindex, nofollow">');
  if (!s.includes('gc.zgo.at')) s = s.replace('</body>', `${GOAT}\n</body>`);
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, s);
}

// The home page proves its rigor claims with one real profile, taken from the record at build time (never typed by
// hand). Firm-neutral: thesis fit is left out (it is scored per firm) and every firm's name is scrubbed.
// the author's address for the home page, encoded the same way build-radar encodes it for firm pages
function homeMx() {
  for (const f of readdirSync(join(ROOT, 'firms'))) {
    const p = join(ROOT, 'firms', f, 'firm.json');
    if (!existsSync(p)) continue;
    const au = JSON.parse(readFileSync(p, 'utf8')).author || {};
    if (au.mx) return au.mx;
    if (au.email) return Buffer.from(au.email).toString('base64').split('').reverse().join('');
  }
  return '';
}

// a founder-confirmed raising flag lives in each firm's curation; any firm's note will do (they are the same fact)
function raisingNote(id) {
  for (const firm of allFirms) {
    const p = join(ROOT, 'firms', firm, 'curation.json');
    const r = existsSync(p) && (readJson(p).raising || {})[id];
    if (r && r.note) return r.note;
  }
  return '';
}

// Latest signals for the home page: every company shown on any firm's radar, once, with every firm's name scrubbed.
// Uses the built data.js (readable source links, context and quiet flags already applied) and the radar's own
// rule for what counts as a dated event, so the home page never shows a signal the radars would not.
function homeSignals() {
  const shown = new Map(), teams = new Set();
  let snap = '';
  for (const firm of allFirms) {
    const p = join(ROOT, 'site', firm, 'data.js');
    if (!existsSync(p)) continue;
    const w = {};
    new Function('window', readFileSync(p, 'utf8'))(w);
    const D = w.RADAR;
    const s = D.snapshot || D.generatedAt.slice(0, 10);
    if (s > snap) snap = s;
    for (const l of D.leads || []) if (!shown.has(l.id)) shown.set(l.id, scrubRecord(JSON.parse(JSON.stringify(l)), otherFirms('')));
    for (const t of D.teams || []) teams.add(t.name);
  }
  const OBS = /archiv|wayback|current site|^site |\bsite (now|lists|rebuilt|sells|shows)|redirect|still says|expired|as seen|when checked|\bold on\b|terms of use|seen on|undated| founded$/i;
  const isEvent = (t) => t.date && t.date.length >= 7 && !t.context && !t.quiet && !/retriev/i.test(`${t.title} ${t.what || ''}`) && !(['company_web', 'hire'].includes(t.type) && OBS.test(`${t.title} ${t.what || ''}`));
  const TYPE = { paper: 'Paper', thesis: 'Thesis', patent: 'Patent', grant: 'Grant', program: 'Program', open_source: 'Open source', talk: 'Talk', tlo: 'Tech transfer', press: 'Press', company_web: 'Company post', filing: 'Filing', hire: 'Hire', product: 'Product', customer: 'Customer' };
  const KIND = { filing: 'money', grant: 'money', paper: 'tech', patent: 'tech', open_source: 'tech', tlo: 'tech', thesis: 'tech' };
  const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const t0 = Date.parse(`${snap}T12:00:00Z`);
  const when = (d) => { const [y, m, dd] = d.split('-'); return dd ? `${+dd} ${MON[+m - 1]}` : `${MON[+m - 1]} ${y}`; };
  const all = [];
  for (const l of shown.values()) {
    // founder confirmations (e.g. a raise) stay on the private firm pages, never on the public home page
    for (const t of l.timeline || []) {
      if (!isEvent(t)) continue;
      const age = (t0 - Date.parse(`${t.date.length === 7 ? `${t.date}-15` : t.date}T12:00:00Z`)) / 864e5;
      all.push({ l, date: t.date, age, kind: KIND[t.type] || '', type: TYPE[t.type] || t.type, title: String(t.title).replace(/\s*\([^()]*(arXiv|\.\.\.|…|et al)[^()]*\)\s*$/i, ''), url: t.url || '' });
    }
  }
  const recent = all.filter((x) => x.age >= 0 && x.age < 30).sort((a, b) => a.age - b.age || (a.type === 'Founder' ? -1 : 1));
  const HOMEOK = new Set(['Founder', 'Filing', 'Grant', 'Patent', 'Paper', 'Customer', 'Press', 'Program', 'Tech transfer', 'Product']);
  const ROUTINE = /launched on .*(public )?api|now (available|live) on|adds? (support|model)|new model on/i;
  const cos = new Set(recent.map((x) => x.l.id));
  const seen = new Set(), rows = [];
  for (const x of recent) { if (seen.has(x.l.id) || !HOMEOK.has(x.type) || ROUTINE.test(x.title)) continue; seen.add(x.l.id); rows.push(x); if (rows.length === 6) break; }
  const logos = readJson(join(ROOT, 'site', 'logos', 'logos.json')).logos || {};
  const e = (x) => escAttr(x).replace(/Ga2O3/g, 'Ga₂O₃');
  const ini = (n) => String(n).split(/[\s-]+/).filter((w) => /^[A-Za-z0-9]/.test(w)).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
  const tile = (l) => { const g = logos[l.id]; return g ? `<span class="lg ${e(g.fit)}"><img src="logos/${e(g.file)}" alt=""></span>` : `<span class="lg ini">${e(ini(l.name))}</span>`; };
  // a plain-English first line for outsiders, the source's own title underneath
  const PL = (readJson(join(ROOT, 'research', 'home-plain.json')).lines) || {};
  const plainOf = (x) => { const k = PL[`${x.l.id}|${x.date}`]; if (k) return k; const m = /^Form D filed: \$([\d,]+) sold to (\d+) investors?/i.exec(x.title); if (m) { const v = +m[1].replace(/,/g, ''); return `Raised ${v >= 1e6 ? `$${(v / 1e6).toFixed(1).replace(/\.0$/, '')}M` : `$${Math.round(v / 1e3)}K`} from ${m[2]} investors (SEC filing)`; } return ''; };
  const html = rows.map((x) => { const pl = plainOf(x), main = pl || x.title, sub = pl ? `<small>${e(x.title)}</small>` : ''; return `<li class="sg"><time datetime="${e(x.date)}">${e(when(x.date))}</time><span class="co">${tile(x.l)}<b>${e(x.l.name)}</b></span><span class="sty ${x.kind}">${e(x.type)}</span><span class="tx">${x.url ? `<a href="${e(x.url)}" target="_blank" rel="noopener"><span class="pl">${e(main).replace(/ (\S+)$/, '&nbsp;$1')}&nbsp;<span class="ar">↗</span></span>${sub}</a>` : `<span class="pl">${e(main)}</span>${sub}`}</span></li>`; }).join('\n        ');
  const d = new Date(t0);
  return { html, shownRows: rows.length, n: recent.length, cos: cos.size, tracked: shown.size, teams: teams.size, checked: `${d.getUTCDate()} ${MON[d.getUTCMonth()]} ${d.getUTCFullYear()}` };
}

// A real PDF of a one-pager, printed by the local Chrome in headless mode. It runs on a throwaway profile, with every
// network lookup blocked (the page only needs its own files), so nothing is fetched and nothing is counted.
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
function makePdf(dir, file) {
  const out = join(dir, file);
  for (const f of readdirSync(dir)) if (f.endsWith('.pdf') && f !== file) rmSync(join(dir, f));
  if (!existsSync(CHROME)) { console.log(`  no Chrome found: ${file} not made (the page's Print button still works)`); return; }
  const prof = join(ROOT, '.build', 'chrome-pdf');
  mkdirSync(prof, { recursive: true });
  try {
    execFileSync(CHROME, ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', `--user-data-dir=${prof}`,
      '--host-resolver-rules=MAP * ~NOTFOUND', '--no-pdf-header-footer', '--virtual-time-budget=6000', '--run-all-compositor-stages-before-draw',
      `--print-to-pdf=${out}`, `file://${join(dir, 'index.html')}`], { stdio: 'pipe', timeout: 90000 });
  } catch (e) { console.log(`  PDF failed for ${file}: ${String(e.stderr || e.message).split('\n')[0]}`); return; }
  const pages = (readFileSync(out).toString('latin1').match(/\/Type\s*\/Page(?!s)/g) || []).length;
  console.log(`  ${file}: ${pages} page${pages === 1 ? '' : 's'}${pages === 1 ? '' : '  <-- should be 1'}`);
}

function exampleCard(id) {
  const f = join(ROOT, 'research', 'leads', `${id}.json`);
  if (!existsSync(f)) return '';
  const r = scrubRecord(JSON.parse(readFileSync(f, 'utf8')), otherFirms(''));
  const e = (x) => escAttr(x).replace(/Ga2O3/g, 'Ga₂O₃');
  const logos = readJson(join(ROOT, 'site', 'logos', 'logos.json')).logos || {};
  const logo = logos[id] ? `<img src="logos/${e(logos[id].file)}" alt="">` : '';
  const DIMS = [['moat', 'Technical moat'], ['founder', 'Founder fit'], ['commercial', 'Commercial proof'], ['timing', 'Timing'], ['novelty', 'Under the radar']];
  const dots = (v) => `<span class="dots" role="img" aria-label="${v == null ? 'unknown' : `${v} of 4`}">${[1, 2, 3, 4].map((k) => `<i class="${v != null && k <= v ? 'f' : ''}"></i>`).join('')}</span>`;
  const rts = DIMS.map(([k, lab]) => `<div class="rt"><span>${lab}</span>${dots((r.assessment.ratings[k] || {}).rating)}</div>`).join('');
  // where the engine first caught it: the firm briefs' wording if one features it, else the discovery record
  let fv = null, bpick = null;
  for (const firm of allFirms) {
    const bp = join(ROOT, 'firms', firm, 'brief.json');
    const p = existsSync(bp) && (readJson(bp).picks || []).find((x) => x.id === id);
    if (p && p.foundVia && p.foundVia.text) { fv = p.foundVia; bpick = p; break; }
  }
  const month = (d) => { const m = /^(\d{4})-(\d{2})/.exec(d || ''); return m ? new Date(Date.UTC(+m[1], +m[2] - 1, 1)).toLocaleDateString('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' }) : (d || ''); };
  const found = fv ? `${fv.url ? `<a href="${e(fv.url)}" target="_blank" rel="noopener">${e(fv.text)}</a>` : e(fv.text)}, ${month(fv.date)}` : e(r.discovery.source);
  const src = r.sources || [], indep = src.filter((s) => s.independent);
  const NAME = [[/National Science Foundation/, 'NSF'], [/USAspending/, 'USAspending'], [/Securities and Exchange/, 'SEC filing'], [/Patents \(USPTO\)/, 'USPTO patent'], [/Patents \(WIPO\)/, 'WIPO patent'], [/AIP article/, 'AIP paper'], [/Chronicle/, 'Cornell Chronicle'], [/Semiconductor Today/, 'Semiconductor Today']];
  const chips = [];
  // a search that found nothing (EDGAR full-text, Wayback index, API queries) is not evidence of that kind
  const tool = (u) => /efts\.sec\.gov|web\.archive\.org\/cdx|api\.github\.com\/search|export\.arxiv\.org\/api|\/author\/search|api\.crossref\.org\/works\?|awards\.json|\/api\/v2\/search/.test(u || '');
  for (const [re, label] of NAME) if (indep.some((s) => !tool(s.url) && re.test(s.publisher || '')) && !chips.includes(label)) chips.push(label);
  const claims = r.claims || [], own = claims.filter((c) => c.status === 'company_reported').length;
  const first = (t) => (String(t || '').match(/^.*?[.!?](?=\s|$)/) || [''])[0];
  const plain = (x) => String(x || '').replace(/\s+/g, ' ').trim();
  const against = bpick && bpick.against ? first(plain(bpick.against.text)) : first(r.assessment.countercase);
  const forIt = bpick && bpick.why ? (plain(bpick.why.text).match(/[^.!?]+[.!?]/g) || []).map((x) => x.trim()).filter((x) => !/\bseed\b|\brais|\bround\b/i.test(x)).join(' ') : first(r.assessment.pitch).replace(/\bAFRL\b/, 'the Air Force Research Lab');
  const oneLine = bpick && bpick.headline ? bpick.headline : r.oneLine;
  const where = [r.hq && r.hq.city && `${r.hq.city}, ${r.hq.region}`, r.founded && r.founded.date && `founded ${String(r.founded.date).slice(0, 4)}`].filter(Boolean).join(' · ');
  return `<aside class="ex" aria-label="Example profile">
      <div class="ex-top"><span class="ex-lbl">Example profile</span>${r.reviewStatus === 'reviewed' ? '<span class="ex-ok" title="A second AI pass re-scored every rating without seeing the first scores.">✓ Ratings re-scored blind by a separate AI pass</span>' : ''}</div>
      <div class="ex-co">${logo}<div><h2>${e(r.name)}</h2><small>${e(where)}</small></div></div>
      <p class="ex-one">${e(oneLine)}</p>
      <div class="ex-row"><h3>Found via</h3>${found}</div>
      <div class="ex-row"><h3>Ratings, out of 4</h3><div class="rts">${rts}</div><p class="ex-cr">More filled dots is better. Early companies usually score low on commercial proof; that is why they are worth finding early. A low "under the radar" mark means investors can already find it. A sixth rating, thesis fit, is scored for each investor I share it with.</p></div>
      <div class="ex-row"><h3>Evidence</h3>${src.length} sources, ${indep.length} of them not from the company itself${chips.length ? `<p class="ex-cr">Including ${chips.slice(0, 6).map((c) => e(c)).join(' · ')}</p>` : ''}<p class="ex-cr">They back ${claims.length} claims; the ${own} that are the company's own figures are marked.</p></div>
      ${forIt ? `<div class="ex-row"><h3>The case</h3><p class="ex-ag">${e(forIt)}</p></div>` : ''}
      ${against ? `<div class="ex-row"><h3>The case against</h3><p class="ex-ag against">${e(against)}</p></div>` : ''}
    </aside>`;
}

if (cmd === 'check') {
  const [firm, ...ids] = args;
  if (!allFirms.includes(firm)) { console.error(`usage: radar.mjs check <firm> [leadId ...]; firms: ${allFirms.join(', ')}`); process.exit(2); }
  const B = stage(firm, ids);
  try { process.stdout.write(execFileSync(process.execPath, [join(SCRIPTS, 'check-radar.mjs')], { env: env(B) })); }
  catch (e) { process.stdout.write(e.stdout || ''); process.stderr.write(e.stderr || ''); process.exit(1); }
} else if (cmd === 'build') {
  const firms = args.length ? args : allFirms;
  for (const firm of firms) {
    const B = stage(firm);
    try { execFileSync(process.execPath, [join(SCRIPTS, 'check-radar.mjs'), '--json'], { env: env(B), stdio: 'pipe' }); } catch (e) { /* summary still written */ }
    const msg = execFileSync(process.execPath, [join(SCRIPTS, 'build-radar.mjs')], { env: env(B) }).toString().trim();
    mkdirSync(join(ROOT, 'site', firm), { recursive: true });
    writeFileSync(join(ROOT, 'site', firm, 'data.js'), readFileSync(join(B, 'site', 'data.js')));
    page('radar.html', firm, join(ROOT, 'site', firm, 'index.html'));
    page('brief.html', firm, join(ROOT, 'site', firm, 'brief', 'index.html'));
    page('memo.html', firm, join(ROOT, 'site', firm, 'memo', 'index.html'));
    if (existsSync(join(ROOT, 'firms', firm, 'brief.json'))) {
      // the brief's three picks on one letter page, plus a real PDF of it for email attachments
      const cfg = readJson(join(ROOT, 'firms', firm, 'firm.json')), b = readJson(join(ROOT, 'firms', firm, 'brief.json'));
      const who = (cfg.author && cfg.author.name) || 'Round Zero';
      const file = `${cfg.firm.name}-brief-${who}`.replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '') + '.pdf';
      const pdf = { file, name: `${b.title.replace(/\.$/, '')} - ${who}.pdf` };
      const pub = existsSync(join(ROOT, 'publish.json')) ? readJson(join(ROOT, 'publish.json')).siteUrl || '' : '';
      writeFileSync(join(ROOT, 'site', firm, 'data.js'), readFileSync(join(ROOT, 'site', firm, 'data.js'), 'utf8') + `\nwindow.RADAR.onePagerPdf = ${JSON.stringify(pdf)};${pub ? `\nwindow.RADAR.siteUrl = ${JSON.stringify(pub)};` : ''}\n`);
      page('onepager.html', firm, join(ROOT, 'site', firm, 'one-pager', 'index.html'));
      makePdf(join(ROOT, 'site', firm, 'one-pager'), file);
    }
    console.log(`${firm}: ${msg.replace('wrote site/data.js: ', '')}`);
  }
  // the neutral home page: the engine and its author, never a list of firms
  const screenDir = join(ROOT, 'research', 'screen');
  const names = new Set();
  for (const d of readdirSync(screenDir)) for (const f of readdirSync(join(screenDir, d)).filter((x) => x.endsWith('.json'))) for (const c of readJson(join(screenDir, d, f)).candidates || []) names.add(String(c.name || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim());
  const profiled = readdirSync(join(ROOT, 'research', 'leads')).filter((f) => f.endsWith('.json')).map((f) => readJson(join(ROOT, 'research', 'leads', f))).filter((r) => r.kind !== 'team').length;
  const asOf = new Date().toLocaleDateString('en-US', { month: 'short', year: 'numeric' });
  const sig = homeSignals();
  let home = readFileSync(join(ROOT, 'site', '_template', 'home.html'), 'utf8').replace('{{SCREENED}}', names.size).replace('{{PROFILED}}', profiled)
    .replace('{{DATE}}', asOf).replace('{{MX}}', homeMx()).replace('{{EXAMPLE}}', exampleCard('gallox-semiconductors'))
    .replace('{{TEAMS}}', sig.teams).replace('{{SIGROWS}}', sig.html).replace('{{SIGN}}', sig.n).replace('{{SIGROWN}}', ['', 'one', 'two', 'three', 'four', 'five', 'six'][sig.shownRows] || sig.shownRows).replace('{{SIGCOS}}', sig.cos)
    .replace('{{TRACKED}}', sig.tracked).split('{{CHECKED}}').join(sig.checked);
  if (!home.includes('gc.zgo.at')) home = home.replace('</body>', `${GOAT}\n</body>`);
  writeFileSync(join(ROOT, 'site', 'index.html'), home);
  console.log(`home: ${names.size} screened, ${profiled} profiled`);
} else {
  console.error('usage: node scripts/radar.mjs check <firm> [leadId ...] | build [firm ...]');
  process.exit(2);
}
