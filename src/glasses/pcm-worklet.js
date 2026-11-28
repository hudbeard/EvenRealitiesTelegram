// The AudioContext runs at 16 kHz; write explicit signed little-endian PCM.
class FieldlinePcm extends AudioWorkletProcessor {
  process(inputs) {
    const samples = inputs[0]?.[0];
    if (!samples) return true;
    const pcm = new Uint8Array(samples.length * 2);
    const view = new DataView(pcm.buffer);
    for (let i = 0; i < samples.length; i++) {
      const sample = Math.max(-1, Math.min(1, samples[i]));
      view.setInt16(i * 2, sample * (sample < 0 ? 32768 : 32767), true);
    }
    this.port.postMessage(pcm, [pcm.buffer]);
    return true;
  }
}
registerProcessor("fieldline-pcm", FieldlinePcm);
