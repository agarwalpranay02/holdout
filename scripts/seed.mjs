// Seeds a demo "ML Experiments" space with realistic experiment reports and a Jira project.
// Uses the Atlassian REST APIs with an API token (basic auth). Idempotent.
import fs from 'node:fs';
import path from 'node:path';

const SITE = process.env.SITE;
const EMAIL = process.env.ATLASSIAN_EMAIL;
const TOKEN = process.env.ATLASSIAN_TOKEN;
const RESET = process.argv.includes('--reset');
const APPLY = (process.argv.find((a) => a.startsWith('--apply=')) || '').slice(8); // e.g. --apply=03-churn.html:03-churn-fixed.html
if (!SITE || !EMAIL || !TOKEN) throw new Error('Set SITE, ATLASSIAN_EMAIL and ATLASSIAN_TOKEN.');

const base = `https://${SITE}`;
const auth = 'Basic ' + Buffer.from(`${EMAIL}:${TOKEN}`).toString('base64');

async function req(method, url, body, headers = {}) {
  const res = await fetch(base + url, {
    method,
    headers: { Authorization: auth, Accept: 'application/json', ...(body && !(body instanceof FormData) ? { 'Content-Type': 'application/json' } : {}), ...headers },
    body: body instanceof FormData ? body : body ? JSON.stringify(body) : undefined
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`${method} ${url} -> ${res.status} ${text.slice(0, 400)}`);
  return text ? JSON.parse(text) : null;
}

const SPACE = { key: 'MLX', name: 'ML Experiments', description: 'Experiment reports for the vision and analytics teams.' };
const dir = path.join(path.dirname(new URL(import.meta.url).pathname), '..', 'demo', 'pages');
const PAGES = [
  { file: '01-leaf-v3.html', title: 'EXP-014 · Leaf disease classifier v3 (MobileNetV3)' },
  { file: '02-brain-mri.html', title: 'EXP-021 · Brain tumour MRI classifier for triage' },
  { file: '03-churn.html', title: 'EXP-030 · SMB churn model v2' },
  { file: '04-leaf-v4.html', title: 'EXP-033 · Leaf disease classifier v4 (grouped split)' }
];

async function ensureSpace() {
  const found = await req('GET', `/wiki/api/v2/spaces?keys=${SPACE.key}`);
  if (found.results.length) return found.results[0];
  const s = await req('POST', '/wiki/api/v2/spaces', { key: SPACE.key, name: SPACE.name, description: { value: SPACE.description, representation: 'plain' } });
  console.log(`created space ${SPACE.key}`);
  return s;
}

async function ensurePage(space, { file, title }) {
  const html = fs.readFileSync(path.join(dir, file), 'utf8');
  const found = await req('GET', `/wiki/api/v2/spaces/${space.id}/pages?title=${encodeURIComponent(title)}&body-format=storage`);
  if (found.results.length) {
    const p = found.results[0];
    if (!RESET) {
      console.log(`exists: ${title}`);
      return p;
    }
    const full = await req('GET', `/wiki/api/v2/pages/${p.id}`);
    await req('PUT', `/wiki/api/v2/pages/${p.id}`, { id: p.id, status: 'current', title, body: { representation: 'storage', value: html }, version: { number: full.version.number + 1, message: 'Reset demo content' } });
    console.log(`reset: ${title}`);
    return p;
  }
  const p = await req('POST', '/wiki/api/v2/pages', { spaceId: space.id, status: 'current', title, body: { representation: 'storage', value: html } });
  console.log(`created: ${title}`);
  return p;
}

async function attachManifest(pageId) {
  // A split manifest for the MRI page with a patient column: measured patient leakage.
  const rows = ['path,split,patient_id'];
  for (let p = 1; p <= 40; p++) {
    for (let s = 1; s <= 6; s++) {
      const split = (p * 7 + s * 3) % 9 === 0 ? 'test' : p > 34 ? 'test' : 'train';
      rows.push(`mri/P${String(p).padStart(3, '0')}_slice_${s}.png,${split},P${String(p).padStart(3, '0')}`);
    }
  }
  const existing = await req('GET', `/wiki/api/v2/pages/${pageId}/attachments?filename=split.csv`);
  if (existing.results && existing.results.length) return console.log('manifest already attached');
  const fd = new FormData();
  fd.append('file', new Blob([rows.join('\n')], { type: 'text/csv' }), 'split.csv');
  fd.append('comment', 'Train/test split manifest exported from the data pipeline');
  await req('POST', `/wiki/rest/api/content/${pageId}/child/attachment`, fd, { 'X-Atlassian-Token': 'no-check' });
  console.log('attached split.csv to the MRI page');
}

async function ensureJiraProject() {
  try {
    const p = await req('GET', '/rest/api/3/project/MLX');
    console.log(`Jira project ${p.key} exists`);
    return;
  } catch (e) {
    if (!String(e.message).includes('404')) {
      console.log(`Jira not available: ${e.message.slice(0, 120)}`);
      return;
    }
  }
  const me = await req('GET', '/rest/api/3/myself');
  try {
    await req('POST', '/rest/api/3/project', {
      key: 'MLX',
      name: 'ML Experiments',
      projectTypeKey: 'software',
      projectTemplateKey: 'com.pyxis.greenhopper.jira:gh-simplified-kanban-classic',
      leadAccountId: me.accountId,
      assigneeType: 'UNASSIGNED'
    });
    console.log('created Jira project MLX');
  } catch (e) {
    console.log(`Could not create the Jira project automatically (${e.message.slice(0, 160)}). Create a project with key MLX in Jira.`);
  }
}

if (APPLY) {
  // Simulate a team member editing a page: replace one page's body with another file.
  const [target, replacement] = APPLY.split(':');
  const page = PAGES.find((p) => p.file === target);
  const space = await ensureSpace();
  const found = await req('GET', `/wiki/api/v2/spaces/${space.id}/pages?title=${encodeURIComponent(page.title)}`);
  const id = found.results[0].id;
  const full = await req('GET', `/wiki/api/v2/pages/${id}`);
  await req('PUT', `/wiki/api/v2/pages/${id}`, { id, status: 'current', title: page.title, body: { representation: 'storage', value: fs.readFileSync(path.join(dir, replacement), 'utf8') }, version: { number: full.version.number + 1, message: `Applied ${replacement}` } });
  console.log(`updated ${page.title} with ${replacement}`);
  process.exit(0);
}

const space = await ensureSpace();
const created = [];
for (const p of PAGES) created.push(await ensurePage(space, p));
await attachManifest(created[1].id);
await ensureJiraProject();
console.log('done');
