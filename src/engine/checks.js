'use strict';

const { exposure, freshAccuracy, wilson, minimumDetectableDifference, pct } = require('./stats');
const { manifestLeakage } = require('./manifest');

/**
 * The check catalogue. Each check is a pure function of the parsed
 * experiment record. A finding always carries the sentence it is based on,
 * so a reviewer can see exactly why Holdout raised it.
 *
 * Severity drives the score:
 *   critical  the headline number is probably not a measure of generalisation
 *   high      the number is likely biased or unreproducible
 *   medium    the evidence is too weak to support the claim
 *   low       reporting gap that makes review harder
 */

const SEVERITY = { critical: 35, high: 18, medium: 9, low: 4 };

const ev = (fact) => (fact && fact.evidence && fact.evidence.length ? fact.evidence[0] : null);
const headline = (f) => {
  const acc = f.metrics.filter((m) => m.name === 'accuracy');
  const pool = acc.length ? acc : f.metrics;
  if (!pool.length) return null;
  return pool.reduce((a, b) => (b.value > a.value ? b : a));
};

const CHECKS = [
  {
    id: 'HO-101',
    title: 'Measured overlap between training and test files',
    category: 'Leakage',
    severity: 'critical',
    run(x) {
      const r = manifestLeakage(x.facts.files, x.facts.groupOf ? { groupOf: x.facts.groupOf } : {});
      if (!r || r.exposedTest === 0) return null;
      return {
        severity: r.exactShare > 0 || r.exposedShare >= 0.05 ? 'critical' : 'high',
        evidence: r.examples.map((e) => `${e.test}  ↔  ${e.train}`).slice(0, 3).join('\n'),
        evidenceSource: `Test ↔ training pairs from ${x.facts.manifestSource ? x.facts.manifestSource.replace(/^attachment /, '') : 'the file lists on the page'}`,
        why: x.facts.groupColumn
          ? `${r.exposedTest} of ${r.testCount} test files (${pct(r.exposedShare)}) belong to a ${x.facts.groupColumn.replace(/_id$/, '')} that also has files in training (${r.crossGroups} ${x.facts.groupColumn.replace(/_id$/, '')}s on both sides, read from the split manifest).`
          : `${r.exposedTest} of ${r.testCount} test files (${pct(r.exposedShare)}) share a source with a training file. ${r.exactTest} are exact name matches; the rest differ only by an augmentation, frame or copy suffix.`,
        fix: x.facts.groupColumn
          ? `Split by ${x.facts.groupColumn.replace(/_id$/, '')}, so all files from one ${x.facts.groupColumn.replace(/_id$/, '')} land on the same side. Re-run the evaluation on the clean test set.`
          : 'Group files by their source stem and split by group, so every version of one source lands on the same side. Re-run the evaluation on the clean test set.',
        metrics: { exposedShare: r.exposedShare, exposedTest: r.exposedTest, testCount: r.testCount, groups: r.crossGroups }
      };
    }
  },
  {
    id: 'HO-102',
    title: 'Pre-augmented data split at random',
    category: 'Leakage',
    severity: 'critical',
    run(x) {
      const f = x.facts;
      const augmentedBeforeSplit = f.preAugmentedRelease.present || (f.augmentation.present && f.k);
      if (!augmentedBeforeSplit || f.groupSplit.present) return null;
      if (!f.randomSplit.present && !f.testFraction) return null;
      const k = f.k ? f.k.value : null;
      const t = f.testFraction ? f.testFraction.value : 0.2;
      const E = k ? exposure(k, t) : null;
      const top = headline(f);
      const fresh = E != null && top ? freshAccuracy(top.value, E) : null;
      let why = 'The release already contains several edited copies of each photo, and the split was made per image. Copies of the same photo then sit on both sides, so the test score rewards memory.';
      if (E != null) why += ` With ${k} versions per photo and a ${pct(t, 0)} test split, ${pct(E)} of test images are expected to have a copy in training (E = 1 − t^(k−1)).`;
      if (fresh && fresh.identifiable && top) why += ` If the copies are classified correctly, the reported ${pct(top.value)} is consistent with as little as ${pct(fresh.value)} on unseen photos.`;
      else if (fresh && top) why += ` At this exposure the reported ${pct(top.value)} says nothing about unseen photos.`;
      return {
        evidence: ev(f.preAugmentedRelease) || (f.k && f.k.evidence) || ev(f.augmentation),
        why,
        fix: 'Recover the source of each image (file-name stem, metadata or a near-duplicate detector such as AugLeak), split by source, and report accuracy on test images with no copy in training.',
        metrics: { k, testFraction: t, exposure: E, reported: top ? top.value : null, freshEstimate: fresh && fresh.identifiable ? fresh.value : null }
      };
    }
  },
  {
    id: 'HO-103',
    title: 'Several samples per patient or subject, split per sample',
    category: 'Leakage',
    severity: 'critical',
    run(x) {
      const f = x.facts;
      if (!f.medical.present || f.groupSplit.present) return null;
      const grouped = f.groupedSource.present || (f.k && /patient|subject|scan|slice/i.test(f.k.evidence));
      if (!grouped || !(f.randomSplit.present || f.testFraction)) return null;
      const k = f.k ? f.k.value : null;
      const t = f.testFraction ? f.testFraction.value : 0.2;
      const E = k ? exposure(k, t) : null;
      return {
        evidence: ev(f.groupedSource) || ev(f.randomSplit) || ev(f.medical),
        why: `Images of one patient share anatomy, scanner and labelling. A per-image split puts the same patient in training and test, so the model can recognise the patient instead of the condition.${E != null ? ` With ${k} images per patient and a ${pct(t, 0)} test split, ${pct(E).startsWith('>') ? 'more than ' + pct(E).slice(1) : 'about ' + pct(E)} of test images have a sibling in training.` : ''}`,
        fix: 'Split by patient ID (GroupKFold or GroupShuffleSplit) and confirm no ID appears in both sets.',
        metrics: { k, testFraction: t, exposure: E }
      };
    }
  },
  {
    id: 'HO-104',
    title: 'Frames or time-ordered data split at random',
    category: 'Leakage',
    severity: 'high',
    run(x) {
      const f = x.facts;
      if (!f.temporal.present || f.temporalSplit.present || f.groupSplit.present) return null;
      if (!f.randomSplit.present) return null;
      return {
        evidence: ev(f.randomSplit),
        why: 'Neighbouring frames and consecutive time steps are nearly identical. A random split lets the model see the moment just before and after each test point, which inflates the score and hides drift.',
        fix: 'Split by video or recording for frames, and by time (train on the past, test on the future) for forecasting.',
        metrics: {}
      };
    }
  },
  {
    id: 'HO-105',
    title: 'Model selected or tuned on the test set',
    category: 'Evaluation protocol',
    severity: 'critical',
    run(x) {
      const f = x.facts;
      if (!f.testTuning.present) return null;
      return {
        evidence: ev(f.testTuning),
        why: 'When the test set chooses the epoch, threshold or hyper-parameters, it stops being a test. The reported number becomes the best of many tries and is optimistic by construction.',
        fix: 'Hold out a validation split (or use cross-validation on training data) for every choice, then touch the test set once.',
        metrics: {}
      };
    }
  },
  {
    id: 'HO-106',
    title: 'Preprocessing fitted on the full dataset',
    category: 'Leakage',
    severity: 'high',
    run(x) {
      const f = x.facts;
      if (!f.preprocessingLeak.present) return null;
      const resampled = f.preprocessingLeak.evidence.some((e) => /smote|over-?sampl|duplicat/i.test(e));
      return {
        severity: resampled ? 'critical' : 'high',
        evidence: ev(f.preprocessingLeak),
        why: 'Normalisation, PCA, feature selection or resampling fitted before the split use statistics of the test data. Oversampling before the split can even copy test rows into training.',
        fix: 'Fit every preprocessing step on the training split only, inside a pipeline, and apply the fitted transform to validation and test.',
        metrics: {}
      };
    }
  },
  {
    id: 'HO-201',
    title: 'Single run, no spread reported',
    category: 'Statistics',
    severity: 'medium',
    run(x) {
      const f = x.facts;
      if (!f.metrics.length) return null;
      if (f.multiRun.present || f.spread.present || f.tableSpread) return null;
      return {
        evidence: headline(f).evidence,
        why: 'One training run cannot separate a real improvement from seed luck. Differences of one or two points between runs of the same model are common.',
        fix: 'Repeat with at least 3 seeds and report mean ± standard deviation (or a bootstrap confidence interval).',
        metrics: {}
      };
    }
  },
  {
    id: 'HO-202',
    title: 'Test set too small for the precision claimed',
    category: 'Statistics',
    severity: 'medium',
    run(x) {
      const f = x.facts;
      const top = headline(f);
      if (!top || !f.testSize) return null;
      const n = f.testSize.value;
      const ci = wilson(top.value, n);
      const mdd = minimumDetectableDifference(top.value, n);
      if (!ci || ci.halfWidth < 0.02) return null;
      return {
        severity: ci.halfWidth >= 0.05 ? 'high' : 'medium',
        evidence: f.testSize.evidence,
        why: `With ${n} test items, a ${pct(top.value)} accuracy has a 95% interval of ${pct(ci.low)} to ${pct(ci.high)}. Two models must differ by about ${pct(mdd)} before the difference is distinguishable from noise.`,
        fix: 'Report the confidence interval next to the score, and avoid ranking models whose intervals overlap. Add test data if the decision depends on a smaller gap.',
        metrics: { n, ciLow: ci.low, ciHigh: ci.high, mdd }
      };
    }
  },
  {
    id: 'HO-203',
    title: 'Accuracy reported on imbalanced classes',
    category: 'Statistics',
    severity: 'medium',
    run(x) {
      const f = x.facts;
      if (!f.imbalance.present) return null;
      const names = new Set(f.metrics.map((m) => m.name));
      if (!names.has('accuracy') || names.has('f1') || names.has('auc') || names.has('recall')) return null;
      return {
        evidence: ev(f.imbalance),
        why: 'With imbalanced classes, predicting the majority class already scores high accuracy. Accuracy alone hides poor performance on the minority class.',
        fix: 'Report per-class recall, macro-F1 or balanced accuracy, and AUC where a score is thresholded.',
        metrics: {}
      };
    }
  },
  {
    id: 'HO-204',
    title: 'Near-perfect score without an external check',
    category: 'Statistics',
    severity: 'medium',
    run(x) {
      const f = x.facts;
      const top = headline(f);
      if (!top || top.value < 0.97 || f.externalTest.present) return null;
      return {
        evidence: top.evidence,
        why: `A ${pct(top.value)} score on a real-world task is a signal to look for leakage before celebrating. An audit of six public image datasets (AugLeak) found that between 2.7% and at least 32% of test images had a copy in training.`,
        fix: 'Evaluate on data collected separately (another site, date or device) and run a near-duplicate audit between training and test.',
        metrics: { reported: top.value }
      };
    }
  },
  {
    id: 'HO-301',
    title: 'No validation split described',
    category: 'Evaluation protocol',
    severity: 'medium',
    run(x) {
      const f = x.facts;
      if (f.validation.present || f.testTuning.present || !f.metrics.length) return null;
      return {
        evidence: null,
        why: 'The page does not say where hyper-parameters, the epoch or thresholds were chosen. If no validation data existed, they were chosen on the test set.',
        fix: 'State the validation protocol: a held-out validation split or cross-validation on training data.',
        metrics: {}
      };
    }
  },
  {
    id: 'HO-302',
    title: 'No duplicate or leakage audit mentioned',
    category: 'Evaluation protocol',
    severity: 'low',
    run(x) {
      const f = x.facts;
      if (f.dedup.present || !f.metrics.length) return null;
      const risky = f.augmentation.present || f.medical.present || f.temporal.present;
      return {
        severity: risky ? 'medium' : 'low',
        evidence: null,
        why: 'Duplicates between training and test are common in scraped, augmented and medical datasets, and invisible without an explicit check.',
        fix: 'Run an exact-hash and near-duplicate check across splits and report how many test items were flagged.',
        metrics: {}
      };
    }
  },
  {
    id: 'HO-303',
    title: 'No baseline to compare against',
    category: 'Reporting',
    severity: 'low',
    run(x) {
      const f = x.facts;
      if (f.baseline.present || !f.metrics.length) return null;
      return {
        evidence: null,
        why: 'Without a baseline (majority class, a simple model or the previous version), a score cannot be judged good or bad.',
        fix: 'Add at least one baseline evaluated on the same split.',
        metrics: {}
      };
    }
  },
  {
    id: 'HO-304',
    title: 'Split method not stated',
    category: 'Reporting',
    severity: 'low',
    run(x) {
      const f = x.facts;
      if (!f.metrics.length) return null;
      if (f.randomSplit.present || f.groupSplit.present || f.temporalSplit.present || f.testFraction) return null;
      return {
        evidence: null,
        why: 'The page reports results but not how the test set was formed. Reviewers cannot rule out leakage without it.',
        fix: 'State how the split was made (random, by group, by time), the ratio, and the unit of splitting.',
        metrics: {}
      };
    }
  }
];

/** Run every check and return findings in severity order. */
function runChecks(record) {
  const order = { critical: 0, high: 1, medium: 2, low: 3 };
  const findings = [];
  for (const c of CHECKS) {
    let r = null;
    try {
      r = c.run(record);
    } catch (e) {
      r = null;
    }
    if (!r) continue;
    findings.push({
      id: c.id,
      title: c.title,
      category: c.category,
      severity: r.severity || c.severity,
      evidence: r.evidence || null,
      evidenceSource: r.evidenceSource || null,
      why: r.why,
      fix: r.fix,
      metrics: r.metrics || {}
    });
  }
  findings.sort((a, b) => order[a.severity] - order[b.severity] || a.id.localeCompare(b.id));
  return findings;
}

function catalogue() {
  return CHECKS.map(({ id, title, category, severity }) => ({ id, title, category, severity }));
}

module.exports = { runChecks, catalogue, CHECKS, SEVERITY };
