'use strict';

/**
 * Turns a Confluence page (storage-format XHTML) into a structured
 * experiment record: plain sentences, tables, code blocks and the facts the
 * checks need. No network, no LLM: the same page always parses the same way.
 */

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', plusmn: '±', times: '×', hellip: '…', rsquo: '’', lsquo: '‘', ldquo: '“', rdquo: '”', deg: '°', le: '≤', ge: '≥' };

function decode(s) {
  return s
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(parseInt(d, 10)))
    .replace(/&([a-z]+);/gi, (m, n) => (n.toLowerCase() in ENTITIES ? ENTITIES[n.toLowerCase()] : m));
}

const BLOCK = /<\/?(p|div|h[1-6]|li|tr|br|table|ul|ol|blockquote|pre|ac:task|ac:structured-macro|ac:rich-text-body)[^>]*>/gi;

function stripTags(html) {
  return decode(html.replace(BLOCK, '\n').replace(/<[^>]+>/g, ' '))
    .replace(/[ \t\f\v]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{2,}/g, '\n')
    .trim();
}

/** Extract tables as arrays of rows of trimmed cell text. */
function extractTables(html) {
  const tables = [];
  const tre = /<table[\s\S]*?<\/table>/gi;
  let m;
  while ((m = tre.exec(html))) {
    const rows = [];
    const rre = /<tr[\s\S]*?<\/tr>/gi;
    let r;
    while ((r = rre.exec(m[0]))) {
      const cells = [];
      const cre = /<t[hd][^>]*>([\s\S]*?)<\/t[hd]>/gi;
      let c;
      while ((c = cre.exec(r[0]))) cells.push(stripTags(c[1]).replace(/\n/g, ' ').trim());
      if (cells.length) rows.push(cells);
    }
    if (rows.length) tables.push(rows);
  }
  return tables;
}

/** Extract code macro bodies (and <pre>) with their titles, if any. */
function extractCode(html) {
  const blocks = [];
  const mre = /<ac:structured-macro[^>]*ac:name="(?:code|noformat)"[^>]*>([\s\S]*?)<\/ac:structured-macro>/gi;
  let m;
  while ((m = mre.exec(html))) {
    const title = (m[1].match(/<ac:parameter ac:name="title">([\s\S]*?)<\/ac:parameter>/i) || [])[1];
    const body = (m[1].match(/<ac:plain-text-body>([\s\S]*?)<\/ac:plain-text-body>/i) || [])[1] || '';
    blocks.push({ title: title ? stripTags(title) : '', text: decode(body) });
  }
  const pre = /<pre[^>]*>([\s\S]*?)<\/pre>/gi;
  while ((m = pre.exec(html))) blocks.push({ title: '', text: decode(m[1].replace(/<[^>]+>/g, '')) });
  return blocks;
}

