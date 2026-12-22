import { Camera, CameraView } from "expo-camera";
import { useKeepAwake } from "expo-keep-awake";
import { useVideoPlayer, VideoView } from "expo-video";
import { useEffect, useRef, useState } from "react";
import {
  Alert,
  AppState,
  Keyboard,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import {
  CAMERA_VIDEO_MAX_BYTES,
  getLocalVideoFile,
} from "../lib/video-file";
import { colors, fonts, radii, spacing } from "../theme/tokens";

export async function requestAttemptCamera() {
  Keyboard.dismiss();
  try {
    const permission = await Camera.requestCameraPermissionsAsync();
    if (permission.granted) return true;
    Alert.alert(
      "Camera access required",
      "Allow camera access in Settings to record a climbing attempt.",
    );
  } catch (error) {
    Alert.alert("Camera unavailable", error?.message || "Please try again.");
  }
  return false;
}

function Review({ video }) {
  const player = useVideoPlayer({ uri: video.uri });
  return (
    <VideoView
      style={styles.preview}
      player={player}
      nativeControls
      contentFit="contain"
    />
  );
}

const MAX_DURATION_SECONDS = 60;

// Mount only while open. Recording never starts an upload or creates a session.
export function AttemptCamera({ onCancel, onRecorded, review = false }) {
  // Keep the phone awake only while the capture/review modal is mounted.
  useKeepAwake();
  const camera = useRef(null);
  const active = useRef(true);
  const busy = useRef(false);
  const stopRequested = useRef(false);
  const interrupted = useRef(false);
  const [ready, setReady] = useState(false);
  const [recording, setRecording] = useState(false);
  const [saving, setSaving] = useState(false);
  const [video, setVideo] = useState(null);

  useEffect(() => {
    active.current = true;
    const subscription = AppState.addEventListener("change", (state) => {
      if (state !== "active" && busy.current && !stopRequested.current) {
        interrupted.current = true;
        // Preserve any footage the native recorder can finalize. The review
        // will clearly indicate that the recording was interrupted.
        try {
          camera.current?.stopRecording();
        } catch {
          // The native camera may already have stopped on backgrounding.
        }
      }
    });
    return () => {
      active.current = false;
      subscription.remove();
    };
  }, []);

  function cancel() {
    active.current = false;
    if (busy.current) {
      try {
        camera.current?.stopRecording();
      } catch {
        // The camera may already be closing.
      }
    }
    onCancel();
  }

  function fail(message) {
    if (!active.current) return;
    cancel();
    Alert.alert("Camera unavailable", message || "Could not record video.");
  }

  function stop() {
    if (!busy.current || stopRequested.current) return;
    stopRequested.current = true;
    setSaving(true);
    try {
      camera.current?.stopRecording();
    } catch (error) {
      fail(error?.message);
    }
  }

  async function start() {
    if (!ready || !camera.current || busy.current) return;
    busy.current = true;
    stopRequested.current = false;
    interrupted.current = false;
    setSaving(false);
    setRecording(true);
    const startedAt = Date.now();
    try {
      const result = await camera.current.recordAsync({
        maxDuration: MAX_DURATION_SECONDS,
        maxFileSize: CAMERA_VIDEO_MAX_BYTES,
      });
      if (!active.current) return;
      if (!result?.uri) throw new Error("No video was saved. Please try again.");
      const file = getLocalVideoFile(result.uri);
      // A native camera can finalize when its preview is interrupted.
      // Never silently pass a prematurely stopped recording to the uploader.
      const stoppedEarly =
        interrupted.current ||
        (!stopRequested.current &&
          Date.now() - startedAt < (MAX_DURATION_SECONDS - 2) * 1000 &&
          file.size < CAMERA_VIDEO_MAX_BYTES - 2_000_000);
      const mov = /\.mov$/i.test(result.uri);
      const clip = {
        uri: result.uri,
        type: "video",
        fileName: mov ? "climbing-attempt.mov" : "climbing-attempt.mp4",
        mimeType: mov ? "video/quicktime" : "video/mp4",
        fileSize: file.size,
        stoppedEarly,
      };
      if (review || stoppedEarly) {
        setReady(false);
        setVideo(clip);
      } else {
        onRecorded(clip);
      }
    } catch (error) {
      fail(error?.message);
    } finally {
      busy.current = false;
      if (active.current) {
        setRecording(false);
        setSaving(false);
      }
    }
  }

  return (
    <Modal visible animationType="slide" onRequestClose={cancel}>
      <SafeAreaView style={styles.screen}>
        {video ? (
          <Review video={video} />
        ) : (
          <CameraView
            ref={camera}
            style={styles.preview}
            facing="back"
            mode="video"
            videoQuality="720p"
            videoBitrate={3_000_000}
            mute
            onCameraReady={() => setReady(true)}
            onMountError={(error) => fail(error.message)}
          />
        )}
        <View style={styles.controls}>
          {video ? (
            <>
              {video.stoppedEarly ? (
                <Text style={styles.hint}>
                  Recording stopped early. Review the clip before using it or retake it.
                </Text>
              ) : null}
              <Text style={styles.hint}>
                {(video.fileSize / 1_000_000).toFixed(1)} MB
              </Text>
              <Pressable style={styles.primary} onPress={() => onRecorded(video)}>
                <Text style={styles.primaryText}>Use video</Text>
              </Pressable>
              <Pressable style={styles.secondary} onPress={() => setVideo(null)}>
                <Text style={styles.secondaryText}>Retake</Text>
              </Pressable>
            </>
          ) : (
            <Pressable
              style={[
                styles.primary,
                recording && styles.stop,
                (!ready || saving) && styles.disabled,
              ]}
              disabled={!ready || saving}
              onPress={recording ? stop : start}
            >
              <Text style={styles.primaryText}>
                {saving
                  ? "Saving video…"
                  : recording
                    ? "Stop recording"
                    : ready
                      ? "Start recording"
                      : "Opening camera…"}
              </Text>
            </Pressable>
          )}
          {!video && ready ? (
            <Text style={styles.hint}>
              Up to {MAX_DURATION_SECONDS} seconds. Screen stays awake.
            </Text>
          ) : null}
          {!recording ? (
            <Pressable style={styles.secondary} onPress={cancel}>
              <Text style={styles.secondaryText}>Cancel</Text>
            </Pressable>
          ) : null}
        </View>
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  preview: { flex: 1, width: "100%" },
  controls: { padding: spacing.lg, gap: spacing.sm },
  hint: {
    fontFamily: fonts.sansMedium,
    fontSize: 13,
    color: colors.foreground,
    textAlign: "center",
  },
  primary: {
    minHeight: 52,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: radii.md,
    backgroundColor: colors.accent,
  },
  stop: { backgroundColor: colors.warm },
  disabled: { opacity: 0.5 },
  primaryText: { fontFamily: fonts.sansBold, fontSize: 15, color: colors.accentInk },
  secondary: {
    minHeight: 44,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: radii.md,
    borderColor: colors.line,
    borderWidth: 1,
  },
  secondaryText: { fontFamily: fonts.sansMedium, fontSize: 14, color: colors.foreground },
});
