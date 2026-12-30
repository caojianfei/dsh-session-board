// Minimal SemVer helpers used by release and DSH compatibility scripts (no dependencies).

export function parse(version) {
  const m = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/.exec(String(version).trim());
  if (!m) return null;
  return {
    major: Number(m[1]),
    minor: Number(m[2]),
    patch: Number(m[3]),
    prerelease: m[4] ? m[4].split('.') : [],
  };
}

export function isValid(version) {
  return parse(version) !== null;
}

function comparePrerelease(a, b) {
  if (a.length === 0 && b.length === 0) return 0;
  if (a.length === 0) return 1; // release > prerelease
  if (b.length === 0) return -1;
  const len = Math.max(a.length, b.length);
  for (let i = 0; i < len; i++) {
    if (i >= a.length) return -1;
    if (i >= b.length) return 1;
    const ai = a[i], bi = b[i];
    if (ai === bi) continue;
    const an = /^\d+$/.test(ai), bn = /^\d+$/.test(bi);
    if (an && bn) return Number(ai) - Number(bi);
    if (an) return -1;
    if (bn) return 1;
    return ai < bi ? -1 : 1;
  }
  return 0;
}

export function compare(a, b) {
  const pa = typeof a === 'object' && a !== null ? a : parse(a);
  const pb = typeof b === 'object' && b !== null ? b : parse(b);
  if (!pa || !pb) throw new Error(`Invalid SemVer comparison: ${JSON.stringify(a)} vs ${JSON.stringify(b)}`);
  if (pa.major !== pb.major) return pa.major - pb.major;
  if (pa.minor !== pb.minor) return pa.minor - pb.minor;
  if (pa.patch !== pb.patch) return pa.patch - pb.patch;
  return comparePrerelease(pa.prerelease, pb.prerelease);
}

function sameCore(a, b) {
  return a.major === b.major && a.minor === b.minor && a.patch === b.patch;
}

// Handles the DSH manifest range subset: exact versions, ^, ~, >=, and space-separated AND clauses.
export function satisfies(version, range) {
  const v = parse(version);
  if (!v || typeof range !== 'string' || !range.trim()) return false;
  const clauses = range.trim().split(/\s+/);
  return clauses.every(clause => {
    if (clause === '*' || clause === 'latest') return true;
    let op = '^';
    let rest = clause;
    const m = /^(>=|<=|>|<|=|~|\^)?(.+)$/.exec(clause);
    if (m) { op = m[1] || '='; rest = m[2]; }
    const target = parse(rest);
    if (!target) return false;

    if (op === '=') {
      if (!sameCore(v, target)) return false;
      // Per node-semver: prerelease matches only when core matches and comparator has prerelease.
      if (v.prerelease.length && target.prerelease.length === 0) return false;
      return comparePrerelease(v.prerelease, target.prerelease) === 0;
    }
    if (op === '^') {
      if (compare(v, target) < 0) return false;
      // Like node-semver: a prerelease only satisfies within the exact core version it belongs to.
      if (v.prerelease.length) {
        return v.major === target.major && v.minor === target.minor && v.patch === target.patch;
      }
      if (target.major > 0) return v.major === target.major;
      if (target.minor > 0) return v.major === 0 && v.minor === target.minor;
      return v.major === 0 && v.minor === 0 && v.patch === target.patch;
    }
    if (op === '~') {
      if (compare(v, target) < 0) return false;
      if (v.prerelease.length && (v.major !== target.major || v.minor !== target.minor || v.patch !== target.patch)) return false;
      return v.major === target.major && v.minor === target.minor;
    }
    if (op === '>=') {
      if (v.prerelease.length && target.prerelease.length === 0 && comparePrerelease(v.prerelease, []) !== 0 && sameCore(v, target)) return false;
      return compare(v, target) >= 0;
    }
    if (op === '>') return compare(v, target) > 0;
    if (op === '<=') return compare(v, target) <= 0;
    if (op === '<') return compare(v, target) < 0;
    return false;
  });
}

export function incPatch(version) {
  const p = parse(version);
  if (!p) throw new Error(`Cannot bump non-SemVer version: ${version}`);
  return `${p.major}.${p.minor}.${p.patch + 1}`;
}

export function widenRangeFor(range, targetVersion) {
  if (satisfies(targetVersion, range)) return range;
  if (!parse(targetVersion)) throw new Error(`Invalid target DSH version: ${targetVersion}`);
  // Use exact verified target as lower bound (prerelease-inclusive SemVer range), unioned with the old range
  // only if it remains a coherent caret range. Prefer the exact verified lower bound per DSH guidance.
  return `^${targetVersion}`;
}
