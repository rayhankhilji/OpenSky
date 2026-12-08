// Procedural flight audio: engine (prop or jet), wind, stall horn, gear rumble, touchdown chirps.

export interface AudioState {
  engineType: 'prop' | 'jet';
  rpm: number; // prop: rpm, jet: percent N1
  power: number; // 0..1
  afterburner: number;
  airspeed: number; // m/s
  onGround: boolean;
  groundSpeed: number;
  stall: boolean;
  gearWarning: boolean;
  cockpit: boolean;
  paused: boolean;
}

function noiseBuffer(ctx: AudioContext, seconds = 2, brown = false): AudioBuffer {
  const len = Math.floor(ctx.sampleRate * seconds);
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const d = buf.getChannelData(0);
  let last = 0;
  for (let i = 0; i < len; i++) {
    const w = Math.random() * 2 - 1;
    if (brown) {
      last = (last + 0.02 * w) / 1.02;
      d[i] = last * 3.5;
    } else d[i] = w;
  }
  return buf;
}

export class FlightAudio {
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private cockpitFilter!: BiquadFilterNode;
  private engOsc!: OscillatorNode;
  private engOsc2!: OscillatorNode;
  private engGain!: GainNode;
  private engFilter!: BiquadFilterNode;
  private roarGain!: GainNode;
  private roarFilter!: BiquadFilterNode;
  private whineOsc!: OscillatorNode;
  private whineGain!: GainNode;
  private windGain!: GainNode;
  private windFilter!: BiquadFilterNode;
  private rumbleGain!: GainNode;
  private hornGain!: GainNode;
  private noise!: AudioBuffer;
  volume = 0.7;
  muted = false;

  /** Must be called from a user gesture. */
  start(): void {
    if (this.ctx) {
      void this.ctx.resume();
      return;
    }
    const ctx = (this.ctx = new AudioContext());
    this.noise = noiseBuffer(ctx, 3);
    const brown = noiseBuffer(ctx, 3, true);
    this.master = ctx.createGain();
    this.master.gain.value = this.volume;
    this.cockpitFilter = ctx.createBiquadFilter();
    this.cockpitFilter.type = 'lowpass';
    this.cockpitFilter.frequency.value = 20000;
    this.cockpitFilter.connect(this.master);
    this.master.connect(ctx.destination);

    const loop = (buf: AudioBuffer) => {
      const s = ctx.createBufferSource();
      s.buffer = buf;
      s.loop = true;
      s.start();
      return s;
    };

    // Piston engine: two detuned sawtooths through a waveshaper-ish lowpass, plus brown noise.
    this.engFilter = ctx.createBiquadFilter();
    this.engFilter.type = 'lowpass';
    this.engFilter.Q.value = 2;
    this.engGain = ctx.createGain();
    this.engGain.gain.value = 0;
    this.engOsc = ctx.createOscillator();
    this.engOsc.type = 'sawtooth';
    this.engOsc2 = ctx.createOscillator();
    this.engOsc2.type = 'square';
    const o2g = ctx.createGain();
    o2g.gain.value = 0.35;
    this.engOsc.connect(this.engFilter);
    this.engOsc2.connect(o2g).connect(this.engFilter);
    const bn = loop(brown);
    const bng = ctx.createGain();
    bng.gain.value = 0.6;
    bn.connect(bng).connect(this.engFilter);
    this.engFilter.connect(this.engGain).connect(this.cockpitFilter);
    this.engOsc.start();
    this.engOsc2.start();

    // Jet: filtered roar + turbine whine.
    this.roarFilter = ctx.createBiquadFilter();
    this.roarFilter.type = 'bandpass';
    this.roarFilter.Q.value = 0.6;
    this.roarGain = ctx.createGain();
    this.roarGain.gain.value = 0;
    loop(this.noise).connect(this.roarFilter).connect(this.roarGain).connect(this.cockpitFilter);
    this.whineOsc = ctx.createOscillator();
    this.whineOsc.type = 'sine';
    this.whineGain = ctx.createGain();
    this.whineGain.gain.value = 0;
    this.whineOsc.connect(this.whineGain).connect(this.cockpitFilter);
    this.whineOsc.start();

    // Wind.
    this.windFilter = ctx.createBiquadFilter();
    this.windFilter.type = 'lowpass';
    this.windGain = ctx.createGain();
    this.windGain.gain.value = 0;
    loop(this.noise).connect(this.windFilter).connect(this.windGain).connect(this.cockpitFilter);

    // Ground rumble.
    const rf = ctx.createBiquadFilter();
    rf.type = 'lowpass';
    rf.frequency.value = 180;
    this.rumbleGain = ctx.createGain();
    this.rumbleGain.gain.value = 0;
    loop(brown).connect(rf).connect(this.rumbleGain).connect(this.master);

    // Stall horn.
    const horn = ctx.createOscillator();
    horn.type = 'square';
    horn.frequency.value = 520;
    const hf = ctx.createBiquadFilter();
    hf.type = 'lowpass';
    hf.frequency.value = 1500;
    this.hornGain = ctx.createGain();
    this.hornGain.gain.value = 0;
    horn.connect(hf).connect(this.hornGain).connect(this.master);
    horn.start();
  }

