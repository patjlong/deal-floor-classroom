const FADE = 1;
const LOOKAHEAD = 0.12;
const MUTE_KEY = 'deal-floor:audio-muted';
const SILENT = 0.0001;

let context;
let musicInput;
let musicBus;
let effectsBus;
let master;
let noiseBuffer;
let volume = 0.7;
let muted = false;
let pressure = 0;
let duckUntil = 0;
let current;
let timer;
const decks = new Set();
const overrides = new Map();
const recentEffects = new Map();

const hz = note => 440 * 2 ** ((note - 69) / 12);
const unit = value => Math.max(0, Math.min(1, value));

function fade(parameter, time, value, duration) {
  parameter.cancelAndHoldAtTime(time);
  parameter.linearRampToValueAtTime(value, time + duration);
}

function envelope(output, time, duration, level, attack, sustain) {
  const node = context.createGain();
  node.gain.setValueAtTime(SILENT, time);
  node.gain.exponentialRampToValueAtTime(level, time + attack);
  if (sustain) {
    node.gain.exponentialRampToValueAtTime(level * sustain, time + duration * 0.72);
  }
  node.gain.exponentialRampToValueAtTime(SILENT, time + duration);
  node.connect(output);
  return node;
}

function tone(output, time, frequency, duration, {
  wave = 'sine', gain = 0.09, attack = 0.006, end = frequency, cutoff, sustain,
} = {}) {
  const oscillator = context.createOscillator();
  oscillator.type = wave;
  oscillator.frequency.setValueAtTime(frequency, time);
  if (end !== frequency) {
    oscillator.frequency.exponentialRampToValueAtTime(end, time + duration * 0.9);
  }
  const amp = envelope(output, time, duration, gain, attack, sustain);
  if (cutoff) {
    const lowpass = context.createBiquadFilter();
    lowpass.frequency.value = cutoff;
    oscillator.connect(lowpass).connect(amp);
  } else {
    oscillator.connect(amp);
  }
  oscillator.start(time);
  oscillator.stop(time + duration + 0.006);
}

function noise(output, time, duration, {
  type = 'bandpass', frequency = 1800, end = frequency, q = 0.8,
  gain = 0.1, attack = 0.004, sustain,
} = {}) {
  const source = context.createBufferSource();
  source.buffer = noiseBuffer;
  const filter = context.createBiquadFilter();
  filter.type = type;
  filter.Q.value = q;
  filter.frequency.setValueAtTime(frequency, time);
  if (end !== frequency) {
    filter.frequency.exponentialRampToValueAtTime(end, time + duration);
  }
  source.connect(filter).connect(envelope(output, time, duration, gain, attack, sustain));
  source.start(time, Math.random() * (noiseBuffer.duration - duration));
  source.stop(time + duration + 0.006);
}

function chord(output, time, notes, duration, voice) {
  for (const note of notes) tone(output, time, hz(note), duration, voice);
}

function notes(output, time, melody, duration, spacing, voice) {
  melody.forEach((note, index) => tone(output, time + index * spacing, hz(note), duration, voice));
}

function kick(output, time, gain = 0.14) {
  tone(output, time, 131, 0.24, { gain, end: 47 });
}

function hat(output, time, gain = 0.06, duration = 0.065) {
  noise(output, time, duration, { type: 'highpass', frequency: 3100, gain });
}

function clock(output, time, gain) {
  tone(output, time, 1240, 0.075, { wave: 'triangle', gain, end: 930 });
  noise(output, time, 0.04, { frequency: 2200, gain: gain * 0.5 });
}

