'use strict';

const { auditPage, ENGINE_VERSION } = require('./engine/audit');
const { catalogue, CHECKS } = require('./engine/checks');
const { parseSplitCsv } = require('./engine/manifest');
const { exposure, freshAccuracy, wilson, minimumDetectableDifference, pct, clamp } = require('./engine/stats');
const adf = require('./platform/adf');

const SEV_RANK = { critical: 0, high: 1, medium: 2, low: 3 };

/**
 * Holdout's application logic. Dependencies are injected so the whole
 * flow (audit, issue filing, fix verification) is unit-tested without Atlassian.
 */
function makeService({ confluence, jira, store, graph = null, log = console }) {
  function toManifest(m) {
    if (!m) return null;
    const parsed = parseSplitCsv(m.text);
    return parsed ? { files: parsed.files, groupOf: parsed.groupOf, groupColumn: parsed.groupColumn, source: `attachment ${m.name}` } : null;
  }

  async function loadManifest(pageId, as) {
    try {
      return toManifest(await confluence.getSplitManifest(pageId, as));
    } catch (e) {
      log.warn && log.warn(`manifest skipped for ${pageId}: ${e.message}`);
      return null;
    }
  }

  /** Which manifest is attached now? Its key joins the page version in the cache key. */
  async function manifestRef(pageId, as) {
    if (!confluence.findSplitManifest) return { key: null, meta: null };
    try {
      const meta = await confluence.findSplitManifest(pageId, as);
      return { key: meta ? `${meta.id}@${meta.version}` : null, meta };
    } catch (e) {
      log.warn && log.warn(`manifest lookup skipped for ${pageId}: ${e.message}`);
      return { key: null, meta: null };
    }
  }

  async function fetchManifest(ref, pageId, as) {
    if (!confluence.findSplitManifest) return loadManifest(pageId, as);
    if (!ref.meta) return null;
    try {
      return toManifest(await confluence.downloadManifest(ref.meta, as));
    } catch (e) {
      log.warn && log.warn(`manifest skipped for ${pageId}: ${e.message}`);
      return null;
    }
  }

  async function safeProperty(issueKey, value, as) {
    try {
      await jira.setIssueProperty(issueKey, 'holdout', value, as);
    } catch (e) {
      log.warn && log.warn(`issue property failed for ${issueKey}: ${e.message}`);
    }
  }

  async function updateTrail(issueKey, audit, state) {
    if (!jira.getIssueProperty) return;
    try {
      const v = (await jira.getIssueProperty(issueKey, 'holdout', 'app')) || {};
      const trail = (v.trail || []).filter((t) => t.version !== audit.version);
      trail.push(point(audit));
      await jira.setIssueProperty(issueKey, 'holdout', { ...v, state, trail: trail.slice(-20) }, 'app');
    } catch (e) {
      log.warn && log.warn(`trail update failed for ${issueKey}: ${e.message}`);
    }
  }

  /** Close the loop with Jira: comment when a linked finding disappears or returns. */
  async function syncIssues(audit) {
    const links = await store.getLinks(audit.pageId);
    const active = new Set(audit.findings.map((f) => f.id));
    const events = [];
    for (const [checkId, issueKey] of Object.entries(links)) {
      const meta = await store.getIssueLink(issueKey);
      const state = meta ? meta.state : 'open';
      try {
        if (!active.has(checkId) && state === 'open') {
          const prev = CHECKS.find((c) => c.id === checkId);
          await jira.addComment(issueKey, adf.resolvedComment(audit, { id: checkId, title: prev ? prev.title : checkId }), 'app');
          await store.setIssueState(issueKey, 'resolved');
          await updateTrail(issueKey, audit, 'resolved');
          events.push({ issueKey, checkId, event: 'resolved' });
        } else if (active.has(checkId) && state === 'resolved') {
          await jira.addComment(issueKey, adf.regressionComment(audit, { id: checkId }), 'app');
          await store.setIssueState(issueKey, 'open');
          await updateTrail(issueKey, audit, 'open');
          events.push({ issueKey, checkId, event: 'regressed' });
        } else {
          await updateTrail(issueKey, audit, state);
        }
      } catch (e) {
        log.warn && log.warn(`issue sync failed for ${issueKey}: ${e.message}`);
      }
    }
    return events;
  }

  /** Audit a page object we already hold, store it and close the Jira loop. */
  async function runAudit(page, prev, manifest, manifestKey = null) {
    const result = auditPage(page, { manifest });
    result.spaceName = page.spaceName || null;
    result.manifestKey = manifestKey;
    const history = await store.saveAudit(result);
    const events = await syncIssues(result);
    return { audit: result, history, cached: false, events };
  }

  async function audit(pageId, { as = 'user', force = false, onlyExperiments = false } = {}) {
    const page = await confluence.getPage(pageId, as);
    const prev = await store.getAudit(page.id);
    if (onlyExperiments && !prev && !auditPage(page).isExperiment) {
      return { audit: null, history: [], cached: false, events: [], skipped: 'not an experiment page' };
    }
    const ref = await manifestRef(page.id, as);
    const sameManifest = (prev && prev.manifestKey != null ? prev.manifestKey : null) === ref.key;
    if (!force && prev && prev.version === page.version && prev.engine === ENGINE_VERSION && sameManifest) {
      return { audit: prev, history: await store.history(page.id), cached: true, events: [] };
    }
    return runAudit(page, prev, await fetchManifest(ref, page.id, as), ref.key);
  }

  /** Owners and contributors of the page, from Teamwork Graph when it is available. */
  async function people(pageId, cloudId) {
    if (!graph || !cloudId) return null;
    return graph.pagePeople(cloudId, pageId);
  }

  async function fileIssues(pageId, projectKey, { minSeverity = 'high', checkIds = null, as = 'user', cloudId = null, assignOwner = true } = {}) {
    if (!projectKey) throw new Error('Choose a Jira project to file issues in.');
    const { audit: a } = await audit(pageId, { as });
    const who = assignOwner ? await people(a.pageId, cloudId) : null;
    const owner = who && who.owners && who.owners[0];
    const links = await store.getLinks(a.pageId);
    const created = [];
    const skipped = [];
    for (const f of a.findings) {
      if (checkIds && !checkIds.includes(f.id)) continue;
      if (!checkIds && SEV_RANK[f.severity] > SEV_RANK[minSeverity]) continue;
      if (links[f.id]) {
        skipped.push({ checkId: f.id, issueKey: links[f.id], reason: 'already filed' });
        continue;
      }
      const issue = await jira.createIssue(
        {
          projectKey,
          summary: `[Holdout ${f.id}] ${f.title} — ${a.title}`,
          description: adf.findingIssue(a, f),
          labels: ['holdout', `holdout-${f.severity}`, f.id.toLowerCase()],
          priorityName: f.severity === 'critical' ? 'Highest' : f.severity === 'high' ? 'High' : null,
          assigneeAccountId: owner ? owner.accountId : null
        },
        as
      );
      try {
        await jira.addRemoteLink(issue.key, { url: a.url, title: a.title, summary: `Holdout integrity ${a.score}/100 (${a.grade})` }, as);
      } catch (e) {
        log.warn && log.warn(`remote link failed: ${e.message}`);
      }
      await store.saveLink(a.pageId, f.id, issue.key, f.title);
      // Forge storage is per product, so the link also lives on the issue itself for the Jira panel.
      await safeProperty(issue.key, { pageId: a.pageId, pageTitle: a.title, url: a.url, checkId: f.id, title: f.title, state: 'open', trail: [point(a)] }, as);
      created.push({ checkId: f.id, issueKey: issue.key, severity: f.severity, title: f.title, assignee: issue.assigned && owner ? owner.name || 'page owner' : null });
    }
    return { pageId: a.pageId, title: a.title, projectKey, created, skipped, owner: owner || null };
  }

  async function auditSpace(spaceKey, { limit = 25, as = 'user' } = {}) {
    const space = await confluence.getSpaceByKey(spaceKey, as);
    if (!space) throw new Error(`No space with key ${spaceKey}.`);
    // One listing call returns every page body, so a space audit is a single
    // round trip plus pure computation; it fits comfortably in one invocation.
    const pages = await confluence.listSpacePages(space.id, 50, as);
    const results = [];
    for (const p of pages) {
      if (results.length >= limit) break;
      const page = { ...p, spaceKey: space.key, spaceName: space.name };
      if (!auditPage(page).isExperiment) continue;
      const prev = await store.getAudit(page.id);
      const a = prev && prev.version === page.version && prev.engine === ENGINE_VERSION ? prev : (await runAudit(page, prev, null)).audit;
      results.push(brief(a));
    }
    results.sort((x, y) => x.score - y.score);
    return { space: { key: space.key, name: space.name }, audited: results.length, pages: results };
  }

  async function dashboard({ as = 'user' } = {}) {
    let audits = (await store.listAudits(200)).filter((a) => a && a.isExperiment !== false);
    // Only report on pages the viewer is allowed to open.
    if (confluence.visiblePageIds && audits.length) {
      const visible = await confluence.visiblePageIds(audits.map((a) => a.pageId), as);
      audits = audits.filter((a) => visible.has(String(a.pageId)));
    }
    const grades = { A: 0, B: 0, C: 0, D: 0, F: 0 };
    const byCheck = {};
    const bySeverity = { critical: 0, high: 0, medium: 0, low: 0 };
    let sum = 0;
    for (const a of audits) {
      grades[a.grade] = (grades[a.grade] || 0) + 1;
      sum += a.score;
      for (const f of a.findings) {
        byCheck[f.id] = byCheck[f.id] || { id: f.id, title: f.title, category: f.category, severity: f.severity, count: 0 };
        byCheck[f.id].count++;
        bySeverity[f.severity]++;
      }
    }
    const pages = audits.map(brief).sort((x, y) => x.score - y.score);
    return {
      engine: ENGINE_VERSION,
      total: audits.length,
      average: audits.length ? Math.round(sum / audits.length) : null,
      atRisk: audits.filter((a) => a.counts.critical > 0).length,
      grades,
      bySeverity,
      topChecks: Object.values(byCheck).sort((x, y) => y.count - x.count || SEV_RANK[x.severity] - SEV_RANK[y.severity]).slice(0, 8),
      pages
    };
  }

  /**
   * Jira side: read the link from the issue property and audit the page live,
   * so the panel never depends on Confluence-side storage.
   */
  async function issueContext(issueKey, as = 'user') {
    let link = jira.getIssueProperty ? await jira.getIssueProperty(issueKey, 'holdout', as) : null;
    if ((!link || !link.pageId) && jira.getIssue && jira.getRemoteLinks) {
      // Fallback for issues filed before the property existed: labels carry the check, the remote link the page.
      try {
        const issue = await jira.getIssue(issueKey, as);
        const label = ((issue && issue.fields && issue.fields.labels) || []).find((l) => /^ho-\d{3}$/.test(l));
        const remote = (await jira.getRemoteLinks(issueKey, as)).map((r) => r.object && r.object.url).find((u) => /\/pages\/\d+/.test(u || ''));
        if (label && remote) {
          const c = CHECKS.find((x) => x.id === label.toUpperCase());
          link = { pageId: remote.match(/\/pages\/(\d+)/)[1], checkId: label.toUpperCase(), title: c ? c.title : label.toUpperCase(), trail: [] };
        }
      } catch (e) {
        link = null;
      }
    }
    if (!link || !link.pageId) return { linked: false, issueKey };
    const page = await confluence.getPage(link.pageId, as);
    const a = auditPage(page, { manifest: await loadManifest(page.id, as) });
    const finding = a.findings.find((f) => f.id === link.checkId) || null;
    return { linked: true, issueKey, checkId: link.checkId, checkTitle: link.title, resolved: !finding, finding, audit: brief(a), history: link.trail || [] };
  }

  return { audit, fileIssues, auditSpace, dashboard, syncIssues, issueContext, people };
}

