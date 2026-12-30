#!/usr/bin/env node
// Check compatibility against a newer DSH release from npm and prepare a compatibility bump.
//
// Exit codes:
//   0  No new DSH version to test, OR tests passed (and package.json bumped unless --no-bump).
//   2  Tests / compatibility checks FAILED against a new DSH version (workflow opens an Issue).
//   1  Tooling / unexpected error.
//
// Options:
//   --target <version>    Explicit DSH version to test (default: npm dist-tag `latest`).
//   --dist-tag <tag>      npm dist-tag to track (default: `latest`).
//   --no-bump             Do not modify package.json / market/index.json; only run checks.
//   --dsh-dir <path>      Reuse an existing @deepseek-ai/dsh package directory instead of npm-installing.
//   --force               Run even if target equals the last tested DSH version.
//   --json-out <path>     Write machine-readable result summary JSON.
//   --report-out <path>   Write Markdown report (migration guides + test summary).

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { satisfies, incPatch, compare, isValid } from './lib/semver.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const STATE_PATH = path.join(ROOT, '.github', 'dsh-compat-state.json');

function argValue(flag) {
  const i = process.argv.indexOf(flag);
  return i >= 0 ? process.argv[i + 1] : undefined;
}
const hasFlag = flag => process.argv.includes(flag);

const DIST_TAG = argValue('--dist-tag') || 'latest';
const TARGET_ARG = argValue('--target');
const NO_BUMP = hasFlag('--no-bump');
const FORCE = hasFlag('--force');
const DSH_DIR_ARG = argValue('--dsh-dir');
const JSON_OUT = argValue('--json-out');
const REPORT_OUT = argValue('--report-out');

function runNpm(args, opts = {}) {
  if (process.env.npm_execpath && process.env.npm_execpath.endsWith('.js')) {
    return execFileSync(process.execPath, [process.env.npm_execpath, ...args], {
      encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], ...opts,
    });
  }
  const adjacent = path.join(path.dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js');
  if (fs.existsSync(adjacent)) {
    return execFileSync(process.execPath, [adjacent, ...args], {
      encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], ...opts,
    });
  }
  return execFileSync('npm', args, {
    encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], shell: process.platform === 'win32', ...opts,
  });
}

function writeOutputs(summary, reportMd) {
  if (JSON_OUT) fs.writeFileSync(JSON_OUT, JSON.stringify(summary, null, 2), 'utf8');
  if (REPORT_OUT && reportMd) fs.writeFileSync(REPORT_OUT, reportMd, 'utf8');
}

function readUpgradeGuides(dshDir, fromVersion, toVersion) {
  // Locate docs/upgrade-guide/README.md relative to the installed @deepseek-ai/dsh package.
  const candidates = [
    path.join(dshDir, 'docs', 'upgrade-guide'),
    path.resolve(dshDir, '..', 'docs', 'upgrade-guide'),
  ];
  const out = [];
  for (const dir of candidates) {
    const idxPath = path.join(dir, 'README.md');
    if (!fs.existsSync(idxPath)) continue;
    out.push(`> 索引来源：\`${idxPath}\`\n`);
    const lines = fs.readFileSync(idxPath, 'utf8').split(/\r?\n/);
    const sections = [];
    let cur = null;
    for (const line of lines) {
      if (line.startsWith('## ')) {
        cur = { heading: line.slice(3).trim(), lines: [] };
        sections.push(cur);
      } else if (cur) {
        cur.lines.push(line);
      }
    }
    // Sections are ordered newest first in the index; collect those strictly older than `toVersion`
    // and newer than (or equal to) `fromVersion` (or all <= fromVersion boundaries conservatively).
    const fromCore = fromVersion;
    for (const s of sections) {
      const v = s.heading.replace(/^v/, '');
      if (!isValid(v)) continue;
      // `v<T>` guide describes leaving T; relevant if T >= fromCore's baseline or T < toVersion.
      if (compare(v, toVersion) < 0 && compare(v, fromCore) >= 0) {
        out.push(`### ${s.heading}\n` + s.lines.slice(0, 14).join('\n').trim() + '\n');
      }
    }
    if (out.length === 1) out.push('两个版本之间没有列出破坏性变更章节（或版本目录结构不同，请人工复核 `docs/upgrade-guide/`）。\n');
    return out.join('\n');
  }
  return '未在安装包中找到 `docs/upgrade-guide/README.md`，请手动检查 DSH 升级指南。\n';
}

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^﻿/, ''));
}

