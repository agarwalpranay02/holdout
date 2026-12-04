'use strict';

/** Minimal Atlassian Document Format builders for Jira descriptions and comments. */

const text = (t, marks) => (marks ? { type: 'text', text: String(t), marks } : { type: 'text', text: String(t) });
const strong = (t) => text(t, [{ type: 'strong' }]);
const link = (t, href) => text(t, [{ type: 'link', attrs: { href } }]);
const code = (t) => text(t, [{ type: 'code' }]);
const p = (...content) => ({ type: 'paragraph', content: content.filter(Boolean) });
const h = (level, t) => ({ type: 'heading', attrs: { level }, content: [text(t)] });
const quote = (t) => ({ type: 'blockquote', content: [p(text(t))] });
const panel = (panelType, ...content) => ({ type: 'panel', attrs: { panelType }, content });
const bullets = (items) => ({ type: 'bulletList', content: items.map((i) => ({ type: 'listItem', content: [p(...(Array.isArray(i) ? i : [text(i)]))] })) });
const rule = () => ({ type: 'rule' });
const doc = (...content) => ({ type: 'doc', version: 1, content: content.filter(Boolean) });

const PANEL = { critical: 'error', high: 'warning', medium: 'note', low: 'info' };

/** Jira description for one finding. */
function findingIssue(audit, finding) {
  return doc(
    panel(PANEL[finding.severity] || 'note', p(strong(`${finding.severity.toUpperCase()} · ${finding.id} · ${finding.category}`))),
    h(3, 'What Holdout found'),
    p(text(finding.why)),
    finding.evidence ? h(4, finding.evidenceSource || 'Evidence from the experiment page') : null,
    finding.evidence ? quote(finding.evidence.slice(0, 1500)) : null,
    h(3, 'How to fix it'),
    p(text(finding.fix)),
    rule(),
    p(
      text('Experiment: '),
      audit.url ? link(audit.title, audit.url) : strong(audit.title),
      text(` · integrity ${audit.score}/100 (grade ${audit.grade}) · audited ${audit.auditedAt.slice(0, 10)}`)
    ),
    p(text('Holdout re-audits the page on every edit and comments here when this finding is resolved.'))
  );
}

function resolvedComment(audit, finding) {
  return doc(
    panel('success', p(strong(`Resolved · ${finding.id}`))),
    p(text(`Holdout re-audited `), audit.url ? link(audit.title, audit.url) : strong(audit.title), text(` (version ${audit.version || '?'}) and this finding no longer applies. Integrity is now ${audit.score}/100, grade ${audit.grade}.`))
  );
}

function regressionComment(audit, finding) {
  return doc(
    panel('warning', p(strong(`Back again · ${finding.id}`))),
    p(text('A later edit of '), audit.url ? link(audit.title, audit.url) : strong(audit.title), text(` brought this finding back. Integrity is ${audit.score}/100, grade ${audit.grade}.`))
  );
}

module.exports = { doc, p, h, text, strong, link, code, quote, panel, bullets, rule, findingIssue, resolvedComment, regressionComment };
