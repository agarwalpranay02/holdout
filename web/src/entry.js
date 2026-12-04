'use strict';
// Browser build of the Holdout engine. The same code runs inside the Forge app.
const { auditPage, ENGINE_VERSION } = require('../../src/engine/audit');
const { parseSplitCsv } = require('../../src/engine/manifest');
const { exposure, freshAccuracy, wilson, pct } = require('../../src/engine/stats');
const { catalogue } = require('../../src/engine/checks');
const { explainCheck } = require('../../src/service');
const { toStorage, toText } = require('./convert');

/** Audit a report written as plain text, Markdown or Confluence storage HTML. */
function auditText(text, { title = 'Pasted report', csv = null, csvName = 'split.csv' } = {}) {
  const storage = toStorage(text);
  let manifest = null;
  if (csv) {
    const parsed = parseSplitCsv(csv);
    if (parsed) manifest = { files: parsed.files, groupOf: parsed.groupOf, groupColumn: parsed.groupColumn, source: `attachment ${csvName}` };
  }
  return { audit: auditPage({ id: 'web', title, storage }, { manifest }), manifestRead: Boolean(manifest), manifestTried: Boolean(csv) };
}

const checks = () => catalogue().map((c) => ({ ...c, how: explainCheck(c.id).how }));

module.exports = { auditText, toStorage, toText, exposure, freshAccuracy, wilson, pct, checks, ENGINE_VERSION };