function staticSurfaceCheck(dshDir) {
  const pkg = readJson(path.join(ROOT, 'package.json'));
  const dshPkgJson = readJson(path.join(dshDir, 'package.json'));
  const scopeDir = path.resolve(dshDir, '..'); // .../node_modules/@deepseek-ai

  const missing = [];
  for (const dep of pkg.dsh?.client?.inject || []) {
    const base = path.join(scopeDir, dep.replace(/^@deepseek-ai\//, ''));
    if (!fs.existsSync(path.join(base, 'package.json'))) missing.push(dep);
  }
  return {
    dshVersion: dshPkgJson.version,
    missingClientPackages: missing,
  };
}

function runTestSuites() {
  const script = path.join(ROOT, 'scripts', 'run-tests.mjs');
  const r = spawnSync(process.execPath, [script], {
    cwd: ROOT,
    env: {
      ...process.env,
      DSH_COMPAT_CHECK: '1',
    },
    encoding: 'utf8',
    timeout: 300_000,
  });
  const fullLog = `${r.stdout || ''}\n${r.stderr || ''}`.trim();
  // Also run individual files briefly to build a per-file summary table.
  const results = [];
  const table = [];
  for (const line of fullLog.split(/\r?\n/)) {
    const m = /^== (.+) ==$/.exec(line.trim());
    if (m) table.push({ name: m[1] });
  }
  const failMatches = [...fullLog.matchAll(/ℹ fail (\d+)/g)].some(m => Number(m[1]) > 0);
  return {
    ok: r.status === 0 && !failMatches,
    exitCode: r.status,
    tail: fullLog.slice(-8000),
    suiteCount: table.length,
  };
}

function updateReadmeDshRange(oldRange, newRange) {
  if (oldRange === newRange) return;
  for (const file of ['README.md', 'README.zh-CN.md']) {
    const p = path.join(ROOT, file);
    if (!fs.existsSync(p)) continue;
    const text = fs.readFileSync(p, 'utf8');
    if (text.includes(`\`${oldRange}\``)) {
      fs.writeFileSync(p, text.split(`\`${oldRange}\``).join(`\`${newRange}\``), 'utf8');
    }
  }
}

function main() {
  const pkgPath = path.join(ROOT, 'package.json');
  const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
  const oldEngines = pkg.engines?.dsh || '';

  const state = fs.existsSync(STATE_PATH)
    ? JSON.parse(fs.readFileSync(STATE_PATH, 'utf8'))
    : { lastTestedDshVersion: '0.4.0-rc.1' };

  let target = TARGET_ARG;
  if (!target) {
    const distTags = JSON.parse(runNpm(['view', '@deepseek-ai/dsh', 'dist-tags', '--json']));
    target = distTags[DIST_TAG];
    if (!target) throw new Error(`npm dist-tag "${DIST_TAG}" not found on @deepseek-ai/dsh`);
  }

  console.log(`[compat] Current plugin: ${pkg.name}@${pkg.version}, engines.dsh=${oldEngines}`);
  console.log(`[compat] Last tested DSH: ${state.lastTestedDshVersion}; candidate DSH (${DIST_TAG}): ${target}`);

  if (!FORCE && target === state.lastTestedDshVersion && !TARGET_ARG) {
    const summary = { changed: false, tested: false, compatible: true, target, reason: 'already-tested' };
    writeOutputs(summary, '');
    console.log(`[compat] DSH ${target} already tested. Nothing to do.`);
    return;
  }

  let tempDir = null;
  let dshDir = DSH_DIR_ARG ? path.resolve(DSH_DIR_ARG) : null;
  if (!dshDir) {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-compat-'));
    console.log(`[compat] Installing @deepseek-ai/dsh@${target} into ${tempDir} ...`);
    try {
      runNpm(['install', '--prefix', tempDir, '--no-save', '--no-audit', '--no-fund', '--loglevel=error', `@deepseek-ai/dsh@${target}`], {
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch (err) {
      const summary = { changed: false, tested: false, compatible: false, target, reason: 'install-failed', detail: String(err.stderr || err.message).slice(-3000) };
      writeOutputs(summary, `# DSH ${target} 安装失败\n\n\`\`\`\n${summary.detail}\n\`\`\`\n`);
      console.error(summary.detail);
      process.exit(1);
    }
    dshDir = path.join(tempDir, 'node_modules', '@deepseek-ai', 'dsh');
  }

  const reportParts = [];
  let compatible = true;
  try {
    const surface = staticSurfaceCheck(dshDir);
    reportParts.push(`## 目标 DSH 版本：\`${surface.dshVersion}\`\n`);
    reportParts.push(`## 1. Client 注入包静态检查\n`);
    if (surface.missingClientPackages.length > 0) {
      compatible = false;
      reportParts.push(`❌ 以下 \`dsh.client.inject\` 包在新版 DSH 中缺失：\n${surface.missingClientPackages.map(m => `- \`${m}\``).join('\n')}\n`);
    } else {
      reportParts.push(`✅ \`package.json\` 声明的全部 ${pkg.dsh?.client?.inject?.length || 0} 个注入包均存在。\n`);
    }

    reportParts.push(`## 2. 测试套件回归结果\n`);
    const testResult = runTestSuites();
    reportParts.push(`共运行 **${testResult.suiteCount}** 个测试套件：${testResult.ok ? '✅ 全部通过' : '❌ 存在失败'}\n`);
    if (!testResult.ok) {
      compatible = false;
      reportParts.push(`### 测试输出尾部\n\`\`\`\n${testResult.tail}\n\`\`\`\n`);
    }

    reportParts.push(`## 3. 相关升级指南摘录（${state.lastTestedDshVersion} → ${surface.dshVersion}）\n`);
    reportParts.push(readUpgradeGuides(dshDir, state.lastTestedDshVersion, surface.dshVersion));

    const targetVersion = surface.dshVersion;
    const newEngines = satisfies(targetVersion, oldEngines)
      ? oldEngines
      : (oldEngines ? `${oldEngines} || ^${targetVersion}` : `^${targetVersion}`);

    const summary = {
      changed: false,
      tested: true,
      compatible,
      target: targetVersion,
      previousTested: state.lastTestedDshVersion,
      oldEngines,
      newEngines,
      pluginVersion: pkg.version,
    };

    if (!compatible) {
      const md = `# ❌ 插件与 DSH \`${targetVersion}\` 存在兼容性问题\n\n` + reportParts.join('\n');
      writeOutputs(summary, md);
      console.error(`[compat] FAILED against DSH ${targetVersion}. Report written.`);
      process.exit(2);
    }

    if (!NO_BUMP) {
      pkg.engines = { ...(pkg.engines || {}), dsh: newEngines };
      // Bump patch version whenever a newer DSH version was verified so users on the new DSH get a fresh release.
      pkg.version = incPatch(pkg.version);
      fs.writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + '\n', 'utf8');
      updateReadmeDshRange(oldEngines, newEngines);
      fs.mkdirSync(path.dirname(STATE_PATH), { recursive: true });
      fs.writeFileSync(STATE_PATH, JSON.stringify({ lastTestedDshVersion: targetVersion }, null, 2) + '\n', 'utf8');
      execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'sync-market.mjs'), '--skip-npm'], {
        cwd: ROOT, stdio: 'inherit',
      });
      summary.changed = true;
      summary.pluginVersion = pkg.version;
    }

    const md = `# ✅ 插件兼容 DSH \`${targetVersion}\`\n\n` +
      (NO_BUMP
        ? '本次为预检（`--no-bump`），未修改版本号。\n\n'
        : `已自动准备兼容版本 **v${pkg.version}**（\`engines.dsh\`: \`${newEngines}\`）。合并此 PR 后将自动发布到 npm。\n\n`) +
      reportParts.join('\n');
    writeOutputs(summary, md);
    console.log(`[compat] DSH ${targetVersion} compatible. ${NO_BUMP ? '(dry-run)' : `Prepared plugin v${pkg.version}.`}`);
  } finally {
    if (tempDir && !process.env.KEEP_COMPAT_TMP) {
      try { fs.rmSync(tempDir, { recursive: true, force: true }); } catch { /* best effort */ }
    }
  }
}

try {
  main();
} catch (err) {
  console.error('[compat] Unexpected error:', err);
  process.exit(1);
}
