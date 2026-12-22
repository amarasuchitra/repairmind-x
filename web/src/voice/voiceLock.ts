// "Learn my voice": the live voices answer only the person who taught them their voice (agent/repairmind/voice_lock.py).
// This browser keeps a random id; the voiceprint itself is on the computer that runs RepairMind.

export const TOPIC_VOICE = "rmx.voice"; // agent -> app: {ignored: true} when someone else's speech was left out
const ID = "rmx.voice.id";
const LATER = "rmx.voice.later";
export const TEACH_SECONDS = 12;

let memoryId = "";

/** This browser's voice id: random, made once. */
export function voiceId(): string {
  try {
    const got = localStorage.getItem(ID);
    if (got && /^[a-z0-9]{16,40}$/.test(got)) return got;
  } catch { /* private mode */ }
  if (!memoryId) memoryId = Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, "0")).join("");
  try { localStorage.setItem(ID, memoryId); } catch { /* private mode: this id lasts until the page closes */ }
  return memoryId;
}

export const askedLater = (): boolean => { try { return localStorage.getItem(LATER) === "1"; } catch { return false; } };
export const askLater = (): void => { try { localStorage.setItem(LATER, "1"); } catch { /* private mode */ } };

export interface VoiceStatus { available: boolean; taught: boolean }

async function call(path: string, init?: RequestInit): Promise<VoiceStatus> {
  const res = await fetch(`/api/voice/${voiceId()}${path}`, init);
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(typeof body.detail === "string" ? body.detail : `Error ${res.status}`);
  return body as VoiceStatus;
}
export const voiceStatus = () => call("");
export const forgetVoice = () => call("/forget", { method: "POST" });
export function teachVoice(wav: Blob): Promise<VoiceStatus> {
  const form = new FormData();
  form.append("file", wav, "voice.wav");
  return call("", { method: "POST", body: form });
}

/** 16-bit mono WAV from decoded audio channels. */
export function wavOf(channels: Float32Array[], rate: number): Blob {
  const n = channels[0]?.length ?? 0;
  const v = new DataView(new ArrayBuffer(44 + n * 2));
  const text = (at: number, s: string) => { for (let i = 0; i < s.length; i++) v.setUint8(at + i, s.charCodeAt(i)); };
  text(0, "RIFF"); v.setUint32(4, 36 + n * 2, true); text(8, "WAVEfmt ");
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  text(36, "data"); v.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) {
    let x = 0;
    for (const c of channels) x += c[i] / channels.length;
    v.setInt16(44 + i * 2, Math.round(Math.max(-1, Math.min(1, x)) * 32767), true);
  }
  return new Blob([v], { type: "audio/wav" });
}

/** Record the microphone the way a call does, for a few seconds. The mic is released at the end, also on failure. */
export async function recordWav(seconds: number): Promise<Blob> {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
  let ctx: AudioContext | null = null;
  try {
    const chunks: Blob[] = [];
    const rec = new MediaRecorder(stream);
    rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
    const done = new Promise<void>((ok) => { rec.onstop = () => ok(); });
    rec.start();
    window.setTimeout(() => { if (rec.state !== "inactive") rec.stop(); }, seconds * 1000);
    await done;
    ctx = new AudioContext();
    const audio = await ctx.decodeAudioData(await new Blob(chunks, { type: rec.mimeType }).arrayBuffer());
    return wavOf(Array.from({ length: audio.numberOfChannels }, (_, i) => audio.getChannelData(i)), audio.sampleRate);
  } finally {
    stream.getTracks().forEach((x) => x.stop());
    void ctx?.close();
  }
}
