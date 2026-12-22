#!/usr/bin/env node
// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-console -- A one-shot asset helper with no Effect runtime; runs directly under Node.
// microcode: writes the sound a bot's page plays on the phone: two alternating tones, like a pager.
//
//   node scripts/fork/page-sound.ts
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import { PAGE_SOUND } from "../../packages/shared/src/fork/botPush.ts";

const OUT = NodePath.join(import.meta.dirname, "../../apps/mobile/assets/sounds", PAGE_SOUND);
const SAMPLE_RATE = 16_000;
const ROUND_SECONDS = 2;
// iOS plays its default sound instead of one that lasts 30 seconds or more.
const ROUNDS = 14;
const TONES_HZ = [988, 1_319];
const TONE_SECONDS = 0.18;
const TONES_PER_ROUND = 6;
// Fades out clicks at each tone's edges.
const EDGE_SECONDS = 0.005;
// Phone speakers are loudest around the third harmonic of these tones.
const HARMONICS = [
  [1, 0.85],
  [3, 0.5],
] as const;

function sampleAt(index: number): number {
  const seconds = (index / SAMPLE_RATE) % ROUND_SECONDS;
  const tone = Math.floor(seconds / TONE_SECONDS);
  if (tone >= TONES_PER_ROUND) return 0;
  const into = seconds - tone * TONE_SECONDS;
  const edge = Math.min(1, into / EDGE_SECONDS, (TONE_SECONDS - into) / EDGE_SECONDS);
  const hz = TONES_HZ[tone % TONES_HZ.length]!;
  return (
    edge *
    HARMONICS.reduce(
      (sum, [multiple, level]) => sum + level * Math.sin(2 * Math.PI * hz * multiple * into),
      0,
    )
  );
}

/** G.711 µ-law, which iOS accepts for alert sounds at half the size of 16-bit PCM. */
function muLaw(sample: number): number {
  const bias = 0x84;
  const sign = sample < 0 ? 0x80 : 0;
  const magnitude = Math.min(32_635, Math.round(Math.abs(sample) * 32_767)) + bias;
  const exponent = 31 - Math.clz32(magnitude >> 7);
  return ~(sign | (exponent << 4) | ((magnitude >> (exponent + 3)) & 0x0f)) & 0xff;
}

function chunk(type: string, body: Buffer): Buffer {
  const head = Buffer.alloc(12);
  head.write(type, 0, "latin1");
  head.writeBigInt64BE(BigInt(body.length), 4);
  return Buffer.concat([head, body]);
}

const description = Buffer.alloc(32);
description.writeDoubleBE(SAMPLE_RATE, 0);
description.write("ulaw", 8, "latin1");
// No flags, then one byte per packet, one frame per packet, one channel, eight bits.
[0, 1, 1, 1, 8].forEach((value, index) => description.writeUInt32BE(value, 12 + index * 4));

const frames = Buffer.from(
  Array.from({ length: SAMPLE_RATE * ROUND_SECONDS * ROUNDS }, (_, index) =>
    muLaw(sampleAt(index)),
  ),
);
const editCount = Buffer.alloc(4);
const fileHeader = Buffer.from("caff\u0000\u0001\u0000\u0000", "latin1");

NodeFS.mkdirSync(NodePath.dirname(OUT), { recursive: true });
NodeFS.writeFileSync(
  OUT,
  Buffer.concat([
    fileHeader,
    chunk("desc", description),
    chunk("data", Buffer.concat([editCount, frames])),
  ]),
);
console.log(`Wrote ${OUT}: ${ROUND_SECONDS * ROUNDS} seconds.`);