const tracks = {
  lobby: {
    bpm: 102,
    play(out, time, beat, bar) {
      const root = [38, 43, 36, 45][bar % 4];
      const harmony = [[57, 60, 64, 65], [57, 59, 64, 67], [55, 59, 62, 64], [55, 60, 64, 69]][bar % 4];
      if (beat === 0 || beat === 7 || beat === 10) kick(out, time, 0.115);
      if (beat === 4 || beat === 12) noise(out, time, 0.14, { frequency: 1350, gain: 0.12 });
      if (beat % 2 === 0) hat(out, time, beat % 4 === 2 ? 0.068 : 0.035);
      if (beat === 0 || beat === 3 || beat === 6 || beat === 10 || beat === 14) {
        const interval = beat === 6 ? 12 : beat === 14 ? (bar % 2 === 0 ? 7 : 10) : 0;
        tone(out, time + (beat === 3 ? 0.026 : 0), hz(root + interval), 0.31,
          { wave: 'triangle', gain: 0.105, cutoff: 720 });
      }
      if (beat === 2 || beat === 9 || (beat === 14 && bar % 2 === 0)) {
        chord(out, time + 0.018, harmony, 0.29, { wave: 'triangle', gain: 0.025, cutoff: 1480 });
      }
      if (bar % 4 === 3 && (beat === 11 || beat === 13)) {
        tone(out, time + 0.024, hz(beat === 11 ? 72 : bar === 3 ? 74 : 71), 0.24, { gain: 0.044 });
      }
    },
  },
  rules: {
    bpm: 85,
    play(out, time, beat, bar) {
      const root = [48, 45, 50, 43][bar % 4];
      const motif = [[67, 72, 71, 76], [69, 64, 72, 67], [65, 74, 69, 76], [67, 71, 74, 69]][bar % 4];
      if (beat === 0 || beat === 8) {
        tone(out, time, hz(root + (beat ? 7 : 0)), 0.49, { wave: 'triangle', gain: 0.082 });
      }
      if (beat === 2 || beat === 5 || beat === 9 || (beat === 14 && bar % 2 === 0)) {
        const note = motif[[2, 5, 9, 14].indexOf(beat)] - (bar >= 4 && beat === 9 ? 12 : 0);
        tone(out, time, hz(note), 0.32, { wave: 'triangle', gain: 0.069, cutoff: 1550 });
        tone(out, time + 0.02, hz(note + 12), 0.16, { gain: 0.012 });
      }
      if (beat === 4 || beat === 12) noise(out, time, 0.10, { frequency: 1920, gain: 0.056 });
    },
  },
  deal: {
    bpm: 116,
    play(out, time, beat, bar, intensity) {
      const root = [33, 33, 36, 31][bar % 4];
      if (beat % 4 === 0) kick(out, time, 0.145);
      if (beat % 2 === 0) hat(out, time, beat % 4 === 2 ? 0.078 : 0.041);
      if (beat % 4 === 0 || beat === 3 || beat === 11 || beat === 14) {
        const interval = beat === 11 ? 7 : beat === 14 ? (bar % 2 === 0 ? 12 : 3) : 0;
        tone(out, time, hz(root + interval), 0.22,
          { wave: 'sawtooth', gain: 0.11, cutoff: 460 + intensity * 340 });
      }
      if (beat === 0 && bar % 2 === 0) {
        chord(out, time, [root + 24, root + 31, root + 38], 1.35,
          { wave: 'triangle', gain: 0.020, attack: 0.31, cutoff: 850, sustain: 0.65 });
      }
    },
  },
  reveal: {
    bpm: 62,
    play(out, time, beat, bar) {
      const harmony = [[45, 52, 59, 60], [41, 48, 55, 57], [43, 50, 58, 60], [40, 47, 53, 56]][bar % 4];
      if (beat === 0) {
        chord(out, time, harmony, 4.25, { wave: 'triangle', gain: 0.037, cutoff: 650, attack: 0.82, sustain: 0.63 });
        tone(out, time + 0.22, hz(harmony[3] + (bar < 4 ? 12 : 0)), 3.4, { gain: 0.024, attack: 0.80, sustain: 0.45 });
      }
      if (beat === 0 || beat === 8) {
        tone(out, time, 91, 0.26, { gain: 0.17, end: 42 });
        tone(out, time + 0.20, 81, 0.23, { gain: 0.106, end: 48 });
      }
    },
  },
  drill: {
    bpm: 77,
    play(out, time, beat, bar) {
      const root = [45, 43, 48, 41][bar % 4];
      if (beat === 0) chord(out, time, [root, root + 7], 1.44, { gain: 0.052, attack: 0.04, sustain: 0.42 });
      if (beat === 3 || beat === 8 || (beat === 13 && bar % 2 === 1)) {
        const interval = beat === 3 ? 19 : beat === 8 ? 14 : bar < 4 ? 24 : 12;
        tone(out, time, hz(root + interval), 0.50, { wave: 'triangle', gain: 0.068, cutoff: 1000 });
      }
      if (beat === 6 || beat === 12) noise(out, time, 0.13, { frequency: 920, gain: 0.043, q: 1.75 });
    },
  },
  wrap: {
    bpm: 96,
    play(out, time, beat, bar) {
      const root = [36, 41, 45, 43][bar % 4];
      const harmony = [[55, 60, 64], [57, 60, 65], [57, 60, 64], [55, 59, 62]][bar % 4];
      if (beat === 0 || beat === 8) {
        tone(out, time, hz(root + (beat ? 7 : 0)), 0.62, { wave: 'triangle', gain: 0.105 });
        chord(out, time, harmony, 1.4, { wave: 'triangle', gain: 0.04, cutoff: 1150, attack: 0.15, sustain: 0.58 });
      }
      if (beat === 0 || beat === 8 || (beat === 14 && bar % 4 === 3)) kick(out, time, 0.102);
      if (beat === 4 || beat === 12) noise(out, time, 0.14, { frequency: 1580, gain: 0.082 });
      if (beat === 2 || beat === 6 || beat === 11 || (beat === 14 && bar % 2 === 0)) {
        const note = harmony[beat === 2 ? 0 : beat === 6 ? 1 : 2] + (beat === 11 || bar >= 4 ? 12 : 0);
        tone(out, time, hz(note), 0.56, { wave: 'triangle', gain: 0.057, cutoff: 1700, attack: 0.023 });
      }
    },
  },
};

