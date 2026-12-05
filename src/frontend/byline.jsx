import React, { useEffect, useMemo, useState } from 'react';
import ForgeReconciler, {
  Box, Stack, Inline, Heading, Text, Strong, LoadingButton, Select, Label, Spinner, SectionMessage,
  Tabs, TabList, Tab, TabPanel, LineChart, DynamicTable, EmptyState, Range, Link, Lozenge, User, UserGroup, Checkbox, xcss
} from '@forge/react';
import { invoke } from '@forge/bridge';
import { Medallion, Counts, ScoreBar, FindingCard, MetricChips, GradeLozenge, StatTile, pct, when, exposureOf, metricText, METRIC_NAME } from './ui';

const page = xcss({ padding: 'space.300', maxWidth: '980px' });
const section = xcss({ paddingBlockStart: 'space.200' });

function Header({ audit, onReaudit, busy, cached }) {
  return (
    <Stack space="space.200">
      <Inline space="space.250" alignBlock="center">
        <Medallion grade={audit.grade} score={audit.score} />
        <Stack space="space.075" grow="fill">
          <Inline spread="space-between" alignBlock="center">
            <Heading size="medium">Evaluation integrity</Heading>
            <LoadingButton appearance="subtle" isLoading={busy} onClick={onReaudit}>
              Re-audit
            </LoadingButton>
          </Inline>
          <Text>{audit.verdict}</Text>
          <Counts counts={audit.counts} />
          <Text size="small" color="color.text.subtlest">
            {`${audit.title} · version ${audit.version ?? '—'} · audited ${when(audit.auditedAt)}${cached ? ', no edits since' : ''} · engine ${audit.engine}`}
          </Text>
        </Stack>
      </Inline>
      <ScoreBar score={audit.score} />
    </Stack>
  );
}

/** Who is behind the experiment, from Teamwork Graph. Hidden when the graph has nothing. */
function People({ people }) {
  if (!people || (!people.owners.length && !people.contributors.length)) return null;
  return (
    <Inline space="space.300" alignBlock="center" shouldWrap>
      {people.owners.length ? (
        <Inline space="space.100" alignBlock="center">
          <Text size="small" color="color.text.subtle">{people.owners.length > 1 ? 'Owners' : 'Owner'}</Text>
          {people.owners.length > 1 ? (
            <UserGroup>{people.owners.map((u) => <User key={u.accountId} accountId={u.accountId} />)}</UserGroup>
          ) : (
            <User accountId={people.owners[0].accountId} />
          )}
        </Inline>
      ) : null}
      {people.contributors.length ? (
        <Inline space="space.100" alignBlock="center">
          <Text size="small" color="color.text.subtle">Contributors</Text>
          <UserGroup>{people.contributors.map((u) => <User key={u.accountId} accountId={u.accountId} hideDisplayName />)}</UserGroup>
        </Inline>
      ) : null}
      <Text size="small" color="color.text.subtlest">From Teamwork Graph</Text>
    </Inline>
  );
}

function Findings({ audit, links, issueStates, onFileOne, filing }) {
  if (!audit.findings.length) {
    return (
      <EmptyState
        header="No problems found"
        description="The split, protocol and statistics on this page hold up. Holdout re-checks automatically whenever the page changes."
      />
    );
  }
  return (
    <Stack space="space.200">
      {audit.findings.map((f) => (
        <FindingCard
          key={f.id}
          finding={f}
          issueKey={links[f.id]}
          issueState={issueStates[f.id]}
          action={
            onFileOne ? (
              <LoadingButton appearance="subtle" spacing="compact" isLoading={filing === f.id} onClick={() => onFileOne(f.id)}>
                File in Jira
              </LoadingButton>
            ) : null
          }
        />
      ))}
    </Stack>
  );
}

