import React, { useEffect, useMemo, useState } from 'react';
import ForgeReconciler, {
  Box, Stack, Inline, Heading, Text, Strong, LoadingButton, Select, Label, Spinner, SectionMessage, EmptyState,
  Tabs, TabList, Tab, TabPanel, DonutChart, HorizontalBarChart, LineChart, DynamicTable, Range, Link, Code, Lozenge, xcss
} from '@forge/react';
import { invoke } from '@forge/bridge';
import { GradeLozenge, SeverityLozenge, StatTile, Counts, pct, when, exposureOf } from './ui';

const page = xcss({ padding: 'space.400', maxWidth: '1200px' });
const panel = xcss({
  backgroundColor: 'elevation.surface.raised',
  boxShadow: 'elevation.shadow.raised',
  borderRadius: 'border.radius.200',
  padding: 'space.250'
});
const hero = xcss({
  backgroundColor: 'color.background.discovery',
  borderRadius: 'border.radius.300',
  padding: 'space.300'
});

const pad = xcss({ paddingBlockStart: 'space.250' });

const GRADE_COLORS = { A: '#22A06B', B: '#6A9A23', C: '#B38600', D: '#E56910', F: '#C9372C' };
const GRADE_ORDER = ['A', 'B', 'C', 'D', 'F'];
const SEV_LABEL = { critical: 'Critical', high: 'High', medium: 'Medium', low: 'Low' };
const SEV_COLORS = { critical: '#C9372C', high: '#E56910', medium: '#B38600', low: '#8590A2' };

function PagesTable({ pages }) {
  return (
    <DynamicTable
      rowsPerPage={10}
      defaultSortKey="score"
      defaultSortOrder="ASC"
      head={{
        cells: [
          { key: 'grade', content: 'Grade', isSortable: true },
          { key: 'title', content: 'Experiment', isSortable: true },
          { key: 'claim', content: 'Headline claim' },
          { key: 'findings', content: 'Findings' },
          { key: 'top', content: 'Most serious problem' },
          { key: 'score', content: 'Score', isSortable: true },
          { key: 'at', content: 'Audited' }
        ]
      }}
      rows={pages.map((p) => ({
        key: p.pageId,
        cells: [
          { key: p.grade, content: <GradeLozenge grade={p.grade} /> },
          { key: p.title, content: p.url ? <Link href={p.url} openNewTab>{p.title}</Link> : p.title },
          { key: 'c', content: p.headline || '—' },
          { key: 'f', content: <Counts counts={p.counts} /> },
          { key: 't', content: p.topFindings && p.topFindings[0] ? <Text size="small">{p.topFindings[0]}</Text> : <Text size="small" color="color.text.subtlest">—</Text> },
          { key: p.score, content: <Strong>{String(p.score)}</Strong> },
          { key: p.auditedAt, content: when(p.auditedAt) }
        ]
      }))}
      emptyView={<Text>No experiments audited yet.</Text>}
    />
  );
}

function Overview({ data, onGoAudit }) {
  if (!data) return <Spinner label="Loading" />;
  if (data.error) return <SectionMessage appearance="error" title="Could not load"><Text>{data.error}</Text></SectionMessage>;
  if (!data.total) {
    return (
      <EmptyState
        header="No experiments audited yet"
        description="Holdout audits experiment pages automatically when they are created or edited. You can also audit a whole space now."
        primaryAction={<LoadingButton appearance="primary" onClick={onGoAudit}>Audit a space</LoadingButton>}
      />
    );
  }
  const donut = GRADE_ORDER.filter((g) => data.grades[g] > 0).map((g) => ({ grade: `Grade ${g}`, count: data.grades[g] }));
  const donutPalette = GRADE_ORDER.map((g) => ({ key: `Grade ${g}`, value: GRADE_COLORS[g] }));
  const bars = data.topChecks.map((c) => ({ check: `${c.id} ${c.title}`, pages: c.count, severity: SEV_LABEL[c.severity] || 'Low' })).reverse();
  const barPalette = Object.entries(SEV_LABEL).map(([k, label]) => ({ key: label, value: SEV_COLORS[k] }));
  const share = data.total ? data.atRisk / data.total : 0;

  return (
    <Stack space="space.300">
      <Inline space="space.200" shouldWrap>
        <StatTile label="Experiments audited" value={String(data.total)} hint="pages with results" icon="page" />
        <StatTile label="Average integrity" value={data.average == null ? '—' : `${data.average}/100`} hint="100 means no findings" icon="graph-line" />
        <StatTile label="At risk" value={String(data.atRisk)} hint={`${pct(share, 0)} with a critical finding`} icon="warning" />
        <StatTile label="Critical findings" value={String(data.bySeverity.critical)} hint={`${data.bySeverity.high} high · ${data.bySeverity.medium} medium`} icon="error" />
      </Inline>
      {data.atRisk ? (
        <SectionMessage appearance="warning" title={`${data.atRisk} reported result${data.atRisk > 1 ? 's' : ''} may not measure generalisation`}>
          <Text>These pages have a critical finding: leakage between training and test, or a test set used to tune the model. Treat their headline numbers as unverified until the findings are fixed.</Text>
        </SectionMessage>
      ) : null}
      <Inline space="space.300" shouldWrap alignBlock="start">
        <Box xcss={panel}>
          <DonutChart data={donut} labelAccessor="grade" valueAccessor="count" colorAccessor="grade" colorPalette={donutPalette} title="Grades" subtitle="Across all audited experiments" width={300} height={300} />
        </Box>
        <Box xcss={panel}>
          {bars.length ? (
            <HorizontalBarChart data={bars} xAccessor="check" yAccessor="pages" colorAccessor="severity" colorPalette={barPalette} title="Most common problems" subtitle="Number of pages with each finding" width={520} height={300} />
          ) : (
            <EmptyState header="No problems found" description="Every audited experiment passed all checks." />
          )}
        </Box>
      </Inline>
      <Box xcss={panel}>
        <Stack space="space.150">
          <Heading size="small">Experiments, weakest first</Heading>
          <PagesTable pages={data.pages} />
        </Stack>
      </Box>
    </Stack>
  );
}

