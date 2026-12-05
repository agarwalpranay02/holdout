// Builds the static web app in web/: bundles the audit engine for the browser
// and packs the demo reports as presets. Run: npm run build:web
import { build } from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const root = path.join(path.dirname(new URL(import.meta.url).pathname), '..');
const require = createRequire(import.meta.url);
const { toText } = require(path.join(root, 'web/src/convert.js'));

await build({
  entryPoints: [path.join(root, 'web/src/entry.js')],
  bundle: true,
  format: 'iife',
  globalName: 'HoldoutEngine',
  platform: 'browser',
  target: 'es2020',
  minify: true,
  legalComments: 'none',
  outfile: path.join(root, 'web/assets/engine.js')
});

const demos = [
  { id: 'leaf-v3', label: 'Leaf disease v3', title: 'EXP-014 · Leaf disease classifier v3 (MobileNetV3)', file: '01-leaf-v3.html' },
  { id: 'mri', label: 'Brain MRI + split.csv', title: 'EXP-021 · Brain tumour MRI classifier for triage', file: '02-brain-mri.html', csv: 'split-mri.csv' },
  { id: 'churn', label: 'Churn model', title: 'EXP-030 · SMB churn model v2', file: '03-churn.html' },
  { id: 'churn-fixed', label: 'Churn model, fixed', title: 'EXP-030 · SMB churn model v2 (fixed)', file: '03-churn-fixed.html' },
  { id: 'leaf-v4', label: 'Leaf disease v4', title: 'EXP-033 · Leaf disease classifier v4 (grouped split)', file: '04-leaf-v4.html' }
].map((d) => ({
  id: d.id,
  label: d.label,
  title: d.title,
  text: toText(fs.readFileSync(path.join(root, 'demo/pages', d.file), 'utf8')),
  csv: d.csv ? fs.readFileSync(path.join(root, 'demo', d.csv), 'utf8') : null
}));

fs.writeFileSync(path.join(root, 'web/assets/demos.js'), `window.HOLDOUT_DEMOS = ${JSON.stringify(demos, null, 1)};\n`);
fs.copyFileSync(path.join(root, 'resource/icons/holdout.svg'), path.join(root, 'web/assets/holdout.svg'));
console.log('web app built');

// Stamp asset URLs with a content hash so browsers never run stale code after a deploy.
import crypto from 'node:crypto';
const htmlPath = path.join(root, 'web/index.html');
let html = fs.readFileSync(htmlPath, 'utf8');
for (const asset of ['app.css', 'engine.js', 'demos.js', 'app.js']) {
  const hash = crypto.createHash('sha256').update(fs.readFileSync(path.join(root, 'web/assets', asset))).digest('hex').slice(0, 10);
  html = html.replace(new RegExp(`assets/${asset.replace('.', '\\.')}(\\?v=[0-9a-f]+)?"`), `assets/${asset}?v=${hash}"`);
}
fs.writeFileSync(htmlPath, html);
