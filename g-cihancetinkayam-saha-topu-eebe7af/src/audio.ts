// Tüm sesler tarayıcıda üretilir; dosya gerekmez.
// İstersen public/gol.mp3 koy: gol anında sentez yerine o kayıt çalar.

let audio: AudioContext | null = null;
let master: GainNode;
let noise: AudioBuffer;
let crowd: AudioBufferSourceNode | null = null;
let goalClip: AudioBuffer | null = null;
let enabled = localStorage.getItem("saha-sound") !== "0";

export function soundEnabled(): boolean {
  return enabled;
}

export function setSoundEnabled(on: boolean): void {
  enabled = on;
  localStorage.setItem("saha-sound", on ? "1" : "0");
  if (audio) master.gain.value = on ? 1 : 0;
}

export function unlockAudio(): void {
  if (!audio) {
    audio = new AudioContext();
    const limiter = audio.createDynamicsCompressor();
    limiter.connect(audio.destination);
    master = audio.createGain();
    master.gain.value = enabled ? 1 : 0;
    master.connect(limiter);
    noise = audio.createBuffer(1, audio.sampleRate * 2, audio.sampleRate);
    const data = noise.getChannelData(0);
    for (let i = 0; i < data.length; i += 1) data[i] = Math.random() * 2 - 1;
    void loadGoalClip(audio);
  }
  if (audio.state === "suspended") void audio.resume();
}

async function loadGoalClip(ctx: AudioContext): Promise<void> {
  try {
    const response = await fetch("/gol.mp3");
    if (response.ok) goalClip = await ctx.decodeAudioData(await response.arrayBuffer());
  } catch {
    goalClip = null;
  }
}

// Yükselip sönen ses zarfı.
function envelope(at: number, peak: number, attack: number, length: number): GainNode {
  const gain = audio!.createGain();
  gain.gain.setValueAtTime(0.0001, at);
  gain.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), at + attack);
  gain.gain.exponentialRampToValueAtTime(0.0001, at + length);
  gain.connect(master);
  return gain;
}

function filter(type: BiquadFilterType, frequency: number, q: number): BiquadFilterNode {
  const node = audio!.createBiquadFilter();
  node.type = type;
  node.frequency.value = frequency;
  node.Q.value = q;
  return node;
}

function hiss(at: number, length: number, shape: BiquadFilterNode, out: GainNode): void {
  const source = audio!.createBufferSource();
  source.buffer = noise;
  source.loop = true;
  source.connect(shape).connect(out);
  source.start(at, Math.random());
  source.stop(at + length);
}

function thud(at: number, from: number, to: number, peak: number, length: number): void {
  const osc = audio!.createOscillator();
  osc.frequency.setValueAtTime(from, at);
  osc.frequency.exponentialRampToValueAtTime(to, at + length);
  osc.connect(envelope(at, peak, 0.004, length));
  osc.start(at);
  osc.stop(at + length);
}

// Topa vuruş: gövdeden tok bir "güm" ve deriye çarpma "şak"ı.
export function playKickSound(strength = 1): void {
  unlockAudio();
  if (!enabled) return;
  const at = audio!.currentTime;
  const power = Math.min(1, Math.max(0.15, strength));
  thud(at, 150 + 60 * power, 45, 0.9 * power, 0.16);
  hiss(at, 0.06, filter("bandpass", 1500 + 900 * power, 0.9), envelope(at, 0.7 * power, 0.002, 0.055));
}

// Direk: metalik çınlama.
export function playBounceSound(strength: number): void {
  unlockAudio();
  if (!enabled) return;
  const at = audio!.currentTime;
  const power = Math.min(1, Math.max(0.2, strength));
  thud(at, 820, 790, 0.3 * power, 0.5);
  thud(at, 2170, 2120, 0.14 * power, 0.28);
  thud(at, 180, 70, 0.4 * power, 0.1);
}

