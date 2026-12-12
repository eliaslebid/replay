// The score: generated in the browser, no audio file. One chord per depth step, a four-note
// motif that is minor in the dark and major after dawn, wind that follows the walking speed.
// Works on an AudioContext (live) or an OfflineAudioContext (the level check in the build).

const mtof = (m) => 440 * Math.pow(2, (m - 69) / 12);

// per station: pad chord, motif, seconds between motif notes, pad brightness (Hz)
export const STEPS = [
  { chord: [45, 52, 59, 60, 64], motif: [76, 72, 69, 71], gap: 2.6, cut: 520 },      // A minor add9: the dark
  { chord: [41, 48, 57, 60, 64], motif: [76, 72, 69, 67], gap: 2.2, cut: 700 },      // F major 7: afterwards
  { chord: [38, 50, 57, 64, 65], motif: [77, 74, 69, 76], gap: 2.0, cut: 820 },      // D minor 9: wanting to look
  { chord: [40, 47, 57, 59, 64], motif: [76, 71, 69, 71], gap: 3.0, cut: 600 },      // E sus4: held breath
  { chord: [36, 48, 55, 62, 64, 67], motif: [76, 79, 72, 74], gap: 1.5, cut: 2100 }, // C add9: dawn
  { chord: [43, 48, 55, 64, 67, 72], motif: [79, 76, 84, 79], gap: 1.3, cut: 2900 }, // C over G: day
];

function impulse(ctx, seconds) {
  const n = Math.floor(ctx.sampleRate * seconds), buf = ctx.createBuffer(2, n, ctx.sampleRate);
  let seed = 7;
  const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296) * 2 - 1;
  for (let c = 0; c < 2; c++) {
    const d = buf.getChannelData(c);
    let lp = 0;
    for (let i = 0; i < n; i++) {
      const t = i / n, env = Math.pow(1 - t, 2.6) * (i < 400 ? i / 400 : 1);
      lp += (rnd() - lp) * (0.55 - 0.4 * t);      // the tail gets darker as it dies
      d[i] = lp * env;
    }
  }
  return buf;
}

function noise(ctx, seconds) {
  const n = Math.floor(ctx.sampleRate * seconds), buf = ctx.createBuffer(1, n, ctx.sampleRate), d = buf.getChannelData(0);
  let seed = 11;
  for (let i = 0; i < n; i++) d[i] = ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296) * 2 - 1;
  return buf;
}

export class Score {
  constructor(ctx) {
    this.ctx = ctx;
    this.station = -1;
    this.next = 0;          // time of the next motif note
    this.beat = 0;
    this.nextPulse = 0;
    this.pads = [];

    const g = (v) => { const n = ctx.createGain(); n.gain.value = v; return n; };
    this.master = g(0);
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -16; comp.ratio.value = 3; comp.attack.value = 0.02; comp.release.value = 0.4;
    this.master.connect(comp); comp.connect(ctx.destination);

    this.verb = ctx.createConvolver(); this.verb.buffer = impulse(ctx, 4.5);
    const wet = g(0.7); this.verb.connect(wet); wet.connect(this.master);
    this.dry = g(0.75); this.dry.connect(this.master);

    this.padCut = ctx.createBiquadFilter(); this.padCut.type = "lowpass"; this.padCut.frequency.value = 500; this.padCut.Q.value = 0.4;
    this.padCut.connect(this.dry); this.padCut.connect(this.verb);

    this.keys = g(0.5); this.keys.connect(this.dry); this.keys.connect(this.verb);

    // wind: its level is the walking speed
    this.noiseBuf = noise(ctx, 2.5);
    const wsrc = ctx.createBufferSource(); wsrc.buffer = this.noiseBuf; wsrc.loop = true;
    this.windBand = ctx.createBiquadFilter(); this.windBand.type = "bandpass"; this.windBand.frequency.value = 480; this.windBand.Q.value = 0.7;
    this.wind = g(0);
    wsrc.connect(this.windBand); this.windBand.connect(this.wind); this.wind.connect(this.dry); this.wind.connect(this.verb);
    wsrc.start();
  }

  fade(to, seconds) {
    const t = this.ctx.currentTime;
    this.master.gain.cancelScheduledValues(t);
    this.master.gain.setTargetAtTime(to, t, seconds / 3);
  }

  setStation(i, at) {
    if (i === this.station) return;
    this.station = i;
    const ctx = this.ctx, t = at === undefined ? ctx.currentTime : at, step = STEPS[i];
    // release what is sounding
    this.pads.forEach((p) => { p.g.gain.cancelScheduledValues(t); p.g.gain.setTargetAtTime(0, t, 1.3); p.o.forEach((o) => o.stop(t + 7)); });
    this.pads = [];
    step.chord.forEach((m, k) => {
      const f = mtof(m), vg = ctx.createGain();
      vg.gain.value = 0;
      vg.gain.setTargetAtTime((k === 0 ? 0.16 : 0.075) / Math.sqrt(step.chord.length / 5), t, 1.1);
      const os = [];
      [[-5, "triangle"], [6, "sine"], [0, k === 0 ? "sine" : "sawtooth"]].forEach(([cents, type], j) => {
        const o = ctx.createOscillator(); o.type = type; o.frequency.value = f; o.detune.value = cents + (k % 2 ? 3 : -3);
        const og = ctx.createGain(); og.gain.value = type === "sawtooth" ? 0.22 : 0.6;
        // a slow breath on each partial, at its own rate
        const l = ctx.createOscillator(), lg = ctx.createGain(); l.frequency.value = 0.07 + 0.031 * ((k * 3 + j) % 5); lg.gain.value = og.gain.value * 0.35;
        l.connect(lg); lg.connect(og.gain); l.start(t); os.push(l);
        o.connect(og); og.connect(vg); o.start(t); os.push(o);
      });
      vg.connect(this.padCut);
      this.pads.push({ g: vg, o: os });
    });
    this.padCut.frequency.cancelScheduledValues(t);
    this.padCut.frequency.setTargetAtTime(step.cut, t, 1.6);
    this.beat = 0;
    this.next = Math.max(this.next, t + 0.9);
  }

