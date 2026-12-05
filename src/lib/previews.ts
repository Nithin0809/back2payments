export async function makeWatermarkedPreview(file: File, watermark: string, advanced = false): Promise<Blob | null> {
  if (!file.type.startsWith("image/") && !file.type.startsWith("video/")) return null;
  if (file.type.startsWith("video/") && advanced) {
    const clip = await makeWatermarkedVideoClip(file, watermark).catch(() => null);
    if (clip) return clip;
  }

  const canvas = document.createElement("canvas");
  const context = canvas.getContext("2d");
  if (!context) return null;
  let source: CanvasImageSource;
  if (file.type.startsWith("image/")) {
    source = await createImageBitmap(file);
  } else {
    const video = document.createElement("video");
    video.muted = true; video.preload = "metadata"; video.src = URL.createObjectURL(file);
    await new Promise<void>((resolve, reject) => { video.onloadeddata = () => resolve(); video.onerror = () => reject(new Error("Video preview could not be read.")); });
    video.currentTime = Math.min(1, Math.max(0, video.duration / 10));
    await new Promise<void>((resolve) => { video.onseeked = () => resolve(); setTimeout(resolve, 900); });
    source = video;
    canvas.width = Math.min(advanced ? 1920 : 1280, video.videoWidth);
    canvas.height = Math.round(canvas.width * video.videoHeight / video.videoWidth);
    context.drawImage(source, 0, 0, canvas.width, canvas.height);
    URL.revokeObjectURL(video.src);
    paintWatermark(context, canvas.width, canvas.height, watermark);
    return new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", advanced ? 0.9 : 0.7));
  }
  const bitmap = source as ImageBitmap;
  const scale = Math.min(1, (advanced ? 1920 : 1280) / bitmap.width);
  canvas.width = Math.round(bitmap.width * scale); canvas.height = Math.round(bitmap.height * scale);
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height); bitmap.close();
  paintWatermark(context, canvas.width, canvas.height, watermark);
  return new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", advanced ? 0.9 : 0.78));
}

async function makeWatermarkedVideoClip(file: File, watermark: string): Promise<Blob | null> {
  if (typeof MediaRecorder === "undefined") return null;
  const mimeType = ["video/webm;codecs=vp9", "video/webm;codecs=vp8", "video/webm", "video/mp4"].find((type) => MediaRecorder.isTypeSupported(type));
  if (!mimeType) return null;
  const video = document.createElement("video");
  const objectUrl = URL.createObjectURL(file);
  video.muted = true; video.playsInline = true; video.preload = "auto"; video.src = objectUrl;
  await new Promise<void>((resolve, reject) => { video.onloadedmetadata = () => resolve(); video.onerror = () => reject(new Error("Video preview could not be read.")); });
  if (!Number.isFinite(video.duration) || video.duration <= 0) { URL.revokeObjectURL(objectUrl); return null; }
  const canvas = document.createElement("canvas");
  const context = canvas.getContext("2d");
  if (!context || typeof canvas.captureStream !== "function") { URL.revokeObjectURL(objectUrl); return null; }
  const scale = Math.min(1, 720 / video.videoWidth);
  canvas.width = Math.max(2, Math.round(video.videoWidth * scale)); canvas.height = Math.max(2, Math.round(video.videoHeight * scale));
  const stream = canvas.captureStream(15);
  const recorder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 1_200_000 });
  const chunks: BlobPart[] = [];
  const recordingDuration = Math.min(12_000, video.duration * 1000);
  await video.play();
  return new Promise((resolve) => {
    let frame = 0;
    const finish = () => { if (recorder.state !== "inactive") recorder.stop(); };
    const draw = () => {
      if (recorder.state === "inactive") return;
      context.drawImage(video, 0, 0, canvas.width, canvas.height);
      paintWatermark(context, canvas.width, canvas.height, watermark);
      frame = requestAnimationFrame(draw);
    };
    recorder.ondataavailable = (event) => { if (event.data.size) chunks.push(event.data); };
    recorder.onstop = () => {
      cancelAnimationFrame(frame); video.pause(); stream.getTracks().forEach((track) => track.stop()); URL.revokeObjectURL(objectUrl);
      const blob = new Blob(chunks, { type: mimeType.split(";")[0] });
      resolve(blob.size > 1024 ? blob : null);
    };
    video.onended = finish;
    recorder.start(250);
    frame = requestAnimationFrame(draw);
    setTimeout(finish, recordingDuration + 200);
  });
}

function paintWatermark(ctx: CanvasRenderingContext2D, width: number, height: number, text: string) {
  ctx.save(); ctx.translate(width / 2, height / 2); ctx.rotate(-Math.PI / 6);
  ctx.fillStyle = "rgba(255,255,255,.48)"; ctx.font = `700 ${Math.max(22, Math.round(width / 16))}px Arial`; ctx.textAlign = "center"; ctx.fillText(text, 0, 0); ctx.restore();
  ctx.fillStyle = "rgba(12,12,18,.62)"; ctx.fillRect(0, height - 34, width, 34);
  ctx.fillStyle = "white"; ctx.font = "600 14px Arial"; ctx.fillText(`${text} · PREVIEW ONLY`, 12, height - 12);
}