function dealLayers(out, time, beat, bar) {
  if (pressure > 0.28 && beat % 4 === 3) hat(out, time, 0.035 + pressure * 0.035, 0.09);
  if (pressure > 0.55 && (beat === 6 || beat === 14)) {
    tone(out, time, hz((bar % 2 === 0 ? 57 : 55) + (beat === 14 ? 7 : 0)), 0.24,
      { wave: 'triangle', gain: 0.044 + pressure * 0.02, cutoff: 1120 });
  }
  if (pressure > 0.8 && beat % 4 === 0) clock(out, time, 0.075);
}

function sweep(out, time, duration, from, to, gain = 0.24) {
  noise(out, time, duration, { frequency: from, end: to, q: 1.3, gain, attack: duration * 0.39 });
}

function impact(out, time, weight) {
  tone(out, time, 132, 0.27, { gain: 0.27, end: weight });
  noise(out, time, 0.17, { type: 'lowpass', frequency: 1100, end: 220, gain: 0.31 });
}

const effects = {
  join(out, time) {
    notes(out, time, [74, 81], 0.18, 0.068, { wave: 'triangle', gain: 0.16 });
    return 0.25;
  },
  claim(out, time) {
    tone(out, time, 163, 0.14, { gain: 0.19, end: 85 });
    chord(out, time + 0.052, [62, 69, 74], 0.23, { wave: 'triangle', gain: 0.089 });
    return 0.29;
  },
  propose(out, time) {
    notes(out, time, [57, 64, 70], 0.19, 0.077, { wave: 'triangle', cutoff: 1700, gain: 0.15 });
    return 0.35;
  },
  voteYes(out, time) {
    tone(out, time, 660, 0.11, { wave: 'triangle', gain: 0.13, end: 870 });
    return 0.12;
  },
  voteNo(out, time) {
    tone(out, time, 464, 0.13, { wave: 'triangle', gain: 0.14, end: 242 });
    return 0.14;
  },
  offer(out, time) {
    sweep(out, time, 0.31, 480, 2950, 0.38);
    tone(out, time + 0.168, 526, 0.14, { wave: 'triangle', gain: 0.11, end: 780 });
    return 0.32;
  },
  accept(out, time) {
    notes(out, time, [64, 73, 76], 0.25, 0.065, { wave: 'triangle', gain: 0.14 });
    tone(out, time + 0.13, hz(57), 0.28, { gain: 0.15 });
    return 0.42;
  },
  decline(out, time) {
    notes(out, time, [62, 56, 50], 0.17, 0.077, { wave: 'triangle', gain: 0.145, cutoff: 1100 });
    return 0.33;
  },
  buy(out, time) {
    noise(out, time, 0.092, { frequency: 1870, gain: 0.25 });
    for (const [delay, frequency] of [[0.05, 1020], [0.103, 1270], [0.155, 1530], [0.213, 1190]]) {
      tone(out, time + delay, frequency, 0.12, { gain: 0.15 });
      tone(out, time + delay + 0.003, frequency * 1.63, 0.062, { gain: 0.045 });
    }
    return 0.34;
  },
  merge(out, time) {
    tone(out, time, 125, 0.53, { wave: 'triangle', gain: 0.19, attack: 0.23, end: 440 });
    tone(out, time, 236, 0.53, { wave: 'sawtooth', gain: 0.12, attack: 0.24, end: 440, cutoff: 1400 });
    chord(out, time + 0.38, [57, 64, 69, 76], 0.37,
      { wave: 'triangle', gain: 0.078, attack: 0.025, sustain: 0.34 });
    return 0.76;
  },
  ally(out, time) {
    notes(out, time, [55, 62, 67, 71], 0.39, 0.042, { wave: 'triangle', gain: 0.11, cutoff: 1600 });
    tone(out, time + 0.115, hz(74), 0.51, { gain: 0.066, attack: 0.045, sustain: 0.35 });
    return 0.63;
  },
  blocked(out, time) {
    impact(out, time, 72);
    tone(out, time, 540, 0.125, { wave: 'triangle', gain: 0.23, end: 412 });
    noise(out, time + 0.071, 0.11, { frequency: 620, gain: 0.18 });
    return 0.28;
  },
  tick(out, time) {
    clock(out, time, 0.138);
    return 0.08;
  },
  buzzer(out, time) {
    for (const delay of [0, 0.25]) {
      chord(out, time + delay, [43, 44], 0.22,
        { wave: 'sawtooth', gain: 0.195, cutoff: 1100, sustain: 0.73 });
    }
    return 0.48;
  },
  drumroll(out, time) {
    for (let hit = 0; hit < 26; hit += 1) {
      const progress = hit / 25;
      const stroke = time + 1.57 * (1.42 * progress - 0.42 * progress ** 2);
      const accent = hit % 3 === 0 ? 1 : 0.73;
      noise(out, stroke, 0.105, { frequency: 1450, gain: (0.16 + progress * 0.31) * accent });
      tone(out, stroke, 173, 0.075, { gain: (0.05 + progress * 0.08) * accent, end: 106 });
    }
    noise(out, time + 1.61, 0.49, { type: 'highpass', frequency: 3800, end: 2450, gain: 0.25 });
    return 2.10;
  },
  flip(out, time) {
    sweep(out, time, 0.13, 1190, 2800, 0.31);
    noise(out, time + 0.073, 0.083, { frequency: 2140, q: 1.75, gain: 0.32 });
    return 0.16;
  },
  success(out, time) {
    const brass = { wave: 'sawtooth', gain: 0.108, cutoff: 1530, attack: 0.023, sustain: 0.56 };
    notes(out, time, [60, 67, 69], 0.16, 0.11, brass);
    chord(out, time + 0.34, [60, 64, 69, 72], 0.50, brass);
    kick(out, time + 0.34, 0.12);
    return 0.85;
  },
  meh(out, time) {
    tone(out, time, 393, 0.33, { wave: 'sawtooth', cutoff: 980, gain: 0.16, end: 260 });
    tone(out, time + 0.16, 267, 0.28, { wave: 'triangle', gain: 0.18, end: 153 });
    return 0.45;
  },
  fail(out, time) {
    const brass = { wave: 'sawtooth', cutoff: 1220, gain: 0.18, attack: 0.028, sustain: 0.46 };
    notes(out, time, [58, 51, 53], 0.22, 0.18, brass);
    tone(out, time + 0.55, hz(49), 0.53, { ...brass, end: 109 });
    return 1.09;
  },
  stamp(out, time) {
    impact(out, time, 43);
    noise(out, time, 0.069, { frequency: 1080, gain: 0.25 });
    return 0.28;
  },
  whoosh(out, time) {
    sweep(out, time, 0.39, 2250, 260, 0.43);
    return 0.40;
  },
  crowd(out, time) {
    noise(out, time, 1.12, { frequency: 840, end: 580, gain: 0.36, attack: 0.16, sustain: 0.56 });
    noise(out, time + 0.06, 0.90, { frequency: 1520, end: 1040, gain: 0.14, attack: 0.20, sustain: 0.48 });
    for (let clap = 0; clap < 20; clap += 1) {
      noise(out, time + 0.06 + clap * 0.043 + Math.random() * 0.041, 0.095,
        { frequency: 1380 + Math.random() * 1100, gain: 0.10 + Math.random() * 0.13 });
    }
    return 1.13;
  },
};

