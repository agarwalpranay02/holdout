'use strict';

const Resolver = require('@forge/resolver').default || require('@forge/resolver');
const confluence = require('./platform/confluence');
const jira = require('./platform/jira');
const graph = require('./platform/graph');
const { makeStore } = require('./platform/store');
const { makeService, brief, forAgent, leakageCalculator, confidenceInterval, explainCheck } = require('./service');
const { catalogue } = require('./engine/checks');

const store = makeStore();
const service = makeService({ confluence, jira, store, graph });

/* ---------- helpers ---------- */

function pageIdFrom(...sources) {
  for (const s of sources) {
    if (!s) continue;
    const id =
      s.pageId ||
      (s.extension && s.extension.content && s.extension.content.id) ||
      (s.content && s.content.id) ||
      (s.context && s.context.confluence && (s.context.confluence.contentId || s.context.confluence.pageId)) ||
      (s.confluence && (s.confluence.contentId || s.confluence.pageId)) ||
      s.contentId;
    if (id) return parsePageRef(id);
  }
  return null;
}

/** Accept a page ID, a page URL, or text containing either. */
function parsePageRef(ref) {
  const s = String(ref).trim();
  const fromUrl = s.match(/\/pages\/(?:edit-v2\/)?(\d{3,})/) || s.match(/[?&]pageId=(\d{3,})/);
  if (fromUrl) return fromUrl[1];
  const digits = s.match(/\b(\d{3,})\b/);
  return digits ? digits[1] : s;
}

const cloudIdFrom = (...sources) => {
  for (const s of sources) if (s && (s.cloudId || (s.context && s.context.cloudId))) return s.cloudId || s.context.cloudId;
  return null;
};

const safe = (fn) => async (...args) => {
  try {
    return await fn(...args);
  } catch (e) {
    console.error(e);
    return { error: e.message || String(e) };
  }
};

/* ---------- UI resolvers ---------- */

const resolver = new Resolver();

resolver.define('getPageAudit', safe(async ({ payload, context }) => {
  const pageId = pageIdFrom(payload, context);
  if (!pageId) return { error: 'Open Holdout from a Confluence page.' };
  const r = await service.audit(pageId, { as: 'user', force: Boolean(payload && payload.force) });
  const people = await service.people(pageId, context && context.cloudId);
  return { ...r, people, links: await store.getLinks(pageId), settings: await store.settings() };
}));

resolver.define('listProjects', safe(async () => ({ projects: await jira.listProjects('user') })));

resolver.define('fileIssues', safe(async ({ payload, context }) => {
  const pageId = pageIdFrom(payload, context);
  const r = await service.fileIssues(pageId, payload.projectKey, {
    minSeverity: payload.minSeverity || 'high',
    checkIds: payload.checkIds || null,
    as: 'user',
    cloudId: context && context.cloudId,
    assignOwner: payload.assignOwner !== false
  });
  if (payload.projectKey) await store.saveSettings({ defaultProject: payload.projectKey });
  return r;
}));

resolver.define('dashboard', safe(async () => service.dashboard()));
resolver.define('history', safe(async ({ payload }) => ({ history: await store.history(payload.pageId) })));
resolver.define('calc', safe(async ({ payload }) => leakageCalculator(payload)));
resolver.define('ci', safe(async ({ payload }) => confidenceInterval(payload)));
resolver.define('catalogue', safe(async () => ({ checks: catalogue().map((c) => ({ ...c, how: explainCheck(c.id).how })) })));
resolver.define('settings', safe(async ({ payload }) => (payload && payload.patch ? store.saveSettings(payload.patch) : store.settings())));
resolver.define('auditSpace', safe(async ({ payload }) => service.auditSpace(payload.spaceKey, { limit: payload.limit || 25 })));
resolver.define('spaces', safe(async () => ({ spaces: (await confluence.listSpaces('user')).map((s) => ({ key: s.key, name: s.name })) })));

resolver.define('issueContext', safe(async ({ context }) => {
  const issueKey = context && context.extension && context.extension.issue && context.extension.issue.key;
  if (!issueKey) return { linked: false };
  return service.issueContext(issueKey, 'user');
}));

exports.resolver = resolver.getDefinitions();

/* ---------- Confluence byline ---------- */

exports.bylineProps = safe(async (payload, context) => {
  const pageId = pageIdFrom(payload, context);
  const a = pageId ? await store.getAudit(pageId) : null;
  if (!a) return { title: 'Holdout: audit', tooltip: 'Check this experiment for leakage and weak evaluation' };
  const mark = { A: '✓', B: '✓', C: '!', D: '⚠', F: '✕' }[a.grade] || '';
  return { title: `Holdout ${a.grade} · ${a.score}`, tooltip: `${mark} ${a.verdict}` };
});

/* ---------- Product event trigger ---------- */

exports.onPageEvent = async (event) => {
  try {
    const pageId = (event && event.content && event.content.id)
      || (event && event.attachment && event.attachment.container && event.attachment.container.type === 'page' && event.attachment.container.id);
    if (!pageId) return;
    if (event.attachment && !/\.(csv|tsv)$/i.test(event.attachment.title || event.attachment.fileName || '.csv')) return;
    const settings = await store.settings();
    if (!settings.autoAudit) return;
    const r = await service.audit(String(pageId), { as: 'app', onlyExperiments: true });
    if (r.audit) console.log(`audited ${pageId}: ${r.audit.grade} ${r.audit.score} (${r.events.length} issue events)`);
  } catch (e) {
    console.error(`auto-audit failed: ${e.message}`);
  }
};

/* ---------- Rovo actions (also exposed as MCP tools) ---------- */

exports.actionAuditPage = safe(async (payload, context) => {
  const pageId = pageIdFrom(payload, payload && payload.context, context);
  if (!pageId) return { error: 'Tell me which page to audit (a page ID or link), or open the agent from the experiment page.' };
  const { audit, history } = await service.audit(pageId, { as: 'user', force: Boolean(payload.force) });
  return forAgent(audit, history, await service.people(pageId, cloudIdFrom(payload, payload && payload.context, context)));
});

exports.actionAuditSpace = safe(async (payload) => service.auditSpace(String(payload.spaceKey || '').toUpperCase(), { limit: Number(payload.limit) || 15 }));

exports.actionFileIssues = safe(async (payload, context) => {
  const pageId = pageIdFrom(payload, payload && payload.context, context);
  if (!pageId) return { error: 'Which experiment page should the issues come from?' };
  const projectKey = String(payload.projectKey || (await store.settings()).defaultProject || '').toUpperCase();
  if (!projectKey) return { error: 'Which Jira project should I file the issues in? Give me its key.' };
  return service.fileIssues(pageId, projectKey, { minSeverity: payload.minSeverity || 'high', as: 'user', cloudId: cloudIdFrom(payload, payload && payload.context, context) });
});

exports.actionListAudits = safe(async () => {
  const d = await service.dashboard();
  return { total: d.total, average: d.average, atRisk: d.atRisk, grades: d.grades, worst: d.pages.slice(0, 10), commonProblems: d.topChecks };
});

exports.actionLeakage = safe(async (payload) => leakageCalculator(payload));
exports.actionConfidence = safe(async (payload) => confidenceInterval(payload));
exports.actionExplain = safe(async (payload) => explainCheck(payload.checkId));

exports._parsePageRef = parsePageRef;
