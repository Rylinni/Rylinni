import workletUrl from "./pcm-worklet.ts?worker&url";

/**
 * Captures the microphone as 16 kHz PCM chunks.
 * start() must be called from a tap/click: iOS only allows audio to start from a user gesture.
 */
export class Mic {
  onChunk: (chunk: ArrayBuffer) => void = () => {};
  /** Called if the mic stops on its own (e.g. the app went to the background on iOS). */
  onEnded: () => void = () => {};

  private ctx: AudioContext | null = null;
  private stream: MediaStream | null = null;
  private node: AudioWorkletNode | null = null;

  get running(): boolean {
    return this.ctx?.state === "running" && !!this.stream?.getAudioTracks().some((t) => t.readyState === "live");
  }

  async start(): Promise<void> {
    this.stop();
    // Create and resume the context synchronously inside the gesture, before any await.
    const ctx = new AudioContext();
    const resumed = ctx.resume();
    this.ctx = ctx;
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
      await ctx.audioWorklet.addModule(workletUrl);
      await resumed;
      const source = ctx.createMediaStreamSource(this.stream);
      const node = new AudioWorkletNode(ctx, "pcm-capture", { numberOfInputs: 1, numberOfOutputs: 1 });
      node.port.onmessage = (e: MessageEvent<ArrayBuffer>) => this.onChunk(e.data);
      // Some browsers only run a worklet that's connected to the output; a muted gain keeps it silent.
      const mute = ctx.createGain();
      mute.gain.value = 0;
      source.connect(node).connect(mute).connect(ctx.destination);
      this.node = node;
      for (const track of this.stream.getAudioTracks()) track.addEventListener("ended", () => this.onEnded());
      ctx.addEventListener("statechange", () => {
        if (this.ctx === ctx && ctx.state !== "running") this.onEnded();
      });
    } catch (err) {
      this.stop();
      throw err;
    }
  }

  stop(): void {
    this.node?.port.close();
    this.node?.disconnect();
    this.stream?.getTracks().forEach((t) => t.stop());
    const ctx = this.ctx;
    this.ctx = null;
    this.node = null;
    this.stream = null;
    void ctx?.close().catch(() => {});
  }
}

export function micErrorMessage(err: unknown): string {
  const name = (err as { name?: string })?.name;
  if (name === "NotAllowedError" || name === "SecurityError") {
    return "Jamie needs the microphone. Allow it in Settings → Safari (or your browser) → Microphone, then try again.";
  }
  if (name === "NotFoundError") return "No microphone was found on this device.";
  return "Couldn't start the microphone. Try again.";
}