function connectGraph(ctx) {
  const compressor = ctx.createDynamicsCompressor();
  compressor.threshold.value = -15;
  compressor.knee.value = 8;
  compressor.ratio.value = 14;
  compressor.attack.value = 0.003;
  compressor.release.value = 0.18;

  const limiter = ctx.createWaveShaper();
  limiter.curve = Float32Array.from({ length: 2049 }, (_, i) => 0.86 * Math.tanh(i / 1024 - 1) / Math.tanh(1));
  limiter.oversample = '2x';
  master = ctx.createGain();
  compressor.connect(limiter).connect(master).connect(ctx.destination);

  const musicFilter = ctx.createBiquadFilter();
  musicFilter.frequency.value = 3850;
  musicBus = ctx.createGain();
  musicBus.gain.value = 1;
  musicFilter.connect(musicBus).connect(compressor);
  effectsBus = ctx.createGain();
  effectsBus.gain.value = 0.86;
  effectsBus.connect(compressor);

  noiseBuffer = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
  const samples = noiseBuffer.getChannelData(0);
  for (let i = 0; i < samples.length; i += 1) samples[i] = Math.random() * 2 - 1;
  return musicFilter;
}

function unlock() {
  if (!context) {
    const AudioContext = globalThis.AudioContext || globalThis.webkitAudioContext;
    if (!AudioContext) return;
    try {
      const ctx = new AudioContext();
      musicInput = connectGraph(ctx);
      try {
        muted = globalThis.localStorage.getItem(MUTE_KEY) === 'true';
      } catch { /* Storage can be blocked or unavailable. */ }
      master.gain.value = muted ? 0 : volume;
      context = ctx;
    } catch {
      return;
    }
  }
  if (context.state === 'suspended' || context.state === 'interrupted') {
    return context.resume().catch(() => {});
  }
}

