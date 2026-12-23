// Post-build fixups for the ltcgen package.
// 1. Make dist/cli.js executable.
// 2. Ensure dist/cli.js starts with the Node shebang.
import { chmodSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const cli = resolve(here, '../packages/ltcgen/dist/cli.js');

if (!existsSync(cli)) {
  console.error(`postbuild: missing ${cli}`);
  process.exit(1);
}

let source = readFileSync(cli, 'utf8');
if (!source.startsWith('#!')) {
  source = `#!/usr/bin/env node\n${source}`;
  writeFileSync(cli, source);
}
chmodSync(cli, 0o755);
