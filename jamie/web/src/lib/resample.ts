/**
 * Turns microphone audio at the device's rate (usually 44.1 or 48 kHz) into 16 kHz
 * signed 16-bit samples by averaging each output sample's window of input samples.
 * Averaging doubles as a simple low-pass filter, which is plenty for speech.
 */
export class Downsampler {
  private readonly ratio: number;
  private phase = 0;
  private acc = 0;
  private count = 0;

  constructor(inRate: number, outRate: number) {
    if (inRate < outRate) throw new Error(`Can't downsample ${inRate} Hz to ${outRate} Hz`);
    this.ratio = inRate / outRate;
  }

  process(input: Float32Array): Int16Array {
    const out = new Int16Array(Math.ceil(input.length / this.ratio) + 1);
    let n = 0;
    for (let i = 0; i < input.length; i++) {
      this.acc += input[i];
      this.count += 1;
      this.phase += 1;
      if (this.phase >= this.ratio) {
        this.phase -= this.ratio;
        const v = Math.max(-1, Math.min(1, this.acc / this.count));
        out[n++] = Math.round(v < 0 ? v * 0x8000 : v * 0x7fff);
        this.acc = 0;
        this.count = 0;
      }
    }
    return out.subarray(0, n);
  }
}
