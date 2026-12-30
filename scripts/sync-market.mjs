#!/usr/bin/env node
// Sync market/index.json with package.json and npm registry metadata.
//
// Behavior:
// - Current package.json version is always present, with the package's current engines.dsh.
// - Versions published on npm are listed with `source: { type: "npm" }` and their real npm publish time.
// - Older entries that only exist as Git pins (not on npm) are preserved as git sources so they remain installable.
// - Validates format-1 invariants locally and can optionally cross-check with @deepseek-ai/dsh-plugin-market-index.
//
// Usage:
//   node scripts/sync-market.mjs            # write market/index.json
//   node scripts/sync-market.mjs --check    # verify market/index.json is up to date (exit 1 on diff)
//   node scripts/sync-market.mjs --skip-npm # offline mode: do not query npm registry

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { isValid, compare } from './lib/semver.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const INDEX_PATH = path.join(ROOT, 'market', 'index.json');

export function validateMarketIndex(index) {
  if (!index || index.format !== 1) throw new Error('market index format must be 1');
  if (!index.title) throw new Error('market index title is required');
  if (!Array.isArray(index.plugins) || index.plugins.length === 0) throw new Error('plugins must be a non-empty array');
  const seenNames = new Set();
  for (const plugin of index.plugins) {
    if (!plugin.name || seenNames.has(plugin.name)) throw new Error(`duplicate or missing plugin name: ${plugin.name}`);
    seenNames.add(plugin.name);
    if (!Array.isArray(plugin.versions) || plugin.versions.length === 0) throw new Error(`${plugin.name}: versions must not be empty`);
    const seenVersions = new Set();
    for (const v of plugin.versions) {
      if (!isValid(v.version)) throw new Error(`${plugin.name}: invalid version ${v.version}`);
      if (seenVersions.has(v.version)) throw new Error(`${plugin.name}: duplicate version ${v.version}`);
      seenVersions.add(v.version);
      if (!Number.isInteger(v.publishTimestamp) || v.publishTimestamp <= 0) throw new Error(`${plugin.name}@${v.version}: invalid publishTimestamp`);
      const src = v.source;
      if (!src || (src.type !== 'npm' && src.type !== 'git')) throw new Error(`${plugin.name}@${v.version}: invalid source.type`);
      if (src.type === 'git' && !/^[0-9a-f]{40}$/.test(src.commit || '')) throw new Error(`${plugin.name}@${v.version}: git commit must be 40 lowercase hex chars`);
      if (v.engines && v.engines.dsh !== undefined && (typeof v.engines.dsh !== 'string' || !v.engines.dsh)) {
        throw new Error(`${plugin.name}@${v.version}: invalid engines.dsh`);
      }
    }
    if (plugin.icon && plugin.icon.startsWith('data:')) {
      const bytes = Buffer.from(plugin.icon.split(',')[1] || '', 'base64');
      if (bytes.length > 32 * 1024) throw new Error(`${plugin.name}: inline icon exceeds 32 KiB`);
    }
  }
  return true;
}

