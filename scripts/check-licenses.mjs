#!/usr/bin/env node
// License compliance check for runtime (non-dev) dependencies.
//
// - Published workspace packages must declare MIT, enable provenance, and ship
//   a LICENSE file.
// - Every third-party production dependency of each workspace (the published
//   package and the bundled web app) must use an allowlisted permissive
//   license. Root-level dev tooling (TypeScript, Vitest, Wrangler, ...) is not
//   redistributed and is not part of this check.
//
// The production dependency closure is computed from package-lock.json instead
// of `npm ls`, so results are identical across npm versions and platforms.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

const ALLOWED_LICENSES = new Set([
  'MIT',
  'MIT-0',
  'ISC',
  'Apache-2.0',
  'BSD-2-Clause',
  'BSD-3-Clause',
  '0BSD',
  'CC0-1.0',
  'Unlicense',
  'Zlib',
  'BlueOak-1.0.0',
]);

const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'));

/** Evaluate an SPDX license expression against the allowlist (AND/OR/WITH, parentheses). */
function isAllowedExpression(expression) {
  const stripOuter = (value) => {
    let result = value.trim();
    while (result.startsWith('(') && result.endsWith(')')) {
      let depth = 0;
      let wraps = true;
      for (let i = 0; i < result.length; i++) {
        if (result[i] === '(') depth++;
        else if (result[i] === ')') depth--;
        if (depth === 0 && i < result.length - 1) {
          wraps = false;
          break;
        }
      }
      if (!wraps) break;
      result = result.slice(1, -1).trim();
    }
    return result;
  };
  const splitTop = (value, operator) => {
    const parts = [];
    let depth = 0;
    let start = 0;
    for (let i = 0; i < value.length; i++) {
      if (value[i] === '(') depth++;
      else if (value[i] === ')') depth--;
      else if (depth === 0 && value.startsWith(operator, i)) {
        parts.push(value.slice(start, i).trim());
        i += operator.length - 1;
        start = i + 1;
      }
    }
    parts.push(value.slice(start).trim());
    return parts;
  };

  const text = stripOuter(expression);
  if (text === '') return false;
  const orParts = splitTop(text, ' OR ');
  if (orParts.length > 1) return orParts.some((part) => isAllowedExpression(part));
  const andParts = splitTop(text, ' AND ');
  if (andParts.length > 1) return andParts.every((part) => isAllowedExpression(part));
  const withMatch = /^(\S+)\s+WITH\s+\S+$/.exec(text);
  const license = withMatch ? withMatch[1] : text;
  return ALLOWED_LICENSES.has(license);
}

// --- Workspace metadata -----------------------------------------------------
const rootPkg = readJson(join(root, 'package.json'));
const workspacePackages = [];
for (const pattern of rootPkg.workspaces ?? []) {
  if (!pattern.endsWith('/*')) continue;
  const dir = join(root, pattern.slice(0, -2));
  if (!existsSync(dir)) continue;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const pkgDir = join(dir, entry.name);
    const pkgPath = join(pkgDir, 'package.json');
    if (existsSync(pkgPath)) {
      workspacePackages.push({ dir: pkgDir, rel: `${pattern.slice(0, -2)}/${entry.name}`, pkg: readJson(pkgPath) });
    }
  }
}

const problems = [];
if (!existsSync(join(root, 'LICENSE'))) problems.push('missing root LICENSE file');

for (const { dir, pkg } of workspacePackages) {
  if (pkg.private === true) continue;
  if (pkg.license !== 'MIT') problems.push(`${pkg.name}: package license is ${JSON.stringify(pkg.license)}, expected "MIT"`);
  if (pkg.publishConfig?.provenance !== true) problems.push(`${pkg.name}: publishConfig.provenance should be true`);
  if (!existsSync(join(dir, 'LICENSE'))) problems.push(`${pkg.name}: missing LICENSE file next to package.json`);
}