function LeakageMath({ audit }) {
  const ctx = audit.context || {};
  const [k, setK] = useState(ctx.k || 4);
  const [t, setT] = useState(Math.round(((ctx.testFraction || 0.2) * 100)));
  const [acc, setAcc] = useState(Math.round(((audit.headline && audit.headline.value) || 0.95) * 1000) / 10);
  const E = exposureOf(k, t / 100);
  const fresh = E < 0.995 ? Math.max(0, Math.min(1, (acc / 100 - E) / (1 - E))) : null;
  const curve = useMemo(() => Array.from({ length: 16 }, (_, i) => ({ k: i + 1, exposure: Math.round(exposureOf(i + 1, t / 100) * 1000) / 10 })), [t]);

  return (
    <Stack space="space.250">
      <SectionMessage appearance="information" title="Why a random split leaks">
        <Text>
          When every source (a photo, a patient, a video) appears as k near-identical versions and the split is made per item, a test item is exposed if any of its k − 1 siblings landed in training. With test fraction t, the expected share of exposed test items is <Strong>E = 1 − t^(k−1)</Strong>.
        </Text>
      </SectionMessage>
      <Inline space="space.200" shouldWrap>
        <StatTile label="Exposed test items" value={pct(E)} hint={`k = ${k}, test = ${t}%`} icon="warning" />
        <StatTile label="Reported accuracy" value={`${acc.toFixed(1)}%`} hint="what the page claims" icon="graph-line" />
        <StatTile label="Consistent with, on unseen data" value={fresh == null ? 'Unknowable' : pct(fresh)} hint={fresh == null ? 'almost no clean test items left' : 'if copies are classified correctly'} icon="discover" />
      </Inline>
      <Stack space="space.100">
        <Label labelFor="k">{`Versions per source (k): ${k}`}</Label>
        <Range id="k" min={1} max={32} step={1} value={k} onChange={(v) => setK(Number(v))} />
        <Label labelFor="t">{`Test fraction: ${t}%`}</Label>
        <Range id="t" min={5} max={50} step={1} value={t} onChange={(v) => setT(Number(v))} />
        <Label labelFor="a">{`Reported accuracy: ${acc.toFixed(1)}%`}</Label>
        <Range id="a" min={50} max={100} step={0.1} value={acc} onChange={(v) => setAcc(Number(v))} />
      </Stack>
      <LineChart data={curve} xAccessor="k" yAccessor="exposure" title="Exposure grows fast with copies per source" subtitle={`Share of test items with a sibling in training, at ${t}% test`} height={260} />
      {ctx.k ? <Text size="small" color="color.text.subtlest">{`Values preset from the page: k = ${ctx.k}${ctx.testFraction ? `, test = ${pct(ctx.testFraction, 0)}` : ''}${audit.headline ? `, ${METRIC_NAME[audit.headline.name] || audit.headline.name} ${pct(audit.headline.value)}` : ''}.`}</Text> : null}
    </Stack>
  );
}

function History({ history }) {
  if (!history || history.length < 2) {
    return <EmptyState header="Not enough history yet" description="Holdout records a point every time this page changes. Edit the experiment and the trend appears here." />;
  }
  const data = history.map((h, i) => ({ step: h.version != null ? `v${h.version}` : `#${i + 1}`, score: h.score }));
  return (
    <Stack space="space.200">
      <LineChart data={data} xAccessor="step" yAccessor="score" title="Integrity across page versions" height={260} />
      <DynamicTable
        head={{ cells: [{ key: 'v', content: 'Version' }, { key: 'g', content: 'Grade' }, { key: 'c', content: 'Findings' }, { key: 'a', content: 'Audited' }] }}
        rows={[...history].reverse().map((h, i) => ({
          key: `h${i}`,
          cells: [
            { key: 'v', content: h.version != null ? `v${h.version}` : '—' },
            { key: 'g', content: <GradeLozenge grade={h.grade} score={h.score} /> },
            { key: 'c', content: <Counts counts={h.counts} /> },
            { key: 'a', content: when(h.at) }
          ]
        }))}
      />
    </Stack>
  );
}

