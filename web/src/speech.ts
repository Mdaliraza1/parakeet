export const SAMPLE_RATE = 16000;

const PRE_ROLL = 0.3; // seconds kept from before speech starts, so first sounds are not lost
const END_SILENCE = 0.8;
const MIN_VOICED = 0.25; // shorter sounds are clicks and coughs
const MAX_LENGTH = 25;
const MIN_LEVEL = 0.006;
const MAX_NOISE = 0.02;

function rms(frame: Float32Array) {
  let sum = 0;
  for (const x of frame) sum += x * x;
  return Math.sqrt(sum / frame.length);
}

/** Cuts a stream of audio frames into utterances. Time is counted in samples, not timers. */
export class SpeechSplitter {
  private frames: Float32Array[] = [];
  private length = 0;
  private voiced = 0;
  private silence = 0;
  private noise = MIN_LEVEL / 3;
  speaking = false;

  constructor(private onSpeech: (samples: Float32Array) => void) {}

  push(frame: Float32Array) {
    const seconds = frame.length / SAMPLE_RATE;
    const level = rms(frame);
    // The noise floor falls quickly and rises slowly, so steady hum stops counting as speech.
    if (level < this.noise) this.noise += (level - this.noise) * 0.2;
    else this.noise = Math.min(MAX_NOISE, this.noise + (level - this.noise) * seconds * 0.05);
    const loud = level > Math.max(MIN_LEVEL, this.noise * 3);

    this.frames.push(frame);
    this.length += seconds;
    if (loud) {
      this.speaking = true;
      this.voiced += seconds;
      this.silence = 0;
    } else {
      this.silence += seconds;
    }

    if (!this.speaking) {
      while (this.length > PRE_ROLL) this.length -= this.frames.shift()!.length / SAMPLE_RATE;
    } else if (this.silence >= END_SILENCE || this.length >= MAX_LENGTH) {
      this.flush();
    }
  }

  /** Hand over whatever has been said so far. */
  flush() {
    if (this.speaking && this.voiced >= MIN_VOICED) {
      const samples = new Float32Array(this.frames.reduce((n, f) => n + f.length, 0));
      let offset = 0;
      for (const frame of this.frames) {
        samples.set(frame, offset);
        offset += frame.length;
      }
      this.onSpeech(samples);
    }
    this.frames = [];
    this.length = this.voiced = this.silence = 0;
    this.speaking = false;
  }
}

/** Encode mono samples as a 16-bit WAV file. */
export function encodeWav(samples: Float32Array): Blob {
  const view = new DataView(new ArrayBuffer(44 + samples.length * 2));
  const ascii = (at: number, text: string) =>
    [...text].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)));
  ascii(0, "RIFF");
  view.setUint32(4, 36 + samples.length * 2, true);
  ascii(8, "WAVEfmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, SAMPLE_RATE, true);
  view.setUint32(28, SAMPLE_RATE * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  ascii(36, "data");
  view.setUint32(40, samples.length * 2, true);
  samples.forEach((x, i) =>
    view.setInt16(44 + i * 2, Math.max(-1, Math.min(1, x)) * 0x7fff, true),
  );
  return new Blob([view], { type: "audio/wav" });
}
