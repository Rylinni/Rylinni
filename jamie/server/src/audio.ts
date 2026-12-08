/**
 * Loudness of a chunk of 16-bit little-endian PCM, mapped from -60..0 dBFS to 0..1.
 * Used only for the "Jamie can hear you" meter.
 */
export function pcm16Level(buf: Buffer): number {
  const samples = buf.length >> 1;
  if (samples === 0) return 0;
  let sum = 0;
  for (let i = 0; i < samples; i++) {
    const s = buf.readInt16LE(i * 2) / 32768;
    sum += s * s;
  }
  const rms = Math.sqrt(sum / samples);
  const db = 20 * Math.log10(rms + 1e-9);
  return Math.min(1, Math.max(0, (db + 60) / 60));
}
