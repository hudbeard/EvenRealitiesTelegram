export type VoiceMode = "hold" | "toggle";
export class VoiceLimitError extends Error {}
const firstPartialBytes = 96_000; // 3 seconds of 16 kHz signed mono PCM
const partialStepBytes = 64_000; // 2 seconds of new audio before each update
const partialWindowBytes = 320_000; // keep at most the latest 10 seconds

type VoiceHooks = {
  control: (enabled: boolean, signal: AbortSignal) => Promise<boolean>;
  transcribe: (
    pcm: Uint8Array<ArrayBuffer>,
    signal: AbortSignal,
  ) => Promise<string>;
  transcribePartial?: VoiceHooks["transcribe"];
  provisional?: (text: string) => void;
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
  live?: { lastSize: number; request?: AbortController };
  ready?: boolean;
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

  async start(mode: VoiceMode, maxMs = 30_000, live = false) {
    if (this.current) return;
    const abort = new AbortController();
    const recording: Recording = {
      mode,
      abort,
      chunks: [],
      size: 0,
      live: live ? { lastSize: 0 } : undefined,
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
      recording.ready = true;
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
    if (!recording || recording.stopping || pcm.length === 0) return;
    if (recording.size + pcm.length > recording.byteLimit) {
      this.expire(recording.byteLimit / 32);
      return;
    }
    recording.chunks.push(new Uint8Array(pcm));
    recording.size += pcm.length;
    void this.updatePartial(recording);
  }

  private snapshot(recording: Recording, keep = recording.size) {
    const pcm = new Uint8Array(Math.min(keep, recording.size));
    let offset = pcm.length;
    for (let i = recording.chunks.length - 1; i >= 0 && offset > 0; i--) {
      const chunk = recording.chunks[i];
      const length = Math.min(chunk.length, offset);
      offset -= length;
      pcm.set(chunk.subarray(chunk.length - length), offset);
    }
    return pcm;
  }

  private async updatePartial(recording: Recording) {
    const live = recording.live;
    if (!recording.ready || !live || live.request || !this.hooks.transcribePartial ||
        recording.size < firstPartialBytes || recording.size - live.lastSize < partialStepBytes) return;
    const request = live.request = new AbortController();
    live.lastSize = recording.size;
    try {
      const text = await this.hooks.transcribePartial(this.snapshot(recording, partialWindowBytes), request.signal);
      if (text.trim() && this.current === recording && !recording.stopping && !request.signal.aborted)
        this.hooks.provisional?.(text);
    } catch {
      // Provisional decoding is best-effort; the full recording is authoritative.
    } finally {
      live.request = undefined;
    }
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
    recording.live?.request?.abort();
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
      const text = await this.hooks.transcribe(this.snapshot(recording), recording.abort.signal);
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
