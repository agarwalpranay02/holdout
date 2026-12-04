'use strict';

/**
 * Statistics used by the checks. Everything here is closed-form and
 * deterministic, so every number Holdout reports can be reproduced by hand.
 */

const Z95 = 1.959963984540054;

/** Clamp x into [lo, hi]. */
function clamp(x, lo = 0, hi = 1) {
  return Math.min(hi, Math.max(lo, x));
}

/**
 * Exposure of a random, sample-level split when every original sample
 * appears as k near-identical versions (augmented copies, frames of one
 * video, scans of one patient).
 *
 * A test item is "exposed" if at least one of its k-1 siblings landed in
 * training. With test fraction t and independent placement this is
 *   E = 1 - t^(k-1).
 * For k = 4 and t = 0.2 this gives 0.992: 99.2% of test items have a copy
 * in training.
 */
function exposure(k, testFraction) {
  if (!Number.isFinite(k) || k < 1) throw new RangeError('k must be >= 1');
  const t = clamp(testFraction, 0, 1);
  if (k === 1) return 0;
  return 1 - Math.pow(t, k - 1);
}

/**
 * Decompose a reported accuracy into exposed and unexposed parts.
 * reported = E * copyAcc + (1 - E) * freshAcc
 * Solving for freshAcc gives what the model scores on data it has not seen.
 * When E is close to 1 the fresh part is not identifiable from the reported
 * number alone; we say so instead of inventing a value.
 */
function freshAccuracy(reported, E, copyAcc = 1) {
  const r = clamp(reported);
  const c = clamp(copyAcc);
  if (E >= 0.995) {
    return { identifiable: false, value: null, lowerBound: 0, note: 'Almost every test item has a copy in training, so the score says nothing about unseen data.' };
  }
  const v = (r - E * c) / (1 - E);
  if (v < 0 || v > 1) {
    const note = v < 0
      ? `The reported score is below what the exposed copies alone would give at ${(100 * c).toFixed(1)}%, so accuracy on copies must be lower than assumed.`
      : `The reported score is higher than the exposed copies at ${(100 * c).toFixed(1)}% allow, so accuracy on copies must be higher than assumed.`;
    return { identifiable: true, consistent: false, value: clamp(v), lowerBound: clamp(v), note };
  }
  return { identifiable: true, consistent: true, value: v, lowerBound: v, note: null };
}

/** Wilson score interval for a binomial proportion. */
function wilson(p, n, z = Z95) {
  if (!Number.isFinite(n) || n <= 0) return null;
  const ph = clamp(p);
  const z2 = z * z;
  const denom = 1 + z2 / n;
  const centre = (ph + z2 / (2 * n)) / denom;
  const half = (z * Math.sqrt((ph * (1 - ph)) / n + z2 / (4 * n * n))) / denom;
  return { low: clamp(centre - half), high: clamp(centre + half), halfWidth: half };
}

/**
 * Smallest difference between two accuracies (each measured on n items)
 * that a two-sided 95% test could detect, assuming accuracies near p.
 */
function minimumDetectableDifference(p, n) {
  if (!Number.isFinite(n) || n <= 0) return null;
  const ph = clamp(p);
  return Z95 * Math.sqrt((2 * ph * (1 - ph)) / n);
}

/** Mean and sample standard deviation. */
function meanStd(values) {
  const xs = values.filter(Number.isFinite);
  if (!xs.length) return null;
  const mean = xs.reduce((a, b) => a + b, 0) / xs.length;
  if (xs.length === 1) return { mean, std: 0, n: 1 };
  const v = xs.reduce((a, b) => a + (b - mean) ** 2, 0) / (xs.length - 1);
  return { mean, std: Math.sqrt(v), n: xs.length };
}

const pct = (x, d = 1) => {
  if (x == null || !Number.isFinite(x)) return 'n/a';
  // Never print 100.0% for something that is not exactly 1.
  let digits = d;
  while (digits < 2 && x < 1 && Number((x * 100).toFixed(digits)) >= 100) digits++;
  if (x < 1 && Number((x * 100).toFixed(digits)) >= 100) return '>99.99%';
  return `${(x * 100).toFixed(digits)}%`;
};

module.exports = { clamp, exposure, freshAccuracy, wilson, minimumDetectableDifference, meanStd, pct, Z95 };
