import { readFileSync, readdirSync } from 'fs';
import { execFileSync } from 'child_process';
import { join, dirname, basename } from 'path';
import { fileURLToPath } from 'url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const bucketDir = join(root, 'bucket');
const dryRun = process.argv.includes('--dry-run');
const token = process.env.GH_TOKEN || process.env.GITHUB_TOKEN || '';

function headers(url) {
  const h = { 'User-Agent': 'fonts-cdn-check-updates' };
  if (token && url.startsWith('https://api.github.com/')) {
    h.Authorization = `Bearer ${token}`;
    h.Accept = 'application/vnd.github+json';
  }
  return h;
}

function evalJsonPath(obj, jsonpath) {
  // Supports simple paths like $.a.b or $[0].commit.author.date
  const keys = jsonpath.replace(/^\$/, '').match(/[^.[\]]+|\[\d+\]/g) || [];
  let cur = obj;
  for (let k of keys) {
    if (!k.startsWith('[')) k = k.replace(/^\./, '');
    if (cur == null) return undefined;
    cur = k.startsWith('[') ? cur[Number(k.slice(1, -1))] : cur[k];
  }
  return cur;
}

async function getRemoteVersion(m, fontId) {
  const checkver = m.checkver;

  // Prefer the manifest's own checkver.github over guessing the repo from homepage.
  let githubRepo = null;
  if (checkver && typeof checkver === 'object' && typeof checkver.github === 'string') {
    githubRepo = checkver.github;
  } else if (checkver === 'github') {
    const match = (m.homepage || '').match(/github\.com\/([^/]+\/[^/#?]+)/);
    if (match) githubRepo = match[1].replace(/\.git$/, '');
  }

  if (githubRepo) {
    const url = `https://api.github.com/repos/${githubRepo}/releases/latest`;
    const res = await fetch(url, { headers: headers(url) });
    if (!res.ok) {
      console.warn(`::warning::GitHub latest release lookup failed for ${fontId} (${githubRepo}): ${res.status}`);
      return null;
    }
    const tag = (await res.json()).tag_name;
    return tag ? tag.replace(/^v/, '') : null;
  }

  if (checkver && typeof checkver === 'object' && checkver.url) {
    const res = await fetch(checkver.url, { headers: headers(checkver.url) });
    if (!res.ok) {
      console.warn(`::warning::checkver url failed for ${fontId}: ${res.status}`);
      return null;
    }
    let text = await res.text();
    if (checkver.jsonpath) {
      try {
        const val = evalJsonPath(JSON.parse(text), checkver.jsonpath);
        text = val == null ? '' : String(val);
      } catch {
        text = '';
      }
    }
    if (!text) return null;
    if (checkver.regex) {
      const re = new RegExp(checkver.regex);
      const match = text.match(re);
      if (!match) return null;
      return checkver.replace ? match[0].replace(re, checkver.replace) : match[0];
    }
    return text.trim();
  }

  return null;
}

for (const file of readdirSync(bucketDir).filter(f => f.endsWith('.json')).sort()) {
  const m = JSON.parse(readFileSync(join(bucketDir, file), 'utf-8'));
  const fontId = basename(file, '.json');
  const localVersion = m.version;

  if (!m.checkver || m._todo) {
    console.log(`Skipping ${fontId} (manual or missing checkver)`);
    continue;
  }

  const remoteVersion = await getRemoteVersion(m, fontId);
  if (!remoteVersion) {
    console.warn(`::warning::Could not determine remote version for ${fontId}`);
    continue;
  }

  console.log(`${fontId}: local ${localVersion}, remote ${remoteVersion}`);
  if (remoteVersion === localVersion) continue;

  const title = `[Features] ${fontId} : update version to ${remoteVersion}`;
  if (dryRun) {
    console.log(`[dry-run] Update available: ${title}`);
    continue;
  }

  const existing = JSON.parse(execFileSync('gh', [
    'issue', 'list', '--search', title, '--state', 'all', '--json', 'title',
  ], { encoding: 'utf-8' })).filter(i => i.title === title).length;

  if (existing === 0) {
    execFileSync('gh', [
      'issue', 'create', '--title', title,
      '--body', `New version ${remoteVersion} available for ${fontId} (current: ${localVersion}).`,
    ], { stdio: 'inherit' });
  } else {
    console.log(`Issue already exists for ${title}, skipping`);
  }
}
