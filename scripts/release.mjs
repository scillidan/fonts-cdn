import { readFileSync, readdirSync, statSync } from 'fs';
import { execFileSync } from 'child_process';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dryRun = process.argv.includes('--dry-run');

function git(...args) {
  return execFileSync('git', args, { cwd: root, encoding: 'utf-8' }).trim();
}

let oldFonts = [];
try {
  oldFonts = JSON.parse(git('show', 'HEAD:fonts.json'));
} catch {}

const oldVersions = new Map(oldFonts.map(f => [f.cssId, f.version]));
const newFonts = JSON.parse(readFileSync(join(root, 'fonts.json'), 'utf-8'));

// CSS urls are tagged by fontId, so resolve each cssId to its fonts/<fontId>/ owner.
const cssToFont = new Map();
const fontsDir = join(root, 'fonts');
for (const fontId of readdirSync(fontsDir)) {
  const dir = join(fontsDir, fontId);
  if (!statSync(dir).isDirectory()) continue;
  for (const file of readdirSync(dir)) {
    if (file.endsWith('.meta.json')) {
      cssToFont.set(file.replace(/\.meta\.json$/, ''), fontId);
    }
  }
}

const changed = new Map();
for (const f of newFonts) {
  if (oldVersions.get(f.cssId) !== f.version) {
    const fontId = cssToFont.get(f.cssId);
    if (fontId) changed.set(`${fontId}@${f.version}`, { fontId, version: f.version });
  }
}

if (!dryRun) {
  git('add', 'fonts.json', 'css');
  try {
    git('diff', '--cached', '--quiet');
  } catch {
    execFileSync('git', [
      '-c', 'user.name=github-actions[bot]',
      '-c', 'user.email=github-actions[bot]@users.noreply.github.com',
      'commit', '-m', 'chore: update css and fonts.json [skip ci]',
    ], { cwd: root, stdio: 'inherit' });
  }
  git('push');
}

for (const { fontId, version } of changed.values()) {
  const tag = `${fontId}@${version}`;
  let localExists = false;
  let remoteExists = false;
  try {
    execFileSync('git', ['rev-parse', '-q', '--verify', `refs/tags/${tag}`], { cwd: root, stdio: 'ignore' });
    localExists = true;
  } catch {}
  try {
    remoteExists = git('ls-remote', '--tags', 'origin', `refs/tags/${tag}`).length > 0;
  } catch {}

  if (localExists || remoteExists) {
    console.log(`Tag ${tag} already exists, skipping (tags are immutable)`);
    continue;
  }

  if (dryRun) {
    console.log(`[dry-run] Would tag ${tag}`);
  } else {
    git('tag', tag);
    git('push', 'origin', tag);
    console.log(`Tagged and pushed ${tag}`);
  }
}

if (changed.size === 0) console.log('No font versions changed.');
