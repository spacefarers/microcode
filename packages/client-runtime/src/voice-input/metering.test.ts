import { expect, it } from "vite-plus/test";

import { voiceInputLevelFromDecibels, voiceInputLevelFromRms } from "./metering.ts";

it("keeps silence at rest and lifts ordinary speech well up the waveform", () => {
  expect(voiceInputLevelFromDecibels(undefined)).toBe(0);
  expect(voiceInputLevelFromDecibels(Number.NaN)).toBe(0);
  expect(voiceInputLevelFromDecibels(-80)).toBe(0);
  expect(voiceInputLevelFromDecibels(-55)).toBe(0);
  expect(voiceInputLevelFromDecibels(-12)).toBe(1);
  expect(voiceInputLevelFromDecibels(0)).toBe(1);

  // -30 dBFS used to land near 0.18 on the old square-root amplitude curve.
  expect(voiceInputLevelFromDecibels(-30)).toBeCloseTo(25 / 43);
  expect(voiceInputLevelFromRms(10 ** (-30 / 20))).toBeCloseTo(25 / 43);
  expect(voiceInputLevelFromRms(0)).toBe(0);
});
