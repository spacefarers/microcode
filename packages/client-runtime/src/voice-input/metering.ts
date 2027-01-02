// Ordinary speech sits well below full scale. Map a close-mic range onto the waveform
// so talking moves the bars, while room noise below the floor stays at rest.
const FLOOR_DECIBELS = -55;
const CEILING_DECIBELS = -12;

/** Microphone loudness in dBFS, as a 0–1 waveform level. */
export function voiceInputLevelFromDecibels(decibels: number | undefined) {
  if (decibels === undefined || !Number.isFinite(decibels) || decibels <= FLOOR_DECIBELS) return 0;
  if (decibels >= CEILING_DECIBELS) return 1;
  return (decibels - FLOOR_DECIBELS) / (CEILING_DECIBELS - FLOOR_DECIBELS);
}

/** The same level for a linear RMS sample amplitude in 0–1. */
export function voiceInputLevelFromRms(rms: number) {
  if (!(rms > 0)) return 0;
  return voiceInputLevelFromDecibels(20 * Math.log10(rms));
}
