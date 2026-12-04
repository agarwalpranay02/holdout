import React from 'react';
import { Box, Stack, Inline, Heading, Text, Lozenge, Icon, Code, Strong, Tag, Tooltip, ProgressBar, xcss } from '@forge/react';

/* ---------- tokens ---------- */

export const GRADE = {
  A: { bg: 'color.background.success.bold', soft: 'color.background.success', text: 'color.text.inverse', label: 'Trustworthy', lozenge: 'success' },
  B: { bg: 'color.background.accent.green.subtle', soft: 'color.background.success', text: 'color.text', label: 'Mostly sound', lozenge: 'success' },
  C: { bg: 'color.background.warning.bold', soft: 'color.background.warning', text: 'color.text.warning.inverse', label: 'Weak evidence', lozenge: 'moved' },
  D: { bg: 'color.background.accent.orange.bolder', soft: 'color.background.warning', text: 'color.text.inverse', label: 'Not trustworthy yet', lozenge: 'removed' },
  F: { bg: 'color.background.danger.bold', soft: 'color.background.danger', text: 'color.text.inverse', label: 'Compromised', lozenge: 'removed' }
};

export const SEV = {
  critical: { lozenge: 'removed', bold: true, border: 'color.border.danger', bg: 'color.background.danger', icon: 'error', label: 'Critical' },
  high: { lozenge: 'moved', bold: true, border: 'color.border.warning', bg: 'color.background.warning', icon: 'warning', label: 'High' },
  medium: { lozenge: 'moved', bold: false, border: 'color.border.warning', bg: 'color.background.neutral.subtle', icon: 'info', label: 'Medium' },
  low: { lozenge: 'default', bold: false, border: 'color.border', bg: 'color.background.neutral.subtle', icon: 'info', label: 'Low' }
};

export const pct = (x, d = 1) => {
  if (x == null || !Number.isFinite(x)) return '—';
  if (x < 1 && Number((x * 100).toFixed(d)) >= 100) return '>99.99%';
  return `${(x * 100).toFixed(d)}%`;
};

export const when = (iso) => {
  if (!iso) return '';
  const s = (Date.now() - new Date(iso).getTime()) / 1000;
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return new Date(iso).toLocaleDateString();
};

/* ---------- styles ---------- */

const medallion = (g) =>
  xcss({
    backgroundColor: GRADE[g] ? GRADE[g].bg : 'color.background.neutral',
    borderRadius: 'border.radius.300',
    paddingBlock: 'space.150',
    paddingInline: 'space.250',
    minWidth: '72px'
  });

const card = (sev) =>
  xcss({
    borderColor: SEV[sev] ? SEV[sev].border : 'color.border',
    borderWidth: 'border.width',
    borderStyle: 'solid',
    borderLeftWidth: 'border.width.outline',
    borderRadius: 'border.radius.200',
    padding: 'space.200',
    backgroundColor: 'elevation.surface.raised',
    boxShadow: 'elevation.shadow.raised'
  });

const quote = xcss({
  backgroundColor: 'color.background.neutral',
  borderRadius: 'border.radius.100',
  paddingBlock: 'space.100',
  paddingInline: 'space.150',
  borderLeftWidth: 'border.width.outline',
  borderLeftStyle: 'solid',
  borderLeftColor: 'color.border.bold'
});

const tile = xcss({
  backgroundColor: 'elevation.surface.raised',
  boxShadow: 'elevation.shadow.raised',
  borderRadius: 'border.radius.200',
  padding: 'space.200',
  minWidth: '170px'
});

const chip = xcss({
  backgroundColor: 'color.background.accent.blue.subtlest',
  borderRadius: 'border.radius.100',
  paddingBlock: 'space.050',
  paddingInline: 'space.100'
});

/* ---------- components ---------- */

export function Medallion({ grade, score }) {
  const g = GRADE[grade] || GRADE.C;
  return (
    <Box xcss={medallion(grade)}>
      <Stack alignInline="center" space="space.0">
        <Heading size="xxlarge" color={g.text === 'color.text' ? undefined : 'color.text.inverse'}>
          {grade || '—'}
        </Heading>
        <Text size="small" color={g.text === 'color.text' ? 'color.text' : 'color.text.inverse'}>
          {score == null ? '' : `${score}/100`}
        </Text>
      </Stack>
    </Box>
  );
}

export function SeverityLozenge({ severity }) {
  const s = SEV[severity] || SEV.low;
  return (
    <Lozenge appearance={s.lozenge} isBold={s.bold}>
      {s.label}
    </Lozenge>
  );
}

export function GradeLozenge({ grade, score }) {
  const g = GRADE[grade] || GRADE.C;
  return (
    <Lozenge appearance={g.lozenge} isBold>
      {`${grade}${score != null ? ` · ${score}` : ''}`}
    </Lozenge>
  );
}

