import React, { useEffect, useState } from 'react';
import ForgeReconciler, { Box, Stack, Inline, Heading, Text, Spinner, SectionMessage, EmptyState, LineChart, Link, xcss } from '@forge/react';
import { invoke } from '@forge/bridge';
import { FindingCard, GradeLozenge, when } from './ui';

const wrap = xcss({ paddingBlock: 'space.100' });

function App() {
  const [s, setS] = useState(null);
  useEffect(() => {
    invoke('issueContext').then(setS);
  }, []);

  if (!s) return <Spinner label="Checking the experiment" />;
  if (s.error) return <SectionMessage appearance="error" title="Holdout"><Text>{s.error}</Text></SectionMessage>;
  if (!s.linked) {
    return (
      <EmptyState
        header="No Holdout finding on this issue"
        description="Issues created from a Holdout audit show the evidence here, and are verified automatically when the experiment page is fixed."
      />
    );
  }
  const a = s.audit;
  const data = (s.history || []).map((h, i) => ({ step: h.version != null ? `v${h.version}` : `#${i + 1}`, score: h.score }));

  return (
    <Box xcss={wrap}>
      <Stack space="space.200">
        {s.resolved ? (
          <SectionMessage appearance="success" title="Fixed and verified">
            <Text>{`The latest version of the experiment page no longer triggers ${s.checkId}. Holdout checked it ${when(a.auditedAt)}.`}</Text>
          </SectionMessage>
        ) : (
          <SectionMessage appearance="warning" title="Still present in the latest version">
            <Text>{`${s.checkId} still applies. Holdout will comment here as soon as a page edit resolves it.`}</Text>
          </SectionMessage>
        )}
        <Inline space="space.150" alignBlock="center" shouldWrap>
          <Heading size="xsmall">Experiment</Heading>
          {a.url ? <Link href={a.url} openNewTab>{a.title}</Link> : <Text>{a.title}</Text>}
          <GradeLozenge grade={a.grade} score={a.score} />
        </Inline>
        {s.finding ? <FindingCard finding={s.finding} /> : <Text color="color.text.subtle">{`${s.checkId} · ${s.checkTitle}`}</Text>}
        {data.length > 1 ? <LineChart data={data} xAccessor="step" yAccessor="score" title="Integrity across page versions" height={200} /> : null}
      </Stack>
    </Box>
  );
}

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
