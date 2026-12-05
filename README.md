<p align="center">
  <img src="docs/logo.svg" width="76" alt="" />
</p>

<h1 align="center">Holdout</h1>

<p align="center">
  <b>Catch leakage in ML experiment reports before a number ships.</b><br />
  Holdout reads the experiment write-ups your team keeps in Confluence, finds data leakage and weak evaluation, quotes the sentence each problem comes from and follows every fix through Jira until it is verified. A Rovo agent and an MCP server put the same audit in front of any AI assistant.
</p>

<p align="center">
  <a href="https://holdout-ml.vercel.app"><b>Open the web app</b></a>
  &nbsp;·&nbsp; <a href="https://holdout-ml.vercel.app/#audit">Audit an example</a>
  &nbsp;·&nbsp; <a href="#install-in-confluence-and-jira">Install in Confluence and Jira</a>
  &nbsp;·&nbsp; <a href="#fourteen-checks">The checks</a>
  &nbsp;·&nbsp; <a href="https://augleak.vercel.app">The research</a>
</p>

<p align="center">
  <a href="https://github.com/agarwalpranay02/holdout/actions/workflows/ci.yml"><img src="https://github.com/agarwalpranay02/holdout/actions/workflows/ci.yml/badge.svg" alt="CI" /></a>
  <img src="https://img.shields.io/badge/Atlassian-Forge-0052cc" alt="Built on Atlassian Forge" />
  <img src="https://img.shields.io/badge/Rovo-agent%20%2B%20MCP-6d48d0" alt="Rovo agent and MCP server" />
  <img src="https://img.shields.io/badge/tests-28%20passing-1f9d61" alt="28 tests passing" />
  <img src="https://img.shields.io/badge/licence-MIT-15191f" alt="MIT licence" />
</p>

<p align="center">
  <img src="docs/screenshots/web-home.jpg" alt="Holdout web app: a simulated random split in which almost every test image has a copy in training" width="880" />
</p>

## The problem

ML teams decide what to ship from a number on a Confluence page: *"MobileNetV3 reaches 98.2% accuracy, let's roll it out."* Nobody has time to check how that number was produced, and the most common failures are invisible in the number itself.

