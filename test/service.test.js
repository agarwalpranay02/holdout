'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { makeService, leakageCalculator, confidenceInterval, explainCheck, forAgent } = require('../src/service');
const { makeStore } = require('../src/platform/store');

const page = (f) => fs.readFileSync(path.join(__dirname, '..', 'demo', 'pages', f), 'utf8');

function memoryKvs() {
  const m = new Map();
  return {
    kvs: {
      get: async (k) => (m.has(k) ? structuredClone(m.get(k)) : undefined),
      set: async (k, v) => void m.set(k, structuredClone(v)),
      query() {
        let prefix = '';
        const q = {
          where: (_p, c) => ((prefix = c.prefix), q),
          limit: () => q,
          cursor: () => q,
          getMany: async () => ({ results: [...m.entries()].filter(([k]) => k.startsWith(prefix)).map(([key, value]) => ({ key, value })) })
        };
        return q;
      }
    },
    WhereConditions: { beginsWith: (prefix) => ({ prefix }) }
  };
}

function setup(storage, { graph = null } = {}) {
  const state = { storage, version: 1, comments: [], issues: [], props: {} };
  const confluence = {
    getPage: async (id) => ({ id: String(id), title: 'EXP-014 Leaf v3', storage: state.storage, version: state.version, spaceKey: 'ML', url: 'https://x/wiki/p/1' }),
    getSplitManifest: async () => null,
    visiblePageIds: async (ids) => new Set(ids.filter((id) => id !== 'secret')),
    getSpaceByKey: async () => ({ id: '9', key: 'ML', name: 'ML' }),
    listSpacePages: async () => [{ id: '1', title: 'EXP-014', storage: state.storage, version: 1 }, { id: '2', title: 'Offsite', storage: '<p>lunch</p>', version: 1 }]
  };
  const jira = {
    createIssue: async (f) => {
      const key = `ML-${state.issues.length + 1}`;
      state.issues.push({ key, ...f });
      return { key, id: String(state.issues.length), type: 'Bug', assigned: Boolean(f.assigneeAccountId) };
    },
    addRemoteLink: async () => ({}),
    setIssueProperty: async (key, k, v) => void (state.props[key] = structuredClone(v)),
    getIssueProperty: async (key) => (state.props[key] ? structuredClone(state.props[key]) : null),
    addComment: async (key, body) => state.comments.push({ key, body })
  };
  const store = makeStore(memoryKvs());
  const svc = makeService({ confluence, jira, store, graph, log: { warn() {} } });
  return { svc, state, store };
}

test('audit is cached per page version and re-run on edit', async () => {
  const { svc, state } = setup(page('01-leaf-v3.html'));
  const a = await svc.audit('1');
  assert.equal(a.cached, false);
  assert.equal((await svc.audit('1')).cached, true);
  state.version = 2;
  assert.equal((await svc.audit('1')).cached, false);
});

test('filing issues is idempotent and only files high+ by default', async () => {
  const { svc, state } = setup(page('01-leaf-v3.html'));
  const r1 = await svc.fileIssues('1', 'ML');
  assert.equal(r1.created.length, 3);
  assert.ok(r1.created.every((c) => ['critical', 'high'].includes(c.severity)));
  const r2 = await svc.fileIssues('1', 'ML');
  assert.equal(r2.created.length, 0);
  assert.equal(r2.skipped.length, 3);
  assert.ok(state.issues[0].labels.includes('holdout'));
  assert.equal(state.issues[0].description.type, 'doc');
});

test('fixing the page resolves the linked Jira issues, regressions reopen them', async () => {
  const { svc, state, store } = setup(page('01-leaf-v3.html'));
  await svc.fileIssues('1', 'ML');
  state.storage = page('04-leaf-v4.html');
  state.version = 2;
  const r = await svc.audit('1');
  assert.equal(r.audit.grade, 'A');
  assert.equal(r.events.filter((e) => e.event === 'resolved').length, 3);
  assert.equal(state.comments.length, 3);
  assert.equal((await store.getIssueLink('ML-1')).state, 'resolved');
  state.storage = page('01-leaf-v3.html');
  state.version = 3;
  const back = await svc.audit('1');
  assert.equal(back.events.filter((e) => e.event === 'regressed').length, 3);
  assert.equal((await store.history('1')).length, 3);
  assert.equal(state.props['ML-1'].state, 'open');
  assert.equal(state.props['ML-1'].trail.length, 3);
});

test('the Jira panel reads the link from the issue and audits live', async () => {
  const { svc, state } = setup(page('01-leaf-v3.html'));
  await svc.fileIssues('1', 'ML');
  let ctx = await svc.issueContext('ML-1');
  assert.equal(ctx.linked, true);
  assert.equal(ctx.resolved, false);
  state.storage = page('04-leaf-v4.html');
  ctx = await svc.issueContext('ML-1');
  assert.equal(ctx.resolved, true);
  assert.equal((await svc.issueContext('ML-99')).linked, false);
});

