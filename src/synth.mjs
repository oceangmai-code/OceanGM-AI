import { pcmToWav } from "./media.mjs";

/**
 * A small offline composer. It turns a prompt's mood into a stereo arrangement:
 * a warm chord pad, a bass line, an arpeggio, a sparse melody and a soft kit,
 * then renders 16-bit PCM. It is the fallback when the hosted music model is
 * unavailable, not a replacement for it, and the API labels it as the local
 * synth.
 */

const SAMPLE_RATE = 32000;

function hash(text) {
  let h = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function moodOf(prompt) {
  const p = String(prompt || "").toLowerCase();
  const minor = /sad|dark|moody|melanch|cinematic|tense|night|rain|mystery|somber|emotional|minor/.test(p);
  const major = /happy|bright|uplift|joy|sunny|warm|hopeful|playful|celebrat|major/.test(p);
  const fast = /fast|energetic|dance|upbeat|driving|club|drum|house|techno/.test(p);
  const slow = /slow|calm|ambient|sleep|drone|meditat|soft|gentle|piano/.test(p);
  const lofi = /lofi|lo-fi|vinyl|tape|crackle|jazz|study|chill/.test(p);
  return {
    minor: minor || !major,
    bpm: fast ? 118 : slow ? 62 : lofi ? 76 : 84,
    seed: hash(p),
    seconds: Math.max(12, Math.min(30, Number(/(\d+)\s*(?:second|sec)/.exec(p)?.[1]) || 20)),
    lofi,
    sparse: slow,
  };
}

function noteFrequency(root, semitones) {
  return root * Math.pow(2, semitones / 12);
}

function softClip(value) {
  return Math.tanh(value * 1.9) * 0.62;
}

function renderMusic(prompt, options = {}) {
  const mood = moodOf(prompt);
  const seconds = Math.max(8, Math.min(600, Number(options.seconds) || mood.seconds));
  const SAMPLE_RATE = seconds > 180 ? 22050 : 32000;
  const total = Math.floor(SAMPLE_RATE * seconds);
  const left = new Float32Array(total);
  const right = new Float32Array(total);
  const beat = 60 / mood.bpm;
  const bar = beat * 4;
  const root = mood.minor ? 220 : 261.63;
  const scale = mood.minor ? [0, 2, 3, 5, 7, 8, 10] : [0, 2, 4, 5, 7, 9, 11];
  const progression = mood.minor ? [0, 5, 3, 4] : [0, 4, 5, 3];
  const seventh = mood.minor ? 10 : 11;

  const add = (frame, l, r) => {
    if (frame < 0 || frame >= total) return;
    left[frame] += l;
    right[frame] += r;
  };

  const chords = progression.map((degree) => {
    const chordRoot = noteFrequency(root, scale[degree % 7]);
    return [0, 3, 7, seventh].map((interval) => chordRoot * Math.pow(2, interval / 12));
  });

  // Pad: detuned pairs, slow attack and release, panned wide.
  for (let barIndex = 0; barIndex * bar < seconds; barIndex += 1) {
    const chord = chords[barIndex % chords.length];
    const start = barIndex * bar;
    const length = Math.min(bar * 1.14, seconds - start);
    if (length <= 0) break;
    for (let tone = 0; tone < chord.length; tone += 1) {
      const freq = chord[tone];
      for (const [detune, pan] of [[-0.004, -0.55], [0.004, 0.55]]) {
        const f = freq * (1 + detune);
        const samples = Math.floor(length * SAMPLE_RATE);
        for (let i = 0; i < samples; i += 1) {
          const t = i / SAMPLE_RATE;
          const attack = Math.min(1, t / 1.4);
          const release = Math.min(1, (length - t) / 1.5);
          const envelope = Math.max(0, Math.min(attack, release));
          const wobble = 1 + 0.0025 * Math.sin(t * 0.7 + freq);
          const value = (Math.sin(2 * Math.PI * f * t) + 0.22 * Math.sin(4 * Math.PI * f * t)) * 0.032 * envelope * wobble;
          add(Math.floor((start + t) * SAMPLE_RATE), value * (1 - pan), value * (1 + pan));
        }
      }
    }
    // Bass: root an octave down, with a soft fifth on the second half of the bar.
    const bass = chord[0] / 2;
    for (let i = 0; i < bar * SAMPLE_RATE; i += 1) {
      const t = i / SAMPLE_RATE;
      const envelope = Math.min(1, t / 0.25) * Math.max(0, 1 - t / (bar * 1.05));
      const fifth = t > bar * 0.55 ? 0.18 * Math.sin(2 * Math.PI * bass * 1.5 * t) : 0;
      const value = (Math.sin(2 * Math.PI * bass * t) + fifth) * 0.055 * envelope;
      add(Math.floor((start + t) * SAMPLE_RATE), value, value);
    }
  }

  // Arpeggio: eighth notes through the chord, panned by step.
  const stepLength = beat / 2;
  for (let step = 0; step * stepLength < seconds; step += 1) {
    const barIndex = Math.floor((step * stepLength) / bar);
    const chord = chords[barIndex % chords.length];
    const tone = chord[step % chord.length] * 2;
    const start = step * stepLength;
    const length = Math.min(stepLength * 0.9, seconds - start);
    if (length <= 0) break;
    const pan = step % 2 === 0 ? -0.35 : 0.35;
    const samples = Math.floor(length * SAMPLE_RATE);
    for (let i = 0; i < samples; i += 1) {
      const t = i / SAMPLE_RATE;
      const envelope = Math.exp(-t * 7.5) * Math.min(1, t / 0.008);
      const value = (Math.sin(2 * Math.PI * tone * t) + 0.3 * Math.sin(4 * Math.PI * tone * t)) * 0.026 * envelope;
      add(Math.floor((start + t) * SAMPLE_RATE), value * (1 - pan), value * (1 + pan));
    }
  }

  // Melody: sparse, seeded by the prompt, with a little vibrato.
  let seed = mood.seed;
  const random = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const melodyStep = mood.sparse ? beat * 2 : beat * 1.5;
  for (let step = 0; step * melodyStep < seconds; step += 1) {
    if (random() < (mood.sparse ? 0.62 : 0.44)) continue;
    const degree = Math.floor(random() * 5);
    const octave = random() < 0.22 ? 2 : 1;
    const freq = noteFrequency(root, scale[degree]) * octave * 2;
    const start = step * melodyStep;
    const length = Math.min(mood.sparse ? 2.6 : 1.8, seconds - start);
    if (length <= 0) break;
    const samples = Math.floor(length * SAMPLE_RATE);
    for (let i = 0; i < samples; i += 1) {
      const t = i / SAMPLE_RATE;
      const envelope = Math.exp(-t * 1.5) * Math.min(1, t / 0.03);
      const vibrato = 1 + 0.006 * Math.sin(2 * Math.PI * 5.2 * t);
      const value = Math.sin(2 * Math.PI * freq * vibrato * t) * 0.032 * envelope;
      add(Math.floor((start + t) * SAMPLE_RATE), value * 0.8, value);
    }
  }

  // Kit: kick on 1 and 3, a soft snare on 2 and 4, hat on eighths.
  for (let t = 0; t < seconds; t += beat) {
    const beatIndex = Math.round(t / beat) % 4;
    if (beatIndex === 0 || beatIndex === 2) {
      const length = Math.min(0.3, seconds - t);
      const samples = Math.floor(length * SAMPLE_RATE);
      for (let i = 0; i < samples; i += 1) {
        const time = i / SAMPLE_RATE;
        const envelope = Math.exp(-time * 15);
        const freq = 92 - 42 * Math.min(1, time / 0.12);
        const value = Math.sin(2 * Math.PI * freq * time) * 0.08 * envelope;
        add(Math.floor((t + time) * SAMPLE_RATE), value, value);
      }
    } else {
      const length = Math.min(0.18, seconds - t);
      const samples = Math.floor(length * SAMPLE_RATE);
      for (let i = 0; i < samples; i += 1) {
        const time = i / SAMPLE_RATE;
        const envelope = Math.exp(-time * 24);
        const value = (random() * 2 - 1) * 0.032 * envelope;
        add(Math.floor((t + time) * SAMPLE_RATE), value * 0.9, value);
      }
    }
    // Hats on the offbeat.
    const hatStart = t + beat / 2;
    if (hatStart < seconds) {
      const length = Math.min(0.06, seconds - hatStart);
      const samples = Math.floor(length * SAMPLE_RATE);
      for (let i = 0; i < samples; i += 1) {
        const time = i / SAMPLE_RATE;
        const envelope = Math.exp(-time * 60);
        const value = (random() * 2 - 1) * 0.012 * envelope;
        add(Math.floor((hatStart + time) * SAMPLE_RATE), value, value * 0.8);
      }
    }
  }

  // Vinyl crackle for the lofi prompts.
  if (mood.lofi) {
    for (let i = 0; i < total; i += 1) {
      if (random() < 0.0008) {
        const value = (random() * 2 - 1) * 0.02;
        left[i] += value;
        right[i] += value * 0.8;
      }
    }
  }

  // A simple stereo feedback delay, used as a small room.
  const delayL = Math.floor(0.13 * SAMPLE_RATE);
  const delayR = Math.floor(0.19 * SAMPLE_RATE);
  for (let i = 0; i < total; i += 1) {
    if (i >= delayL) left[i] += left[i - delayL] * 0.18;
    if (i >= delayR) right[i] += right[i - delayR] * 0.16;
  }

  // Master: fade in and out, soft clip, interleave.
  const fade = SAMPLE_RATE * 1.1;
  const pcm = Buffer.alloc(total * 4);
  for (let i = 0; i < total; i += 1) {
    let l = left[i];
    let r = right[i];
    if (i < fade) { l *= i / fade; r *= i / fade; }
    if (i > total - fade) { l *= (total - i) / fade; r *= (total - i) / fade; }
    pcm.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(softClip(l) * 32767))), i * 4);
    pcm.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(softClip(r) * 32767))), i * 4 + 2);
  }
  return {
    buffer: pcmToWav(pcm, { sampleRate: SAMPLE_RATE, channels: 2, bits: 16 }),
    mime: "audio/wav",
    seconds,
    bpm: mood.bpm,
    key: mood.minor ? "A minor" : "C major",
    stereo: true,
  };
}


