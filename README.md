# round zero

**Founders before the round.**

Round Zero tracks deep-tech, compute and AI-infrastructure founders and lab teams through the grants, patents, papers and filings that surface before a first priced round.

## How it works

1. **Screen early signals.** Each theme is searched across federal grants, patents, papers, startup programs and company sites.
2. **Profile and check.** Each candidate gets a sourced profile, scored on six criteria. Every rating is then re-scored blind by a separate AI pass and reconciled.
3. **Keep the trail.** Every claim links to its source, and figures a company reports about itself are marked.
4. **Fit to a firm.** The same research can be cut to a fund's published thesis and check size.

## What's here

| Folder | Contents |
|---|---|
| `research/` | The protocol, the profile and verification briefs, and every profile and blind check (`leads/`, `verification/`, `screen/`) |
| `firms/` | Per-thesis settings: themes, curation and brief picks |
| `scripts/` | The checker and the static-site build |
| `site/` | The built static site, served by GitHub Pages |

## Build it

Requires Node 16 or later. Headless Chrome is used for the one-page PDFs.

```bash
node scripts/radar.mjs build
node scripts/serve.mjs 8131
```

Independent research from public sources, plus founder confirmations where marked. Not investment advice.
