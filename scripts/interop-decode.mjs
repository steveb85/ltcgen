#!/usr/bin/env node
// Decode a 16-bit PCM WAV file with ltcgen's decoder and print a JSON summary.
// Used by scripts/interop.mjs to check files produced by ltc-tools' ltcgen.
import { readFileSync } from 'node:fs';
import { decodeLtc, formatTimecodeValue } from '../packages/ltcgen/dist/index.js';

function readWav(path) {
  const buf = readFileSync(path);
  if (buf.length < 12 || buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WAVE') {
    throw new Error('not a RIFF/WAVE file');
  }
  let offset = 12;
  let fmt = null;
  let data = null;
  while (offset + 8 <= buf.length) {
    const id = buf.toString('ascii', offset, offset + 4);
    const size = buf.readUInt32LE(offset + 4);
    const body = offset + 8;
    if (id === 'fmt ') {
      fmt = {
        format: buf.readUInt16LE(body),
        channels: buf.readUInt16LE(body + 2),
        sampleRate: buf.readUInt32LE(body + 4),
        bits: buf.readUInt16LE(body + 14),
      };
    } else if (id === 'data') {
      data = buf.subarray(body, Math.min(buf.length, body + size));
    }
    offset = body + size + (size % 2);
  }
  if (!fmt || !data) throw new Error('missing fmt or data chunk');
  if (fmt.format !== 1 || fmt.bits !== 16) {
    throw new Error(`expected 16-bit PCM WAV, got format=${fmt.format} bits=${fmt.bits}`);
  }
  const frames = Math.floor(data.length / (2 * fmt.channels));
  const samples = new Float32Array(frames);
  for (let i = 0; i < frames; i++) samples[i] = data.readInt16LE(i * 2 * fmt.channels) / 32768;
  return { samples, sampleRate: fmt.sampleRate };
}

const file = process.argv[2];
if (!file) {
  console.error('usage: interop-decode.mjs <file.wav>');
  process.exit(2);
}
const { samples, sampleRate } = readWav(file);
const result = decodeLtc(samples, { sampleRate });
console.log(
  JSON.stringify({
    rate: result.rate ? (result.rate.id ?? result.rate.label) : null,
    dropFrame: result.dropFrame,
    frames: result.frames.map((f) => formatTimecodeValue(f.timecode).replace(/;/g, ':')),
    userBits: result.frames.map((f) => f.userBits),
  }),
);