function isReady() {
  return context && context.state !== 'closed';
}

function getOverride(name) {
  // Browsers restrict local file requests. Procedural sound also works in a file-based demo.
  if (!/^https?:/.test(import.meta.url) || !globalThis.fetch) return;
  if (overrides.has(name)) return overrides.get(name);
  const ctx = context;
  const url = new URL(`../assets/audio/${name}.mp3`, import.meta.url);
  const entry = { buffer: null };
  overrides.set(name, entry);
  entry.pending = (async () => {
    try {
      const head = await fetch(url, { method: 'HEAD' });
      if (!head.ok) return;
      const response = await fetch(url);
      if (!response.ok) return;
      entry.buffer = await ctx.decodeAudioData(await response.arrayBuffer());
    } catch { /* A missing or unusable override leaves the synthesizer active. */ }
  })();
  entry.pending.then(() => { entry.pending = null; });
  return entry;
}

function schedule() {
  const now = context.currentTime;
  for (const deck of decks) {
    if (deck.end <= now) {
      deck.gain.disconnect();
      decks.delete(deck);
      continue;
    }
    if (deck.source && deck.name !== 'deal') continue;
    if (deck.next < now) deck.next = now + 0.012;
    const bpm = deck.track.bpm * (deck.name === 'deal' ? 1 + pressure * 0.15 : 1);
    const horizon = Math.min(now + LOOKAHEAD, deck.end);
    while (deck.next < horizon) {
      const beat = deck.step % 16;
      const bar = Math.floor(deck.step / 16);
      if (!deck.source) deck.track.play(deck.gain, deck.next, beat, bar, pressure);
      if (deck.name === 'deal') dealLayers(deck.gain, deck.next, beat, bar);
      deck.step = (deck.step + 1) % 128;
      deck.next += 60 / bpm / 4;
    }
  }
  if (!decks.size) {
    clearInterval(timer);
    timer = undefined;
  }
}

