# Compute Radar: lead record format

One file per lead: `research/radar/leads/<id>.json`. Rules live in `PROTOCOL.md`. `scripts/check-radar.mjs`
validates every record and computes the score, range and coverage, so leave arithmetic out of the records.

Dates are strings `YYYY-MM-DD`, `YYYY-MM` or `YYYY`, with a `precision` of `day`, `month` or `year`.

```jsonc
{
  "id": "lightfinder",
  "name": "Lightfinder",
  "kind": "company",                        // company | team
  "aliases": [],                            // legal names, former names
  "website": "https://...",
  "oneLine": "What it builds, in 20 words or fewer, in plain words.",
  "hq": { "city": "Cambridge", "region": "MA", "country": "US", "sourceIds": ["src1"] },
  "founded": { "date": "2023", "precision": "year", "sourceIds": ["src1"] },

  "founders": [
    { "name": "…", "role": "CEO, co-founder", "background": "Professional facts only.", "sourceIds": ["src2"] }
  ],

  "themes": [
    { "themeId": "p2-1", "fit": "direct", "mechanism": "Which mechanism in the theme, in one line.", "rationale": "Why." }
  ],

  "stage": { "value": "seed", "asOf": "2026-12-24", "sourceIds": ["src3"], "note": "" },
  // pre-seed | seed | safe | grant-only | undisclosed | pre-company
  "funding": [
    { "kind": "equity", "stage": "seed", "amount": 1000000, "currency": "USD", "date": "2025-06", "precision": "month",
      "investors": ["…"], "sourceIds": ["src4"] }
    // kind: equity | safe | grant | prize | debt | unknown. Grants and prizes are never added to equity.
  ],

  "timeline": [
    // dated public signals, oldest first: papers, patents, grants, programs, company site, filings, press, hires
    { "id": "t1", "type": "paper", "date": "2021-05", "precision": "month", "title": "…", "url": "https://…",
      "what": "What it shows, paraphrased.", "sourceIds": ["src5"] }
    // type: paper | thesis | patent | grant | program | open_source | talk | tlo | press | company_web | filing | hire | product | customer
  ],

  "discovery": {
    "source": "Lam Capital venture competition", "query": "2026 finalists", "url": "https://…",
    "signalType": "program", "signalDate": "2026-05-21", "precision": "day",
    "note": "How the radar first surfaced it."
  },

  "claims": [
    { "id": "c1", "field": "technology", "statement": "Paraphrased claim.", "status": "verified", "sourceIds": ["src1", "src5"] }
    // status: verified (independent source) | company_reported | inferred (explain in statement) | contradicted
  ],

  "gate": {
    "theme": "pass", "geography": "pass", "stage": "pass", "portfolio": "pass", "recency": "pass",
    "status": "eligible",                    // eligible | review | excluded
    "reason": ""
  },

  "assessment": {
    "ratings": {
      "thesis":     { "rating": 4, "claimIds": ["c1"], "why": "One line against the anchor." },
      "moat":       { "rating": null, "claimIds": [], "why": "Unknown: no evidence of owned IP yet." },
      "founder":    { "rating": 3, "claimIds": ["c2"], "why": "…" },
      "commercial": { "rating": 1, "claimIds": ["c3"], "why": "…" },
      "timing":     { "rating": 3, "claimIds": ["c4"], "why": "…" },
      "novelty":    { "rating": 2, "claimIds": ["c5"], "why": "…" }
    },
    "whyNow": "One sentence naming the dated signal that makes it worth a look today.",
    "pitch": "Two sentences an associate would say to a partner: what it is and why it matters for the thesis.",
    "countercase": "The strongest argument against, in one or two sentences.",
    "diligenceQuestions": ["…", "…", "…"],
    "killCriteria": ["What finding would end the conversation."],
    "competitors": ["Incumbents and startups it would have to beat."]
  },

  "sources": [
    { "id": "src1", "url": "https://…", "title": "…", "publisher": "…", "publishedAt": "2026-05-21",
      "retrievedAt": "2026-12-24", "kind": "company | press | university | registry | government | academic | patent | database | investor | program | other",
      "independent": true }
  ],

  "confidence": "medium",                   // high | medium | low, for the record as a whole
  "researchNotes": "Dead ends, blocked sources, assumptions.",
  "reviewStatus": "agent_draft"             // agent_draft | reviewed | disputed
}
```