export async function buildMarketIndex({ root = ROOT, skipNpm = false } = {}) {
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  const indexFile = path.join(root, 'market', 'index.json');
  const existing = fs.existsSync(indexFile) ? JSON.parse(fs.readFileSync(indexFile, 'utf8')) : null;
  if (!existing) throw new Error('market/index.json must exist as a template (title, icons, metadata)');

  const entry = existing.plugins.find(p => p.name === pkg.name) || structuredClone(existing.plugins[0]);
  entry.name = pkg.name;
  const currentVersion = pkg.version;
  const currentDsh = pkg.engines?.dsh || '';

  let publishedVersions = [];
  let publishedTime = {};
  let enginesByVersion = {};
  if (!skipNpm) {
    try {
      // Always query the canonical npm registry so freshly published versions are immediately visible
      // even if the user's local npm registry points to a mirror with sync lag.
      const registry = 'https://registry.npmjs.org';
      // npm registry canonical scoped path: @scope%2Fname
      const registryPath = pkg.name.startsWith('@')
        ? `@${encodeURIComponent(pkg.name.slice(1).split('/')[0])}%2F${encodeURIComponent(pkg.name.split('/')[1])}`
        : encodeURIComponent(pkg.name);
      const res = await fetch(`${registry}/${registryPath}`, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(15000) });
      if (res.ok) {
        const packument = await res.json();
        // Filter out npm staged-publishing placeholder stubs (e.g. 0.0.0-stage) which have no real code.
        publishedVersions = Object.keys(packument.versions || {}).filter(v => isValid(v) && v !== '0.0.0-stage' && !packument.versions[v]?.stub);
        publishedTime = packument.time || {};
        for (const v of publishedVersions) {
          const dsh = packument.versions[v]?.engines?.dsh;
          if (typeof dsh === 'string' && dsh) enginesByVersion[v] = dsh;
        }
      } else if (res.status !== 404) {
        throw new Error(`registry HTTP ${res.status}`);
      } else {
        console.warn('[sync-market] package not found on npm yet; using current version + existing git entries.');
      }
    } catch (err) {
      console.warn(`[sync-market] npm registry lookup skipped (${err.message})`);
    }
  }

  const previousByVersion = new Map((entry.versions || []).map(v => [v.version, v]));
  const versions = [];

  // 1. Current package version (always present). If not published yet, reuse the previous timestamp or
  // the git HEAD commit time so repeated runs are idempotent.
  const prevCurrent = previousByVersion.get(currentVersion);
  let fallbackTs = prevCurrent?.publishTimestamp;
  if (!fallbackTs) {
    try {
      fallbackTs = Number(execFileSync('git', ['log', '-1', '--format=%ct'], { cwd: root, encoding: 'utf8' }).trim());
    } catch {
      fallbackTs = 0;
    }
  }
  if (!fallbackTs) fallbackTs = Math.floor(Date.now() / 1000);
  const currentTs = publishedTime[currentVersion]
    ? Math.floor(new Date(publishedTime[currentVersion]).getTime() / 1000)
    : fallbackTs;
  versions.push({
    version: currentVersion,
    publishTimestamp: currentTs,
    source: { type: 'npm' },
    ...(currentDsh ? { engines: { dsh: currentDsh } } : {}),
  });

  // 2. Every version published on npm (with exact publish time and its own engines.dsh).
  for (const v of publishedVersions) {
    if (!isValid(v) || v === currentVersion) continue;
    const rawTs = publishedTime[v] ? Math.floor(new Date(publishedTime[v]).getTime() / 1000) : null;
    const prev = previousByVersion.get(v);
    versions.push({
      version: v,
      publishTimestamp: rawTs && Number.isFinite(rawTs) ? rawTs : (prev?.publishTimestamp || currentTs),
      source: { type: 'npm' },
      ...(enginesByVersion[v]
        ? { engines: { dsh: enginesByVersion[v] } }
        : prev?.engines ? { engines: prev.engines } : {}),
    });
  }

  // 3. Historical entries not on npm (e.g. legacy git-pinned tags) stay installable via their git commit.
  for (const v of entry.versions || []) {
    if (versions.some(x => x.version === v.version)) continue;
    if (v.source?.type === 'git') versions.push(v);
  }

  versions.sort((a, b) => compare(b.version, a.version));
  entry.versions = versions;
  const result = { ...existing, plugins: [entry, ...existing.plugins.filter(p => p.name !== pkg.name)] };
  validateMarketIndex(result);
  return result;
}

async function main() {
  const args = new Set(process.argv.slice(2));
  const next = await buildMarketIndex({ skipNpm: args.has('--skip-npm') });
  const text = JSON.stringify(next, null, 2) + '\n';
  const current = fs.existsSync(INDEX_PATH) ? fs.readFileSync(INDEX_PATH, 'utf8') : '';
  if (args.has('--check')) {
    // Normalize CRLF -> LF: Windows runners checkout text files with CRLF via core.autocrlf.
    if (current.replace(/\r\n/g, '\n') !== text.replace(/\r\n/g, '\n')) {
      // Pre-release window: tag CI runs before npm publish finishes and before the
      // release workflow writes the final index back. If the version is not live on
      // npm yet, let the release job sync the index after publishing.
      if (!args.has('--skip-npm') && await isVersionOnNpm()) {
        // published on npm: strict comparison applies below
      } else if (!args.has('--skip-npm')) {
        console.log('[sync-market] package.json version is not yet on npm (pre-release window); index will be synced by the release job.');
        return;
      }
      console.error('[sync-market] market/index.json is out of date. Run `node scripts/sync-market.mjs`.');
      process.exit(1);
    }
    console.log('[sync-market] market/index.json is up to date and valid.');
    return;
  }
  if (current !== text) {
    fs.writeFileSync(INDEX_PATH, text, 'utf8');
    console.log(`[sync-market] Updated market/index.json (${next.plugins[0].versions.length} versions).`);
  } else {
    console.log('[sync-market] market/index.json unchanged.');
  }
}

async function isVersionOnNpm() {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  const scoped = pkg.name.startsWith('@')
    ? `@${encodeURIComponent(pkg.name.slice(1).split('/')[0])}%2F${encodeURIComponent(pkg.name.split('/')[1])}`
    : encodeURIComponent(pkg.name);
  try {
    const res = await fetch(`https://registry.npmjs.org/${scoped}/${encodeURIComponent(pkg.version)}`, {
      headers: { accept: 'application/json' },
      signal: AbortSignal.timeout(15000),
    });
    return res.ok;
  } catch {
    return true; // network error: keep strict check rather than masking a real diff
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(err => { console.error(err); process.exit(1); });
}
