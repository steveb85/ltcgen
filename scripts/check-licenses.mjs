#!/usr/bin/env node
// License compliance check for runtime (non-dev) dependencies.
//
// Checks, for every workspace package:
// - Published packages must declare the MIT license and ship a LICENSE file,
//   and must enable npm provenance.
// - Every third-party production dependency of each workspace (the published
//   package and the bundled web app) must use an allowlisted permissive
//   license. Root-level dev tooling (TypeScript, Vitest, Wrangler, ...) is not
//   redistributed and is not part of this check.
import { execFileSync } from 'node:child_process';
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

// Evaluate an SPDX license expression such as "MIT", "(MIT OR Apache-2.0)" or
// "Apache-2.0 AND LGPL-3.0-or-later AND MIT" against the allowlist.
export function isAllowedExpression(expression) {
  let text = expression.trim();
  // Strip balanced outer parentheses.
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
  // Split on a top-level operator (outside parentheses).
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

  text = stripOuter(text);
  if (text === '') return false;

  const orParts = splitTop(text, ' OR ');
  if (orParts.length > 1) return orParts.some((part) => isAllowedExpression(part));
  const andParts = splitTop(text, ' AND ');
  if (andParts.length > 1) return andParts.every((part) => isAllowedExpression(part));

  const withMatch = /^(\S+)\s+WITH\s+\S+$/.exec(text);
  const license = withMatch ? withMatch[1] : text;
  return ALLOWED_LICENSES.has(license);
}

const rootPkg = readJson(join(root, 'package.json'));
const workspacePackages = [];
for (const pattern of rootPkg.workspaces ?? []) {
  if (!pattern.endsWith('/*')) continue;
  const dir = join(root, pattern.slice(0, -2));
  if (!existsSync(dir)) continue;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const pkgPath = join(dir, entry.name, 'package.json');
    if (existsSync(pkgPath)) workspacePackages.push({ dir: join(dir, entry.name), pkg: readJson(pkgPath) });
  }
}
const workspaceNames = new Set(workspacePackages.map((w) => w.pkg.name));

const problems = [];
if (!existsSync(join(root, 'LICENSE'))) problems.push('missing root LICENSE file');

for (const { dir, pkg } of workspacePackages) {
  if (pkg.private === true) continue;
  if (pkg.license !== 'MIT') problems.push(`${pkg.name}: package license is ${JSON.stringify(pkg.license)}, expected "MIT"`);
  if (pkg.publishConfig?.provenance !== true) problems.push(`${pkg.name}: publishConfig.provenance should be true`);
  if (!existsSync(join(dir, 'LICENSE'))) problems.push(`${pkg.name}: missing LICENSE file next to package.json`);
}

// --- Production dependency trees per workspace ------------------------------
function lsWorkspaceTree(name) {
  try {
    const out = execFileSync('npm', ['ls', '--omit=dev', '--all', '--json', '-w', name], {
      cwd: root,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    return JSON.parse(out);
  } catch (err) {
    if (typeof err.stdout === 'string' && err.stdout.trim()) return JSON.parse(err.stdout);
    throw err;
  }
}

const seen = new Map(); // name@version -> license
function walk(deps) {
  for (const [name, info] of Object.entries(deps ?? {})) {
    if (workspaceNames.has(name)) continue;
    if (!info || typeof info !== 'object') continue;
    const version = info.version ?? 'unknown';
    const key = `${name}@${version}`;
    if (seen.has(key)) continue;
    const pkgPath = join(root, 'node_modules', name, 'package.json');
    if (!existsSync(pkgPath)) {
      problems.push(`${key}: cannot locate package.json at ${pkgPath}`);
      seen.set(key, 'UNKNOWN');
      continue;
    }
    const depPkg = readJson(pkgPath);
    let license = depPkg.license;
    if (!license && Array.isArray(depPkg.licenses)) {
      license = depPkg.licenses.map((l) => l.type ?? l).join(' OR ');
    }
    license = typeof license === 'string' && license.trim() !== '' ? license.trim() : 'UNKNOWN';
    seen.set(key, license);
    if (!isAllowedExpression(license)) {
      problems.push(`${key}: license ${JSON.stringify(license)} is not allowed by the permissive allowlist`);
    }
    walk(info.dependencies);
  }
}

for (const { pkg } of workspacePackages) {
  const tree = lsWorkspaceTree(pkg.name);
  walk(tree.dependencies);
}

if (problems.length > 0) {
  console.error('License check failed:');
  for (const problem of problems) console.error(`  - ${problem}`);
  process.exit(1);
}

const thirdParty = [...seen.entries()];
console.log(`Workspace packages: ${workspacePackages.map((w) => `${w.pkg.name} (${w.pkg.license ?? 'private'})`).join(', ') || 'none'}`);
if (thirdParty.length === 0) {
  console.log('No third-party production dependencies. License check passed.');
} else {
  console.log(`Production dependencies (${thirdParty.length}):`);
  for (const [key, license] of thirdParty) console.log(`  - ${key}: ${license}`);
  console.log('License check passed.');
}
