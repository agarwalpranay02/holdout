'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { exposure, freshAccuracy, wilson, pct, meanStd } = require('../src/engine/stats');
const { stem, manifestLeakage, parseSplitCsv } = require('../src/engine/manifest');
const { parseExperiment, extractMetrics } = require('../src/engine/parse');
const { auditPage } = require('../src/engine/audit');
const { catalogue } = require('../src/engine/checks');

const page = (f) => fs.readFileSync(path.join(__dirname, '..', 'demo', 'pages', f), 'utf8');

test('exposure matches the AugLeak paper (k=4, 20% test -> 99.2%)', () => {
  assert.equal(Number(exposure(4, 0.2).toFixed(3)), 0.992);
  assert.equal(exposure(1, 0.2), 0);
  assert.throws(() => exposure(0, 0.2));
});

test('fresh accuracy is recovered when identifiable and refused when not', () => {
  const r = freshAccuracy(0.9, 0.5, 1);
  assert.equal(Number(r.value.toFixed(3)), 0.8);
  assert.equal(freshAccuracy(0.98, 0.999).identifiable, false);
});

test('Wilson interval is sane', () => {
  const ci = wilson(0.9, 100);
  assert.ok(ci.low < 0.9 && ci.high > 0.9 && ci.high < 1);
  assert.equal(wilson(0.9, 0), null);
});

test('percent formatting never prints 100% for less than one', () => {
  assert.equal(pct(0.992), '99.2%');
  assert.equal(pct(0.99999), '>99.99%');
  assert.equal(pct(1), '100.0%');
  assert.equal(pct(null), 'n/a');
});

test('meanStd', () => {
  const r = meanStd([1, 2, 3]);
  assert.equal(r.mean, 2);
  assert.equal(r.std, 1);
});

test('stems strip augmentation and frame suffixes but keep source ids', () => {
  assert.equal(stem('train/a/leaf_0042_flip.jpg'), 'leaf_0042');
  assert.equal(stem('leaf_0042_v3_bright2.jpg'), 'leaf_0042');
  assert.equal(stem('clip17_frame_0031.png'), 'clip17');
  assert.equal(stem('IMG_3321 (2).JPG'), 'img_3321');
  assert.equal(stem('img_12.jpg'), 'img_12');
  assert.notEqual(stem('leaf_0042.jpg'), stem('leaf_0043.jpg'));
});

test('manifest leakage counts exposed test files', () => {
  const r = manifestLeakage({ train: ['a_1.jpg', 'a_1_flip.jpg', 'b_2.jpg'], test: ['a_1_rot90.jpg', 'c_3.jpg', 'b_2.jpg'] });
  assert.equal(r.exposedTest, 2);
  assert.equal(r.exactTest, 1);
  assert.equal(r.testCount, 3);
});

test('CSV manifests with a patient column group by patient', () => {
  const csv = 'path,split,patient_id\np1_a.png,train,P1\np1_b.png,test,P1\np2_a.png,test,P2\n';
  const m = parseSplitCsv(csv);
  const r = manifestLeakage(m.files, { groupOf: m.groupOf });
  assert.equal(r.exposedTest, 1);
});

test('metric extraction handles both word orders and ignores CI levels', () => {
  const ms = extractMetrics(['We reach 98.2% accuracy, up from 91.0%.', 'External: 74.8% accuracy (95% CI 71.2%-78.1%).', 'Model Accuracy Macro-F1'], []);
  const vals = ms.map((m) => m.value);
  assert.ok(vals.includes(0.982));
  assert.ok(vals.includes(0.748));
  assert.ok(!vals.includes(0.95));
  assert.ok(!vals.includes(1));
});

test('parser reads split ratio, k and test size', () => {
  const r = parseExperiment(page('01-leaf-v3.html'));
  assert.equal(r.facts.k.value, 8);
  assert.equal(r.facts.testFraction.value, 0.2);
  assert.equal(r.facts.testSize.value, 2720);
  assert.ok(r.isExperiment);
});

test('leaky leaf page fails with measured and estimated leakage', () => {
  const a = auditPage({ id: '1', title: 'v3', storage: page('01-leaf-v3.html') });
  assert.equal(a.grade, 'F');
  const ids = a.findings.map((f) => f.id);
  for (const id of ['HO-101', 'HO-102', 'HO-105']) assert.ok(ids.includes(id), id);
  const f = a.findings.find((x) => x.id === 'HO-102');
  assert.ok(f.metrics.exposure > 0.999);
});

test('patient-level leakage is caught on the MRI page', () => {
  const a = auditPage({ id: '2', title: 'mri', storage: page('02-brain-mri.html') });
  assert.ok(a.findings.some((f) => f.id === 'HO-103' && f.severity === 'critical'));
  assert.ok(['D', 'F'].includes(a.grade));
});

test('oversampling before the split is critical', () => {
  const a = auditPage({ id: '3', title: 'churn', storage: page('03-churn.html') });
  const f = a.findings.find((x) => x.id === 'HO-106');
  assert.equal(f.severity, 'critical');
  assert.ok(a.findings.some((x) => x.id === 'HO-203'));
});

test('the fixed experiment passes cleanly', () => {
  const a = auditPage({ id: '4', title: 'v4', storage: page('04-leaf-v4.html') });
  assert.equal(a.grade, 'A');
  assert.equal(a.findings.filter((f) => ['critical', 'high'].includes(f.severity)).length, 0);
});

test('non-experiment pages are not treated as experiments', () => {
  const r = parseExperiment('<p>Team offsite agenda: lunch at 1pm, retro at 3pm.</p>');
  assert.equal(r.isExperiment, false);
});

test('catalogue ids are unique', () => {
  const ids = catalogue().map((c) => c.id);
  assert.equal(new Set(ids).size, ids.length);
});