function Calculator() {
  const [k, setK] = useState(4);
  const [t, setT] = useState(20);
  const [acc, setAcc] = useState(98.2);
  const [copy, setCopy] = useState(98.5);
  const E = exposureOf(k, t / 100);
  const raw = E < 0.995 ? (acc / 100 - E * (copy / 100)) / (1 - E) : null;
  const inRange = raw != null && raw >= 0 && raw <= 1;
  const fresh = inRange ? raw : null;
  const unseenHint = raw == null
    ? 'too few clean items to tell'
    : inRange
      ? `estimated from the ${pct(1 - E)} of test items with no sibling`
      : raw < 0 ? 'reported is below what the copies alone would score' : 'reported is above what the copies allow';
  const curve = useMemo(() => {
    const rows = [];
    for (const tt of [10, 20, 30]) for (let kk = 1; kk <= 12; kk++) rows.push({ k: kk, exposure: Math.round(exposureOf(kk, tt / 100) * 1000) / 10, split: `${tt}% test` });
    return rows;
  }, []);

  return (
    <Stack space="space.300">
      <Box xcss={hero}>
        <Stack space="space.100">
          <Heading size="medium">How much of a random split is really new?</Heading>
          <Text>
            Datasets often hold several near-identical versions of each source: augmented copies of a photo, frames of a video, slices of a patient. Split per item, and a test item is exposed if any sibling landed in training. Expected exposure: <Strong>E = 1 − t^(k−1)</Strong>. The reported score then mixes memory with generalisation: reported = E·(accuracy on copies) + (1 − E)·(accuracy on unseen data).
          </Text>
        </Stack>
      </Box>
      <Inline space="space.200" shouldWrap>
        <StatTile label="Exposed test items" value={pct(E)} hint={`k = ${k}, test = ${t}%`} icon="warning" />
        <StatTile label="Clean test items left" value={pct(1 - E)} hint="no sibling in training" icon="check-circle" />
        <StatTile label="Accuracy on unseen data" value={raw == null ? 'Unknowable' : inRange ? pct(fresh) : 'Inconsistent'} hint={unseenHint} icon="discover" />
        <StatTile label="Overstatement" value={fresh == null ? '—' : `${(acc - fresh * 100).toFixed(1)} pts`} hint="reported minus unseen" icon="graph-bar" />
      </Inline>
      <Inline space="space.400" shouldWrap alignBlock="start">
        <Box xcss={panel}>
          <Stack space="space.150">
            <Label labelFor="ck">{`Versions per source (k): ${k}`}</Label>
            <Range id="ck" min={1} max={32} step={1} value={k} onChange={(v) => setK(Number(v))} />
            <Label labelFor="ct">{`Test fraction: ${t}%`}</Label>
            <Range id="ct" min={5} max={50} step={1} value={t} onChange={(v) => setT(Number(v))} />
            <Label labelFor="ca">{`Reported accuracy: ${acc.toFixed(1)}%`}</Label>
            <Range id="ca" min={50} max={100} step={0.1} value={acc} onChange={(v) => setAcc(Number(v))} />
            <Label labelFor="cc">{`Accuracy on exposed copies: ${copy}%`}</Label>
            <Range id="cc" min={50} max={100} step={0.5} value={copy} onChange={(v) => setCopy(Number(v))} />
          </Stack>
        </Box>
        <Box xcss={panel}>
          <LineChart data={curve} xAccessor="k" yAccessor="exposure" colorAccessor="split" title="Exposure by copies per source" subtitle="Percent of test items with a sibling in training" width={560} height={300} />
        </Box>
      </Inline>
      <Text size="small" color="color.text.subtlest">Worked example from the AugLeak study: 4 versions per photo and a 20% test split expose 99.2% of test images.</Text>
    </Stack>
  );
}

