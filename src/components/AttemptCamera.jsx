import { Camera, CameraView } from "expo-camera";
import { useVideoPlayer, VideoView } from "expo-video";
import { useEffect, useRef, useState } from "react";
import {
  Alert,
  Keyboard,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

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

// Mount only while open. Recording never starts an upload or creates a session.
export function AttemptCamera({ onCancel, onRecorded, review = false }) {
  const camera = useRef(null);
  const active = useRef(true);
  const busy = useRef(false);
  const [ready, setReady] = useState(false);
  const [recording, setRecording] = useState(false);
  const [video, setVideo] = useState(null);

  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);

  function cancel() {
    active.current = false;
    if (busy.current) camera.current?.stopRecording();
    onCancel();
  }

  function fail(message) {
    if (!active.current) return;
    cancel();
    Alert.alert("Camera unavailable", message || "Could not record video.");
  }

  async function start() {
    if (!ready || !camera.current || busy.current) return;
    busy.current = true;
    setRecording(true);
    try {
      const result = await camera.current.recordAsync({ maxDuration: 60 });
      if (!active.current) return;
      if (!result?.uri) throw new Error("No video was saved. Please try again.");
      const mov = /\.mov$/i.test(result.uri);
      const clip = {
        uri: result.uri,
        type: "video",
        fileName: mov ? "climbing-attempt.mov" : "climbing-attempt.mp4",
        mimeType: mov ? "video/quicktime" : "video/mp4",
      };
      if (review) {
        setReady(false);
        setVideo(clip);
      } else {
        onRecorded(clip);
      }
    } catch (error) {
      fail(error?.message);
    } finally {
      busy.current = false;
      if (active.current) setRecording(false);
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
            mute
            onCameraReady={() => setReady(true)}
            onMountError={(error) => fail(error.message)}
          />
        )}
        <View style={styles.controls}>
          {video ? (
            <>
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
                !ready && styles.disabled,
              ]}
              disabled={!ready}
              onPress={recording ? () => camera.current?.stopRecording() : start}
            >
              <Text style={styles.primaryText}>
                {recording ? "Stop recording" : ready ? "Start recording" : "Opening camera…"}
              </Text>
            </Pressable>
          )}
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
