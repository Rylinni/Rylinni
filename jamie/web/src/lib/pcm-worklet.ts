// Runs on the audio thread: downsamples the mic to 16 kHz PCM and posts ~100 ms chunks.
import { Downsampler } from "./resample";

declare const sampleRate: number;
declare function registerProcessor(name: string, ctor: unknown): void;
declare class AudioWorkletProcessor {
  readonly port: MessagePort;
}

const OUT_RATE = 16000;
const CHUNK_SAMPLES = 1600;

class PcmCapture extends AudioWorkletProcessor {
  private ds = new Downsampler(sampleRate, OUT_RATE);
  private buf = new Int16Array(CHUNK_SAMPLES);
  private fill = 0;

  process(inputs: Float32Array[][]): boolean {
    const channel = inputs[0]?.[0];
    if (!channel) return true;
    const samples = this.ds.process(channel);
    for (let i = 0; i < samples.length; i++) {
      this.buf[this.fill++] = samples[i];
      if (this.fill === CHUNK_SAMPLES) {
        const out = this.buf.buffer.slice(0);
        this.port.postMessage(out, [out]);
        this.fill = 0;
      }
    }
    return true;
  }
}

registerProcessor("pcm-capture", PcmCapture);