const point = (a) => ({ at: a.auditedAt, version: a.version, score: a.score, grade: a.grade });

/** Compact view of an audit for lists, the agent and MCP clients. */
function brief(a) {
  return {
    pageId: a.pageId,
    title: a.title,
    url: a.url,
    space: a.spaceKey,
    score: a.score,
    grade: a.grade,
    verdict: a.verdict,
    counts: a.counts,
    headline: a.headline ? `${{ accuracy: 'Accuracy', f1: 'F1', auc: 'AUC' }[a.headline.name] || a.headline.name} ${pct(a.headline.value)}` : null,
    topFindings: a.findings.slice(0, 3).map((f) => `${f.severity.toUpperCase()} ${f.id}: ${f.title}`),
    auditedAt: a.auditedAt
  };
}

/** What the agent sees after an audit: enough to explain, small enough to reason over. */
function forAgent(a, history = [], who = null) {
  return {
    page: { id: a.pageId, title: a.title, url: a.url },
    people: who ? { owners: who.owners.map((u) => u.name).filter(Boolean), contributors: who.contributors.map((u) => u.name).filter(Boolean), source: who.source } : undefined,
    integrity: { score: a.score, grade: a.grade, verdict: a.verdict, counts: a.counts },
    headlineMetric: a.headline,
    context: a.context,
    trend: history.slice(-5).map((h) => ({ at: h.at, version: h.version, score: h.score, grade: h.grade })),
    findings: a.findings.map((f) => ({ id: f.id, severity: f.severity, title: f.title, why: f.why, fix: f.fix, evidence: f.evidence, evidenceSource: f.evidenceSource || undefined, numbers: f.metrics }))
  };
}

