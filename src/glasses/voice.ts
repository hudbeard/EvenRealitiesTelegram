export type VoiceMode = "hold" | "toggle";
export class VoiceLimitError extends Error {}

type VoiceHooks = {
  control: (enabled: boolean, signal: AbortSignal) => Promise<boolean>;
  transcribe: (
    pcm: Uint8Array<ArrayBuffer>,
    signal: AbortSignal,
  ) => Promise<string>;
  listening: (mode: VoiceMode) => void;
  processing: () => void;
  draft: (text: string) => Promise<void>;
  restore: () => void;
  error: (error: unknown) => void;
};

type Recording = {
  mode: VoiceMode;
  started: Promise<boolean>;
  abort: AbortController;
  chunks: Uint8Array[];
  size: number;
  byteLimit: number;
  timer?: ReturnType<typeof setTimeout>;
  stopping?: Promise<void>;
};

export class GlassesMicrophone {
  private current?: Recording;
  constructor(private hooks: VoiceHooks) {}

  get busy() {
    return this.current !== undefined;
  }
  get mode() {
    return this.current?.mode;
  }
  get recording() {
    return !!this.current && !this.current.stopping;
  }

  async start(mode: VoiceMode, maxMs = 30_000) {
    if (this.current) return;
    const abort = new AbortController();
    const recording: Recording = {
      mode,
      abort,
      chunks: [],
      size: 0,
      byteLimit: maxMs * 32, // 16 kHz PCM × 2 bytes per sample
      started: Promise.resolve().then(() =>
        abort.signal.aborted ? false : this.hooks.control(true, abort.signal),
      ),
    };
    this.current = recording;
    try {
      if (!(await recording.started))
        throw new Error("Could not start the glasses microphone.");
      if (recording.stopping) return;
      this.hooks.listening(mode);
      recording.timer = setTimeout(() => this.expire(maxMs), maxMs);
    } catch (error) {
      if (recording.stopping) return;
      this.current = undefined;
      throw error;
    }
  }

  accept(pcm: ArrayLike<number>) {
    const recording = this.current;
    if (!recording || recording.stopping) return;
    if (recording.size + pcm.length > recording.byteLimit) {
      this.expire(recording.byteLimit / 32);
      return;
    }
    recording.chunks.push(new Uint8Array(pcm));
    recording.size += pcm.length;
  }

  private expire(maxMs: number) {
    void this.cancel().then(() => {
      this.hooks.error(new VoiceLimitError(`Recording discarded. Finish within ${maxMs / 1000} seconds.`));
    }, this.hooks.error);
  }

  stop() {
    const recording = this.current;
    if (!recording) return Promise.resolve();
    clearTimeout(recording.timer);
    recording.stopping ??= this.finish(recording);
    return recording.stopping;
  }

  cancel() {
    this.current?.abort.abort();
    return this.stop();
  }

  private async finish(recording: Recording) {
    let presented = false;
    try {
      // If Back or release arrives during startup, wait for the enable to finish before disabling.
      if (!(await recording.started)) return;
      if (!(await this.hooks.control(false, recording.abort.signal)))
        throw new Error("Could not stop the microphone.");
      if (recording.abort.signal.aborted || recording.size < 3200) return;
      this.hooks.processing();
      const pcm = new Uint8Array(recording.size);
      let offset = 0;
      for (const chunk of recording.chunks) {
        pcm.set(chunk, offset);
        offset += chunk.length;
      }
      const text = await this.hooks.transcribe(pcm, recording.abort.signal);
      if (recording.abort.signal.aborted) return;
      await this.hooks.draft(text);
      presented = true;
    } catch (error) {
      if (!recording.abort.signal.aborted) throw error;
    } finally {
      this.current = undefined;
      if (!presented) this.hooks.restore();
    }
  }
}
