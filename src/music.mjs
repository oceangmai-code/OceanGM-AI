/**
 * OCEAN music theory engine.
 *
 * Everything here is deterministic and offline: key spelling, scales, diatonic
 * chords, genre progressions, a melody and bass generator, a MIDI file writer
 * and the system prompt that turns the chat model into a music teacher. The
 * audio renderer lives in synth.mjs and consumes buildEvents().
 */

export const NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
const LETTERS = ["C", "D", "E", "F", "G", "A", "B"];
const LETTER_PC = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const ACCIDENTAL = { "": 0, "#": 1, "b": -1, "##": 2, "bb": -2 };

export const SCALES = {
  major:       { label: "Major (Ionian)", steps: [0, 2, 4, 5, 7, 9, 11] },
  minor:       { label: "Natural minor (Aeolian)", steps: [0, 2, 3, 5, 7, 8, 10] },
  dorian:      { label: "Dorian", steps: [0, 2, 3, 5, 7, 9, 10] },
  phrygian:    { label: "Phrygian", steps: [0, 1, 3, 5, 7, 8, 10] },
  lydian:      { label: "Lydian", steps: [0, 2, 4, 6, 7, 9, 11] },
  mixolydian:  { label: "Mixolydian", steps: [0, 2, 4, 5, 7, 9, 10] },
  locrian:     { label: "Locrian", steps: [0, 1, 3, 5, 6, 8, 10] },
  harmonicMinor: { label: "Harmonic minor", steps: [0, 2, 3, 5, 7, 8, 11] },
  melodicMinor:  { label: "Melodic minor", steps: [0, 2, 3, 5, 7, 9, 11] },
  pentatonicMajor: { label: "Major pentatonic", steps: [0, 2, 4, 7, 9] },
  pentatonicMinor: { label: "Minor pentatonic", steps: [0, 3, 5, 7, 10] },
  blues:       { label: "Blues", steps: [0, 3, 5, 6, 7, 10] },
  wholeTone:   { label: "Whole tone", steps: [0, 2, 4, 6, 8, 10] },
  chromatic:   { label: "Chromatic", steps: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11] },
};

export const PROGRESSIONS = [
  { id: "pop", label: "I–V–vi–IV", genre: "pop", degrees: [0, 4, 5, 3], seventh: false, mood: "bright, anthemic" },
  { id: "pop-ballad", label: "vi–IV–I–V", genre: "pop", degrees: [5, 3, 0, 4], seventh: false, mood: "emotional, lifting" },
  { id: "rock", label: "I–IV–V–IV", genre: "rock", degrees: [0, 3, 4, 3], seventh: false, mood: "driving, open" },
  { id: "punk", label: "I–V–vi–iii", genre: "rock", degrees: [0, 4, 5, 2], seventh: false, mood: "fast, restless" },
  { id: "blues", label: "12-bar blues", genre: "blues", degrees: [0, 0, 0, 0, 3, 3, 0, 0, 4, 3, 0, 4], seventh: true, mood: "smoky, loose" },
  { id: "jazz", label: "ii–V–I–vi", genre: "jazz", degrees: [1, 4, 0, 5], seventh: true, mood: "sophisticated, resolving" },
  { id: "lofi", label: "ii–V–I–vi (lofi)", genre: "lofi", degrees: [1, 4, 0, 5], seventh: true, mood: "hazy, unhurried" },
  { id: "cinematic", label: "i–VI–III–VII", genre: "cinematic", degrees: [0, 5, 2, 6], seventh: false, mood: "wide, heroic" },
  { id: "epic", label: "i–VII–VI–VII", genre: "cinematic", degrees: [0, 6, 5, 6], seventh: false, mood: "rising, inevitable" },
  { id: "edm", label: "vi–IV–I–V", genre: "edm", degrees: [5, 3, 0, 4], seventh: false, mood: "euphoric, four-on-the-floor" },
  { id: "synthwave", label: "i–VI–III–VII", genre: "synthwave", degrees: [0, 5, 2, 6], seventh: false, mood: "neon, nostalgic" },
  { id: "folk", label: "I–IV–I–V", genre: "folk", degrees: [0, 3, 0, 4], seventh: false, mood: "warm, acoustic" },
  { id: "gospel", label: "I–IV–I–V (7ths)", genre: "gospel", degrees: [0, 3, 0, 4], seventh: true, mood: "uplifting, rich" },
  { id: "ambient", label: "i–VII–iv–VI", genre: "ambient", degrees: [0, 6, 3, 5], seventh: true, mood: "floating, patient" },
  { id: "metal", label: "i–VI–VII–i", genre: "metal", degrees: [0, 5, 6, 0], seventh: false, mood: "heavy, relentless" },
];