test('space audit skips non-experiment pages and dashboard aggregates', async () => {
  const { svc } = setup(page('02-brain-mri.html'));
  const r = await svc.auditSpace('ML');
  assert.equal(r.audited, 1);
  const d = await svc.dashboard();
  assert.equal(d.total, 1);
  await svc.audit('secret');
  assert.equal((await svc.dashboard()).total, 1, 'pages the viewer cannot see are hidden');
  assert.equal(d.atRisk, 1);
  assert.ok(d.topChecks.some((c) => c.id === 'HO-103'));
});

test('background audits ignore pages that are not experiments', async () => {
  const { svc } = setup('<p>Team offsite agenda</p>');
  const r = await svc.audit('5', { as: 'app', onlyExperiments: true });
  assert.equal(r.audit, null);
});

test('leakage calculator reproduces the paper and accepts percentages', () => {
  const r = leakageCalculator({ versionsPerSample: 4, testFraction: 20, reportedAccuracy: 98.2 });
  assert.equal(r.exposurePct, '99.2%');
  assert.equal(r.freshIdentifiable, true);
  const r2 = leakageCalculator({ versionsPerSample: 2, testFraction: 0.2, reportedAccuracy: 0.9 });
  assert.ok(Math.abs(r2.freshAccuracy - 0.5) < 1e-9);
  assert.throws(() => leakageCalculator({ versionsPerSample: 0, testFraction: 0.2 }));
});

test('confidence interval and check explanations', () => {
  const ci = confidenceInterval({ accuracy: 96.4, testSize: 394 });
  assert.ok(ci.ci95[0] < 0.964 && ci.ci95[1] > 0.964);
  assert.ok(explainCheck('ho-102').how.includes('1 - t^(k-1)'));
  assert.ok(explainCheck('nope').error);
});

test('attaching or replacing a split manifest re-runs a cached audit', async () => {
  const csv = ['path,patient_id,split', ...Array.from({ length: 12 }, (_, i) => `p${i % 4}_slice${i}.png,P${i % 4},${i % 3 === 0 ? 'test' : 'train'}`)].join('\n');
  let attached = null;
  const st = { storage: page('02-brain-mri.html'), version: 1 };
  const confluence = {
    getPage: async (id) => ({ id: String(id), title: 'EXP-021', storage: st.storage, version: st.version, spaceKey: 'ML', url: 'https://x/wiki/p/2' }),
    findSplitManifest: async () => attached,
    downloadManifest: async () => ({ name: 'split.csv', text: csv }),
    getSplitManifest: async () => (attached ? { name: 'split.csv', text: csv } : null)
  };
  const store = makeStore(memoryKvs());
  const svc2 = makeService({ confluence, jira: {}, store, log: { warn() {} } });
  const first = await svc2.audit('2');
  assert.equal(first.cached, false);
  assert.equal(first.audit.context.manifest, null);
  assert.equal((await svc2.audit('2')).cached, true);
  attached = { id: '77', title: 'split.csv', version: 1, link: '/download/split.csv' };
  const second = await svc2.audit('2');
  assert.equal(second.cached, false);
  assert.ok(second.audit.context.manifest, 'manifest is used once attached');
  assert.equal((await svc2.audit('2')).cached, true);
  attached = { ...attached, version: 2 };
  assert.equal((await svc2.audit('2')).cached, false);
});

test('Teamwork Graph: issues are assigned to the page owner, and the agent sees the people', async () => {
  const calls = [];
  const graph = {
    pagePeople: async (cloudId, pageId) => {
      calls.push([cloudId, pageId]);
      return { owners: [{ accountId: 'acc-owner', name: 'Pranay' }], contributors: [{ accountId: 'acc-2', name: 'Asha' }], source: 'Teamwork Graph' };
    }
  };
  const { svc, state } = setup(page('01-leaf-v3.html'), { graph });
  const r = await svc.fileIssues('1', 'ML', { cloudId: 'cloud-1' });
  assert.deepEqual(calls[0], ['cloud-1', '1']);
  assert.ok(state.issues.length > 0);
  assert.ok(state.issues.every((i) => i.assigneeAccountId === 'acc-owner'));
  assert.ok(r.created.every((c) => c.assignee === 'Pranay'));

  // Opting out, or no cloud context, files unassigned.
  const { svc: svc2, state: s2 } = setup(page('03-churn.html'), { graph });
  await svc2.fileIssues('1', 'ML', { cloudId: 'cloud-1', assignOwner: false });
  assert.ok(s2.issues.every((i) => !i.assigneeAccountId));
  assert.equal(await svc2.people('1', null), null);

  const { audit } = await svc.audit('1');
  const agent = forAgent(audit, [], await svc.people('1', 'cloud-1'));
  assert.deepEqual(agent.people.owners, ['Pranay']);
});