function AuditSpace({ onDone }) {
  const [spaces, setSpaces] = useState(null);
  const [space, setSpace] = useState(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);
  useEffect(() => {
    invoke('spaces').then((r) => setSpaces((r && r.spaces) || []));
  }, []);
  const run = async () => {
    setBusy(true);
    setResult(null);
    const r = await invoke('auditSpace', { spaceKey: space.value, limit: 25 });
    setResult(r);
    setBusy(false);
    onDone && onDone();
  };
  if (spaces == null) return <Spinner label="Loading spaces" />;
  return (
    <Stack space="space.250">
      <Text>Holdout reads every page in the space, picks out the ones that report experiment results, and audits each one. Pages you cannot see are skipped.</Text>
      <Inline space="space.200" alignBlock="end" shouldWrap>
        <Stack space="space.050">
          <Label labelFor="space">Space</Label>
          <Select inputId="space" options={spaces.map((s) => ({ label: `${s.name} (${s.key})`, value: s.key }))} value={space} onChange={setSpace} placeholder="Choose a space" />
        </Stack>
        <LoadingButton appearance="primary" isLoading={busy} isDisabled={!space} onClick={run}>
          Audit space
        </LoadingButton>
      </Inline>
      {result && result.error ? <SectionMessage appearance="error" title="Audit failed"><Text>{result.error}</Text></SectionMessage> : null}
      {result && !result.error ? (
        <Stack space="space.150">
          <SectionMessage appearance={result.pages.some((p) => p.counts.critical) ? 'warning' : 'success'} title={`${result.audited} experiment page${result.audited === 1 ? '' : 's'} audited in ${result.space.name}`}>
            <Text>{result.audited ? `Weakest: ${result.pages[0].title} (${result.pages[0].grade}, ${result.pages[0].score}/100).` : 'No pages in this space report experiment results.'}</Text>
          </SectionMessage>
          {result.audited ? <PagesTable pages={result.pages} /> : null}
        </Stack>
      ) : null}
    </Stack>
  );
}

function Checks() {
  const [checks, setChecks] = useState(null);
  useEffect(() => {
    invoke('catalogue').then((r) => setChecks((r && r.checks) || []));
  }, []);
  if (!checks) return <Spinner label="Loading checks" />;
  return (
    <Stack space="space.200">
      <Text>Every check is deterministic: the same page always gets the same result, and each finding quotes the sentence it is based on. The Rovo agent explains findings and files the fixes; it never invents them.</Text>
      <DynamicTable
        head={{ cells: [{ key: 'id', content: 'Check' }, { key: 'sev', content: 'Severity' }, { key: 'cat', content: 'Area' }, { key: 'how', content: 'What it looks for' }] }}
        rows={checks.map((c) => ({
          key: c.id,
          cells: [
            { key: 'id', content: <Stack space="space.050"><Code>{c.id}</Code><Text size="small"><Strong>{c.title}</Strong></Text></Stack> },
            { key: 'sev', content: <SeverityLozenge severity={c.severity} /> },
            { key: 'cat', content: c.category },
            { key: 'how', content: <Text size="small">{c.how}</Text> }
          ]
        }))}
      />
    </Stack>
  );
}

function App() {
  const [tab, setTab] = useState(0);
  const [data, setData] = useState(null);
  const load = () => invoke('dashboard').then(setData);
  useEffect(() => {
    load();
  }, []);
  return (
    <Box xcss={page}>
      <Stack space="space.300">
        <Stack space="space.075">
          <Inline space="space.150" alignBlock="center">
            <Heading size="xlarge">Holdout</Heading>
            <Lozenge appearance="new">Evaluation integrity</Lozenge>
          </Inline>
          <Text color="color.text.subtle">Catches leakage and weak evaluation in ML experiment reports before a number ships, then tracks the fix in Jira.</Text>
        </Stack>
        <Tabs id="dash" selected={tab} onChange={setTab}>
          <TabList>
            <Tab>Overview</Tab>
            <Tab>Leakage calculator</Tab>
            <Tab>Audit a space</Tab>
            <Tab>Checks</Tab>
          </TabList>
          <TabPanel>
            <Box xcss={pad}>
              <Overview data={data} onGoAudit={() => setTab(2)} />
            </Box>
          </TabPanel>
          <TabPanel>
            <Box xcss={pad}>
              <Calculator />
            </Box>
          </TabPanel>
          <TabPanel>
            <Box xcss={pad}>
              <AuditSpace onDone={load} />
            </Box>
          </TabPanel>
          <TabPanel>
            <Box xcss={pad}>
              <Checks />
            </Box>
          </TabPanel>
        </Tabs>
      </Stack>
    </Box>
  );
}

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
