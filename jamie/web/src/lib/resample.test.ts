import { describe, expect, it } from "vitest";
import { Downsampler } from "./resample";

describe("Downsampler", () => {
  it.each([48000, 44100, 16000])("produces 16 kHz output from %i Hz across uneven chunks", (rate) => {
    const d = new Downsampler(rate, 16000);
    let total = 0;
    // One second of input delivered in 128-sample render quanta.
    for (let i = 0; i < rate; i += 128) total += d.process(new Float32Array(Math.min(128, rate - i)).fill(0.5)).length;
    expect(Math.abs(total - 16000)).toBeLessThanOrEqual(1);
  });

  it("averages and converts to 16-bit, clipping out-of-range input", () => {
    const d = new Downsampler(48000, 16000);
    expect(Array.from(d.process(Float32Array.from([1, 1, 1, -1, -1, -1, 2, 2, 2, 0.5, 0.5, -0.5])))).toEqual([
      32767, -32768, 32767, 5461,
    ]);
  });
});
