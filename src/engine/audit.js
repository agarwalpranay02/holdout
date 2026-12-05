'use strict';

const { parseExperiment } = require('./parse');
const { runChecks, SEVERITY } = require('./checks');

const ENGINE_VERSION = '1.1.2';

/** 0-100 score: start at 100 and subtract a fixed weight per finding. */

const BASELINE_CUE = /(versus|vs\.?|compared (?:with|to)|baseline|up from|down from|than)\W*[^.;]{0,40}$/i;

/** The model's own headline number: skip values that belong to a baseline, then take the best. */
function headlineMetric(metrics) {
  if (!metrics || !metrics.length) return null;
  const own = metrics.filter((m) => {
    const ev = String(m.evidence || '');
    const forms = [(m.value * 100).toFixed(1), (m.value * 100).toFixed(0), String(m.value)];
    for (const f of forms) {
      const i = ev.indexOf(f);
      if (i >= 0) return !BASELINE_CUE.test(ev.slice(Math.max(0, i - 60), i)) && !/^[^:]*baseline[^:]*:/i.test(ev);
    }
    return !/baseline/i.test(ev);
  });
  const pool = own.length ? own : metrics;
  const primary = pool.some((m) => m.name === 'accuracy') ? pool.filter((m) => m.name === 'accuracy') : pool;
  return primary.reduce((a, b) => (b.value > a.value ? b : a));
}

function score(findings) {
  const s = findings.reduce((acc, f) => acc - (SEVERITY[f.severity] || 0), 100);
  return Math.max(0, Math.min(100, s));
}

function grade(s, findings) {
  // A critical finding caps the grade: a leaky number is not a C.
  const critical = findings.some((f) => f.severity === 'critical');
  if (critical) return s >= 40 ? 'D' : 'F';
  if (s >= 90) return 'A';
  if (s >= 75) return 'B';
  if (s >= 60) return 'C';
  if (s >= 40) return 'D';
  return 'F';
}

const VERDICT = {
  A: 'Trustworthy. The evaluation is sound as written.',
  B: 'Mostly sound. Fix the gaps before the result is cited.',
  C: 'Weak evidence. The claim needs more support.',
  D: 'Not trustworthy yet. The headline number may not measure generalisation.',
  F: 'Do not ship on this number. The evaluation is compromised.'
};

function counts(findings) {
  const c = { critical: 0, high: 0, medium: 0, low: 0 };
  for (const f of findings) c[f.severity]++;
  return c;
}

/**
 * Audit one experiment page.
 * @param {{id:string,title:string,storage:string,version?:number,spaceKey?:string,url?:string}} page
 * @param {{manifest?: {files:object, groupOf?:Function, source:string}}} extra  measured manifest from an attachment
 */
function auditPage(page, extra = {}) {
  const record = parseExperiment(page.storage, { title: page.title });
  if (extra.manifest && extra.manifest.files) {
    // Prefer an attached split manifest over file lists typed into the page.
    record.facts.files = extra.manifest.files;
    record.facts.manifestSource = extra.manifest.source;
    record.facts.groupOf = extra.manifest.groupOf || null;
    record.facts.groupColumn = extra.manifest.groupColumn || null;
  }
  const findings = runChecks(record);
  const s = score(findings);
  const g = grade(s, findings);
  const top = headlineMetric(record.facts.metrics);
  return {
    engine: ENGINE_VERSION,
    pageId: String(page.id),
    title: page.title,
    url: page.url || null,
    spaceKey: page.spaceKey || null,
    version: page.version || null,
    auditedAt: new Date().toISOString(),
    isExperiment: record.isExperiment,
    score: s,
    grade: g,
    verdict: VERDICT[g],
    counts: counts(findings),
    headline: top ? { name: top.name, value: top.value, evidence: top.evidence } : null,
    context: {
      k: record.facts.k ? record.facts.k.value : null,
      testFraction: record.facts.testFraction ? record.facts.testFraction.value : null,
      testSize: record.facts.testSize ? record.facts.testSize.value : null,
      metrics: record.facts.metrics.slice(0, 12).map((m) => ({ name: m.name, value: m.value, source: m.source })),
      manifest: record.facts.manifestSource || (record.facts.files.train.length ? 'page' : null),
      domains: ['medical', 'temporal', 'augmentation'].filter((d) => record.facts[d].present)
    },
    findings
  };
}

module.exports = { auditPage, score, grade, ENGINE_VERSION, VERDICT };