const SEVERITY_OPTIONS = [
  { label: 'Critical only', value: 'critical' },
  { label: 'Critical and high', value: 'high' },
  { label: 'Critical, high and medium', value: 'medium' },
  { label: 'Everything', value: 'low' }
];

function SendToJira({ audit, links, settings, people, onFiled }) {
  const [projects, setProjects] = useState(null);
  const [project, setProject] = useState(null);
  const [severity, setSeverity] = useState(SEVERITY_OPTIONS[1]);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);
  const owner = people && people.owners && people.owners[0];
  const [assignOwner, setAssignOwner] = useState(true);

  useEffect(() => {
    invoke('listProjects').then((r) => {
      const list = (r && r.projects) || [];
      setProjects(list);
      const def = list.find((p) => p.key === (settings && settings.defaultProject)) || list.find((p) => p.key === audit.spaceKey) || list[0];
      if (def) setProject({ label: `${def.name} (${def.key})`, value: def.key });
    });
  }, []);

  const rank = { critical: 0, high: 1, medium: 2, low: 3 };
  const pending = audit.findings.filter((f) => rank[f.severity] <= rank[severity.value] && !links[f.id]);

  const file = async () => {
    setBusy(true);
    const r = await invoke('fileIssues', { pageId: audit.pageId, projectKey: project.value, minSeverity: severity.value, assignOwner: Boolean(owner && assignOwner) });
    setBusy(false);
    setResult(r);
    onFiled && onFiled();
  };

  if (projects == null) return <Spinner label="Loading Jira projects" />;
  if (!projects.length) return <SectionMessage appearance="warning" title="No Jira project found"><Text>Create a Jira project on this site, or ask an admin for access, then try again.</Text></SectionMessage>;

  return (
    <Stack space="space.200">
      <Text>Turn findings into tracked work. Each issue carries the evidence and the fix, links back to this page, and is closed out by Holdout with a comment once a later version of the page no longer has the problem.</Text>
      <Inline space="space.200" shouldWrap alignBlock="end">
        <Stack space="space.050">
          <Label labelFor="proj">Jira project</Label>
          <Select inputId="proj" options={projects.map((p) => ({ label: `${p.name} (${p.key})`, value: p.key }))} value={project} onChange={setProject} />
        </Stack>
        <Stack space="space.050">
          <Label labelFor="sev">Severity</Label>
          <Select inputId="sev" options={SEVERITY_OPTIONS} value={severity} onChange={setSeverity} />
        </Stack>
        <LoadingButton appearance="primary" isLoading={busy} isDisabled={!project || !pending.length} onClick={file}>
          {pending.length ? `Create ${pending.length} issue${pending.length > 1 ? 's' : ''}` : 'Nothing new to file'}
        </LoadingButton>
      </Inline>
      {owner ? (
        <Inline space="space.100" alignBlock="center">
          <Checkbox name="assign-owner" label="Assign the issues to the experiment owner" isChecked={assignOwner} onChange={() => setAssignOwner(!assignOwner)} />
          <User accountId={owner.accountId} />
        </Inline>
      ) : null}
      {result && result.error ? <SectionMessage appearance="error" title="Could not create issues"><Text>{result.error}</Text></SectionMessage> : null}
      {result && !result.error ? (
        <SectionMessage appearance="success" title={`${result.created.length} issue${result.created.length === 1 ? '' : 's'} created in ${result.projectKey}`}>
          <Stack space="space.050">
            {result.created.map((c) => (
              <Inline key={c.issueKey} space="space.100" alignBlock="center">
                <Lozenge appearance="inprogress">{c.issueKey}</Lozenge>
                <Text>{`${c.checkId} · ${c.title}${c.assignee ? ` · assigned to ${c.assignee}` : ''}`}</Text>
              </Inline>
            ))}
            {result.skipped.length ? <Text size="small" color="color.text.subtle">{`${result.skipped.length} already filed earlier.`}</Text> : null}
          </Stack>
        </SectionMessage>
      ) : null}
    </Stack>
  );
}

