<p align="center"><img src="resource/icons/holdout.svg" width="72" alt="Holdout logo"></p>

<h1 align="center">Holdout</h1>
<p align="center"><b>Evaluation integrity for ML teams on Confluence and Jira.</b><br>
Catches data leakage and weak evaluation in experiment reports before a number ships, then tracks the fix in Jira until it is verified.</p>

---

## The problem

ML teams decide what to ship from a number in a Confluence page: *"MobileNetV3 reaches 98.2% accuracy, let's roll it out."* Reviewers rarely have the time to check how that number was produced, and the most common failures are invisible in the number itself:

- **Leakage between training and test.** Datasets often contain several near-identical versions of each source: augmented copies of a photo, frames of one video, slices of one patient. Split per item and copies land on both sides. In the AugLeak study, a fine-tuned MobileNetV3 scored **98.2%** on a random split of a pre-augmented dataset but **73.6%** on fresh photographs, and at least **32%** of a public brain-MRI benchmark's test images were copies of training images.
- **The test set used for tuning** (best epoch, threshold, hyper-parameters chosen on test).
- **Preprocessing fitted before the split** (normalisation, PCA, SMOTE on the full dataset).
- **Statistics that cannot support the claim** (one seed, no interval, a test set too small to separate two models).

Holdout reads the experiment report where the team already writes it, finds these problems, quotes the sentence each one comes from, explains the fix, and keeps the fix accountable in Jira.

## What it does

| Where | What you get |
|---|---|
| **Every Confluence page** | A live byline badge (`Holdout F · 12`). Click it for the full integrity report: grade, score, findings with evidence and fixes, the leakage math preset from the page, a history chart across page versions, and one-click Jira filing. |
| **Automatically, on every edit** | A product-event trigger re-audits experiment pages when they are created or updated. No one has to remember to run it. |
| **Jira** | One issue per finding, with evidence, fix and a link to the page. When a later version of the page no longer has the problem, Holdout **comments on the issue that the fix is verified**. If the problem comes back, it says so. An issue panel shows the live status. |
| **Rovo** | The *Holdout* agent answers "Can I trust the result on this page?", audits whole spaces, runs what-if leakage estimates and files issues on request. |
| **MCP** | The same tools are exposed through Atlassian's MCP server (`rovo:mcp`), so Rovo Studio agents and external AI clients can run audits too. |
| **Holdout dashboard** | Portfolio view of every audited experiment (grade distribution, most common problems, weakest first), an interactive leakage calculator, space-wide audits and the full check catalogue. |

## How it decides: deterministic checks, not vibes

The language model explains and acts; it never invents findings. Every finding comes from a deterministic engine (`src/engine`) that parses the page's storage format (sentences, tables, code blocks, attached CSV manifests) and runs 14 checks:

| ID | Check | Severity |
|---|---|---|
| HO-101 | Measured overlap between training and test files (file lists on the page or an attached `split.csv`, grouped by source stem or a patient/source column) | Critical |
| HO-102 | Pre-augmented data split at random, with exposure estimated from the page's own numbers | Critical |
| HO-103 | Several samples per patient or subject, split per sample | Critical |
| HO-104 | Frames or time-ordered data split at random | High |
| HO-105 | Model selected or tuned on the test set | Critical |
| HO-106 | Preprocessing fitted on the full dataset (critical for oversampling) | High / Critical |
| HO-201 | Single run, no spread reported | Medium |
| HO-202 | Test set too small for the precision claimed (Wilson interval, smallest detectable gap) | Medium / High |
| HO-203 | Accuracy reported on imbalanced classes | Medium |
| HO-204 | Near-perfect score without an external check | Medium |
| HO-301 | No validation split described | Medium |
| HO-302 | No duplicate or leakage audit mentioned | Low / Medium |
| HO-303 | No baseline to compare against | Low |
| HO-304 | Split method not stated | Low |

The score starts at 100 and loses a fixed weight per finding (critical 35, high 18, medium 9, low 4). Any critical finding caps the grade at D.

### The leakage math

If every source appears as *k* near-identical versions and the data is split per item with test fraction *t*, a test item is exposed when any of its *k − 1* siblings landed in training:

```
E = 1 − t^(k−1)
reported = E · (accuracy on copies) + (1 − E) · (accuracy on unseen data)
```

With 4 versions per photo and a 20% test split, **E = 99.2%**: almost no test image is new. Holdout solves for accuracy on unseen data when it is identifiable, and says plainly when it is not.

## Architecture

```mermaid
flowchart LR
  subgraph Confluence
    P[Experiment page] -- created / updated --> T[Product event trigger]
    P -- byline --> R[Integrity report UI]
    D[Holdout dashboard]
  end
  subgraph Forge app
    T --> S[Service]
    R --> S
    D --> S
    A[Rovo agent + actions] --> S
    M[rovo:mcp tools] --> S
    S --> E[Deterministic engine<br/>parse · checks · stats · manifest]
    S --> K[(Forge KVS<br/>audits · history · issue links)]
  end
  subgraph Jira
    S -- issues + remote links --> J[Issues]
    S -- fix verified / regression comments --> J
    IP[Issue panel] --> S
  end
```

- **Runtime:** Forge, Node.js 24, UI Kit (native rendering, Atlassian design tokens, light and dark themes).
- **Modules:** `rovo:agent`, `action` ×7, `rovo:mcp`, `confluence:contentBylineItem` (with dynamic properties), `confluence:globalPage`, `jira:issuePanel`, `trigger` on `avi:confluence:created:page` / `updated:page`.
- **Data stays in Atlassian.** No external egress, no third-party services, no paid LLM calls. Audits are stored in Forge KVS. User-initiated reads run as the user, so nobody sees an audit of a page they cannot open.

## Development

```bash
npm ci
npm test            # 23 tests: engine, statistics, manifests, and the audit → Jira → verified-fix loop
npx forge lint
npx forge deploy -e production
npx forge install -e production --site <your-site>.atlassian.net --product confluence
npx forge install -e production --site <your-site>.atlassian.net --product jira
```

`demo/pages` holds the four experiment reports used in the demo and the tests. `scripts/seed.mjs` creates them in a Confluence space, with a split manifest attached to the MRI report. Pushes to `main` are tested, linted, deployed and installed by GitHub Actions.

## License

MIT © Pranay Agarwal
