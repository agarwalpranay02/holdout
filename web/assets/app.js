(() => {
  'use strict';
  const E = window.HoldoutEngine;
  const DEMOS = window.HOLDOUT_DEMOS || [];
  const $ = (s) => document.querySelector(s);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const pct = E.pct;

  /* ---------- split simulator ---------- */
  const SOURCES = 40;
  const GAP = 16;
  const field = $('#field');
  const kIn = $('#k');
  const tIn = $('#t');
  let draws = [];

  function reroll() {
    draws = Array.from({ length: SOURCES * 12 }, () => Math.random());
  }

  function drawField() {
    const k = Number(kIn.value);
    const t = Number(tIn.value) / 100;
    $('#k-out').textContent = String(k);
    $('#t-out').textContent = `${Math.round(t * 100)}%`;
    const cols = field.clientWidth && field.clientWidth < 480 ? 20 : SOURCES;
    const w = cols * GAP;
    const h = 12 * GAP;
    field.setAttribute('viewBox', `0 0 ${w} ${h}`);
    let test = 0;
    let exposed = 0;
    const parts = [];
    for (let c = 0; c < cols; c++) {
      const sides = [];
      for (let r = 0; r < k; r++) sides.push(draws[c * 12 + r] < t ? 'test' : 'train');
      const hasTrain = sides.includes('train');
      for (let r = 0; r < 12; r++) {
        const cx = c * GAP + GAP / 2;
        const cy = h - (r * GAP + GAP / 2);
        if (r >= k) {
          parts.push(`<circle cx="${cx}" cy="${cy}" r="1.6" fill="#d6d9d1"/>`);
          continue;
        }
        const side = sides[r];
        const leak = side === 'test' && hasTrain;
        if (side === 'test') test++;
        if (leak) exposed++;
        parts.push(`<circle cx="${cx}" cy="${cy}" r="5" fill="var(--${side})"/>`);
        if (leak) parts.push(`<circle class="ring" cx="${cx}" cy="${cy}" r="7.2"/>`);
      }
    }
    field.innerHTML = parts.join('');
    $('#e-formula').textContent = pct(E.exposure(k, t));
    $('#e-sim').textContent = test ? `${exposed} of ${test}` : '0 of 0';
  }

  reroll();
  drawField();
  kIn.addEventListener('input', drawField);
  tIn.addEventListener('input', drawField);
  window.addEventListener('resize', () => requestAnimationFrame(drawField));
  $('#shuffle').addEventListener('click', () => {
    reroll();
    drawField();
  });

  /* ---------- auditor ---------- */
  const report = $('#report');
  const out = $('#report-out');
  const csvInput = $('#csv');
  const csvLabel = $('#csv-label');
  const csvClear = $('#csv-clear');
  let csv = null;
  let csvName = null;
  let title = 'Pasted report';

  function setCsv(text, name) {
    csv = text;
    csvName = name;
    csvLabel.textContent = text ? `${name} attached` : 'Attach a split file (optional)';
    csvLabel.parentElement.classList.toggle('has-file', Boolean(text));
    csvClear.hidden = !text;
    if (!text) csvInput.value = '';
  }

  csvInput.addEventListener('change', async () => {
    const f = csvInput.files && csvInput.files[0];
    if (!f) return;
    if (f.size > 4 * 1024 * 1024) {
      setCsv(null);
      csvLabel.textContent = 'That file is over 4 MB. Attach a smaller split file.';
      return;
    }
    setCsv(await f.text(), f.name);
  });
  csvClear.addEventListener('click', () => setCsv(null));

  const presets = $('#presets');
  presets.innerHTML = DEMOS.map((d) => `<button type="button" class="chip" data-id="${esc(d.id)}" aria-pressed="false">${esc(d.label)}</button>`).join('');
  presets.addEventListener('click', (e) => {
    const b = e.target.closest('.chip');
    if (!b) return;
    const d = DEMOS.find((x) => x.id === b.dataset.id);
    if (!d) return;
    presets.querySelectorAll('.chip').forEach((c) => c.setAttribute('aria-pressed', String(c === b)));
    report.value = d.text;
    title = d.title;
    setCsv(d.csv, d.csv ? 'split.csv' : null);
    run();
  });
  report.addEventListener('input', () => {
    title = 'Pasted report';
    presets.querySelectorAll('.chip').forEach((c) => c.setAttribute('aria-pressed', 'false'));
  });

  $('#editor').addEventListener('submit', (e) => {
    e.preventDefault();
    run(true);
  });

  const SEV_LABEL = { critical: 'Critical', high: 'High', medium: 'Medium', low: 'Low' };
  const GRADE_COLOR = { A: 'var(--grade-a)', B: 'var(--grade-b)', C: 'var(--grade-c)', D: 'var(--grade-d)', F: 'var(--grade-f)' };
  const NUM = {
    exposure: ['Test items with a copy in training', (v) => pct(v)],
    exposedShare: ['Test files exposed (measured)', (v) => pct(v)],
    freshEstimate: ['Estimated accuracy on unseen data', (v) => pct(v)],
    reported: ['Reported', (v) => pct(v)],
    k: ['Versions per source', String],
    testFraction: ['Test fraction', (v) => pct(v, 0)],
    n: ['Test size', String],
    ciLow: ['95% CI low', (v) => pct(v)],
    ciHigh: ['95% CI high', (v) => pct(v)],
    mdd: ['Smallest detectable gap', (v) => pct(v)],
    exposedTest: ['Exposed test files', String],
    testCount: ['Test files listed', String]
  };
  const METRIC = { accuracy: 'Accuracy', f1: 'F1', auc: 'AUC', precision: 'Precision', recall: 'Recall', map: 'mAP', dice: 'Dice/IoU' };

  function findingHtml(f) {
    const nums = Object.entries(f.metrics || {}).filter(([k, v]) => NUM[k] && v != null);
    return `<li class="finding ${esc(f.severity)}">
      <div class="finding-top"><span class="sev sev-${esc(f.severity)}">${SEV_LABEL[f.severity]}</span><code>${esc(f.id)}</code><span class="cat">${esc(f.category)}</span></div>
      <h4>${esc(f.title)}</h4>
      <p>${esc(f.why)}</p>
      ${f.evidence ? `<div class="evidence"><small>${esc(f.evidenceSource || 'From the report')}</small><pre>${esc(f.evidence)}</pre></div>` : ''}
      ${nums.length ? `<ul class="nums">${nums.map(([k, v]) => `<li>${esc(NUM[k][0])}: <b>${esc(NUM[k][1](v))}</b></li>`).join('')}</ul>` : ''}
      <p class="fix"><b>Fix:</b> ${esc(f.fix)}</p>
    </li>`;
  }

  function run(fromSubmit) {
    const text = report.value.trim();
    if (!text) {
      out.innerHTML = '<div class="empty"><p>Paste a report or pick an example first.</p></div>';
      if (fromSubmit) report.focus();
      return;
    }
    const { audit: a, manifestRead, manifestTried } = E.auditText(text, { title, csv, csvName: csvName || 'split.csv' });
    if (!a.isExperiment) {
      out.innerHTML = `<div class="empty"><p>This doesn't read like an experiment report yet. Holdout looks for a dataset, how it was split and a reported metric such as accuracy or F1.</p></div>`;
      return;
    }
    const c = a.counts;
    const tally = ['critical', 'high', 'medium', 'low'].filter((s) => c[s]).map((s) => `<span class="sev sev-${s}">${c[s]} ${SEV_LABEL[s].toLowerCase()}</span>`).join('');
    const head = a.headline ? `${METRIC[a.headline.name] || a.headline.name} ${a.headline.name === 'f1' || a.headline.name === 'auc' ? a.headline.value.toFixed(3) : pct(a.headline.value)}` : null;
    out.innerHTML = `
      <div class="summary">
        <div class="medal g-${a.grade}"><b>${a.grade}</b><small>${a.score}/100</small></div>
        <div>
          <h3>${esc(a.verdict)}</h3>
          <p>${head ? `Headline claim: ${esc(head)}. ` : ''}${a.findings.length ? `${a.findings.length} finding${a.findings.length > 1 ? 's' : ''}.` : 'No findings.'}</p>
          ${tally ? `<div class="tally">${tally}</div>` : ''}
        </div>
      </div>
      <div class="scorebar" role="img" aria-label="Integrity score ${a.score} of 100"><i style="width:${Math.max(a.score, 1.5)}%;background:${GRADE_COLOR[a.grade]}"></i></div>
      ${manifestTried && !manifestRead ? '<p class="notice">The split file was not used: it needs a path column and a split column.</p>' : ''}
      ${a.findings.length ? `<ol class="findings">${a.findings.map(findingHtml).join('')}</ol>` : '<p class="clean">Every check passed. The evaluation is described soundly: a grouped or source-aware split, a validation set for model choices, repeated runs and a baseline.</p>'}`;
    if (fromSubmit && window.matchMedia('(max-width: 960px)').matches) out.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  /* ---------- checks table ---------- */
  const checks = E.checks();
  const groups = [...new Set(checks.map((x) => x.category))];
  $('#check-table tbody').innerHTML = groups
    .map(
      (g) =>
        `<tr class="group"><td colspan="3">${esc(g)}</td></tr>` +
        checks
          .filter((x) => x.category === g)
          .map((x) => `<tr><td><span class="id">${esc(x.id)}</span><span class="name">${esc(x.title)}</span></td><td><span class="sev sev-${esc(x.severity)}">${SEV_LABEL[x.severity]}</span></td><td class="how">${esc(x.how)}</td></tr>`)
          .join('')
    )
    .join('');

  // Open with the leaf example so the page shows a real audit straight away.
  const first = presets.querySelector('.chip');
  if (first) first.click();
})();