/**
 * Render a composition from music.mjs. Unlike renderMusic, which guesses a
 * mood from a prompt, this plays the actual harmony, bass line, melody and
 * drum pattern that were composed, so the audio matches the theory.
 */
function renderComposition(composition, options = {}) {
  const seconds = Math.max(4, Math.min(600, Number(options.seconds) || Number(composition.seconds) || 30));
  // Longer tracks render at 22.05 kHz so a ten-minute WAV stays under 53 MB and
  // fits comfortably inside a 512 MB instance. Short tracks keep full quality.
  const SAMPLE_RATE = seconds > 180 ? 22050 : 32000;
  const total = Math.floor(SAMPLE_RATE * seconds);
  const bpm = Math.max(30, Math.min(220, Number(composition.bpm) || 100));
  const beatSeconds = 60 / bpm;
  const left = new Float32Array(total);
  const right = new Float32Array(total);

  const add = (frame, l, r) => {
    if (frame < 0 || frame >= total) return;
    left[frame] += l;
    right[frame] += r;
  };
  const tone = (midi) => 440 * Math.pow(2, (Number(midi) - 69) / 12);

  let arpIndex = 0;
  for (const event of composition.events || []) {
    const start = Math.max(0, Number(event.beat) || 0) * beatSeconds;
    const duration = Math.max(0.06, (Number(event.duration) || 0.5) * beatSeconds);
    const end = Math.min(seconds, start + duration);
    if (start >= seconds) continue;
    const freq = tone(event.midi);
    const velocity = Math.max(0.05, Math.min(1, Number(event.velocity) || 0.6));
    const instrument = event.instrument;
    const samples = Math.max(1, Math.floor((end - start) * SAMPLE_RATE));

    if (instrument === "pad") {
      for (let i = 0; i < samples; i += 1) {
        const t = i / SAMPLE_RATE;
        const attack = Math.min(1, t / 0.7);
        const release = Math.min(1, (end - start - t) / 0.9);
        const envelope = Math.max(0, Math.min(attack, release));
        const wobble = 1 + 0.002 * Math.sin(t * 0.6 + freq);
        const valueL = (Math.sin(2 * Math.PI * freq * 1.003 * t) + 0.18 * Math.sin(4 * Math.PI * freq * t)) * 0.026 * envelope * velocity;
        const valueR = (Math.sin(2 * Math.PI * freq * 0.997 * t) + 0.18 * Math.sin(4 * Math.PI * freq * t)) * 0.026 * envelope * velocity;
        add(Math.floor((start + t) * SAMPLE_RATE), valueL * wobble, valueR * wobble);
      }
      continue;
    }

    if (instrument === "bass") {
      for (let i = 0; i < samples; i += 1) {
        const t = i / SAMPLE_RATE;
        const attack = Math.min(1, t / 0.02);
        const decay = Math.exp(-t * 2.1);
        const value = (Math.sin(2 * Math.PI * freq * t) + 0.22 * Math.sin(4 * Math.PI * freq * t)) * 0.075 * attack * decay * velocity;
        add(Math.floor((start + t) * SAMPLE_RATE), value, value);
      }
      continue;
    }

    if (instrument === "arp") {
      const pan = arpIndex % 2 === 0 ? -0.3 : 0.3;
      arpIndex += 1;
      for (let i = 0; i < samples; i += 1) {
        const t = i / SAMPLE_RATE;
        const envelope = Math.exp(-t * 8.5) * Math.min(1, t / 0.006);
        const value = (Math.sin(2 * Math.PI * freq * t) + 0.3 * Math.sin(6 * Math.PI * freq * t)) * 0.034 * envelope * velocity;
        add(Math.floor((start + t) * SAMPLE_RATE), value * (1 - pan), value * (1 + pan));
      }
      continue;
    }

    if (instrument === "lead") {
      for (let i = 0; i < samples; i += 1) {
        const t = i / SAMPLE_RATE;
        const envelope = Math.exp(-t * 1.6) * Math.min(1, t / 0.025);
        const vibrato = 1 + 0.0055 * Math.sin(2 * Math.PI * 5.1 * t);
        const value = (Math.sin(2 * Math.PI * freq * vibrato * t) + 0.12 * Math.sin(4 * Math.PI * freq * t)) * 0.042 * envelope * velocity;
        add(Math.floor((start + t) * SAMPLE_RATE), value * 0.85, value);
      }
    }
  }

  for (const hit of composition.drums || []) {
    const start = Math.max(0, Number(hit.beat) || 0) * beatSeconds;
    if (start >= seconds) continue;
    const velocity = Math.max(0.05, Math.min(1, Number(hit.velocity) || 0.5));
    if (hit.instrument === "kick") {
      const duration = Math.min(0.3, seconds - start);
      const samples = Math.floor(duration * SAMPLE_RATE);
      for (let i = 0; i < samples; i += 1) {
        const t = i / SAMPLE_RATE;
        const envelope = Math.exp(-t * 18);
        const freq = 96 - 52 * Math.min(1, t / 0.1);
        const value = Math.sin(2 * Math.PI * freq * t) * 0.13 * envelope * velocity;
        add(Math.floor((start + t) * SAMPLE_RATE), value, value);
      }
    } else if (hit.instrument === "snare") {
      const duration = Math.min(0.2, seconds - start);
      const samples = Math.floor(duration * SAMPLE_RATE);
      let noise = 0;
      for (let i = 0; i < samples; i += 1) {
        const t = i / SAMPLE_RATE;
        const envelope = Math.exp(-t * 26);
        noise = noise * 0.35 + (Math.random() * 2 - 1) * 0.65;
        const body = Math.sin(2 * Math.PI * 186 * t) * 0.3;
        const value = (noise + body) * 0.055 * envelope * velocity;
        add(Math.floor((start + t) * SAMPLE_RATE), value * 0.95, value);
      }
    } else {
      const duration = Math.min(0.06, seconds - start);
      const samples = Math.floor(duration * SAMPLE_RATE);
      let previous = 0;
      for (let i = 0; i < samples; i += 1) {
        const t = i / SAMPLE_RATE;
        const envelope = Math.exp(-t * 70);
        const current = Math.random() * 2 - 1;
        const high = current - previous;
        previous = current;
        const value = high * 0.02 * envelope * velocity;
        add(Math.floor((start + t) * SAMPLE_RATE), value, value * 0.8);
      }
    }
  }

  // A short stereo delay glues the arpeggio and lead to the pad.
  const delayL = Math.floor(0.148 * SAMPLE_RATE);
  const delayR = Math.floor(0.222 * SAMPLE_RATE);
  for (let i = 0; i < total; i += 1) {
    if (i >= delayL) left[i] += left[i - delayL] * 0.16;
    if (i >= delayR) right[i] += right[i - delayR] * 0.14;
  }

  const fade = Math.floor(SAMPLE_RATE * 0.6);
  const pcm = Buffer.alloc(total * 4);
  for (let i = 0; i < total; i += 1) {
    let l = left[i];
    let r = right[i];
    if (i < fade) { l *= i / fade; r *= i / fade; }
    if (i > total - fade) { l *= (total - i) / fade; r *= (total - i) / fade; }
    pcm.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(softClip(l) * 32767))), i * 4);
    pcm.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(softClip(r) * 32767))), i * 4 + 2);
  }
  return {
    buffer: pcmToWav(pcm, { sampleRate: SAMPLE_RATE, channels: 2, bits: 16 }),
    mime: "audio/wav",
    seconds,
    bpm,
    key: (composition.key || "C") + " " + (composition.mode || "major"),
    stereo: true,
  };
}

export { renderMusic, renderComposition, moodOf };