/** Split text into sentences, keeping each short enough to quote as evidence. */
function sentences(text) {
  return text
    .split(/\n|(?<=[.!?])\s+(?=[A-Z0-9(])/)
    .map((s) => s.trim())
    .filter((s) => s.length > 2);
}

function findAll(sents, re) {
  return sents.filter((s) => re.test(s));
}

function firstMatch(sents, re) {
  for (const s of sents) {
    const m = s.match(re);
    if (m) return { sentence: s, match: m };
  }
  return null;
}

function toFraction(raw, unitPct) {
  const v = parseFloat(String(raw).replace(',', '.'));
  if (!Number.isFinite(v)) return null;
  if (unitPct || v > 1) return v / 100;
  return v;
}

const METRIC_NAMES = {
  accuracy: /\b(top-?1 )?acc(uracy)?\b/i,
  f1: /\b(macro[- ]|micro[- ]|weighted[- ])?f1(-score)?\b/i,
  auc: /\b(roc[- ]?)?auc\b|\bauroc\b/i,
  precision: /\bprecision\b/i,
  recall: /\brecall\b|\bsensitivity\b/i,
  map: /\bm?ap(@[\d.]+)?\b/i,
  dice: /\bdice\b|\biou\b/i
};

/** Pull metric claims like "accuracy of 98.2%", "98.2% accuracy" or "F1 = 0.91". */
const NUM = '(?<![\\w.,-])(?<num>\\d{1,3}(?:\\.\\d+)?)\\s*(?<pct>%)?(?!\\s*%?\\s*(?:ci\\b|confidence|of\\b|for\\b|test\\b|train|split|percentile|quantile|-?fold|seeds?\\b|runs?\\b|epochs?\\b|images?\\b|samples?\\b|patients?\\b|classes\\b|layers?\\b|[\\d/:x×]))';

function extractMetrics(sents, tables) {
  const out = [];
  const seen = new Set();
  const push = (m) => {
    const key = `${m.name}:${m.value.toFixed(4)}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push(m);
  };
  for (const s of sents) {
    for (const [name, re] of Object.entries(METRIC_NAMES)) {
      const after = new RegExp(`(?:${re.source})(?:\\s*\\([^)]{0,30}\\))?[^\\d\\n]{0,24}?${NUM}`, 'gi');
      const before = new RegExp(`${NUM}(?:\\s*(?:±|\\+\\/-)\\s*\\d+(?:\\.\\d+)?)?\\s*(?:%\\s*)?(?:(?:test|top-?1|overall|mean|balanced|validation)\\s+)?(?:${re.source})`, 'gi');
      for (const rx of [after, before]) {
        let m;
        while ((m = rx.exec(s))) {
          const v = toFraction(m.groups.num, Boolean(m.groups.pct));
          if (v != null && v > 0 && v <= 1) push({ name, value: v, source: 'text', evidence: s });
        }
      }
    }
  }
  for (const t of tables) {
    const header = t[0].map((h) => h.toLowerCase());
    header.forEach((h, j) => {
      const name = Object.keys(METRIC_NAMES).find((k) => METRIC_NAMES[k].test(h));
      if (!name) return;
      for (const row of t.slice(1)) {
        const cell = row[j] || '';
        const m = cell.match(/(?<![\w.,-])(\d{1,3}(?:\.\d+)?)\s*(%)?/);
        if (!m) continue;
        const v = toFraction(m[1], Boolean(m[2]) || /%/.test(h));
        if (v != null && v > 0 && v <= 1) push({ name, value: v, source: 'table', evidence: `${row[0]}: ${t[0][j]} ${cell}`, row: row[0], spread: /±|\+\/-|\bstd\b/i.test(`${cell} ${h}`) });
      }
    });
  }
  return out;
}

const P = {
  augmentation: /\baugment(ed|ation|ations|ing)?\b|\b(flip(ped|s)?|rotat(ed|ion|ions)|random crop|colou?r jitter|mixup|cutmix|blur(red)?)\b/i,
  preAugmentedRelease: /(already|pre-?)augmented|augmented (version|copies|images)|released with .{0,40}(copies|versions|augment)|(copies|versions|variants|augmentations) (of|per) (each|every)? ?(image|photo|sample|original)|augment(ed|ation)? (was |were )?(applied )?(to the (whole|entire|full) dataset|before (the )?split)/i,
  kVersions: /(\d{1,3})\s*(?:augmented\s+)?(copies|versions|variants|augmentations|views|images|frames|scans|slices)\s*(?:of|per|for)\s*(?:each|every|one|a|an)?\s*(original\s+)?(image|photo|photograph|sample|leaf|patient|subject|video|clip|recording|item)/i,
  medical: /\b(patients?|mri|ct scans?|x-?rays?|radiograph|ultrasound|histolog|patholog|dermoscop|fundus|clinical|hospital|subjects?)\b/i,
  temporal: /\b(time[- ]series|timestamp|frames?|videos?|clips?|sensor|forecast|stock|daily|hourly|sequential|session)\b/i,
  groupedSource: /\b(per patient|per subject|same patient|multiple (images|scans|frames) (per|of|from)|from the same|several (images|photos|scans) of|repeat(ed)? (shots|captures|photos))\b/i,
  randomSplit: /\b(random(ly)?\s+(split|divided|partitioned|shuffled|sampled|assigned)|random (train|test)[- ]?(\/|and )?(test|train|val)|train_test_split|shuffle[d]? (and|then) split|stratified (random )?split|split (the|our) (images|data|dataset) (at random|randomly)|image[- ]level split|80\/20 split|70\/30 split|randomly (split|divided)|split [^.]{0,30}\bat random|at random into)\b/i,
  groupSplit: /\b(group[- ]?(k[- ]?fold|shuffle ?split|aware|level|wise)|patient[- ](level|wise|disjoint|based)|subject[- ](level|wise|disjoint|independent)|leave[- ]one[- ](patient|subject|group|site)[- ]out|split by (patient|subject|video|session|group|source|photo|site|time)|grouped split|no (patient|subject) (appears|overlap)|disjoint (patients|subjects|groups))\b/i,
  temporalSplit: /\b(temporal split|time[- ]based split|chronological(ly)?|split by (date|time)|train on (earlier|past)|future (data|period) (as|for) test|out[- ]of[- ]time|walk[- ]forward|rolling[- ]origin)\b/i,
  validation: /\b(validation (set|split|data|fold)|val(idation)? set|held[- ]out validation|dev set|cross[- ]validat\w*|\d+[- ]fold|k[- ]fold|nested cv)\b/i,
  testTuning: /\b((best|selected|chose|choose|picked|tuned|early[- ]stopp(ed|ing)|model selection)[^.]{0,50}\b(on|using|by|against)\s+(the\s+)?test(\s+set)?|test (set )?(accuracy|loss|score) (to|for) (select|choose|pick|tune|stop)|hyper-?parameters? (were )?(tuned|optimi[sz]ed) on (the )?test|report(ed)? the best test)\b/i,
  seeds: /\b(seeds?|random states?|runs|repetitions|repeats|trials)\b/i,
  multiRun: /\b((\d+|three|five|ten|multiple|several)\s+(random\s+)?(seeds|runs|repetitions|trials|folds)|averaged over|mean (±|\+\/-) ?(std|sd)|across (\d+|three|five|ten) (seeds|runs))\b/i,
  spread: /±|\+\/-|\bstd\b|\bstandard deviation\b|\bconfidence interval\b|\b95% ci\b|\bci\b|\berror bars?\b|\bbootstrap/i,
  dedup: /\b(de-?dup(licat(ed|ion|e))?|near[- ]duplicate|perceptual hash|phash|dhash|ahash|image hash|augleak|leakage (audit|check)|check(ed|ing)? for (duplicat\w*|overlap|leakage)|hash(ed)? (the )?(images|files)|duplicate \w+ (records|rows|entries) across)\b/i,
  preprocessingLeak: /\b(normali[sz]|standardi[sz]|scal(ed|ing|er)|min[- ]?max|z[- ]?score|pca|feature selection|smote|over-?sampl|under-?sampl|imput|tf-?idf|vocabular)[^.]{0,80}\b(before (the )?(train[- ]test )?split|(on|using|across|over|to) the (whole|entire|full|complete) (data ?set|data|corpus)|prior to splitting)\b/i,
  imbalance: /\b(imbalanc|unbalanc|class ratio|minority class|majority class|rare class|long[- ]tail|skew(ed)? (class|label))/i,
  baseline: /\b(baselines?|compared (to|with|against)|vs\.?|versus|outperform|prior (work|methods?|art)|benchmark against|ablation)\b/i,
  externalTest: /\b(external (test|validation|cohort|dataset)|independent (test|cohort|site)|held[- ]out (site|hospital|domain)|out[- ]of[- ]distribution|ood (test|set)|fresh (photos|images|data)|new (site|hospital|cohort))\b/i,
  testSize: /(\d{1,3}(?:,\d{3})+|\d{2,7})\s*(test|held[- ]out|evaluation)\s*(images|samples|examples|items|photos|scans|cases|records|instances)?|test (set|split) (of|has|contains|with|n\s*=)\s*(\d{2,7})|n_?test\s*[=:]\s*(\d{2,7})/i,
  testFraction: /(\d{1,2})\s*%\s*(?:of\s+(?:the\s+)?(?:\w+\s+){0,2})?(for\s+)?(test|testing|held[- ]out)|test[_ -]?size\s*[=:]\s*(0?\.\d+)|\b(\d{2})\s*\/\s*(\d{2})\b(?=[^.]{0,60}\b(train|test|split))|\b(\d{2})\s*:\s*(\d{2})\b(?=[^.]{0,60}\b(train|test|split))/i,
  dataset: /\b(dataset|data set|corpus|benchmark)\b/i,
  experimentSignal: /\b(accuracy|f1|auc|precision|recall|mAP|loss|epoch|train(ing)? set|test set|validation|model|baseline|fine-?tun|benchmark|evaluation)\b/gi
};

function parseTestFraction(sents) {
  const hit = firstMatch(sents, P.testFraction);
  if (!hit) return null;
  const m = hit.match;
  let t = null;
  if (m[1]) t = parseInt(m[1], 10) / 100;
  else if (m[4]) t = parseFloat(m[4]);
  else if (m[5] && m[6]) t = parseInt(m[6], 10) / (parseInt(m[5], 10) + parseInt(m[6], 10));
  else if (m[8] && m[9]) t = parseInt(m[9], 10) / (parseInt(m[8], 10) + parseInt(m[9], 10));
  if (!(t > 0 && t < 1)) return null;
  return { value: t, evidence: hit.sentence };
}

function parseTestSize(sents) {
  // The main test set is the largest one described; external sets are usually smaller.
  let best = null;
  for (const s of sents) {
    const m = s.match(P.testSize);
    if (!m) continue;
    const n = parseInt(String(m[1] || m[6] || m[7]).replace(/,/g, ''), 10);
    if (Number.isFinite(n) && n >= 10 && (!best || n > best.value)) best = { value: n, evidence: s };
  }
  return best;
}

function parseK(sents) {
  const hit = firstMatch(sents, P.kVersions);
  if (!hit) return null;
  const k = parseInt(hit.match[1], 10);
  return k >= 2 && k <= 500 ? { value: k, evidence: hit.sentence } : null;
}

/** Find train/test file lists in code blocks or tables (used by the manifest check). */
function extractFileLists(code, tables) {
  const lists = { train: [], test: [], val: [] };
  const FILE = /[\w./\\-]+\.(?:jpe?g|png|bmp|tiff?|webp|dcm|nii(?:\.gz)?|wav|mp4|csv|txt|npy)\b/gi;
  for (const b of code) {
    const head = `${b.title}\n${b.text.split('\n')[0]}`.toLowerCase();
    let split = /\btest\b/.test(head) ? 'test' : /\btrain\b/.test(head) ? 'train' : /\bval/.test(head) ? 'val' : null;
    if (split) lists[split].push(...(b.text.match(FILE) || []));
    // Inline "split,path" CSV lines
    for (const line of b.text.split('\n')) {
      const m = line.match(/^\s*(train|test|val(?:idation)?)\s*[,\t;]\s*(\S+)/i) || line.match(/^\s*(\S+)\s*[,\t;]\s*(train|test|val(?:idation)?)\s*$/i);
      if (!m) continue;
      const [a, b2] = /^(train|test|val)/i.test(m[1]) ? [m[1], m[2]] : [m[2], m[1]];
      const s = a.toLowerCase().startsWith('val') ? 'val' : a.toLowerCase();
      if (FILE.test(b2) || /[/\\]/.test(b2)) lists[s].push(b2);
      FILE.lastIndex = 0;
    }
  }
  for (const t of tables) {
    const h = t[0].map((x) => x.toLowerCase());
    const fi = h.findIndex((x) => /file|path|image|filename|name/.test(x));
    const si = h.findIndex((x) => /split|set|subset|fold|partition/.test(x));
    if (fi < 0 || si < 0) continue;
    for (const row of t.slice(1)) {
      const s = (row[si] || '').toLowerCase();
      const key = s.startsWith('tr') ? 'train' : s.startsWith('te') ? 'test' : s.startsWith('va') ? 'val' : null;
      if (key && row[fi]) lists[key].push(row[fi]);
    }
  }
  return lists;
}

/**
 * Parse a Confluence storage-format body into an experiment record.
 */
function parseExperiment(storage, meta = {}) {
  const html = String(storage || '');
  const text = stripTags(html);
  const sents = sentences(text);
  const tables = extractTables(html);
  const code = extractCode(html);
  const signals = (text.match(P.experimentSignal) || []).length;

  const facts = {};
  for (const key of Object.keys(P)) {
    if (['kVersions', 'testSize', 'testFraction', 'experimentSignal'].includes(key)) continue;
    const hits = findAll(sents, P[key]);
    facts[key] = { present: hits.length > 0, evidence: hits.slice(0, 3) };
  }
  facts.k = parseK(sents);
  facts.testFraction = parseTestFraction(sents);
  facts.testSize = parseTestSize(sents);
  facts.metrics = extractMetrics(sents, tables);
  facts.tableSpread = facts.metrics.some((m) => m.spread);
  facts.files = extractFileLists(code, tables);

  return {
    title: meta.title || '',
    wordCount: text.split(/\s+/).filter(Boolean).length,
    isExperiment: signals >= 4 && (facts.metrics.length > 0 || facts.dataset.present),
    signals,
    text,
    sentences: sents,
    tables,
    code,
    facts
  };
}

module.exports = { parseExperiment, stripTags, extractTables, extractCode, extractMetrics, extractFileLists, sentences, PATTERNS: P };