/** Leakage calculator: closed form, no data needed. */
function leakageCalculator({ versionsPerSample, testFraction, reportedAccuracy, copyAccuracy }) {
  const k = Math.round(Number(versionsPerSample));
  let t = Number(testFraction);
  if (t > 1) t = t / 100;
  if (!(k >= 1 && k <= 1000)) throw new Error('versionsPerSample must be between 1 and 1000.');
  if (!(t > 0 && t < 1)) throw new Error('testFraction must be between 0 and 1 (or a percentage).');
  const E = exposure(k, t);
  const out = {
    versionsPerSample: k,
    testFraction: t,
    exposure: E,
    exposurePct: pct(E),
    meaning: `With ${k} versions of every sample and a random ${pct(t, 0)} test split, ${pct(E)} of test items have at least one sibling in training.`,
    formula: 'E = 1 - t^(k-1)'
  };
  if (reportedAccuracy != null && reportedAccuracy !== '') {
    let r = Number(reportedAccuracy);
    if (r > 1) r = r / 100;
    let c = copyAccuracy == null || copyAccuracy === '' ? 1 : Number(copyAccuracy);
    if (c > 1) c = c / 100;
    const fresh = freshAccuracy(clamp(r), E, clamp(c));
    out.reportedAccuracy = r;
    out.freshAccuracy = fresh.value;
    out.freshIdentifiable = fresh.identifiable;
    out.consistent = fresh.consistent !== false;
    out.inflation = fresh.identifiable && out.consistent ? r - fresh.value : null;
    out.interpretation = fresh.identifiable && out.consistent
      ? `If exposed items are scored at ${pct(c)}, the reported ${pct(r)} is consistent with ${pct(fresh.value)} on unseen data, an overstatement of ${(100 * (r - fresh.value)).toFixed(1)} points.`
      : fresh.note;
  }
  return out;
}

