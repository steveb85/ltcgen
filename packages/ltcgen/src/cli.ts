#!/usr/bin/env node
import { nodeIo, runCli } from './cli-main.js';

// Exit quietly when the consumer of piped stdout goes away (e.g. `ltcgen -o - | head`).
process.stdout.on('error', (err: NodeJS.ErrnoException) => {
  if (err.code === 'EPIPE') process.exit(0);
  throw err;
});

process.exitCode = runCli(process.argv.slice(2), nodeIo);
