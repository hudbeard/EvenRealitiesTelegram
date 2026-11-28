import processorUrl from "./pcm-worklet.js?url&no-inline";

/** Browser-only fallback; Even Hub uses its own SDK microphone instead. */
export class BrowserMicrophone {
  private close?: () => void;

  constructor(private accept: (pcm: Uint8Array) => void) {}

  stop() {
    this.close?.();
    this.close = undefined;
  }

  async start(signal: AbortSignal) {
    if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia)
      throw new Error("This browser needs HTTPS and microphone access. You can still use Quick Replies.");

    const context = new AudioContext({ sampleRate: 16000 });
    let stream: MediaStream | undefined;
    let node: AudioWorkletNode | undefined;
    let closed = false;
    const close = () => {
      if (closed) return;
      closed = true;
      if (node) {
        node.port.onmessage = null;
        node.disconnect();
      }
      stream?.getTracks().forEach((track) => track.stop());
      void context.close().catch(() => {});
    };
    this.close = close;
    const setup = async () => {
      const resume = context.resume();
      const media = navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1 }, video: false }).then((value) => {
        if (closed) value.getTracks().forEach((track) => track.stop());
        else stream = value;
      });
      await Promise.all([resume, media, context.audioWorklet.addModule(processorUrl)]);
      if (closed || !stream) return false;
      node = new AudioWorkletNode(context, "fieldline-pcm", { channelCount: 1, channelCountMode: "explicit" });
      node.port.onmessage = (event: MessageEvent<Uint8Array>) => this.accept(event.data);
      // The processor emits silence to the destination; audio is not played back.
      context.createMediaStreamSource(stream).connect(node).connect(context.destination);
      return true;
    };
    let abort = () => {};
    try {
      const cancelled = new Promise<false>((resolve) => {
        abort = () => { close(); resolve(false); };
        signal.addEventListener("abort", abort, { once: true });
      });
      if (signal.aborted) { abort(); return false; }
      return await Promise.race([setup(), cancelled]);
    } catch (error) {
      close();
      throw error;
    } finally {
      signal.removeEventListener("abort", abort);
    }
  }
}
