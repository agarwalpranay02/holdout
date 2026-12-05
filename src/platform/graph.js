'use strict';

// Teamwork Graph: who is behind an experiment page.
// Uses the curated confluencePageOwners and confluencePageContributors queries,
// so no persisted query has to be registered. Teamwork Graph calls always run
// as the current user, so people only see what they are allowed to see.

const api = require('@forge/api');

const QUERY = `query holdout_pagePeople($id: ID!) {
  owners: confluencePageOwners(id: $id, first: 5) { edges { node { __typename ... on AtlassianUser { accountId name } } } }
  contributors: confluencePageContributors(id: $id, first: 10) { edges { node { __typename ... on AtlassianUser { accountId name } } } }
}`;

const users = (conn) =>
  ((conn && conn.edges) || [])
    .map((e) => e && e.node)
    .filter((n) => n && n.accountId)
    .map((n) => ({ accountId: n.accountId, name: n.name || null }));

/** Owners and contributors of a Confluence page, from Teamwork Graph. Never throws. */
async function pagePeople(cloudId, pageId) {
  if (!cloudId || !pageId) return null;
  try {
    const res = await api.asUser().requestTeamworkGraph(
      QUERY,
      { id: `ari:cloud:confluence:${cloudId}:page/${pageId}` },
      'holdout_pagePeople',
      undefined,
      { 'X-Query-Context': `ari:cloud:platform::site/${cloudId}` }
    );
    const body = await res.json();
    if (!body || !body.data) return null;
    const owners = users(body.data.owners);
    const ownerIds = new Set(owners.map((u) => u.accountId));
    const contributors = users(body.data.contributors).filter((u) => !ownerIds.has(u.accountId));
    if (!owners.length && !contributors.length) return null;
    return { owners, contributors, source: 'Teamwork Graph' };
  } catch (e) {
    console.warn(`Teamwork Graph lookup skipped: ${e.message}`);
    return null;
  }
}

module.exports = { pagePeople, QUERY };
