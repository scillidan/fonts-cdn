import { readFileSync, readdirSync, existsSync, statSync, unlinkSync } from 'fs';
import { execFileSync } from 'child_process';
import { join, dirname, relative, resolve } from 'path';
import { fileURLToPath } from 'url';
import { gitDir, statePath } from './fetch-fonts.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dryRun = process.argv.includes('--dry-run');
const GIT_DIR = gitDir();
const posix = p => p.split('\\').join('/');

function git(...args) {
  return execFileSync('git', args, { cwd: root, encoding: 'utf-8' }).trim();
}

function gitWithIndex(env, ...args) {
  return execFileSync('git', args, { cwd: root, env: { ...process.env, ...env }, encoding: 'utf-8' }).trim();
}

function listFiles(dir, filter) {
  if (!existsSync(dir) || !statSync(dir).isDirectory()) return [];
  return readdirSync(dir).filter(f => filter(f)).map(f => posix(relative(root, join(dir, f))));
}

function tagExists(tag) {
  try {
    execFileSync('git', ['rev-parse', '-q', '--verify', `refs/tags/${tag}`], { cwd: root, stdio: 'ignore' });
    return true;
  } catch {}
  try {
    return git('ls-remote', '--tags', 'origin', `refs/tags/${tag}`).length > 0;
  } catch {
    return false;
  }
}

function orphanCommit(files, message, indexPath) {
  const env = { GIT_INDEX_FILE: indexPath };
  try {
    gitWithIndex(env, 'read-tree', '--empty');
    for (let i = 0; i < files.length; i += 100) {
      gitWithIndex(env, 'add', '-f', '--', ...files.slice(i, i + 100));
    }
    const tree = gitWithIndex(env, 'write-tree');
    return execFileSync('git', [
      '-c', 'user.name=github-actions[bot]',
      '-c', 'user.email=github-actions[bot]@users.noreply.github.com',
      'commit-tree', tree, '-m', message,
    ], { cwd: root, env: { ...process.env, ...env }, encoding: 'utf-8' }).trim();
  } finally {
    if (existsSync(indexPath)) unlinkSync(indexPath);
  }
}

function loadState() {
  if (existsSync(statePath())) {
    return JSON.parse(readFileSync(statePath(), 'utf-8'));
  }

  // Fallback: diff committed fonts.json against freshly built fonts.json per cssId.
  let oldFontsJson = [];
  try { oldFontsJson = JSON.parse(git('show', 'HEAD:fonts.json')); } catch {}
  const oldVersions = new Map(oldFontsJson.map(f => [f.cssId, f.version]));
  const newFonts = JSON.parse(readFileSync(join(root, 'fonts.json'), 'utf-8'));

  const cssToFont = new Map();
  const fontsDir = join(root, 'fonts');
  if (existsSync(fontsDir)) {
    for (const fontId of readdirSync(fontsDir)) {
      for (const meta of listFiles(join(fontsDir, fontId), f => f.endsWith('.meta.json'))) {
        cssToFont.set(meta.split('/').pop().replace(/\.meta\.json$/, ''), fontId);
      }
    }
  }
  const targets = new Map();
  for (const f of newFonts) {
    if (oldVersions.get(f.cssId) !== f.version) {
      const fontId = cssToFont.get(f.cssId);
      if (fontId) targets.set(`${fontId}@${f.version}`, { fontId, version: String(f.version) });
    }
  }
  return { oldFontsJson, targets: [...targets.values()] };
}

function main() {
  const { targets } = loadState();

  if (!dryRun) {
    const stagePaths = existsSync(join(root, 'fonts.json')) ? ['fonts.json'] : [];
    const cssDir = join(root, 'css');
    stagePaths.push(...listFiles(cssDir, f => f.endsWith('.css')));
    if (existsSync(cssDir)) {
      for (const sub of readdirSync(cssDir)) {
        const subDir = join(cssDir, sub);
        if (statSync(subDir).isDirectory()) stagePaths.push(...listFiles(subDir, f => f.endsWith('.css')));
      }
    }
    const fontsDir = join(root, 'fonts');
    if (existsSync(fontsDir)) {
      for (const fontId of readdirSync(fontsDir)) {
        const fontDir = join(fontsDir, fontId);
        if (statSync(fontDir).isDirectory()) stagePaths.push(...listFiles(fontDir, f => f.endsWith('.meta.json')));
      }
    }
    if (stagePaths.length > 0) git('add', '-A', '--', ...stagePaths);
    let hasChanges = true;
    try { git('diff', '--cached', '--quiet'); hasChanges = false; } catch {}

    if (hasChanges) {
      git(
        '-c', 'user.name=github-actions[bot]',
        '-c', 'user.email=github-actions[bot]@users.noreply.github.com',
        'commit', '-m', 'chore: update css and fonts.json [skip ci]',
      );
    }
    const branch = process.env.GITHUB_REF_NAME || git('rev-parse', '--abbrev-ref', 'HEAD');
    git('push', 'origin', `HEAD:refs/heads/${branch}`);
  }

  for (const { fontId, version } of targets) {
    const tag = `${fontId}@${version}`;
    if (tagExists(tag)) {
      console.log(`Tag ${tag} already exists, skipping (tags are immutable)`);
      continue;
    }

    const fontDir = join(root, 'fonts', fontId);
    const woff2 = listFiles(fontDir, f => f.endsWith('.woff2'));
    if (woff2.length === 0) {
      console.warn(`::warning::No woff2 files found for ${fontId}, skipping tag ${tag}`);
      continue;
    }
    const otherAssets = listFiles(fontDir, f => /^LICENSE/i.test(f) || /^OFL/i.test(f) || f.endsWith('.sfd'));
    const cssFiles = new Set();
    for (const meta of listFiles(fontDir, f => f.endsWith('.meta.json'))) {
      const cssId = meta.split('/').pop().replace(/\.meta\.json$/, '');
      for (const css of listFiles(join(root, 'css'), f => f === `${cssId}.css`)) cssFiles.add(css);
      for (const css of listFiles(join(root, 'css', cssId), () => true)) cssFiles.add(css);
    }
    const files = [...woff2, ...otherAssets, ...cssFiles];

    if (dryRun) {
      console.log(`[dry-run] Would create orphan tag ${tag} with ${files.length} files`);
      continue;
    }

    const commitHash = orphanCommit(files, `release: ${tag}`, join(GIT_DIR, `tag-index-${process.pid}-${fontId}`));
    git('tag', tag, commitHash);
    git('push', 'origin', `refs/tags/${tag}:refs/tags/${tag}`);
    console.log(`Created and pushed immutable orphan tag ${tag}`);
  }

  if (targets.length === 0) console.log('No font releases to process.');
  if (!dryRun && existsSync(statePath())) unlinkSync(statePath());
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
