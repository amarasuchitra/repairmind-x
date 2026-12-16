/**
 * Full-resolution photos on demand, for reading labels and part numbers.
 *
 * The call video is 1280 x 720. When the mechanic needs to read something small it asks for a photo
 * (rmx.photo.req). Where the browser supports ImageCapture (Chrome on Android, Edge) we take a real photo
 * with the camera's full sensor; otherwise we copy the live video at its native size. The photo goes back
 * as a JPEG file over the call's data channel (rmx.photo). If anything fails we send nothing and the agent
 * falls back to the video frame after a few seconds, so this can only make a check better, never slower.
 */

export const TOPIC_PHOTO_REQ = "rmx.photo.req";
export const TOPIC_PHOTO = "rmx.photo";
export const MAX_SIDE = 2400;
const TAKE_PHOTO_TIMEOUT_MS = 2500;

/** Fit (w, h) inside a max side, keeping the aspect ratio; never upscales. */
export function fitSize(w: number, h: number, max = MAX_SIDE): { w: number; h: number } {
  const s = Math.min(1, max / Math.max(w, h, 1));
  return { w: Math.max(1, Math.round(w * s)), h: Math.max(1, Math.round(h * s)) };
}

/** The request id, if this is a well-formed photo request. */
export function parsePhotoRequest(text: string): number | null {
  try {
    const m = JSON.parse(text) as { id?: unknown };
    return Number.isInteger(m.id) && (m.id as number) > 0 ? (m.id as number) : null;
  } catch {
    return null;
  }
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const id = setTimeout(() => reject(new Error("timeout")), ms);
    p.then((v) => { clearTimeout(id); resolve(v); }, (e) => { clearTimeout(id); reject(e); });
  });
}

async function toJpeg(source: CanvasImageSource, w: number, h: number): Promise<Blob | null> {
  const size = fitSize(w, h);
  const canvas = document.createElement("canvas");
  canvas.width = size.w;
  canvas.height = size.h;
  const g = canvas.getContext("2d");
  if (!g) return null;
  g.drawImage(source, 0, 0, size.w, size.h);
  return new Promise((resolve) => canvas.toBlob((b) => resolve(b), "image/jpeg", 0.92));
}

/** A real photo if the browser can take one, else the live video at its native size. */
export async function captureStill(track: MediaStreamTrack | undefined, video: HTMLVideoElement | null): Promise<Blob | null> {
  const IC = (globalThis as { ImageCapture?: new (t: MediaStreamTrack) => { takePhoto(): Promise<Blob> } }).ImageCapture;
  if (IC && track && track.readyState === "live") {
    try {
      const blob = await withTimeout(new IC(track).takePhoto(), TAKE_PHOTO_TIMEOUT_MS);
      const bmp = await createImageBitmap(blob);
      const out = await toJpeg(bmp, bmp.width, bmp.height);
      bmp.close();
      if (out) return out;
    } catch {
      /* not supported on this camera, or too slow: use the video below */
    }
  }
  if (video && video.videoWidth) return toJpeg(video, video.videoWidth, video.videoHeight);
  return null;
}
