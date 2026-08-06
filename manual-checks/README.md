# Hand-recorded spot checks

ChatGPT, Claude and Perplexity have no free API that returns **the sources behind
an answer** — and that source list is the whole evidence base of Check 1. So for
those three, a person types the same questions into the real app and records what
came back.

Drop a file here named after the domain — `manual-checks/example.co.uk.json` — and
the audit folds it into the report, labelled as hand-recorded everywhere it
appears. No file means no section; nothing is ever generated to fill the gap.

```json
{
  "checks": [
    {
      "engine": "ChatGPT (GPT-5.2, web search on)",
      "query": "I need an emergency plumber in Leeds. Who are the best ones and why?",
      "recordedAt": "2026-08-06",
      "appeared": false,
      "notes": "Answer listed 4 firms with links. Target business not mentioned. Cited a directory and two competitor sites.",
      "citedInstead": ["checkatrade.com", "competitor-one.co.uk", "competitor-two.co.uk"]
    }
  ]
}
```

Fields: `engine`, `query`, `recordedAt` (ISO date), `appeared` (boolean),
`notes` (what you actually saw), `citedInstead` (optional array of domains).

Record what happened, including when the result is good for the business. A
spot-check file that only contains bad news is not a spot check.
