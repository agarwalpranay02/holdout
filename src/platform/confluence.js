'use strict';

const { call, route, assumeTrustedRoute } = require('./http');

const MAX_MANIFEST_BYTES = 4 * 1024 * 1024;

function pageUrl(page, base) {
  const webui = page && page._links && page._links.webui;
  if (!webui) return null;
  return base ? `${base}${webui}` : webui;
}

async function getPage(id, as = 'user') {
  const p = await call('confluence', as, route`/wiki/api/v2/pages/${id}?body-format=storage`);
  let space = null;
  try {
    space = await call('confluence', as, route`/wiki/api/v2/spaces/${p.spaceId}`);
  } catch (e) {
    space = null;
  }
  const base = (p._links && p._links.base) || (space && space._links && space._links.base) || null;
  return {
    id: String(p.id),
    title: p.title,
    storage: (p.body && p.body.storage && p.body.storage.value) || '',
    version: p.version ? p.version.number : null,
    spaceId: p.spaceId,
    spaceKey: space ? space.key : null,
    spaceName: space ? space.name : null,
    url: pageUrl(p, base)
  };
}

async function getSpaceByKey(key, as = 'user') {
  const r = await call('confluence', as, route`/wiki/api/v2/spaces?keys=${key}&limit=1`);
  return r && r.results && r.results[0] ? r.results[0] : null;
}

async function listSpaces(as = 'user') {
  const r = await call('confluence', as, route`/wiki/api/v2/spaces?limit=50&type=global`);
  return (r && r.results) || [];
}

async function listSpacePages(spaceId, limit = 50, as = 'user') {
  const r = await call('confluence', as, route`/wiki/api/v2/spaces/${spaceId}/pages?limit=${limit}&body-format=storage&status=current`);
  const base = (r && r._links && r._links.base) || null;
  return ((r && r.results) || []).map((p) => ({
    id: String(p.id),
    title: p.title,
    storage: (p.body && p.body.storage && p.body.storage.value) || '',
    version: p.version ? p.version.number : null,
    url: pageUrl(p, base)
  }));
}

/**
 * Find a split manifest attached to the page (split.csv, manifest.csv,
 * files.csv ...). Returns its text, or null.
 */
/** Find the page's split manifest attachment (split.csv, manifest.tsv, ...) without downloading it. */
async function findSplitManifest(pageId, as = 'user') {
  const r = await call('confluence', as, route`/wiki/api/v2/pages/${pageId}/attachments?limit=50`);
  const items = (r && r.results) || [];
  const hit = items.find((a) => /\.(csv|tsv)$/i.test(a.title) && /(split|manifest|files|partition|fold)/i.test(a.title) && (a.fileSize || 0) <= MAX_MANIFEST_BYTES);
  if (!hit) return null;
  const link = hit.downloadLink || (hit._links && hit._links.download);
  if (!link) return null;
  return { id: String(hit.id), title: hit.title, version: hit.version ? hit.version.number : null, link };
}

async function downloadManifest(meta, as = 'user') {
  const { link } = meta;
  const text = await call('confluence', as, assumeTrustedRoute(`/wiki${link.startsWith('/') ? '' : '/'}${link}`), { headers: { Accept: '*/*' } });
  return typeof text === 'string' ? { name: meta.title, text } : null;
}

async function getSplitManifest(pageId, as = 'user') {
  const meta = await findSplitManifest(pageId, as);
  return meta ? downloadManifest(meta, as) : null;
}

/** Which of these page IDs can the caller see? One bulk call per 100 IDs. */
async function visiblePageIds(ids, as = 'user') {
  const visible = new Set();
  const unique = [...new Set(ids.map(String))];
  for (let i = 0; i < unique.length; i += 100) {
    const chunk = unique.slice(i, i + 100);
    const r = await call('confluence', as, route`/wiki/api/v2/pages?id=${chunk.join(',')}&limit=100`);
    for (const p of (r && r.results) || []) visible.add(String(p.id));
  }
  return visible;
}

module.exports = { visiblePageIds, getPage, getSpaceByKey, listSpaces, listSpacePages, getSplitManifest, findSplitManifest, downloadManifest, pageUrl };