Many image datasets are released already augmented: every photograph comes with flipped, rotated and recoloured copies. Split such a release at random and the copies land on both sides. With 4 versions per photograph and a 20% test set, **99.2%** of test images have a copy in training, so the score measures memory, not generalisation. On a controlled release where fresh photographs give the true answer ([AugLeak](https://augleak.vercel.app)):

| | Reported on a random split | On fresh photographs |
|---|---|---|
| MobileNetV3, fine-tuned (8 versions per photo) | **98.2%** | **73.6%** |
| EfficientNet-B0, fine-tuned | 98.8% | 75.0% |

The same audit found that at least 32% of a public brain-MRI benchmark's test images are copies of training images. Leakage is not the only failure: test sets used to pick the best epoch, preprocessing fitted before the split, single runs and test sets too small for the precision claimed all inflate results in the same quiet way.

## What Holdout does

<table>
<tr>
<td width="50%"><img src="docs/screenshots/report.jpg" alt="Integrity report on a Confluence page: grade F, 0 of 100, with the measured overlap between training and test files" /></td>
<td width="50%"><img src="docs/screenshots/jira-panel.jpg" alt="Jira issue with the Holdout panel showing Fixed and verified, experiment now grade A" /></td>
</tr>
</table>

- **Audits every experiment page.** When a page is created or edited, Holdout decides whether it reports an experiment and runs 14 deterministic checks. A grade appears in the page byline (`Holdout F · 0`). Click it for the full report: score, findings, the sentence each one comes from, the fix, the leakage maths for that page and a history across versions.
- **Measures overlap when it can.** File lists on the page, or a `split.csv` attached to it, are reduced to their sources (augmentation, frame and copy suffixes stripped, or a patient column used) and every test file whose source is also in training is counted. Attaching or replacing the file triggers a new audit.
- **Knows who owns the experiment.** Holdout asks Teamwork Graph for the page's owners and contributors, shows them in the report and assigns each Jira issue to the owner, so every problem lands with the person who can fix it.
- **Files findings in Jira.** One click turns each finding into an issue with severity, labels, priority, the evidence, the fix and a link back to the page. Filing twice never creates duplicates.
- **Verifies the fix.** When the page is corrected, Holdout re-audits it and comments on the issue: resolved with the new score, or still present. The issue panel shows the live state, *Fixed and verified* or *Still present*.
- **Answers in Rovo.** The Holdout agent answers "Can we trust this result?", audits whole spaces, explains any check, runs leakage and confidence-interval calculations and files issues after you confirm.
- **Serves the same tools over MCP.** Six read-only tools are exposed through a Forge `rovo:mcp` server, so Rovo Studio agents and external AI clients can run audits too.

<table>
<tr>
<td width="50%"><img src="docs/screenshots/rovo.jpg" alt="The Holdout Rovo agent explaining why the 98.2% on a page cannot be trusted" /></td>
<td width="50%"><img src="docs/screenshots/dashboard-charts.jpg" alt="Holdout dashboard: grades across experiments, most common problems and the weakest experiments first" /></td>
</tr>
</table>

The **dashboard** (Confluence → Apps → Holdout) shows every audited experiment, the most common problems and the weakest results first, filtered by what each viewer is allowed to see. It also has a leakage calculator, one-click audits of a whole space and the full check catalogue.

## Try it in the browser

<p align="center">
  <img src="docs/screenshots/web-audit.jpg" alt="The web app auditing an example report: grade F with the measured overlap between training and test files" width="880" />
</p>

[holdout-ml.vercel.app](https://holdout-ml.vercel.app) runs the same audit engine as the Forge app, compiled for the browser. Paste a report as plain text or Markdown, attach a split file if you have one, and get the same grade, findings and fixes. Nothing is uploaded. Five example reports are built in, including a brain-MRI study with a patient-level `split.csv` and a churn model before and after its fix.

Fenced code blocks titled `train files` and `test files` are read as file lists; a split file needs a path column and a split column, plus an optional patient or source column.

## Fourteen checks

Every finding comes from a deterministic rule in [`src/engine`](src/engine), so the same report always gets the same result and the agent never invents a problem.

| ID | Check | Severity |
|---|---|---|
| HO-101 | Measured overlap between training and test files (file lists or an attached `split.csv`, grouped by source or by patient) | Critical |
| HO-102 | Pre-augmented data split at random, with exposure estimated from the page's own numbers | Critical |
| HO-103 | Several samples per patient or subject, split per sample | Critical |
| HO-104 | Frames or time-ordered data split at random | High |
| HO-105 | Model selected or tuned on the test set | Critical |
| HO-106 | Preprocessing fitted on the full dataset (critical for oversampling) | High or critical |
| HO-201 | Single run, no spread reported | Medium |
| HO-202 | Test set too small for the precision claimed (Wilson interval, smallest detectable gap) | Medium or high |
| HO-203 | Accuracy reported on imbalanced classes | Medium |
| HO-204 | Near-perfect score without an external check | Medium |
| HO-301 | No validation split described | Medium |
| HO-302 | No duplicate or leakage audit mentioned | Low or medium |
| HO-303 | No baseline to compare against | Low |
| HO-304 | Split method not stated | Low |

The score starts at 100 and loses 35 per critical finding, 18 per high, 9 per medium and 4 per low. Any critical finding caps the grade at D.

## How it works

1. **Read the page.** The parser works on Confluence storage format: sentences, tables, code and noformat blocks, and CSV or TSV attachments named like `split.csv`. It extracts the headline metric (guarding against traps like "Macro-F1" or "95% CI"), the test size and fraction, the number of versions per source and the domain (medical, temporal, grouped).
2. **Run the checks.** Each check returns a finding with its evidence sentence, the numbers behind it and the fix. File lists are reduced to source stems, up to four stacked suffixes deep, before overlap is counted.
3. **Do the maths.** If every source appears as *k* versions and the split is per item with test fraction *t*, a test item is exposed when any of its *k − 1* siblings landed in training:

   ```
   E = 1 − t^(k−1)
   reported = E · (accuracy on copies) + (1 − E) · (accuracy on unseen data)
   ```

   Holdout solves for accuracy on unseen data when the numbers allow it and says plainly when they do not. Small test sets get a Wilson interval and the smallest difference they could detect.
4. **Close the loop.** Audits are cached by page version, engine version and attachment version. Each Jira issue carries an issue property with its page and check, because Forge storage is separate for each product. Page events re-audit, compare against the filed findings and comment on the issues.

```mermaid
flowchart LR
  subgraph Confluence
    P[Experiment page] -- created / updated / split file attached --> T[Event trigger]
    P -- byline --> R[Integrity report]
    D[Dashboard]
  end
  subgraph Forge app
    T --> S[Service]
    R --> S
    D --> S
    A[Rovo agent, 7 actions] --> S
    M[rovo:mcp, 6 tools] --> S
    S --> E[Deterministic engine<br/>parse · checks · stats · manifest]
    S --> K[(Forge KVS<br/>audits · history · links)]
    S -- owners, contributors --> G[(Teamwork Graph)]
  end
  subgraph Jira
    S -- issues, remote links, properties --> J[Issues]
    S -- resolved / still present comments --> J
    IP[Issue panel] --> S
  end
  W[Web app] -. same engine .-> E
```

## Install in Confluence and Jira

Holdout is a Forge app, so it runs inside Atlassian Cloud and needs a site with Confluence and Jira.

- **Judges and testers:** use the installation link on the Codegeist submission page and install it once for Confluence and once for Jira. The Rovo agent needs a site with Rovo; the [demo pages](demo/pages) are ready to paste.
- **Your own copy:** clone this repository, register it as your app and deploy it:

```bash
npm ci
npx forge register "Holdout"
npx forge deploy -e production
npx forge install -e production --site <your-site>.atlassian.net --product confluence
npx forge install -e production --site <your-site>.atlassian.net --product jira
```

Permissions: read pages, spaces, attachments and summaries in Confluence, read and write Jira work, app storage, and read access to Confluence pages and users in Teamwork Graph (an organisation admin grants these at install). Nothing leaves Atlassian Cloud: no external calls, no third-party services and no paid model calls. Reads started by a person run as that person, so nobody sees an audit of a page they cannot open. See [PRIVACY.md](PRIVACY.md).

## Tech stack

| Area | What's used |
|---|---|
| **Platform** | Atlassian Forge, Node.js 24 runtime, `@forge/api`, `@forge/resolver`, `@forge/bridge`, Forge KVS |
| **Confluence** | `confluence:contentBylineItem` with dynamic properties and a modal report, `confluence:globalPage` dashboard, `trigger` on page created, page updated, attachment created and attachment updated |
| **Jira** | `jira:issuePanel`, issue properties, remote links, comments in Atlassian Document Format |
| **Teamwork Graph** | `confluencePageOwners` and `confluencePageContributors` through `requestTeamworkGraph`, run as the current user (`read:graph:page:confluence`, `read:graph:user:atlassian`) |
| **AI** | `rovo:agent` with 7 `action` modules (filing is a confirmed CREATE action), `rovo:mcp` server with 6 tools |
| **UI** | Forge UI Kit (`@forge/react` 12): charts, dynamic tables, tabs, range sliders, Atlassian design tokens, light and dark themes |
| **Engine** | Plain JavaScript with no dependencies and no model in the loop: parser, 14 checks, exposure and Wilson statistics, split-manifest analysis |
| **Web app** | Static HTML, CSS and JavaScript; the engine bundled for the browser with esbuild; Schibsted Grotesk and JetBrains Mono; hosted on Vercel with Web Analytics and Speed Insights |
| **Quality** | 28 `node:test` tests covering the engine, statistics, manifests, the audit → Jira → verified-fix loop, Teamwork Graph owner assignment, permission filtering and the web conversion; `forge lint` |
| **CI and delivery** | GitHub Actions: test, check the web build, lint, deploy and upgrade installations on every push; a workflow that provisions a Rovo-enabled demo site and seeds it |

## Repository

```
manifest.yml           Forge modules, functions, triggers and scopes
src/
  engine/              Parser, checks, statistics, split manifests, scoring
  platform/            Confluence, Jira, Teamwork Graph, storage and ADF helpers
  frontend/            UI Kit screens: byline report, dashboard, Jira issue panel
  service.js           Audits, caching, filing, verification, the dashboard
  index.js             Resolvers, Rovo actions and event handlers
resource/              Agent prompt and icon
web/                   The web app (index.html, assets/) and its browser entry (src/)
demo/                  Example experiment reports and a patient-level split file
scripts/               Web build and demo-site seeding
test/                  Engine, service and web tests
.github/workflows/     CI and deploy, demo site, seeding
```

## Run it locally

```bash
npm ci
npm test                 # 28 tests
npm run build:web        # rebuild web/assets after changing the engine
python3 -m http.server -d web 8000   # the web app at http://localhost:8000
npx forge tunnel         # the Forge app against your development site
```

`scripts/seed.mjs` creates the four example experiments in a Confluence space, attaches the MRI split file and creates the Jira project. It can also apply a fixed version of a page to show the verify loop.

## Licence

MIT © 2026 Pranay Agarwal, Department of Computer Science and Engineering, Birla Institute of Technology Mesra, Ranchi. See [LICENSE](LICENSE), [PRIVACY.md](PRIVACY.md) and [TERMS.md](TERMS.md).
