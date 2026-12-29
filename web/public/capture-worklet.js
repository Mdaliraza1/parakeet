// Runs on the audio thread, which browsers keep running at full speed in background tabs.
class Capture extends AudioWorkletProcessor {
  constructor() {
    super();
    this.frame = new Float32Array(512); // 32 ms at 16 kHz
    this.filled = 0;
  }

  process([input]) {
    if (!input.length) return true;
    for (let i = 0; i < input[0].length; i++) {
      let sum = 0;
      for (const channel of input) sum += channel[i];
      this.frame[this.filled++] = sum / input.length;
      if (this.filled === this.frame.length) {
        this.port.postMessage(this.frame);
        this.filled = 0;
      }
    }
    return true;
  }
}
registerProcessor("capture", Capture);
