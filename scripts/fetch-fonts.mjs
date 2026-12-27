import { readFileSync, writeFileSync, readdirSync, existsSync, mkdirSync, statSync, copyFileSync, unlinkSync } from 'fs';
import { execFileSync, execSync } from 'child_process';
import { join, dirname, resolve } from 'path';
import { fileURLToPath } from 'url';
import { homedir } from 'os';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const bucketDir = join(root, 'bucket');
const fontsDir = join(root, 'fonts');
const dryRun = process.argv.includes('--dry-run');
const changedOnly = process.argv.includes('--changed');
const args = process.argv.slice(2).filter(a => !a.startsWith('--'));

const normalizeId = s => s.toLowerCase().replace(/[^a-z0-9]/g, '');

export function gitDir() {
  const dir = execSync('git rev-parse --git-dir', { cwd: root, encoding: 'utf-8' }).trim();
  return resolve(root, dir);
}

export const statePath = () => join(gitDir(), 'font-release-state.json');

function loadManifests() {
  if (!existsSync(bucketDir)) return [];
  return readdirSync(bucketDir)
    .filter(f => f.endsWith('.json'))
    .sort()
    .map(file => {
      const path = join(bucketDir, file);
      return { base: file.slice(0, -5), path, data: JSON.parse(readFileSync(path, 'utf-8')) };
    });
}

function fontDirMap() {
  const map = new Map();
  if (!existsSync(fontsDir)) return map;
  for (const dir of readdirSync(fontsDir)) {
    if (statSync(join(fontsDir, dir)).isDirectory()) map.set(normalizeId(dir), dir);
  }
  return map;
}

function copyFontFiles(scoopDir, fontDir) {
  const stack = [scoopDir];
  let copiedFonts = 0;
  while (stack.length) {
    const dir = stack.pop();
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) { stack.push(full); continue; }
      const isFont = entry.name.endsWith('.ttf') || entry.name.endsWith('.otf');
      const isLicenseOrSrc = /^LICENSE/i.test(entry.name) || /^OFL/i.test(entry.name) || entry.name.endsWith('.sfd');
      if (isFont || isLicenseOrSrc) {
        copyFileSync(full, join(fontDir, entry.name));
        if (isFont) copiedFonts++;
      }
    }
  }
  return copiedFonts;
}

function main() {
  const manifests = loadManifests();
  const dirMap = fontDirMap();
  let oldFontsJson = [];
  const fontsJsonPath = join(root, 'fonts.json');
  if (existsSync(fontsJsonPath)) oldFontsJson = JSON.parse(readFileSync(fontsJsonPath, 'utf-8'));

  const targets = [];

  if (changedOnly) {
    const oldVersions = new Map(oldFontsJson.map(f => [f.cssId, f.version]));
    for (const m of manifests) {
      const fontId = dirMap.get(normalizeId(m.base)) || m.base;
      const fontDir = join(fontsDir, fontId);
      const metaFiles = existsSync(fontDir) ? readdirSync(fontDir).filter(f => f.endsWith('.meta.json')) : [];
      const nonDeprecatedCssIds = metaFiles
        .filter(f => !JSON.parse(readFileSync(join(fontDir, f), 'utf-8')).deprecated)
        .map(f => f.replace(/\.meta\.json$/, ''));
      if (metaFiles.length > 0 && nonDeprecatedCssIds.length === 0) continue;

      const version = String(m.data.version);
      const stale = nonDeprecatedCssIds.length === 0 || nonDeprecatedCssIds.some(cssId => oldVersions.get(cssId) !== version);
      if (stale) targets.push({ fontId, version, manifest: m });
    }
  } else {
    for (const fontId of [...new Set(args)]) {
      const key = normalizeId(fontId);
      const m = manifests.find(x => x.base === fontId) || manifests.find(x => normalizeId(x.base) === key);
      if (!m) {
        console.warn(`::warning::No scoop manifest found for ${fontId} in bucket/, skipping`);
        continue;
      }
      targets.push({ fontId, version: String(m.data.version), manifest: m });
    }
  }

  if (targets.length === 0) {
    console.log('No fonts to fetch.');
    if (!dryRun) writeFileSync(statePath(), JSON.stringify({ oldFontsJson, targets: [] }));
    return;
  }

  if (dryRun) {
    for (const t of targets) console.log(`[dry-run] Would fetch ${t.fontId}@${t.version} from bucket/${t.manifest.base}.json`);
    return;
  }

  const fetched = [];
  for (const t of targets) {
    const fontDir = join(fontsDir, t.fontId);
    mkdirSync(fontDir, { recursive: true });
    for (const f of readdirSync(fontDir)) {
      if (f.endsWith('.ttf') || f.endsWith('.otf') || f.endsWith('.woff2') || f.endsWith('.sfd')) {
        unlinkSync(join(fontDir, f));
      }
    }

    try {
      execSync(`scoop uninstall "${t.manifest.base}"`, { stdio: 'ignore' });
    } catch {}

    console.log(`Installing ${t.manifest.base} via Scoop...`);
    execSync(`scoop install "${t.manifest.path}"`, { cwd: root, stdio: 'inherit' });

    const userProfile = process.env.USERPROFILE || homedir();
    const scoopDir = join(userProfile, 'scoop', 'apps', t.manifest.base, 'current');
    if (!existsSync(scoopDir)) throw new Error(`Scoop dir not found for ${t.manifest.base}: ${scoopDir}`);

    const copied = copyFontFiles(scoopDir, fontDir);
    if (copied === 0) throw new Error(`No .ttf/.otf files found in ${scoopDir}`);

    execFileSync(process.execPath, [join(root, 'scripts', 'process.mjs'), t.fontId], { cwd: root, stdio: 'inherit' });
    fetched.push({ fontId: t.fontId, version: t.version });
  }

  writeFileSync(statePath(), JSON.stringify({ oldFontsJson, targets: fetched }));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
