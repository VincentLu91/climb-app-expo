import { File } from "expo-file-system";

// Keep camera recordings comfortably below Supabase's Free-plan limit.
// Gallery uploads can still use the full 50 MB app limit.
export const CAMERA_VIDEO_MAX_BYTES = 40_000_000;
export const MAX_VIDEO_UPLOAD_BYTES = 50_000_000;

export function validateVideoSize(size) {
  if (!Number.isFinite(size) || size <= 0) {
    throw new Error("The video could not be read. Record it again or select another video.");
  }
  if (size > MAX_VIDEO_UPLOAD_BYTES) {
    throw new Error(
      `This video is ${(size / 1_000_000).toFixed(1)} MB. Choose a video under 50 MB or record a new attempt in the app.`,
    );
  }
}

export function getLocalVideoFile(uri) {
  const file = new File(uri);
  if (!file.exists) {
    throw new Error("The video file is no longer available. Record it again or select another video.");
  }
  validateVideoSize(file.size);
  return file;
}
