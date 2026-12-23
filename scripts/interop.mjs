#!/usr/bin/env node
// Differential interoperability tests against x42/ltc-tools.
//
// ltc-tools is an external, GPL-2.0-licensed test oracle (installed from
// Homebrew or the OS package manager). It is never bundled, linked, or
// imported by ltcgen — it only runs as a separate process in this script and
// in CI. See docs/INTEROP.md.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const cli = join(root, 'packages/ltcgen/dist/cli.js');
const decodeScript = join(root, 'scripts/interop-decode.mjs');

function have(tool) {
  const probe = spawnSync(tool, ['--version'], { encoding: 'utf8' });
  return !probe.error;
}

if (!have('ltcdump') || !have('ltcgen')) {
  console.log('interop: ltc-tools (ltcgen / ltcdump) not found — skipping.');
  console.log('         macOS: brew install ltc-tools   Debian/Ubuntu: sudo apt-get install ltc-tools');
  process.exit(0);
}
if (!existsSync(cli)) {
  console.error(`interop: ${cli} is missing — run "npm run build" first.`);
  process.exit(1);
}

const work = mkdtempSync(join(tmpdir(), 'ltcgen-interop-'));
process.on('exit', () => rmSync(work, { recursive: true, force: true }));

const normalize = (tc) => tc.replace(/[.;]/g, ':');
let passed = 0;
const failures = [];

