#!/usr/bin/env node
// License compliance check for runtime (non-dev) dependencies.
//
// - Every workspace package must declare the MIT license.
// - Every third-party production dependency must use an allowlisted
//   permissive license.
// - Dev-only tooling is checked separately by `npm audit` / review and is not
//   redistributed in the published package or web bundle.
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

// --- Workspace metadata -----------------------------------------------------
const rootPkg = readJson(join(root, 'package.json'));
const workspacePackages = [];
for (const pattern of rootPkg.workspaces ?? []) {
  if (!pattern.endsWith('/*')) continue;
  const dir = join(root, pattern.slice(0, -2));
  if (!existsSync(dir)) continue;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const pkgPath = join(dir, entry.name, 'package.json');
    if (existsSync(pkgPath)) workspacePackages.push({ path: pkgPath, pkg: readJson(pkgPath) });
  }
}
const workspaceNames = new Set(workspacePackages.map((w) => w.pkg.name));

const problems = [];
if (!existsSync(join(root, 'LICENSE'))) problems.push('missing root LICENSE file');
for (const { path, pkg } of workspacePackages) {
  if (pkg.private === true) continue;
  if (pkg.license !== 'MIT') problems.push(`${pkg.name}: package license is ${JSON.stringify(pkg.license)}, expected "MIT"`);
  if (pkg.publishConfig?.provenance !== true) problems.push(`${pkg.name}: publishConfig.provenance should be true`);
  if (!existsSync(join(path, '..', 'LICENSE'))) problems.push(`${pkg.name}: missing LICENSE file next to package.json`);
}

// --- Production dependency tree --------------------------------------------
function lsTree() {
  const out = execFileSync('npm', ['ls', '--omit=dev', '--all', '--json'], {
    cwd: root,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  return JSON.parse(out);
}

let tree = { dependencies: {} };
try {
  tree = lsTree();
} catch (err) {
  // npm ls exits non-zero on peer-dependency warnings but still prints JSON.
  if (typeof err.stdout === 'string' && err.stdout.trim()) {
    tree = JSON.parse(err.stdout);
  } else {
    throw err;
  }
}

const seen = new Map(); // name -> { version, license }
function walk(deps, trail) {
  for (const [name, info] of Object.entries(deps ?? {})) {
    if (workspaceNames.has(name)) continue;
    if (workspaceNames.has(trail)) {
      // dependencies of a workspace are ours
    }
    if (!info || typeof info !== 'object') continue;
    const version = info.version ?? 'unknown';
    const key = `${name}@${version}`;
    if (seen.has(key)) continue;
    const pkgPath = join(root, 'node_modules', name, 'package.json');
    if (!existsSync(pkgPath)) {
      // Could be nested under a parent; npm hoists almost everything, so flag it.
      problems.push(`${key}: cannot locate package.json at ${pkgPath}`);
      seen.set(key, { version, license: 'UNKNOWN' });
      continue;
    }
    const depPkg = readJson(pkgPath);
    let license = depPkg.license;
    if (!license && Array.isArray(depPkg.licenses)) {
      license = depPkg.licenses.map((l) => l.type ?? l).join(' OR ');
    }
    if (typeof license !== 'string' || license.trim() === '') {
      license = 'UNKNOWN';
    }
    seen.set(key, { version, license: license.trim() });
    if (!ALLOWED_LICENSES.has(license.trim())) {
      problems.push(`${key}: license ${JSON.stringify(license)} is not in the allowlist`);
    }
    walk(info.dependencies, name);
  }
}
walk(tree.dependencies, rootPkg.name);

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
  for (const [key, info] of thirdParty) console.log(`  - ${key}: ${info.license}`);
  console.log('License check passed.');
}
