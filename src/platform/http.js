'use strict';

const forge = require('@forge/api');

const api = forge.default || forge;
const { route, assumeTrustedRoute } = forge;

class ProductError extends Error {
  constructor(product, status, body) {
    super(`${product} request failed (${status})${body ? `: ${String(body).slice(0, 300)}` : ''}`);
    this.status = status;
    this.product = product;
  }
}

/**
 * Pick the identity for a call. User calls respect the viewer's permissions
 * (the default for anything a person triggers); app calls are used by
 * background triggers where no user is present.
 */
function client(as = 'user') {
  return as === 'app' ? api.asApp() : api.asUser();
}

async function call(product, as, r, init = {}) {
  const c = client(as);
  const fn = product === 'jira' ? c.requestJira : c.requestConfluence;
  const res = await fn.call(c, r, {
    ...init,
    headers: { Accept: 'application/json', ...(init.body ? { 'Content-Type': 'application/json' } : {}), ...(init.headers || {}) }
  });
  if (res.status === 204) return null;
  const text = await res.text();
  if (!res.ok) throw new ProductError(product, res.status, text);
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch (e) {
    return text;
  }
}

module.exports = { call, route, assumeTrustedRoute, ProductError, api };