  note(m, t, vel) {
    const ctx = this.ctx, f = mtof(m), out = ctx.createGain();
    out.gain.setValueAtTime(0, t);
    out.gain.linearRampToValueAtTime(vel, t + 0.012);
    out.gain.exponentialRampToValueAtTime(0.0004, t + 3.6);
    [[1, 1], [2, 0.32], [3, 0.1], [4.02, 0.05]].forEach(([h, a]) => {
      const o = ctx.createOscillator(); o.type = "sine"; o.frequency.value = f * h;
      const og = ctx.createGain(); og.gain.setValueAtTime(a, t); og.gain.exponentialRampToValueAtTime(a * 0.02, t + 1.2 / h + 0.4);
      o.connect(og); og.connect(out); o.start(t); o.stop(t + 3.8);
    });
    out.connect(this.keys);
  }

  thump(t, vel) {
    const ctx = this.ctx, o = ctx.createOscillator(), g = ctx.createGain();
    o.type = "sine"; o.frequency.setValueAtTime(64, t); o.frequency.exponentialRampToValueAtTime(36, t + 0.16);
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vel, t + 0.01); g.gain.exponentialRampToValueAtTime(0.0005, t + 0.34);
    o.connect(g); g.connect(this.dry); o.start(t); o.stop(t + 0.4);
  }

  // short sounds tied to what the light does
  shot(name, at) {
    const ctx = this.ctx, t = at === undefined ? ctx.currentTime : at;
    if (name === "tink") {           // the tube catching
      [0, 0.09, 0.31].forEach((d, k) => {
        const o = ctx.createOscillator(), g = ctx.createGain(); o.type = "triangle"; o.frequency.value = 2400 + k * 380;
        g.gain.setValueAtTime(0.0001, t + d); g.gain.exponentialRampToValueAtTime(0.09, t + d + 0.004); g.gain.exponentialRampToValueAtTime(0.0001, t + d + 0.07);
        o.connect(g); g.connect(this.dry); g.connect(this.verb); o.start(t + d); o.stop(t + d + 0.1);
      });
    } else if (name === "gate") {    // the gate swinging: a low swell
      const o = ctx.createOscillator(), g = ctx.createGain(); o.type = "sine"; o.frequency.setValueAtTime(52, t); o.frequency.linearRampToValueAtTime(78, t + 1.6);
      g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.3, t + 0.7); g.gain.exponentialRampToValueAtTime(0.0001, t + 2.4);
      o.connect(g); g.connect(this.dry); g.connect(this.verb); o.start(t); o.stop(t + 2.5);
    } else if (name === "spray") {   // the can
      const s = ctx.createBufferSource(); s.buffer = this.noiseBuf; s.loop = true;
      const hp = ctx.createBiquadFilter(); hp.type = "highpass"; hp.frequency.value = 3800;
      const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.13, t + 0.05);
      g.gain.setValueAtTime(0.13, t + 0.9); g.gain.exponentialRampToValueAtTime(0.0001, t + 1.25);
      s.connect(hp); hp.connect(g); g.connect(this.dry); s.start(t); s.stop(t + 1.3);
    }
  }

  // called every frame (live) or once per block (offline): schedule everything up to `until`
  schedule(until) {
    const step = STEPS[this.station];
    if (!step) return;
    while (this.next < until) {
      const k = this.beat % 6;                 // four notes, two rests
      if (k < 4) this.note(step.motif[k], this.next, k === 0 ? 0.2 : 0.14);
      if (k === 0 && this.station >= 4) this.note(step.chord[1] + 12, this.next + 0.02, 0.08);
      this.next += step.gap * (k === 3 ? 1.6 : 1);
      this.beat++;
    }
    if (this.station === 3) {
      while (this.nextPulse < until) {
        if (this.nextPulse > this.ctx.currentTime - 0.05) { this.thump(this.nextPulse, 0.3); this.thump(this.nextPulse + 0.3, 0.2); }
        this.nextPulse += 1.5;
      }
    } else this.nextPulse = Math.max(this.nextPulse, until);
  }

  setSpeed(v) {   // 0..1
    const t = this.ctx.currentTime;
    this.wind.gain.setTargetAtTime(Math.min(0.22, v * 0.22), t, 0.25);
    this.windBand.frequency.setTargetAtTime(380 + v * 700, t, 0.3);
  }
}

// Render `seconds` of one station offline and report its level, so a build can check that the
// score is neither silent nor clipping without anyone listening to it.
export async function measure(station, seconds = 8) {
  const ctx = new OfflineAudioContext(2, 44100 * seconds, 44100), s = new Score(ctx);
  s.master.gain.value = 0.8;
  s.setStation(station, 0);
  s.schedule(seconds);
  if (station === 1) s.shot("tink", 1); if (station === 2) s.shot("gate", 1); if (station === 5) s.shot("spray", 1);
  const buf = await ctx.startRendering(), d = buf.getChannelData(0);
  let peak = 0, sum = 0;
  for (let i = 0; i < d.length; i++) { const a = Math.abs(d[i]); if (a > peak) peak = a; sum += d[i] * d[i]; }
  return { station, peak: +peak.toFixed(3), rms: +Math.sqrt(sum / d.length).toFixed(4) };
}