export function Counts({ counts }) {
  if (!counts) return null;
  const items = ['critical', 'high', 'medium', 'low'].filter((k) => counts[k] > 0);
  if (!items.length) return <Lozenge appearance="success">No issues found</Lozenge>;
  return (
    <Inline space="space.075" shouldWrap>
      {items.map((k) => (
        <Lozenge key={k} appearance={SEV[k].lozenge} isBold={SEV[k].bold}>{`${counts[k]} ${SEV[k].label.toLowerCase()}`}</Lozenge>
      ))}
    </Inline>
  );
}

export function ScoreBar({ score }) {
  const appearance = score >= 75 ? 'success' : 'default';
  return <ProgressBar value={Math.max(0.02, (score || 0) / 100)} appearance={appearance} ariaLabel={`Integrity score ${score} of 100`} />;
}

const METRIC_LABEL = {
  exposure: ['Test items with a copy in training', (v) => pct(v)],
  exposedShare: ['Test files exposed (measured)', (v) => pct(v)],
  freshEstimate: ['Estimated accuracy on unseen data', (v) => pct(v)],
  reported: ['Reported', (v) => pct(v)],
  k: ['Versions per source', (v) => String(v)],
  testFraction: ['Test fraction', (v) => pct(v, 0)],
  n: ['Test size', (v) => String(v)],
  ciLow: ['95% CI low', (v) => pct(v)],
  ciHigh: ['95% CI high', (v) => pct(v)],
  mdd: ['Smallest detectable gap', (v) => pct(v)],
  exposedTest: ['Exposed test files', (v) => String(v)],
  testCount: ['Test files listed', (v) => String(v)]
};

export function MetricChips({ metrics }) {
  const entries = Object.entries(metrics || {}).filter(([k, v]) => METRIC_LABEL[k] && v != null);
  if (!entries.length) return null;
  return (
    <Inline space="space.100" shouldWrap>
      {entries.map(([k, v]) => (
        <Box key={k} xcss={chip}>
          <Text size="small">
            {METRIC_LABEL[k][0]}: <Strong>{METRIC_LABEL[k][1](v)}</Strong>
          </Text>
        </Box>
      ))}
    </Inline>
  );
}

export function FindingCard({ finding, issueKey, issueState, action }) {
  return (
    <Box xcss={card(finding.severity)}>
      <Stack space="space.150">
        <Inline spread="space-between" alignBlock="center">
          <Inline space="space.100" alignBlock="center">
            <SeverityLozenge severity={finding.severity} />
            <Code>{finding.id}</Code>
            <Tag text={finding.category} />
          </Inline>
          {issueKey ? (
            <Tooltip content={issueState === 'resolved' ? 'Holdout verified the fix' : 'Filed in Jira'}>
              <Lozenge appearance={issueState === 'resolved' ? 'success' : 'inprogress'}>{`${issueKey}${issueState === 'resolved' ? ' · fixed' : ''}`}</Lozenge>
            </Tooltip>
          ) : (
            action || null
          )}
        </Inline>
        <Heading size="small">{finding.title}</Heading>
        <Text>{finding.why}</Text>
        {finding.evidence ? (
          <Box xcss={quote}>
            <Stack space="space.050">
              <Text size="small" color="color.text.subtle">{finding.evidenceSource || 'From the page'}</Text>
              {String(finding.evidence)
                .split('\n')
                .filter(Boolean)
                .map((line, i) => (
                  <Text key={i} size="small">{line}</Text>
                ))}
            </Stack>
          </Box>
        ) : null}
        <MetricChips metrics={finding.metrics} />
        <Inline space="space.100" alignBlock="start">
          <Icon glyph="lightbulb" label="Fix" size="small" />
          <Text>
            <Strong>Fix: </Strong>
            {finding.fix}
          </Text>
        </Inline>
      </Stack>
    </Box>
  );
}

export function StatTile({ label, value, hint, icon }) {
  return (
    <Box xcss={tile}>
      <Stack space="space.050">
        <Inline space="space.075" alignBlock="center">
          {icon ? <Icon glyph={icon} label="" size="small" /> : null}
          <Text size="small" color="color.text.subtle">{label}</Text>
        </Inline>
        <Heading size="large">{value}</Heading>
        {hint ? <Text size="small" color="color.text.subtlest">{hint}</Text> : null}
      </Stack>
    </Box>
  );
}

export const METRIC_NAME = { accuracy: 'Accuracy', f1: 'F1', auc: 'AUC', precision: 'Precision', recall: 'Recall', map: 'mAP', dice: 'Dice/IoU' };
export const metricText = (m) => `${METRIC_NAME[m.name] || m.name} ${m.name === 'f1' || m.name === 'auc' ? m.value.toFixed(3) : pct(m.value)}`;

export const exposureOf = (k, t) => (k <= 1 ? 0 : 1 - Math.pow(t, k - 1));