function App() {
  const [state, setState] = useState(null);
  const [busy, setBusy] = useState(false);
  const [filing, setFiling] = useState(null);
  const [tab, setTab] = useState(0);

  const load = async (force = false) => {
    setBusy(true);
    const r = await invoke('getPageAudit', { force });
    setState(r);
    setBusy(false);
  };
  useEffect(() => {
    load();
  }, []);

  const fileOne = async (checkId) => {
    const project = state && state.settings && state.settings.defaultProject;
    if (!project) {
      setTab(3);
      return;
    }
    setFiling(checkId);
    await invoke('fileIssues', { pageId: state.audit.pageId, projectKey: project, checkIds: [checkId] });
    setFiling(null);
    load();
  };

  if (!state) {
    return (
      <Box xcss={page}>
        <Inline space="space.150" alignBlock="center">
          <Spinner label="Auditing" />
          <Text>Reading the experiment and running 14 integrity checks…</Text>
        </Inline>
      </Box>
    );
  }
  if (state.error) {
    return (
      <Box xcss={page}>
        <SectionMessage appearance="error" title="Holdout could not audit this page">
          <Text>{state.error}</Text>
        </SectionMessage>
      </Box>
    );
  }
  const { audit, history, links = {}, settings, cached, people } = state;
  const issueStates = {};
  for (const f of Object.keys(links)) issueStates[f] = audit.findings.some((x) => x.id === f) ? 'open' : 'resolved';

  if (!audit.isExperiment && audit.findings.length === 0) {
    return (
      <Box xcss={page}>
        <EmptyState
          header="This page doesn't read like an experiment report"
          description="Holdout audits pages that describe a dataset, a split and results (accuracy, F1, AUC…). Add those details, or use the Holdout dashboard to audit a whole space."
        />
      </Box>
    );
  }

  const resolved = Object.values(issueStates).filter((s) => s === 'resolved').length;

  return (
    <Box xcss={page}>
      <Stack space="space.250">
        <Header audit={audit} cached={cached} busy={busy} onReaudit={() => load(true)} />
        <People people={people} />
        {resolved ? (
          <SectionMessage appearance="success" title={`${resolved} Jira issue${resolved > 1 ? 's' : ''} verified fixed`}>
            <Text>Holdout re-audited this page and commented on the linked issues.</Text>
          </SectionMessage>
        ) : null}
        <Tabs id="holdout-tabs" selected={tab} onChange={(i) => setTab(i)}>
          <TabList>
            <Tab>{`Findings (${audit.findings.length})`}</Tab>
            <Tab>Leakage math</Tab>
            <Tab>{`History (${(history || []).length})`}</Tab>
            <Tab>Send to Jira</Tab>
          </TabList>
          <TabPanel>
            <Box xcss={section}>
              <Findings audit={audit} links={links} issueStates={issueStates} onFileOne={fileOne} filing={filing} />
            </Box>
          </TabPanel>
          <TabPanel>
            <Box xcss={section}>
              <LeakageMath audit={audit} />
            </Box>
          </TabPanel>
          <TabPanel>
            <Box xcss={section}>
              <History history={history} />
            </Box>
          </TabPanel>
          <TabPanel>
            <Box xcss={section}>
              <SendToJira audit={audit} links={links} settings={settings} people={people} onFiled={() => load()} />
            </Box>
          </TabPanel>
        </Tabs>
        {audit.context && audit.context.metrics && audit.context.metrics.length ? (
          <Text size="small" color="color.text.subtlest">
            {`Read from the page: ${audit.context.metrics.slice(0, 6).map(metricText).join(' · ')}${audit.context.manifest ? ` · file lists: ${audit.context.manifest}` : ''}`}
          </Text>
        ) : null}
      </Stack>
    </Box>
  );
}

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