function check(name, fn) {
  try {
    fn();
    passed++;
    console.log(`  ok   ${name}`);
  } catch (err) {
    failures.push(`${name}: ${err.message}`);
    console.log(`  FAIL ${name}: ${err.message}`);
  }
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function runOurs(name, args) {
  const out = join(work, `${name.replace(/[^a-z0-9]+/gi, '-')}.wav`);
  const result = spawnSync(process.execPath, [cli, ...args, '--quiet', '-o', out], { encoding: 'utf8' });
  assert(result.status === 0, `ltcgen CLI failed (${result.status}): ${result.stderr}`);
  return out;
}

function ltcdump(file, extra = []) {
  const result = spawnSync('ltcdump', [...extra, '-F', file], { encoding: 'utf8' });
  assert(result.status === 0, `ltcdump failed: ${result.stderr}`);
  return result.stdout
    .split('\n')
    .filter((line) => line.trim() !== '' && !line.startsWith('#'))
    .map((line) => {
      const [left] = line.split('|');
      return left.trim().split(/\s+/);
    });
}

function decodeWithOurs(file) {
  const result = spawnSync(process.execPath, [decodeScript, file], { encoding: 'utf8' });
  assert(result.status === 0, `interop-decode failed: ${result.stderr}`);
  return JSON.parse(result.stdout);
}

// ---------------------------------------------------------------------------
console.log('Forward: ltcgen CLI -> ltcdump (x42/ltc-tools)');
// ---------------------------------------------------------------------------

function forwardCase(name, args, expectedTcs, opts = {}) {
  check(name, () => {
    const file = runOurs(name, args);
    const rows = ltcdump(file, opts.date ? ['-d'] : []);
    let tcs;
    let users = null;
    if (opts.date) {
      assert(rows.every((r) => r.length >= 3), `unexpected ltcdump -d row shape: ${JSON.stringify(rows[0])}`);
      tcs = rows.map((r) => normalize(r[2]));
      assert(rows.every((r) => r[0] === opts.date && r[1] === '+0000'), `date/zone mismatch: ${JSON.stringify(rows[0])}`);
      users = rows.map((r) => r[3] ?? null);
    } else {
      tcs = rows.map((r) => normalize(r[1]));
      users = rows.map((r) => r[0]);
    }
    assert(
      JSON.stringify(tcs) === JSON.stringify(expectedTcs.map(normalize)),
      `timecodes ${JSON.stringify(tcs)} != expected ${JSON.stringify(expectedTcs)}`,
    );
    if (opts.user) {
      assert(users.every((u) => u === opts.user), `user bits ${JSON.stringify(users)} != ${opts.user}`);
    }
  });
}

forwardCase(
  '25 fps, 5 frames, square',
  ['-f', '25', '-s', '01:00:00:00', '--frames', '5'],
  ['01:00:00:00', '01:00:00:01', '01:00:00:02', '01:00:00:03', '01:00:00:04'],
  { user: '00000000' },
);
forwardCase(
  '25 fps, 5 frames, rounded, 24-bit',
  ['-f', '25', '-s', '01:00:00:00', '--frames', '5', '-w', 'rounded', '-b', '24'],
  ['01:00:00:00', '01:00:00:01', '01:00:00:02', '01:00:00:03', '01:00:00:04'],
);
forwardCase(
  '25 fps, 5 frames, sine',
  ['-f', '25', '-s', '01:00:00:00', '--frames', '5', '-w', 'sine'],
  ['01:00:00:00', '01:00:00:01', '01:00:00:02', '01:00:00:03', '01:00:00:04'],
);
forwardCase(
  '23.976 fps, 4 frames',
  ['-f', '23.976', '-s', '01:00:00:00', '--frames', '4'],
  ['01:00:00:00', '01:00:00:01', '01:00:00:02', '01:00:00:03'],
);
forwardCase(
  '24 fps, 4 frames',
  ['-f', '24', '-s', '01:00:00:00', '--frames', '4'],
  ['01:00:00:00', '01:00:00:01', '01:00:00:02', '01:00:00:03'],
);
forwardCase(
  '30 fps, 4 frames',
  ['-f', '30', '-s', '01:00:00:00', '--frames', '4'],
  ['01:00:00:00', '01:00:00:01', '01:00:00:02', '01:00:00:03'],
);
forwardCase(
  '29.97 NDF across a second boundary',
  ['-f', '29.97', '-s', '01:00:59:28', '--frames', '4'],
  ['01:00:59:28', '01:00:59:29', '01:01:00:00', '01:01:00:01'],
);
forwardCase(
  '29.97 DF across a dropped minute boundary',
  ['-f', '29.97', '--df', '-s', '01:00:59:28', '--frames', '6'],
  ['01:00:59:28', '01:00:59:29', '01:01:00:02', '01:01:00:03', '01:01:00:04', '01:01:00:05'],
);
forwardCase(
  '29.97 DF across a tenth-minute boundary (no drop)',
  ['-f', '29.97', '--df', '-s', '01:09:59:28', '--frames', '4'],
  ['01:09:59:28', '01:09:59:29', '01:10:00:00', '01:10:00:01'],
);
forwardCase(
  '30 fps user bits A1B2C3D4 (ltcdump shows field 8 first)',
  ['-f', '30', '-s', '01:00:00:00', '--frames', '4', '-u', 'A1B2C3D4'],
  ['01:00:00:00', '01:00:00:01', '01:00:00:02', '01:00:00:03'],
  { user: '4d3c2b1a' },
);
forwardCase(
  '25 fps user bits A1B2C3D4 (PAL layout)',
  ['-f', '25', '-s', '01:00:00:00', '--frames', '3', '-u', 'A1B2C3D4'],
  ['01:00:00:00', '01:00:00:01', '01:00:00:02'],
  { user: '4d3c2b1a' },
);
forwardCase(
  '25 fps date in user bits, 2026-12-23',
  ['-f', '25', '-s', '01:00:00:00', '--frames', '3', '-u', 'date', '--date', '2026-12-23'],
  ['01:00:00:00', '01:00:00:01', '01:00:00:02'],
  { date: '2026-12-23' },
);
forwardCase(
  '29.97 DF date in user bits, 2000-01-05',
  ['-f', '29.97', '--df', '-s', '01:00:00;00', '--frames', '3', '-u', 'date', '--date', '2000-01-05'],
  ['01:00:00:00', '01:00:00:01', '01:00:00:02'],
  { date: '2000-01-05' },
);

// Rates above 30 fps use ST 12-1 frame-pair encoding. libltc 1.3 (which backs
// ltc-tools 0.7) does not implement frame pairs, so only the first frame is
// checked here; full round trips are covered by ltcgen's own decoder tests.
for (const [label, args, firstTc] of [
  ['48 fps (first frame smoke)', ['-f', '48', '-s', '01:00:00:00', '--frames', '4'], '01:00:00:00'],
  ['50 fps (first frame smoke)', ['-f', '50', '-s', '01:00:00:00', '--frames', '4'], '01:00:00:00'],
  ['59.94 DF (first frame smoke)', ['-f', '59.94', '--df', '-s', '01:00:00;00', '--frames', '4'], '01:00:00:00'],
  ['60 fps (first frame smoke)', ['-f', '60', '-s', '01:00:00:00', '--frames', '4'], '01:00:00:00'],
]) {
  check(label, () => {
    const file = runOurs(label, args);
    const rows = ltcdump(file);
    assert(rows.length >= 1, 'no frames decoded');
    assert(normalize(rows[0][1]) === firstTc, `first frame ${rows[0][1]} != ${firstTc}`);
  });
}

// ---------------------------------------------------------------------------
console.log('Reverse: ltcgen (x42/ltc-tools) -> ltcgen decoder');
// ---------------------------------------------------------------------------

function reverseCase(name, ltcgenArgs, opts = {}) {
  check(name, () => {
    const ref = join(work, `ref-${passed}.wav`);
    const gen = spawnSync(
      'ltcgen',
      [...ltcgenArgs, '-s', '48000', '-t', '01:00:10:00', '-l', '00:00:00:06', '-g', '-6', ref],
      { encoding: 'utf8' },
    );
    assert(gen.status === 0, `ltcgen failed: ${gen.stderr}`);
    const refRows = ltcdump(ref);
    const expected = refRows.map((r) => normalize(r[1]));
    assert(expected.length >= 5, `oracle decoded only ${expected.length} frames`);
    const ours = decodeWithOurs(ref);
    assert(
      JSON.stringify(ours.frames) === JSON.stringify(expected),
      `decoded ${JSON.stringify(ours.frames)} != ltcdump ${JSON.stringify(expected)}`,
    );
    if (opts.expectRate) {
      assert(ours.rate === opts.expectRate, `rate ${ours.rate} != ${opts.expectRate}`);
      assert(ours.dropFrame === Boolean(opts.dropFrame), `dropFrame ${ours.dropFrame} != ${opts.dropFrame}`);
    }
    if (opts.userFromLtcdump) {
      // our decoder prints user bits field 1 first; ltcdump prints field 8 first
      const reversed = refRows[0][0].toUpperCase().split('').reverse().join('');
      assert(ours.userBits.every((u) => u === reversed), `user bits ${ours.userBits[0]} != ${reversed}`);
    }
  });
}

reverseCase('ltcgen 25 fps -> ltcgen decoder', ['-f', '25/1ndf'], { expectRate: '25', dropFrame: false });
reverseCase('ltcgen 24 fps -> ltcgen decoder', ['-f', '24/1ndf'], { expectRate: '24', dropFrame: false });
reverseCase('ltcgen 30 fps -> ltcgen decoder', ['-f', '30/1ndf'], { expectRate: '30', dropFrame: false });
reverseCase('ltcgen 23.976 fps -> ltcgen decoder', ['-f', '24000/1001ndf'], { expectRate: '23.976', dropFrame: false });
reverseCase('ltcgen 29.97 NDF -> ltcgen decoder', ['-f', '30000/1001ndf'], { expectRate: '29.97', dropFrame: false });
reverseCase('ltcgen 29.97 DF -> ltcgen decoder', ['-f', '30000/1001df', '-d', '23/12/26'], {
  expectRate: '29.97',
  dropFrame: true,
});
reverseCase(
  'ltcgen 25 fps with user bits 12345678 -> ltcgen decoder',
  ['-f', '25/1ndf', '-u', '12345678'],
  { expectRate: '25', userFromLtcdump: true },
);

// ---------------------------------------------------------------------------
if (failures.length > 0) {
  console.error(`\ninterop: ${failures.length} failed, ${passed} passed`);
  for (const failure of failures) console.error(`  - ${failure}`);
  process.exit(1);
}
console.log(`\ninterop: all ${passed} checks passed`);
