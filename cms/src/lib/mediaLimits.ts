export const MAX_VIDEO_MB = 20;
export const MAX_VIDEO_BYTES = MAX_VIDEO_MB * 1024 * 1024;
export const MAX_VIDEO_DURATION_SEC = 7;

function readVideoDuration(file: File): Promise<number | null> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const video = document.createElement('video');
    video.preload = 'metadata';

    const finish = (duration: number | null) => {
      URL.revokeObjectURL(url);
      resolve(duration);
    };

    video.onloadedmetadata = () => {
      const d = Number.isFinite(video.duration) ? video.duration : null;
      finish(d);
    };
    video.onerror = () => finish(null);
    video.src = url;
  });
}

export async function validateVideoFile(
  file: File,
): Promise<{ ok: true; durationSec?: number } | { ok: false; error: string }> {
  if (!file.type.startsWith('video')) {
    return { ok: true };
  }

  if (file.size > MAX_VIDEO_BYTES) {
    return { ok: false, error: `Video must be ${MAX_VIDEO_MB} MB or smaller` };
  }

  const duration = await readVideoDuration(file);
  if (duration !== null && Math.round(duration) > MAX_VIDEO_DURATION_SEC) {
    return {
      ok: false,
      error: `Video must be ${MAX_VIDEO_DURATION_SEC} seconds or shorter`,
    };
  }

  return {
    ok: true,
    durationSec: duration !== null ? Math.round(duration) : undefined,
  };
}
