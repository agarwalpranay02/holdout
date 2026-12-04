'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { auditPage } = require('../src/engine/audit');
const { toStorage, toText } = require('../web/src/convert');

const dir = path.join(__dirname, '..', 'demo', 'pages');

test('web app: reports round-trip through Markdown with identical audits', () => {
  for (const f of fs.readdirSync(dir)) {
    const html = fs.readFileSync(path.join(dir, f), 'utf8');
    const a = auditPage({ id: '1', title: f, storage: html });
    const b = auditPage({ id: '1', title: f, storage: toStorage(toText(html)) });
    assert.equal(b.score, a.score, f);
    assert.deepEqual(b.findings.map((x) => x.id), a.findings.map((x) => x.id), f);
  }
});

test('web app: plain text with fenced file lists is measured', () => {
  const text = [
    'We randomly split the augmented images 80/20. Accuracy 97.5% on the test set.',
    '```train files',
    'a/img_001.jpg',
    'a/img_002_flip.jpg',
    '```',
    '```test files',
    'a/img_001_rot90.jpg',
    'a/img_009.jpg',
    '```'
  ].join('\n');
  const a = auditPage({ id: 'w', title: 'pasted', storage: toStorage(text) });
  const f = a.findings.find((x) => x.id === 'HO-101');
  assert.ok(f, 'overlap measured from fenced lists');
  assert.equal(f.metrics.exposedTest, 1);
});
