export interface CameraHandle {
  video: HTMLVideoElement;
  track: MediaStreamTrack;
  stop(): void;
}

export const isFake = () => new URLSearchParams(location.search).get('fake') === '1';

export async function openCamera(): Promise<CameraHandle> {
  let stream: MediaStream;
  if (isFake()) {
    const { createFakeStream } = await import('./fake');
    stream = createFakeStream();
  } else {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: { facingMode: { ideal: 'environment' }, width: { ideal: 4032 }, height: { ideal: 3024 } },
    });
  }
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.setAttribute('playsinline', '');
  video.srcObject = stream;
  await video.play();
  const track = stream.getVideoTracks()[0];
  return { video, track, stop: () => stream.getTracks().forEach((t) => t.stop()) };
}

export interface Photo {
  blob: Blob;
  width: number;
  height: number;
  via: 'takePhoto-max' | 'takePhoto' | 'canvas';
}

async function sizeOf(blob: Blob): Promise<{ width: number; height: number }> {
  const bmp = await createImageBitmap(blob);
  const r = { width: bmp.width, height: bmp.height };
  bmp.close();
  return r;
}

/** 最大サイズ指定の takePhoto → 指定なし → 映像コマを canvas から JPEG 0.92 */
export async function takePhoto(cam: CameraHandle): Promise<Photo> {
  const IC = (window as unknown as { ImageCapture?: new (t: MediaStreamTrack) => { takePhoto(o?: object): Promise<Blob> } }).ImageCapture;
  if (IC && !isFake()) {
    const ic = new IC(cam.track);
    try {
      const blob = await ic.takePhoto({ imageWidth: 4032, imageHeight: 3024 });
      return { blob, ...(await sizeOf(blob)), via: 'takePhoto-max' };
    } catch { /* 次へ */ }
    try {
      const blob = await ic.takePhoto();
      return { blob, ...(await sizeOf(blob)), via: 'takePhoto' };
    } catch { /* 次へ */ }
  }
  const v = cam.video;
  const c = document.createElement('canvas');
  c.width = v.videoWidth;
  c.height = v.videoHeight;
  c.getContext('2d')!.drawImage(v, 0, 0);
  const blob = await new Promise<Blob>((ok, ng) => c.toBlob((b) => (b ? ok(b) : ng(new Error('JPEG にできません'))), 'image/jpeg', 0.92));
  if (isFake()) await recordFakeShot(blob);
  return { blob, width: c.width, height: c.height, via: 'canvas' };
}

/** e2e 用：偽カメラで撮った原本のハッシュを控えておく（保存後のバイト列と突き合わせる） */
async function recordFakeShot(blob: Blob) {
  const h = new Uint8Array(await crypto.subtle.digest('SHA-256', await blob.arrayBuffer()));
  const w = window as unknown as { __fakeShots?: string[] };
  (w.__fakeShots ??= []).push([...h].map((x) => x.toString(16).padStart(2, '0')).join(''));
}