// --- Production dependency closure from package-lock.json --------------------
const lockPath = join(root, 'package-lock.json');
const lock = existsSync(lockPath) ? readJson(lockPath) : { packages: {} };
const lockPackages = lock.packages ?? {};

/** Directories to try when resolving `name` from a lockfile package path (innermost first). */
function ancestorBases(lockKey) {
  const bases = [];
  let current = lockKey;
  while (current !== '') {
    bases.push(current);
    const idx = current.lastIndexOf('/node_modules/');
    if (idx !== -1) current = current.slice(0, idx);
    else current = ''; // workspace dir or top-level node_modules → fall back to root
  }
  bases.push('');
  return bases;
}

function resolveDependency(fromKey, name) {
  for (const base of ancestorBases(fromKey)) {
    const candidate = base === '' ? `node_modules/${name}` : `${base}/node_modules/${name}`;
    if (lockPackages[candidate]) return candidate;
  }
  return null;
}

function dependencyNames(entry) {
  return [...Object.keys(entry.dependencies ?? {}), ...Object.keys(entry.optionalDependencies ?? {})];
}

function licenseOf(lockKey, entry) {
  if (typeof entry.license === 'string' && entry.license.trim() !== '') return entry.license.trim();
  const pkgPath = join(root, lockKey, 'package.json');
  if (!existsSync(pkgPath)) return null;
  const pkg = readJson(pkgPath);
  if (typeof pkg.license === 'string' && pkg.license.trim() !== '') return pkg.license.trim();
  if (Array.isArray(pkg.licenses)) {
    const text = pkg.licenses.map((l) => (typeof l === 'string' ? l : l?.type)).filter(Boolean).join(' OR ');
    if (text) return text;
  }
  return 'UNKNOWN';
}

const seen = new Map(); // name@version -> license
const visitedKeys = new Set();

for (const ws of workspacePackages) {
  const entry = lockPackages[ws.rel];
  if (!entry) continue; // workspace not present in the lockfile yet
  const startDeps = dependencyNames({ ...ws.pkg, ...entry });
  const stack = startDeps.map((name) => ({ from: ws.rel, name }));
  while (stack.length > 0) {
    const { from, name } = stack.pop();
    const resolvedKey = resolveDependency(from, name);
    if (!resolvedKey) {
      const message = `${name} (required by ${from || 'root'}): not found in package-lock.json`;
      if (!problems.includes(message)) problems.push(message);
      continue;
    }
    const depEntry = lockPackages[resolvedKey];
    if (depEntry.link === true) continue; // workspace link
    const dedupeKey = `${resolvedKey}@${depEntry.version ?? 'unknown'}`;
    if (visitedKeys.has(dedupeKey)) continue;
    visitedKeys.add(dedupeKey);

    const display = `${name}@${depEntry.version ?? 'unknown'}`;
    const license = licenseOf(resolvedKey, depEntry);
    if (license === null) {
      problems.push(`${display}: cannot locate package.json at ${join(root, resolvedKey, 'package.json')}`);
    } else {
      if (!seen.has(display)) seen.set(display, license);
      if (!isAllowedExpression(license)) {
        problems.push(`${display}: license ${JSON.stringify(license)} is not allowed by the permissive allowlist`);
      }
    }
    for (const child of dependencyNames(depEntry)) stack.push({ from: resolvedKey, name: child });
  }
}

if (problems.length > 0) {
  console.error('License check failed:');
  for (const problem of problems) console.error(`  - ${problem}`);
  process.exit(1);
}

console.log(`Workspace packages: ${workspacePackages.map((w) => `${w.pkg.name} (${w.pkg.license ?? 'private'})`).join(', ') || 'none'}`);
if (seen.size === 0) {
  console.log('No third-party production dependencies. License check passed.');
} else {
  console.log(`Production dependencies (${seen.size}):`);
  for (const [key, license] of seen) console.log(`  - ${key}: ${license}`);
  console.log('License check passed.');
}
