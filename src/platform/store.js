'use strict';

/**
 * Persistence on Forge KVS. Keys:
 *   audit:<pageId>   latest audit (full findings)
 *   hist:<pageId>    last 30 {at, version, score, grade, counts}
 *   link:<pageId>    { [checkId]: issueKey } for issues filed from this page
 *   issue:<issueKey> { pageId, checkId, title, state }
 *   settings         { autoAudit, defaultProject }
 */

const HISTORY = 30;

function kvsModule() {
  const m = require('@forge/kvs');
  return { kvs: m.kvs || m.default, WhereConditions: m.WhereConditions };
}

function makeStore(backend) {
  const b = backend || kvsModule();
  const { kvs } = b;

  return {
    async getAudit(pageId) {
      return (await kvs.get(`audit:${pageId}`)) || null;
    },
    async saveAudit(audit) {
      const hist = (await kvs.get(`hist:${audit.pageId}`)) || [];
      const last = hist[hist.length - 1];
      const point = { at: audit.auditedAt, version: audit.version, score: audit.score, grade: audit.grade, counts: audit.counts };
      // Do not stack identical points from repeated views of the same version.
      if (!last || last.version !== point.version || last.score !== point.score) hist.push(point);
      while (hist.length > HISTORY) hist.shift();
      await kvs.set(`audit:${audit.pageId}`, audit);
      await kvs.set(`hist:${audit.pageId}`, hist);
      return hist;
    },
    async history(pageId) {
      return (await kvs.get(`hist:${pageId}`)) || [];
    },
    async listAudits(limit = 100) {
      const out = [];
      let cursor;
      do {
        let q = kvs.query().where('key', b.WhereConditions.beginsWith('audit:')).limit(Math.min(50, limit - out.length));
        if (cursor) q = q.cursor(cursor);
        const page = await q.getMany();
        for (const r of page.results || []) out.push(r.value);
        cursor = page.nextCursor;
      } while (cursor && out.length < limit);
      return out;
    },
    async getLinks(pageId) {
      return (await kvs.get(`link:${pageId}`)) || {};
    },
    async saveLink(pageId, checkId, issueKey, title) {
      const links = (await kvs.get(`link:${pageId}`)) || {};
      links[checkId] = issueKey;
      await kvs.set(`link:${pageId}`, links);
      await kvs.set(`issue:${issueKey}`, { pageId, checkId, title, state: 'open' });
    },
    async getIssueLink(issueKey) {
      return (await kvs.get(`issue:${issueKey}`)) || null;
    },
    async setIssueState(issueKey, state) {
      const v = (await kvs.get(`issue:${issueKey}`)) || null;
      if (v) await kvs.set(`issue:${issueKey}`, { ...v, state });
    },
    async settings() {
      return { autoAudit: true, defaultProject: null, ...((await kvs.get('settings')) || {}) };
    },
    async saveSettings(patch) {
      const s = { autoAudit: true, defaultProject: null, ...((await kvs.get('settings')) || {}), ...patch };
      await kvs.set('settings', s);
      return s;
    }
  };
}

module.exports = { makeStore };