  update(s: AudioState): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const t = ctx.currentTime;
    const ramp = (p: AudioParam, v: number, tc = 0.08) => p.setTargetAtTime(v, t, tc);
    const on = !s.paused && !this.muted;
    ramp(this.master.gain, on ? this.volume : 0, 0.1);
    ramp(this.cockpitFilter.frequency, s.cockpit ? 1400 : 18000, 0.2);

    if (s.engineType === 'prop') {
      const f = Math.max(10, (s.rpm / 60) * 2); // two-blade pass frequency, firing pulses
      ramp(this.engOsc.frequency, f);
      ramp(this.engOsc2.frequency, f * 0.5 * 1.01);
      ramp(this.engFilter.frequency, 250 + s.power * 1400 + s.rpm * 0.1);
      ramp(this.engGain.gain, s.rpm > 100 ? 0.1 + s.power * 0.22 : 0);
      ramp(this.roarGain.gain, 0);
      ramp(this.whineGain.gain, 0);
    } else {
      const n1 = s.rpm / 100;
      ramp(this.engGain.gain, 0);
      ramp(this.roarFilter.frequency, 300 + n1 * 900 + s.afterburner * 300);
      ramp(this.roarGain.gain, 0.06 + n1 * n1 * 0.35 + s.afterburner * 0.3);
      ramp(this.whineOsc.frequency, 1200 + n1 * 3600);
      ramp(this.whineGain.gain, 0.008 + n1 * 0.025);
    }
    const v = s.airspeed;
    ramp(this.windFilter.frequency, 300 + v * 18);
    ramp(this.windGain.gain, Math.min(0.5, (v * v) / 60000));
    ramp(this.rumbleGain.gain, s.onGround ? Math.min(0.6, s.groundSpeed / 40) : 0, 0.05);
    const hornOn = s.stall || s.gearWarning;
    ramp(this.hornGain.gain, hornOn && Math.floor(t * (s.stall ? 1000 : 4)) % 2 === 0 ? 0.12 : 0, 0.01);
  }

  /** Tyre chirp on touchdown. */
  touchdown(intensity: number): void {
    const ctx = this.ctx;
    if (!ctx || this.muted) return;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    const f = ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.frequency.value = 900;
    f.Q.value = 1.5;
    const g = ctx.createGain();
    const t = ctx.currentTime;
    g.gain.setValueAtTime(Math.min(0.8, 0.2 + intensity * 0.3), t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.35);
    src.connect(f).connect(g).connect(this.master);
    src.start(t);
    src.stop(t + 0.4);
  }

  /** Short UI/system beep (autopilot disconnect, etc.). */
  chime(freq = 880, count = 1): void {
    const ctx = this.ctx;
    if (!ctx || this.muted) return;
    for (let i = 0; i < count; i++) {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      const t = ctx.currentTime + i * 0.22;
      o.frequency.value = freq;
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.15, t + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.18);
      o.connect(g).connect(this.master);
      o.start(t);
      o.stop(t + 0.2);
    }
  }

  crash(): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.value = 600;
    const g = ctx.createGain();
    const t = ctx.currentTime;
    g.gain.setValueAtTime(0.9, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 1.5);
    src.connect(f).connect(g).connect(ctx.destination);
    src.start(t);
    src.stop(t + 1.6);
  }
}