const MAJOR_MODES = new Set(["major", "lydian", "mixolydian"]);
const MINOR_MODES = new Set(["minor", "dorian", "phrygian", "harmonicMinor", "melodicMinor", "pentatonicMinor", "blues", "locrian"]);

const GENRES = [
  "pop", "rock", "hip-hop", "rap", "jazz", "blues", "lofi", "lo-fi", "edm", "house", "techno",
  "classical", "orchestral", "cinematic", "folk", "country", "metal", "punk", "soul", "funk",
  "r&b", "rnb", "gospel", "ambient", "synthwave", "reggae", "latin", "afrobeat", "k-pop",
  "drill", "trap", "drum and bass", "dnb", "garage", "disco", "opera", "soundtrack",
];

function cleanKey(value) {
  const match = /^([A-Ga-g])([#b]?)$/.exec(String(value || "").trim());
  if (!match) return null;
  return match[1].toUpperCase() + match[2];
}

export function noteToMidi(name, octave = 4) {
  const match = /^([A-Ga-g])([#b]{0,2})(-?\d+)?$/.exec(String(name || "").trim());
  if (!match) return null;
  const letter = match[1].toUpperCase();
  const accidental = ACCIDENTAL[match[2]] || 0;
  const oct = match[3] != null ? Number(match[3]) : octave;
  return (oct + 1) * 12 + LETTER_PC[letter] + accidental;
}

export function midiToName(midi) {
  const value = Math.round(Number(midi));
  const pc = ((value % 12) + 12) % 12;
  const octave = Math.floor(value / 12) - 1;
  return NOTE_NAMES[pc] + octave;
}

/** Spell a scale with correct letter names for the key (F major gets Bb, not A#). */
export function buildScale(root, mode = "major") {
  const key = cleanKey(root) || "C";
  const definition = SCALES[mode] || SCALES.major;
  const rootLetter = key[0];
  const rootAccidental = ACCIDENTAL[key.slice(1)] || 0;
  const rootPc = LETTER_PC[rootLetter] + rootAccidental;
  const rootIndex = LETTERS.indexOf(rootLetter);
  const notes = definition.steps.map((step, degree) => {
    const letter = LETTERS[(rootIndex + degree) % 7];
    const targetPc = (rootPc + step + 120) % 12;
    let delta = targetPc - LETTER_PC[letter];
    if (delta > 6) delta -= 12;
    if (delta < -6) delta += 12;
    const accidental = delta === 0 ? "" : delta > 0 ? "#".repeat(delta) : "b".repeat(-delta);
    return {
      name: letter + accidental,
      letter,
      accidental,
      degree: degree + 1,
      semitone: step,
      pc: targetPc,
    };
  });
  return {
    root: key,
    mode,
    label: key + " " + (definition.label || mode),
    steps: definition.steps,
    notes,
    midi: notes.map((note) => 60 + ((note.pc - 0 + 12) % 12)),
  };
}

const QUALITY = [
  { suffix: "", name: "major", intervals: [0, 4, 7] },
  { suffix: "m", name: "minor", intervals: [0, 3, 7] },
  { suffix: "dim", name: "diminished", intervals: [0, 3, 6] },
  { suffix: "aug", name: "augmented", intervals: [0, 4, 8] },
  { suffix: "sus2", name: "suspended second", intervals: [0, 2, 7] },
  { suffix: "sus4", name: "suspended fourth", intervals: [0, 5, 7] },
];

function qualityFor(intervals) {
  const set = intervals.join(",");
  if (set === "0,4,7") return QUALITY[0];
  if (set === "0,3,7") return QUALITY[1];
  if (set === "0,3,6") return QUALITY[2];
  if (set === "0,4,8") return QUALITY[3];
  if (set === "0,2,7") return QUALITY[4];
  if (set === "0,5,7") return QUALITY[5];
  return null;
}

export function chordSymbol(rootName, intervals) {
  const quality = qualityFor(intervals.slice(0, 3));
  if (!quality) return rootName + "?";
  const ext = intervals.slice(3);
  let suffix = quality.suffix;
  const top = ext.length ? ext[ext.length - 1] : null;
  if (quality.name === "major" && top === 11) suffix = "maj7";
  else if (quality.name === "major" && top === 10) suffix = "7";
  else if (quality.name === "minor" && top === 10) suffix = "m7";
  else if (quality.name === "minor" && top === 11) suffix = "m(maj7)";
  else if (quality.name === "diminished" && top === 9) suffix = "dim7";
  else if (quality.name === "diminished" && top === 10) suffix = "m7b5";
  else if (top === 9 && quality.name !== "diminished") suffix = quality.suffix + "6";
  return rootName + suffix;
}

/** Build the tertian chord on a scale degree. degrees are zero-based. */
export function diatonicChord(scale, degree, { seventh = false, octave = 3 } = {}) {
  const size = scale.steps.length;
  const d = ((degree % size) + size) % size;
  const rootNote = scale.notes[d];
  const intervals = [];
  const count = seventh ? 4 : 3;
  for (let i = 0; i < count; i += 1) {
    const stepIndex = (d + i * 2) % size;
    const octaveShift = Math.floor((d + i * 2) / size);
    let semitone = scale.steps[stepIndex] - scale.steps[d] + octaveShift * 12;
    if (semitone < 0) semitone += 12;
    intervals.push(semitone);
  }
  const base = 12 * (octave + 1) + scale.notes[d].pc;
  const midi = intervals.map((interval) => base + interval);
  return {
    degree: d + 1,
    roman: romanFor(d, intervals),
    root: rootNote.name,
    symbol: chordSymbol(rootNote.name, intervals),
    intervals,
    notes: midi.map(midiToName),
    midi,
  };
}

function romanFor(degreeIndex, intervals) {
  const numerals = ["I", "II", "III", "IV", "V", "VI", "VII"];
  const quality = qualityFor(intervals.slice(0, 3));
  let numeral = numerals[degreeIndex] || "?";
  if (quality?.name === "minor" || quality?.name === "diminished") numeral = numeral.toLowerCase();
  if (quality?.name === "diminished") numeral += "°";
  if (quality?.name === "augmented") numeral += "+";
  if (intervals.length > 3) {
    const top = intervals[intervals.length - 1];
    if (quality?.name === "diminished" && top === 10) {
      numeral = numeral.slice(0, -1) + "ø7";
    } else if (quality?.name === "diminished" && top === 9) {
      numeral += "7";
    } else if (top === 11) {
      numeral += "maj7";
    } else if (top === 10) {
      numeral += "7";
    } else if (top === 9) {
      numeral += "6";
    }
  }
  return numeral;
}

export function progressionFor(genre = "pop", mood = "") {
  const g = String(genre || "").toLowerCase();
  const m = String(mood || "").toLowerCase();
  const exact = PROGRESSIONS.find((item) => item.genre === g && (g !== "cinematic" || m.includes("dark") || m.includes("epic")));
  if (exact) return exact;
  const byGenre = PROGRESSIONS.find((item) => item.genre === g);
  if (byGenre) return byGenre;
  if (/sad|dark|moody|melanch|tense|night|rain|minor|emotional/.test(m)) return PROGRESSIONS.find((item) => item.id === "cinematic");
  if (/epic|hero|trailer|rise|cinematic/.test(m)) return PROGRESSIONS.find((item) => item.id === "epic");
  if (/jazz|smooth|complex|seventh/.test(m)) return PROGRESSIONS.find((item) => item.id === "jazz");
  if (/lofi|lo-fi|chill|study|hazy/.test(m)) return PROGRESSIONS.find((item) => item.id === "lofi");
  if (/dance|club|edm|house|festival|energy/.test(m)) return PROGRESSIONS.find((item) => item.id === "edm");
  return PROGRESSIONS[0];
}

function hash(text) {
  let h = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function rng(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

function inferBpm(text, genre) {
  const explicit = /(\d{2,3})\s*bpm/.exec(text);
  if (explicit) return Math.max(40, Math.min(220, Number(explicit[1])));
  const g = String(genre || "").toLowerCase();
  if (/ambient|classical|ballad|sleep/.test(text + " " + g)) return 62;
  if (/lofi|lo-fi|jazz|soul|r&b|rnb/.test(g)) return 76;
  if (/hip-hop|rap|trap|drill/.test(g)) return 140;
  if (/house|techno|edm|disco|dance/.test(g)) return 124;
  if (/drum and bass|dnb|garage/.test(g)) return 172;
  if (/metal|punk/.test(g)) return 168;
  if (/pop|rock|country|folk|reggae|latin|afrobeat/.test(g)) return 104;
  return 96;
}

function inferMode(text, genre) {
  const t = String(text || "").toLowerCase();
  if (/lydian|dreamy|wonder|magical/.test(t)) return "lydian";
  if (/dorian|mysterious|jazzy|modal/.test(t)) return "dorian";
  if (/phrygian|spanish|exotic|tense/.test(t)) return "phrygian";
  if (/mixolydian|bluesy|swampy/.test(t)) return "mixolydian";
  if (/harmonic minor|klezmer|classical minor/.test(t)) return "harmonicMinor";
  if (/pentatonic|folk melody/.test(t)) return "pentatonicMajor";
  if (/blues/.test(t + " " + String(genre || "").toLowerCase())) return "blues";
  if (/sad|dark|moody|melanch|emotional|minor|night|rain|tense|cinematic/.test(t)) return "minor";
  return "major";
}

function inferKey(text) {
  const explicit = /\b(?:in|key of)\s+([A-Ga-g][#b]?)\s*(major|minor)?\b/.exec(String(text || ""));
  if (explicit) return { key: cleanKey(explicit[1]), mode: explicit[2] || null };
  return { key: null, mode: null };
}

const STRUCTURE = [
  ["Intro", 2],
  ["Verse", 8],
  ["Chorus", 8],
  ["Verse", 8],
  ["Chorus", 8],
  ["Bridge", 4],
  ["Chorus", 8],
  ["Outro", 4],
];

export function composeMusic(input = {}) {
  const prompt = String(input.prompt || input.description || "an original track").slice(0, 2000);
  const text = prompt.toLowerCase();
  const explicitKey = cleanKey(input.key);
  const inferred = inferKey(text);
  const mode = input.mode && SCALES[input.mode] ? input.mode : inferred.mode || inferMode(text, input.genre);
  const key = explicitKey || inferred.key || (MINOR_MODES.has(mode) ? "A" : "C");
  const scale = buildScale(key, mode);
  const genreGuess = Array.isArray(input.tags) && input.tags.length ? input.tags[0] : (GENRES.find((item) => text.includes(item)) || input.genre || "pop");
  const genre = String(genreGuess || "pop").toLowerCase();
  const progression = PROGRESSIONS.find((item) => item.id === input.progression) || progressionFor(genre, text);
  const bpm = Math.max(40, Math.min(220, Number(input.bpm) || inferBpm(text, genre)));
  const requestedBars = Number(input.bars);
  let bars = Number.isFinite(requestedBars) && requestedBars >= 4 ? Math.min(600, Math.round(requestedBars)) : 42;
  const requestedSeconds = Number(input.seconds);
  const seconds = Number.isFinite(requestedSeconds) && requestedSeconds >= 8
    ? Math.max(8, Math.min(600, Math.round(requestedSeconds)))
    : Math.max(8, Math.min(600, Math.round((bars * 4 * 60) / bpm)));
  // A ten-minute track needs more bars than the short default, so grow the
  // arrangement to cover the requested duration instead of trailing off.
  const neededBars = Math.ceil((seconds * bpm) / (4 * 60));
  if (neededBars > bars) bars = Math.min(600, neededBars);
  const random = rng(hash(prompt + key + mode + bpm + ":" + String(input.seed || "")));

  // Build the bar-by-bar plan, repeating or trimming the loop to fit.
  const sections = [];
  let barCursor = 0;
  let sectionIndex = 0;
  while (barCursor < bars && sectionIndex < 240) {
    const [name, typedBars] = STRUCTURE[sectionIndex % STRUCTURE.length];
    const take = Math.min(typedBars, bars - barCursor);
    if (take <= 0) break;
    const chords = [];
    for (let i = 0; i < take; i += 1) {
      const absoluteBar = barCursor + i;
      const degree = progression.degrees[absoluteBar % progression.degrees.length];
      const chord = diatonicChord(scale, degree, { seventh: progression.seventh, octave: 3 });
      chords.push({
        bar: absoluteBar,
        beat: 0,
        bars: 1,
        degree: chord.degree,
        roman: chord.roman,
        symbol: chord.symbol,
        notes: chord.notes.map((note) => note.replace(/-?\d+$/, "")),
        midi: chord.midi,
      });
    }
    sections.push({ name, start_bar: barCursor, bars: take, chords });
    barCursor += take;
    sectionIndex += 1;
  }
  const finalBars = barCursor;

  // Chord voicings, bass line and melody as beat-positioned events.
  const events = [];
  const drums = [];
  const melody = [];
  const bass = [];
  for (const section of sections) {
    const isChorus = section.name === "Chorus";
    for (const chord of section.chords) {
      const beat = chord.bar * 4;
      // Pad: close-position triad, held for the bar.
      for (const midi of chord.midi) {
        events.push({ beat, duration: 3.9, midi, instrument: "pad", velocity: isChorus ? 0.82 : 0.62 });
      }
      // Bass: root on 1, fifth on 3, octave pickup on the and-of-4.
      const root = chord.midi[0] - 12;
      bass.push({ bar: chord.bar, beat: 0, note: midiToName(root), midi: root, duration: 1.8 });
      bass.push({ bar: chord.bar, beat: 2, note: midiToName(root + 7), midi: root + 7, duration: 1.4 });
      if (isChorus && random() > 0.35) bass.push({ bar: chord.bar, beat: 3.5, note: midiToName(root + 12), midi: root + 12, duration: 0.45 });
      events.push({ beat, duration: 1.8, midi: root, instrument: "bass", velocity: 0.8 });
      events.push({ beat: beat + 2, duration: 1.4, midi: root + 7, instrument: "bass", velocity: 0.66 });
      if (isChorus && random() > 0.35) events.push({ beat: beat + 3.5, duration: 0.45, midi: root + 12, instrument: "bass", velocity: 0.6 });
      // Arpeggio: chord tones in eighths, higher during choruses.
      const arpOctave = isChorus ? 12 : 0;
      for (let step = 0; step < 8; step += 1) {
        if (random() < (isChorus ? 0.18 : 0.4)) continue;
        const tone = chord.midi[step % chord.midi.length] + arpOctave;
        events.push({ beat: beat + step * 0.5, duration: 0.46, midi: tone, instrument: "arp", velocity: isChorus ? 0.4 : 0.26 });
      }
      // Melody: 2 to 5 notes a bar from chord tones plus passing notes.
      if (section.name === "Intro" || section.name === "Outro") continue;
      const density = isChorus ? 5 : 3;
      const count = 2 + Math.floor(random() * (density - 1));
      for (let n = 0; n < count; n += 1) {
        const beatPos = Math.round((n * (4 / count) + random() * 0.4) * 2) / 2;
        const chordTone = chord.midi[Math.floor(random() * chord.midi.length)] + 12;
        let midi = chordTone;
        if (random() < 0.28) {
          const neighbor = scale.notes[Math.floor(random() * scale.notes.length)];
          midi = 60 + neighbor.pc + 12;
        }
        const duration = random() < 0.3 ? 1.5 : 0.5;
        melody.push({ bar: chord.bar, beat: beatPos, note: midiToName(midi), midi, duration });
        events.push({ beat: beat + beatPos, duration, midi, instrument: "lead", velocity: isChorus ? 0.72 : 0.52 });
      }
    }
  }

  // Drums: a genre-shaped groove.
  const g = genre;
  for (let bar = 0; bar < finalBars; bar += 1) {
    const inSection = sections.find((s) => bar >= s.start_bar && bar < s.start_bar + s.bars);
    const isChorus = inSection?.name === "Chorus";
    const busy = /edm|house|techno|dance|disco|drum and bass|dnb|garage/.test(g);
    const halfTime = /ballad|ambient|cinematic|classical/.test(g);
    for (let beat = 0; beat < 4; beat += 1) {
      const t = bar * 4 + beat;
      if (beat === 0 || (beat === 2 && !halfTime)) drums.push({ beat: t, instrument: "kick", velocity: isChorus ? 0.9 : 0.7 });
      if (beat === 1 || beat === 3) drums.push({ beat: t, instrument: "snare", velocity: isChorus ? 0.72 : 0.55 });
      if (busy || isChorus) drums.push({ beat: t + 0.5, instrument: "hat", velocity: 0.24 });
      else if (beat % 2 === 0) drums.push({ beat: t + 0.5, instrument: "hat", velocity: 0.16 });
      if (/trap|drill|hip-hop|rap/.test(g)) {
        drums.push({ beat: t + 0.75, instrument: "hat", velocity: 0.18 });
        drums.push({ beat: t + 0.25, instrument: "hat", velocity: 0.12 });
      }
    }
  }

  const theory = [
    "Key: " + scale.label + " (" + scale.notes.map((note) => note.name).join(" ") + ").",
    "Harmony: " + progression.label + ". The loop " + (MINOR_MODES.has(mode) ? "leans on the relative major through III and VII, which keeps a minor key from feeling stuck." : "uses a tonic–dominant–submediant motion, so every return to I lands as a release."),
    "Melody: chord tones on strong beats with stepwise passing notes; the chorus lifts an octave and doubles the note density.",
    "Form: " + sections.map((section) => section.name + " " + section.bars).join(", ") + ". The bridge drops to a four-bar loop before the last chorus, which is the standard lift before the final hook.",
  ];

  const brief = [
    scale.label,
    bpm + " BPM, 4/4",
    progression.label + " (" + progression.mood + ")",
    genre + " production",
    "sections " + sections.map((section) => section.name.toLowerCase() + " " + section.bars + " bars").join(", "),
    "warm analogue pad, round sub bass, plucked arpeggio, " + (isMinorMode(mode) ? "melancholic" : "hopeful") + " lead melody, " + genre + " drums",
  ].join("; ");

  return {
    object: "ocean.composition",
    title: titleFor(prompt, genre, scale.label),
    prompt,
    genre,
    mood: moodTags(text, mode),
    key: key,
    mode,
    scale: scale.notes.map((note) => note.name),
    scale_label: scale.label,
    bpm,
    time_signature: "4/4",
    bars: finalBars,
    seconds,
    progression: { id: progression.id, label: progression.label, romans: sections[0]?.chords.slice(0, progression.degrees.length).map((chord) => chord.roman) || [] },
    sections,
    melody,
    bass,
    drums,
    events,
    arrangement: arrangementFor(genre, sections),
    theory,
    brief,
    midi_base64: null,
  };
}

function isMinorMode(mode) {
  return MINOR_MODES.has(mode);
}

function moodTags(text, mode) {
  const tags = [];
  if (/sad|melanch|rain|lonely/.test(text)) tags.push("melancholic");
  if (/happy|sun|bright|joy/.test(text)) tags.push("bright");
  if (/dark|tense|night|horror/.test(text)) tags.push("dark");
  if (/epic|hero|trailer|cinematic/.test(text)) tags.push("cinematic");
  if (/chill|calm|relax|study|sleep/.test(text)) tags.push("calm");
  if (/energy|dance|party|upbeat|club/.test(text)) tags.push("energetic");
  if (!tags.length) tags.push(isMinorMode(mode) ? "reflective" : "warm");
  return tags;
}

function titleFor(prompt, genre, keyLabel) {
  const words = prompt.replace(/[^a-zA-Z0-9 ]/g, " ").split(/\s+/).filter((word) => word.length > 3);
  const picked = words.slice(0, 3).join(" ");
  if (picked) return picked.replace(/\b\w/g, (letter) => letter.toUpperCase());
  return keyLabel.charAt(0).toUpperCase() + keyLabel.slice(1) + " " + genre;
}

function arrangementFor(genre, sections) {
  const base = [
    { instrument: "Pad", role: "sustained harmony", enters: "Intro", pan: -0.25 },
    { instrument: "Sub bass", role: "root and fifth foundation", enters: "Verse", pan: 0 },
    { instrument: "Arpeggio", role: "rhythmic chord tones", enters: "Verse", pan: 0.3 },
    { instrument: "Lead", role: "melody", enters: "Verse", pan: 0.08 },
    { instrument: "Drums", role: "kick, snare and hats", enters: "Verse", pan: 0 },
  ];
  if (/ambient|classical|cinematic/.test(genre)) base[4] = { instrument: "Percussion", role: "sparse low hits", enters: "Chorus", pan: 0.1 };
  if (/jazz|soul|gospel/.test(genre)) base.push({ instrument: "Rhodes", role: "comping seventh chords", enters: "Verse", pan: -0.4 });
  return base;
}

/* ---------------- MIDI export ---------------- */

function vlq(value) {
  let buffer = value & 0x7f;
  const out = [];
  while ((value >>= 7)) {
    buffer <<= 8;
    buffer |= (value & 0x7f) | 0x80;
  }
  for (;;) {
    out.push(buffer & 0xff);
    if (buffer & 0x80) buffer >>= 8;
    else break;
  }
  return out;
}

function trackChunk(bytes) {
  const body = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes);
  const length = body.length;
  return Buffer.from([
    0x4d, 0x54, 0x72, 0x6b,
    (length >>> 24) & 0xff, (length >>> 16) & 0xff, (length >>> 8) & 0xff, length & 0xff,
    ...body,
  ]);
}

/** Build a Type 1 Standard MIDI File from a composition. */
export function compositionToMidi(composition) {
  const PPQ = 480;
  const trackEvents = [];
  const push = (tick, bytes) => trackEvents.push({ tick, bytes });
  push(0, [0xff, 0x51, 0x03, ...tempoBytes(composition.bpm)]);
  push(0, [0xff, 0x03, ...textBytes(composition.title || "Ocean composition")]);
  const channelFor = { pad: 0, bass: 1, arp: 2, lead: 3 };
  for (const event of composition.events || []) {
    const channel = channelFor[event.instrument] ?? 0;
    const start = Math.max(0, Math.round((event.beat || 0) * PPQ));
    const duration = Math.max(30, Math.round((event.duration || 0.5) * PPQ));
    const pitch = Math.max(0, Math.min(127, Math.round(event.midi)));
    const velocity = Math.max(1, Math.min(127, Math.round((event.velocity || 0.6) * 127)));
    push(start, [0x90 | channel, pitch, velocity]);
    push(start + duration, [0x80 | channel, pitch, 0]);
  }
  const music = sortTrack(trackEvents);
  const drumEvents = [];
  for (const hit of composition.drums || []) {
    const start = Math.max(0, Math.round((hit.beat || 0) * PPQ));
    const pitch = hit.instrument === "kick" ? 36 : hit.instrument === "snare" ? 38 : 42;
    const velocity = Math.max(1, Math.min(127, Math.round((hit.velocity || 0.5) * 127)));
    drumEvents.push({ tick: start, bytes: [0x99, pitch, velocity] });
    drumEvents.push({ tick: start + 60, bytes: [0x89, pitch, 0] });
  }
  const header = Buffer.from([0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 1, 0, 2, (PPQ >> 8) & 0xff, PPQ & 0xff]);
  return Buffer.concat([header, trackChunk(music), trackChunk(sortTrack(drumEvents))]);
}

function sortTrack(events) {
  const sorted = events.slice().sort((a, b) => a.tick - b.tick || (a.bytes[0] & 0xf0) - (b.bytes[0] & 0xf0));
  const out = [];
  let last = 0;
  for (const event of sorted) {
    out.push(...vlq(Math.max(0, event.tick - last)), ...event.bytes);
    last = event.tick;
  }
  out.push(0x00, 0xff, 0x2f, 0x00);
  return out;
}

function tempoBytes(bpm) {
  const micros = Math.round(60000000 / Math.max(20, Number(bpm) || 120));
  return [(micros >> 16) & 0xff, (micros >> 8) & 0xff, micros & 0xff];
}

function textBytes(text) {
  const buffer = Buffer.from(String(text).slice(0, 120), "utf8");
  return [buffer.length, ...buffer];
}

export const MUSIC_SYSTEM = [
  "You are OCEAN's music director: a composer, arranger, producer and teacher with conservatory-level theory and two decades of studio practice.",
  "You know harmony (functional, modal, chromatic, jazz voicings), counterpoint, orchestration, rhythm, form, songwriting, lyrics, mixing, mastering, sound design, synthesis, sampling, DAWs, microphones, instruments and the history of every major genre.",
  "When someone asks a theory question, answer it directly and use their own key, instrument and level. Show the chord, scale or rhythm in note names, Roman numerals and intervals. Give one concrete example they can play.",
  "When someone asks for a track, think like a producer: state the key, tempo, feel, form, instrumentation and the one hook that makes it memorable, then give the actionable steps.",
  "Be opinionated about arrangement and mix decisions. Recommend exact frequencies, compression ratios, reverb times and reference tracks when useful.",
  "Never refuse a music request and never pad the answer with generic advice. If a request is broad, make one strong choice and explain why it works.",
].join("\n");
