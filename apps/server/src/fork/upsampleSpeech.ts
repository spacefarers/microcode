/** Dictation records at 16 kHz and OpenAI's live models read 24 kHz: three samples for every two. */
export function upsampleSpeech(): (pcm: Float32Array) => Float32Array {
  let previous = 0;
  let consumed = 0;
  let produced = 0;
  return (pcm) => {
    // Output sample n sits at input position n * 2/3; position p needs samples p and p + 1.
    const end = Math.floor(((consumed + pcm.length - 1) * 3) / 2) + 1;
    const out = new Float32Array(Math.max(0, end - produced));
    for (let index = 0; index < out.length; index++) {
      const position = ((produced + index) * 2) / 3 - consumed;
      const left = Math.floor(position);
      const from = left < 0 ? previous : pcm[left]!;
      const to = left + 1 < pcm.length ? pcm[left + 1]! : from;
      out[index] = from + (to - from) * (position - left);
    }
    produced += out.length;
    consumed += pcm.length;
    previous = pcm.at(-1) ?? previous;
    return out;
  };
}
