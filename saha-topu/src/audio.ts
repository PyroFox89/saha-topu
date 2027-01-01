/// <reference types="vite/client" />
// Sesler kullanıcının verdiği kayıttan kesildi (src/sounds).
import whistleUrl from "./sounds/duduk.mp3?inline";
import netUrl from "./sounds/file.mp3?inline";
import kickUrl from "./sounds/sut.mp3?inline";
import postUrl from "./sounds/direk.mp3?inline";
import goalUrl from "./sounds/gol.mp3?inline";

const URLS = { whistle: whistleUrl, net: netUrl, kick: kickUrl, post: postUrl, goal: goalUrl };
type Name = keyof typeof URLS;

let audio: AudioContext | null = null;
let master: GainNode;
const clips = new Map<Name, Promise<AudioBuffer>>();
let cheer: AudioBufferSourceNode | null = null;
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
  // iPhone: sessiz anahtarı açıkken de oyun sesi çıksın (Safari 16.4+).
  const session = (navigator as Navigator & { audioSession?: { type: string } }).audioSession;
  if (session) session.type = "playback";
  if (!audio) {
    const ctx = new AudioContext();
    audio = ctx;
    master = ctx.createGain();
    master.gain.value = enabled ? 1 : 0;
    master.connect(ctx.destination);
    for (const name of Object.keys(URLS) as Name[]) {
      clips.set(name, fetch(URLS[name]).then((r) => r.arrayBuffer()).then((b) => ctx.decodeAudioData(b)));
    }
  }
  // iOS arama veya arka plandan sonra "interrupted" durumuna da düşer.
  if (audio.state !== "running") {
    void audio.resume();
    // Dokunma anında boş bir ses çalmak iOS'ta kilidi açar.
    const silent = audio.createBufferSource();
    silent.buffer = audio.createBuffer(1, 1, audio.sampleRate);
    silent.connect(audio.destination);
    silent.start();
  }
}

function play(name: Name, volume = 1, keep?: (source: AudioBufferSourceNode) => void): void {
  unlockAudio();
  if (!enabled) return;
  void clips.get(name)!.then((buffer) => {
    const source = audio!.createBufferSource();
    const gain = audio!.createGain();
    gain.gain.value = volume;
    source.buffer = buffer;
    source.connect(gain).connect(master);
    source.start();
    keep?.(source);
  });
}

export function playWhistleSound(): void {
  play("whistle", 0.8);
}

export function playKickSound(strength = 1): void {
  play("kick", Math.min(1, 0.15 + strength * 0.85));
}

export function playBounceSound(strength: number): void {
  play("post", Math.min(1, 0.4 + strength));
}

export function playNetSound(strength = 1): void {
  play("net", Math.min(1, 0.3 + strength * 0.7));
}

export function playGoalSound(): void {
  stopCheer();
  play("goal", 1, (source) => {
    cheer = source;
  });
}

export function stopCheer(): void {
  cheer?.stop();
  cheer = null;
}