// File: ipe çarpan topun hışırtısı.
export function playNetSound(): void {
  unlockAudio();
  if (!enabled) return;
  const at = audio!.currentTime;
  const swish = filter("bandpass", 5200, 0.7);
  swish.frequency.exponentialRampToValueAtTime(1400, at + 0.45);
  hiss(at, 0.5, swish, envelope(at, 0.8, 0.015, 0.5));
  for (let i = 1; i <= 4; i += 1) {
    const t = at + i * 0.055;
    hiss(t, 0.05, filter("highpass", 3000, 0.7), envelope(t, 0.3 / i, 0.004, 0.045));
  }
  thud(at, 110, 50, 0.35, 0.18);
}

// Taraftar: uğultu patlaması ve hep birlikte "Goooool!".
export function playGoalSound(): void {
  unlockAudio();
  if (!enabled) return;
  const ctx = audio!;
  const at = ctx.currentTime + 0.12;
  if (goalClip) {
    const source = ctx.createBufferSource();
    source.buffer = goalClip;
    source.connect(master);
    source.start(at);
    return;
  }
  const length = 2.8;
  hiss(at, length, filter("bandpass", 950, 0.5), envelope(at, 0.5, 0.25, length));
  hiss(at, length, filter("highpass", 2600, 0.5), envelope(at, 0.12, 0.4, length));

  // "o" sesi: gırtlak titreşimi (testere dalgası) iki ağız rezonansından geçer.
  const voices = ctx.createGain();
  voices.gain.setValueAtTime(0.0001, at);
  voices.gain.exponentialRampToValueAtTime(1, at + 0.09);
  voices.gain.setValueAtTime(1, at + length - 0.7);
  voices.gain.exponentialRampToValueAtTime(0.0001, at + length);
  voices.connect(master);
  const mouth = [[520, 5, 0.55], [920, 7, 0.4], [2500, 9, 0.1]].map(([frequency, q, level]) => {
    const band = filter("bandpass", frequency, q);
    const gain = ctx.createGain();
    gain.gain.value = level;
    band.connect(gain).connect(voices);
    // Sonda ağız "l" harfine kapanır.
    band.frequency.setValueAtTime(frequency, at + length - 0.5);
    band.frequency.linearRampToValueAtTime(frequency === 920 ? 1150 : frequency * 0.7, at + length - 0.2);
    return band;
  });
  for (let i = 0; i < 22; i += 1) {
    const osc = ctx.createOscillator();
    const start = at + Math.random() * 0.22;
    const pitch = (i % 3 === 0 ? 290 : 175) * (0.88 + Math.random() * 0.24);
    osc.type = "sawtooth";
    osc.frequency.setValueAtTime(pitch * 0.8, start);
    osc.frequency.exponentialRampToValueAtTime(pitch * 1.12, start + 0.3);
    osc.frequency.exponentialRampToValueAtTime(pitch * 0.86, at + length);
    const wobble = ctx.createOscillator();
    const depth = ctx.createGain();
    wobble.frequency.value = 4 + Math.random() * 3;
    depth.gain.value = pitch * 0.025;
    wobble.connect(depth).connect(osc.frequency);
    const level = ctx.createGain();
    level.gain.value = 0.11;
    osc.connect(level);
    for (const band of mouth) level.connect(band);
    osc.start(start);
    wobble.start(start);
    osc.stop(at + length);
    wobble.stop(at + length);
  }
  // Baştaki "g" patlaması.
  hiss(at, 0.06, filter("bandpass", 700, 1.2), envelope(at, 0.6, 0.004, 0.06));
}

// Maç boyunca hafif tribün uğultusu.
export function updateCrowd(): void {
  if (!audio || audio.state !== "running" || crowd) return;
  crowd = audio.createBufferSource();
  crowd.buffer = noise;
  crowd.loop = true;
  const gain = audio.createGain();
  gain.gain.value = 0.05;
  crowd.connect(filter("bandpass", 480, 0.6)).connect(gain).connect(master);
  crowd.start();
}

export function stopCrowd(): void {
  crowd?.stop();
  crowd = null;
}
