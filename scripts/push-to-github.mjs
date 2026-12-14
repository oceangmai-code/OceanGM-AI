#!/usr/bin/env node
// Create (or reuse) the public GitHub repo for Ocean and push this folder to it.
//
//   GH_TOKEN=github_pat_... node scripts/push-to-github.mjs
//
// The token needs the `repo` scope. It is read from the environment, sent only
// to api.github.com and to the git remote, and never printed.

import { execFileSync } from 'node:child_process';

const TOKEN = (process.env.GH_TOKEN || process.env.GITHUB_TOKEN || '').trim();
const REPO = process.env.REPO_NAME || 'ocean-ai';
const DESC = 'Ocean AI - an OpenAI-compatible AI endpoint (chat, voice, images, video, files, music, web, agent)';

if (!TOKEN) {
  console.error('GH_TOKEN is empty. Run: GH_TOKEN=<token with repo scope> node scripts/push-to-github.mjs');
  process.exit(2);
}

const API = 'https://api.github.com';
const headers = {
  authorization: `Bearer ${TOKEN}`,
  accept: 'application/vnd.github+json',
  'user-agent': 'ocean-ai-push',
  'content-type': 'application/json'
};

async function api(path, init = {}) {
  const res = await fetch(API + path, { ...init, headers: { ...headers, ...(init.headers || {}) } });
  const text = await res.text();
  let body = null;
  try { body = text ? JSON.parse(text) : null; } catch { body = text; }
  return { status: res.status, body };
}

function git(args, opts = {}) {
  return execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], ...opts }).trim();
}

const me = await api('/user');
if (me.status !== 200) {
  console.error(`GitHub rejected the token (HTTP ${me.status}): ${me.body?.message || ''}`);
  process.exit(1);
}
const login = me.body.login;
console.log(`Token belongs to ${login} (${me.body.type || 'user'}).`);

let repo = await api(`/repos/${login}/${REPO}`);
if (repo.status === 404) {
  const created = await api('/user/repos', {
    method: 'POST',
    body: JSON.stringify({ name: REPO, description: DESC, private: false, has_issues: true, has_wiki: false })
  });
  if (created.status >= 300) {
    console.error(`Could not create the repo (HTTP ${created.status}): ${created.body?.message || ''}`);
    if (created.body?.errors) console.error(JSON.stringify(created.body.errors));
    process.exit(1);
  }
  repo = created;
  console.log(`Created https://github.com/${login}/${REPO}`);
} else if (repo.status === 200) {
  console.log(`Repository already exists: https://github.com/${login}/${REPO}`);
} else {
  console.error(`Could not read the repo (HTTP ${repo.status}): ${repo.body?.message || ''}`);
  process.exit(1);
}

const remote = `https://x-access-token:${TOKEN}@github.com/${login}/${REPO}.git`;
const branch = git(['rev-parse', '--abbrev-ref', 'HEAD']);
if (branch !== 'main') git(['branch', '-m', branch, 'main']);
git(['remote', 'remove', 'origin'], { stdio: ['ignore', 'ignore', 'ignore'] });
git(['remote', 'add', 'origin', `https://github.com/${login}/${REPO}.git`]);

console.log(`Pushing main (${git(['rev-list', '--count', 'HEAD'])} commits) to github.com/${login}/${REPO} ...`);
try {
  execFileSync('git', ['push', '--quiet', remote, 'HEAD:main', '--force'], { stdio: ['ignore', 'inherit', 'inherit'] });
} catch {
  console.error('Push failed. Check that the token has the `repo` scope and that the account can create repos.');
  process.exit(1);
}
git(['remote', 'set-url', 'origin', `https://github.com/${login}/${REPO}.git`]);

console.log('');
console.log('Done.');
console.log(`Repository: https://github.com/${login}/${REPO}`);
console.log(`Render: New > Blueprint > pick ${login}/${REPO}`);