function changeTrack(name, buffer) {
  const now = context.currentTime;
  if (current) {
    current.end = now + FADE;
    fade(current.gain.gain, now, 0, FADE);
    current.source?.stop(current.end);
  }
  current = undefined;
  if (name === null) return;

  const gain = context.createGain();
  gain.gain.value = 0;
  gain.connect(musicInput);
  const deck = { name, track: tracks[name], gain, next: now + 0.04, step: 0, end: Infinity };
  if (buffer) {
    const source = context.createBufferSource();
    source.buffer = buffer;
    source.loop = true;
    if (name === 'deal') source.playbackRate.value = 1 + pressure * 0.15;
    source.connect(gain);
    source.start(deck.next);
    deck.source = source;
  }
  // Audio files can be mastered much louder than the procedural beds.
  fade(gain.gain, now, buffer ? 0.27 : 1, FADE);
  current = deck;
  decks.add(deck);
  if (timer === undefined) timer = setInterval(schedule, 25);
  schedule();
  return deck;
}

function music(name) {
  if (!isReady() || (name !== null && !(typeof name === 'string' && Object.hasOwn(tracks, name)))) return;
  if (name === (current?.name ?? null)) return;
  const override = name === null ? undefined : getOverride(name);
  const deck = changeTrack(name, override?.buffer);
  override?.pending?.then(() => {
    if (isReady() && current === deck && override.buffer) changeTrack(name, override.buffer);
  });
}

function playEffect(name, buffer) {
  if (!isReady()) return;
  const now = context.currentTime;
  const start = now + 0.009;
  let duration;
  if (buffer) {
    const source = context.createBufferSource();
    source.buffer = buffer;
    const gain = context.createGain();
    gain.gain.value = 0.52;
    source.connect(gain).connect(effectsBus);
    source.start(start);
    duration = buffer.duration;
  } else {
    duration = effects[name](effectsBus, start);
  }
  duckUntil = Math.max(duckUntil, start + duration);
  fade(musicBus.gain, now, 0.6, 0.024);
  musicBus.gain.setValueAtTime(0.6, duckUntil);
  musicBus.gain.linearRampToValueAtTime(1, duckUntil + 0.16);
}

function sfx(name) {
  if (!isReady() || typeof name !== 'string' || !Object.hasOwn(effects, name)) return;
  const now = context.currentTime;
  const recent = (recentEffects.get(name) || []).filter(time => now - time < 0.30);
  if (recent.length >= 6) return;
  recent.push(now);
  recentEffects.set(name, recent);

  const override = getOverride(name);
  if (!override?.pending) {
    playEffect(name, override?.buffer);
    return;
  }
  // Keep the cue close to the visual even if a first-time download is slow.
  let deadline;
  const timeout = new Promise(resolve => { deadline = setTimeout(resolve, 70); });
  Promise.race([override.pending, timeout]).then(() => {
    clearTimeout(deadline);
    playEffect(name, override.buffer);
  });
}

function updateMaster() {
  fade(master.gain, context.currentTime, muted ? 0 : volume, 0.055);
}

function setVolume(value) {
  if (!isReady() || !Number.isFinite(value)) return;
  volume = unit(value);
  updateMaster();
}

function mute(value) {
  if (!isReady() || typeof value !== 'boolean') return;
  muted = value;
  try {
    globalThis.localStorage.setItem(MUTE_KEY, String(muted));
  } catch { /* Mute still works for the current session. */ }
  updateMaster();
}

function intensity(value) {
  if (!isReady() || !Number.isFinite(value)) return;
  pressure = unit(value);
  for (const deck of decks) {
    if (deck.name === 'deal' && deck.source) {
      deck.source.playbackRate.setTargetAtTime(1 + pressure * 0.15, context.currentTime, 0.08);
    }
  }
}

function isMuted() {
  return Boolean(isReady() && muted);
}

export const audio = { unlock, music, sfx, setVolume, mute, intensity, isMuted };