function confidenceInterval({ accuracy, testSize }) {
  let p = Number(accuracy);
  if (p > 1) p = p / 100;
  const n = Math.round(Number(testSize));
  const ci = wilson(p, n);
  if (!ci) throw new Error('testSize must be a positive number.');
  const mdd = minimumDetectableDifference(p, n);
  return {
    accuracy: p,
    testSize: n,
    ci95: [ci.low, ci.high],
    text: `${pct(p)} on ${n} items: 95% CI ${pct(ci.low)} to ${pct(ci.high)} (Wilson). Differences smaller than about ${pct(mdd)} between two models are not distinguishable at this size.`
  };
}

function explainCheck(id) {
  const c = catalogue().find((x) => x.id.toLowerCase() === String(id || '').trim().toLowerCase());
  if (!c) return { error: `Unknown check ${id}.`, available: catalogue() };
  const full = CHECKS.find((x) => x.id === c.id);
  return { ...c, how: describe(full.id) };
}

function describe(id) {
  const D = {
    'HO-101': 'Reads train and test file lists from the page (code blocks or tables) or an attached split.csv, reduces each path to its source stem by removing augmentation, frame and copy suffixes (or uses a patient/source column), and counts test files whose source also appears in training. This is a measurement.',
    'HO-102': 'Looks for a dataset released with several edited copies per original and a per-image split. Estimates exposure with E = 1 - t^(k-1) from the stated copies per sample (k) and test fraction (t), and decomposes the reported accuracy into exposed and unseen parts.',
    'HO-103': 'Looks for clinical data with several images per patient or subject and a per-image split, without a patient-level split.',
    'HO-104': 'Looks for frames, sessions or time series combined with a random split and no temporal or grouped split.',
    'HO-105': 'Looks for the test set being used to pick the epoch, threshold or hyper-parameters.',
    'HO-106': 'Looks for normalisation, PCA, feature selection, imputation or resampling fitted on the full dataset before splitting. Oversampling before the split is critical because it can copy test rows into training.',
    'HO-201': 'Flags results reported from a single run with no standard deviation, interval or seed count.',
    'HO-202': 'Computes a Wilson 95% interval for the headline accuracy at the stated test size, and the smallest difference two models would need to be told apart.',
    'HO-203': 'Flags accuracy as the only metric when the page describes imbalanced classes.',
    'HO-204': 'Flags near-perfect scores (97% or more) with no external test set.',
    'HO-301': 'Flags pages that report results without describing where model choices were made.',
    'HO-302': 'Flags pages with no duplicate or leakage audit; more severe for augmented, medical or temporal data.',
    'HO-303': 'Flags results with no baseline.',
    'HO-304': 'Flags results with no description of how the test set was formed.'
  };
  return D[id] || '';
}

module.exports = { makeService, brief, forAgent, leakageCalculator, confidenceInterval, explainCheck, SEV_RANK };
