'use strict';

/**
 * Measured leakage from file manifests.
 *
 * Augmented copies and video frames usually keep their source in the file
 * name: leaf_0042_flip.jpg, leaf_0042_rot90.jpg, clip17_frame_0031.png.
 * We reduce every path to a source stem, then count test files whose stem
 * also occurs in training. This is a measurement, not an estimate.
 */

const AUG_SUFFIX = new RegExp(
  [
    '(?:[_-](?:aug|augmented|copy|dup|v|ver|version|var|variant|view|crop|flip|flipped|hflip|vflip|mirror|rot|rotate|rotated|r)\\d*)',
    '(?:[_-](?:rot|rotate|rotated)[_-]?\\d+)',
    '(?:[_-](?:bright|brightness|dark|contrast|blur|blurred|noise|noisy|sharp|sharpen|gamma|hue|sat|saturation|jitter|scale|scaled|zoom|shift|shear|elastic|cutout|mixup|gray|grey)(?:[_-]?\\d+)?)',
    '(?:[_-](?:frame|slice|seq|ts|timestep)[_-]?\\d+)',
    '(?:\\s*\\(\\d+\\))'
  ].join('|') + '$',
  'i'
);

/** Reduce a path to the identity of its source. */
function stem(path) {
  let s = String(path).trim().replace(/\\/g, '/');
  s = s.split('/').pop() || s;
  s = s.replace(/\.(nii\.gz|[a-z0-9]{2,5})$/i, '').toLowerCase();
  // Strip stacked suffixes, e.g. img_12_flip_rot90 -> img_12
  for (let i = 0; i < 4; i++) {
    const next = s.replace(AUG_SUFFIX, '');
    if (next === s || next.length < 3) break;
    s = next;
  }
  return s;
}

/**
 * @param {{train:string[], test:string[], val?:string[]}} files
 * @param {{groupOf?: (path:string)=>string}} opts  use a patient/source column when available
 */
function manifestLeakage(files, opts = {}) {
  if (!files || !files.train || !files.test) return null;
  const train = [...new Set(files.train.map((p) => String(p).trim()).filter(Boolean))];
  const test = [...new Set(files.test.map((p) => String(p).trim()).filter(Boolean))];
  if (train.length < 1 || test.length < 1) return null;
  const groupOf = opts.groupOf || stem;
  const base = (p) => String(p).replace(/\\/g, '/').split('/').pop().toLowerCase();

  const trainNames = new Map(train.map((p) => [base(p), p]));
  const trainGroups = new Map();
  for (const p of train) {
    const g = groupOf(p);
    if (!trainGroups.has(g)) trainGroups.set(g, p);
  }

  let exactTest = 0;
  let exposedTest = 0;
  const crossGroups = new Set();
  const examples = [];
  for (const p of test) {
    const exact = trainNames.get(base(p));
    const g = groupOf(p);
    const sib = trainGroups.get(g);
    if (exact) exactTest++;
    if (exact || sib) {
      exposedTest++;
      crossGroups.add(g);
      if (examples.length < 5) examples.push({ test: p, train: exact || sib, group: g, exact: Boolean(exact) });
    }
  }
  return {
    trainCount: train.length,
    testCount: test.length,
    exactTest,
    exposedTest,
    exactShare: exactTest / test.length,
    exposedShare: exposedTest / test.length,
    crossGroups: crossGroups.size,
    examples
  };
}

/** Parse a CSV split manifest: columns like path,split[,group]. */
function parseSplitCsv(csv) {
  const lines = String(csv).split(/\r?\n/).filter((l) => l.trim());
  if (lines.length < 2) return null;
  const sep = (lines[0].match(/[,;\t]/) || [','])[0];
  const head = lines[0].split(sep).map((h) => h.trim().toLowerCase().replace(/^"|"$/g, ''));
  const fi = head.findIndex((h) => /^(file|filename|path|filepath|image|image_path|img|name)$/.test(h));
  const si = head.findIndex((h) => /^(split|set|subset|fold|partition|stage)$/.test(h));
  const gi = head.findIndex((h) => /^(group|patient|patient_id|subject|subject_id|source|source_id|video|video_id|series)$/.test(h));
  if (fi < 0 || si < 0) return null;
  const files = { train: [], test: [], val: [] };
  const group = new Map();
  for (const line of lines.slice(1)) {
    const cols = line.split(sep).map((c) => c.trim().replace(/^"|"$/g, ''));
    const s = (cols[si] || '').toLowerCase();
    const key = s.startsWith('tr') ? 'train' : s.startsWith('te') ? 'test' : s.startsWith('va') ? 'val' : null;
    if (!key || !cols[fi]) continue;
    files[key].push(cols[fi]);
    if (gi >= 0 && cols[gi]) group.set(cols[fi], cols[gi].toLowerCase());
  }
  return { files, groupOf: gi >= 0 ? (p) => group.get(p) || stem(p) : null, groupColumn: gi >= 0 ? head[gi] : null };
}

module.exports = { stem, manifestLeakage, parseSplitCsv };
