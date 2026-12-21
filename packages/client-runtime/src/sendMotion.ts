export const SEND_DURATION_MS = 420;

function smooth(t: number) {
  "worklet";
  const p = Math.min(1, Math.max(0, t));
  return p * p * (3 - 2 * p);
}

// Close around the text before lifting it out of the input.
export function sendProgress(t: number) {
  "worklet";
  return {
    x: smooth(1 - Math.pow(Math.max(0, 1 - t / 0.99), 1.59)),
    y: smooth(1 - Math.pow(Math.min(1, (1 - t) / 0.845), 1.55)),
    tone: smooth((t - 0.01) / 0.46),
  };
}
