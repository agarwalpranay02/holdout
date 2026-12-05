'use strict';

const { call, route } = require('./http');

async function listProjects(as = 'user') {
  const r = await call('jira', as, route`/rest/api/3/project/search?maxResults=50&orderBy=name`);
  return ((r && r.values) || []).map((p) => ({ key: p.key, name: p.name, id: p.id }));
}

/** Pick a sensible issue type the project actually offers. */
async function pickIssueType(projectKey, as = 'user') {
  const r = await call('jira', as, route`/rest/api/3/issue/createmeta/${projectKey}/issuetypes?maxResults=50`);
  const types = ((r && (r.issueTypes || r.values)) || []).filter((t) => !t.subtask);
  const prefer = ['Bug', 'Task', 'Story'];
  for (const name of prefer) {
    const t = types.find((x) => x.name === name);
    if (t) return { id: t.id, name: t.name };
  }
  return types[0] ? { id: types[0].id, name: types[0].name } : null;
}

async function createIssue({ projectKey, summary, description, labels, priorityName, assigneeAccountId }, as = 'user') {
  const type = await pickIssueType(projectKey, as);
  if (!type) throw new Error(`Project ${projectKey} has no issue type Holdout can use.`);
  const base = { project: { key: projectKey }, issuetype: { id: type.id }, summary: summary.slice(0, 250), description, labels };
  // Try the richest version first, then drop optional fields a project may not allow
  // (a hidden priority field, or an owner who can't be assigned in this project).
  const attempts = [];
  const full = { ...base };
  if (priorityName) full.priority = { name: priorityName };
  if (assigneeAccountId) full.assignee = { accountId: assigneeAccountId };
  attempts.push(full);
  if (assigneeAccountId && priorityName) attempts.push({ ...base, priority: { name: priorityName } });
  if (assigneeAccountId) attempts.push({ ...base, assignee: { accountId: assigneeAccountId } });
  attempts.push(base);
  let lastError;
  for (const fields of attempts) {
    try {
      const r = await call('jira', as, route`/rest/api/3/issue`, { method: 'POST', body: JSON.stringify({ fields }) });
      return { key: r.key, id: r.id, type: type.name, assigned: Boolean(fields.assignee) };
    } catch (e) {
      lastError = e;
    }
  }
  throw lastError;
}

async function addRemoteLink(issueKey, { url, title, summary }, as = 'user') {
  if (!url) return null;
  return call('jira', as, route`/rest/api/3/issue/${issueKey}/remotelink`, {
    method: 'POST',
    body: JSON.stringify({ globalId: `holdout:${url}`, object: { url, title, summary } })
  });
}

async function addComment(issueKey, adf, as = 'app') {
  return call('jira', as, route`/rest/api/3/issue/${issueKey}/comment`, { method: 'POST', body: JSON.stringify({ body: adf }) });
}

async function getIssue(issueKey, as = 'user') {
  return call('jira', as, route`/rest/api/3/issue/${issueKey}?fields=summary,status,labels`);
}

async function setIssueProperty(issueKey, key, value, as = 'user') {
  return call('jira', as, route`/rest/api/3/issue/${issueKey}/properties/${key}`, { method: 'PUT', body: JSON.stringify(value) });
}

async function getIssueProperty(issueKey, key, as = 'user') {
  try {
    const r = await call('jira', as, route`/rest/api/3/issue/${issueKey}/properties/${key}`);
    return r ? r.value : null;
  } catch (e) {
    if (e.status === 404) return null;
    throw e;
  }
}

async function getRemoteLinks(issueKey, as = 'user') {
  return (await call('jira', as, route`/rest/api/3/issue/${issueKey}/remotelink`)) || [];
}

module.exports = { getRemoteLinks, setIssueProperty, getIssueProperty, listProjects, pickIssueType, createIssue, addRemoteLink, addComment, getIssue };
