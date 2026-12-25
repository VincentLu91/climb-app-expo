import { Ionicons } from "@expo/vector-icons";
import * as ImagePicker from "expo-image-picker";
import { useVideoPlayer, VideoView } from "expo-video";
import { useRef, useState } from "react";
import {
  Alert,
  Image,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";

import { router, useLocalSearchParams } from "expo-router";
import { SafeAreaView } from "react-native-safe-area-context";

import { AttemptCamera, requestAttemptCamera } from "../components/AttemptCamera";
import { useAuth } from "../context/AuthContext";
import { analyzeClimbingAttempt, analyzeClimbingPhoto } from "../lib/coaching";

import { uploadClimbingAttempt, uploadClimbingPhoto } from "../lib/media";
import { capturePostHogEvent } from "../lib/posthog";
import { createProject } from "../lib/sessions";
import { takeWallPhoto } from "../lib/wall-photo";
import { colors, fonts, radii, spacing } from "../theme/tokens";

function VideoPreview({ uri }) {
  const player = useVideoPlayer({ uri });

  return (
    <View style={styles.previewBlock}>
      <VideoView
        player={player}
        style={styles.previewMedia}
        nativeControls
        contentFit="contain"
      />

      <Pressable
        style={({ pressed }) => [
          styles.secondaryButton,
          pressed && styles.secondaryButtonPressed,
        ]}
        onPress={() => player.play()}
      >
        <Text style={styles.secondaryButtonText}>Play preview</Text>
      </Pressable>
    </View>
  );
}

export default function CaptureScreen() {
  const { user } = useAuth();

  const [cameraOpen, setCameraOpen] = useState(false);
  const [selectedVideo, setSelectedVideo] = useState(null);
  const [selectedPhoto, setSelectedPhoto] = useState(null);
  const [routeDescription, setRouteDescription] = useState("");
  const [projectName, setProjectName] = useState("");
  const [gymName, setGymName] = useState("");
  const [creatingProject, setCreatingProject] = useState(false);
  const [takingPhoto, setTakingPhoto] = useState(false);
  const takingPhotoRef = useRef(false);
  const [uploading, setUploading] = useState(false);
  const [analyzingPhoto, setAnalyzingPhoto] = useState(false);

  const params = useLocalSearchParams();

  const initialSessionId = (
    Array.isArray(params.sessionId) ? params.sessionId[0] : params.sessionId
  ) ?? null;
  const [savedProjectId, setSavedProjectId] = useState(null);
  const [hasSavedWallPhoto, setHasSavedWallPhoto] = useState(false);
  const sessionId = savedProjectId ?? initialSessionId;
  const busy = uploading || analyzingPhoto || takingPhoto || creatingProject;
  // Keep a new-project capture screen's layout stable after the first upload.
  // The persisted project ID is still available for retries and navigation.
  const submitting = useRef(false);

  async function pickVideo() {
    const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();

    if (!permission.granted) {
      Alert.alert(
        "Permission required",
        "Media library access is required to choose a climbing video.",
      );
      return;
    }

    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ["videos"],
      allowsEditing: false,
      quality: 1,
    });

    if (!result.canceled) {
      setSelectedVideo(result.assets[0]);
    }
  }

  async function pickPhoto() {
    const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();

    if (!permission.granted) {
      Alert.alert(
        "Permission required",
        "Media library access is required to choose a wall photo.",
      );
      return;
    }

    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ["images"],
      allowsEditing: false,
      quality: 1,
    });

    if (!result.canceled) {
      setSelectedPhoto(result.assets[0]);
    }
  }

  async function capturePhoto() {
    if (busy || takingPhotoRef.current) return;
    takingPhotoRef.current = true;
    setTakingPhoto(true);
    try {
      const photo = await takeWallPhoto();
      if (photo?.uri) setSelectedPhoto(photo);
    } finally {
      takingPhotoRef.current = false;
      setTakingPhoto(false);
    }
  }

  async function analyzePhoto() {
    if (!selectedPhoto?.uri || submitting.current || takingPhotoRef.current) {
      return;
    }

    submitting.current = true;
    setAnalyzingPhoto(true);

    try {
      const uploadResult = await uploadClimbingPhoto({
        userId: user.id,
        photo: selectedPhoto,
        sessionId,
        messageText: routeDescription.trim(),
        projectName,
        gymName,
      });

      setSavedProjectId(uploadResult.sessionId);
      setHasSavedWallPhoto(true);
      const analysisResult = await analyzeClimbingPhoto({
        userId: user.id,
        sessionId: uploadResult.sessionId,
        analysisId: uploadResult.analysisId,
        imageUrl: uploadResult.signedUrl,
        prompt: routeDescription.trim() || null,
      });

      setSelectedPhoto(null);
      setRouteDescription("");
      Alert.alert(
        "Photo analysis complete",
        analysisResult.analysisText ?? "Your wall photo was analyzed.",
        [
          {
            text: "OK",
            onPress: () => router.replace(`/session/${uploadResult.sessionId}`),
          },
        ],
      );
    } catch (error) {
      if (error.code === "INSUFFICIENT_CREDITS") {
        Alert.alert(
          "More credits needed",
          "You do not have enough credits to analyze this photo.",
        );
        return;
      }

      Alert.alert(
        "Photo analysis failed",
        error?.message ?? "Could not analyze wall photo.",
      );
    } finally {
      submitting.current = false;
      setAnalyzingPhoto(false);
    }
  }

  async function openCamera() {
    if (await requestAttemptCamera()) setCameraOpen(true);
  }

  async function startWithoutMedia() {
    if (busy || submitting.current || sessionId) return;
    submitting.current = true;
    setCreatingProject(true);
    try {
      const id = await createProject(user.id, projectName, gymName);
      capturePostHogEvent("climbing_session_started", { session_id: id });
      router.replace(`/session/${id}`);
    } catch (error) {
      Alert.alert("Could not start project", error?.message || "Please try again.");
    } finally {
      submitting.current = false;
      setCreatingProject(false);
    }
  }

  async function uploadAttempt() {
    if (!selectedVideo?.uri || submitting.current) {
      return;
    }

    submitting.current = true;
    setUploading(true);

    let uploadResult = null;

    try {
      uploadResult = await uploadClimbingAttempt({
        userId: user.id,
        video: selectedVideo,
        sessionId,
        projectName,
        gymName,
      });

      setSavedProjectId(uploadResult.sessionId);
      const analysisResult = await analyzeClimbingAttempt({
        userId: user.id,
        sessionId: uploadResult.sessionId,
        analysisId: uploadResult.analysisId,
        signedUrl: uploadResult.signedUrl,
        attemptNumber: uploadResult.attemptNumber,
        previousAnalysisText: uploadResult.previousAnalysisText,
      });

      Alert.alert(
        "Analysis complete",
        analysisResult.progressUpdated
          ? "Your coaching feedback is ready."
          : "Your coaching feedback is ready, but progression state could not be updated.",
        [
          {
            text: "OK",
            onPress: () => router.replace(`/session/${uploadResult.sessionId}`),
          },
        ],
      );
    } catch (error) {
      if (error.code === "INSUFFICIENT_CREDITS") {
        Alert.alert(
          "More credits needed",
          "You do not have enough credits to complete this analysis.",
          [
            {
              text: "View options",
              onPress: () => router.replace("/paywall"),
            },
          ],
        );

        return;
      }

      Alert.alert(
        uploadResult ? "Analysis failed" : "Upload failed",
        uploadResult
          ? `${
              error?.message ?? "AI analysis failed."
            } Your attempt was still uploaded and saved.`
          : error?.message ?? "Could not upload climbing attempt.",
        uploadResult
          ? [
              {
                text: "View project",
                onPress: () =>
                  router.replace(`/session/${uploadResult.sessionId}`),
              },
            ]
          : undefined,
      );
    } finally {
      submitting.current = false;
      setUploading(false);
    }
  }

  return (
    <SafeAreaView style={styles.safeArea} edges={["top", "bottom"]}>
      {cameraOpen ? (
        <AttemptCamera
          onCancel={() => setCameraOpen(false)}
          onRecorded={(clip) => {
            setCameraOpen(false);
            setSelectedVideo(clip);
          }}
        />
      ) : null}
      <View style={styles.topBar}>
        <Pressable
          style={styles.backButton}
          disabled={busy}
          onPress={() =>
            sessionId ? router.replace(`/session/${sessionId}`) : router.back()
          }
        >
          <Text style={styles.backButtonText}>
            {sessionId ? "‹ Project" : "‹ Back"}
          </Text>
        </Pressable>

        <Text style={styles.wordmark}>
          CLIMB<Text style={styles.wordmarkAccent}>/</Text>COACH
        </Text>

        <View style={styles.topBarSpacer} />
      </View>

      <KeyboardAvoidingView style={styles.flex} behavior="padding">
      <ScrollView
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.introSection}>
          <Text style={styles.eyebrow}>{initialSessionId ? "PROJECT MEDIA" : "NEW PROJECT"}</Text>
          <Text style={styles.headline}>Show your coach the problem.</Text>
          <Text style={styles.supportingCopy}>
            Record or choose an attempt. You can also analyze a wall photo
            first to save it with this problem.
          </Text>
        </View>

        {!initialSessionId ? (
          <View style={styles.card}>
            <Text style={styles.cardTitle}>Project details</Text>
            <Text style={styles.cardDescription}>Project name (optional)</Text>
            <TextInput
              accessibilityLabel="Project name"
              style={[styles.routeInput, styles.projectDetailsInput]}
              placeholder="e.g. Red V3 – left overhang"
              placeholderTextColor={colors.muted}
              value={projectName}
              onChangeText={setProjectName}
              maxLength={80}
              editable={!busy && !sessionId}
            />
            <Text style={styles.cardDescription}>Gym (optional)</Text>
            <TextInput
              accessibilityLabel="Gym name"
              style={[styles.routeInput, styles.projectDetailsInput]}
              placeholder="e.g. My climbing gym"
              placeholderTextColor={colors.muted}
              value={gymName}
              onChangeText={setGymName}
              maxLength={80}
              editable={!busy && !sessionId}
            />
            {!sessionId && !selectedPhoto && !selectedVideo ? (
              <Pressable style={styles.secondaryButton} onPress={startWithoutMedia} disabled={busy}>
                <Text style={styles.secondaryButtonText}>
                  {creatingProject ? "Starting..." : "Start with text instead"}
                </Text>
              </Pressable>
            ) : null}
          </View>
        ) : null}

        <View style={styles.card}>
          <View style={styles.cardHeaderRow}>
            <View style={styles.cardIconWrap}>
              <Ionicons
                name="image-outline"
                size={18}
                color={colors.foreground}
              />
            </View>

            <View style={styles.cardHeaderText}>
              <Text style={styles.cardTitle}>Problem photo</Text>
              <Text style={styles.cardCostLabel}>
                Photo analysis · 1 credit
              </Text>
            </View>
          </View>

          <Text style={styles.cardDescription}>
            {hasSavedWallPhoto
              ? "Photo saved. Your next video will join this project."
              : "Optional. Analyze a wall photo to add context to this project."}
          </Text>

          <Pressable
            style={({ pressed }) => [
              styles.secondaryButton,
              pressed && styles.secondaryButtonPressed,
            ]}
            onPress={capturePhoto}
            disabled={busy}
          >
            <Text style={styles.secondaryButtonText}>
              {selectedPhoto?.uri ? "Retake with camera" : "Take wall photo"}
            </Text>
          </Pressable>

          {selectedPhoto?.uri ? (
            <View style={styles.previewBlock}>
              <Image
                source={{ uri: selectedPhoto.uri }}
                style={styles.previewMedia}
                resizeMode="contain"
              />

              <View style={styles.previewActionsRow}>
                <Pressable
                  style={({ pressed }) => [
                    styles.secondaryButton,
                    styles.previewActionButton,
                    pressed && styles.secondaryButtonPressed,
                  ]}
                  onPress={pickPhoto}
                  disabled={busy}
                >
                  <Text style={styles.secondaryButtonText}>Replace</Text>
                </Pressable>

                <Pressable
                  style={({ pressed }) => [
                    styles.secondaryButton,
                    styles.previewActionButton,
                    pressed && styles.secondaryButtonPressed,
                  ]}
                  onPress={() => setSelectedPhoto(null)}
                  disabled={busy}
                >
                  <Text style={styles.secondaryButtonText}>Remove</Text>
                </Pressable>
              </View>

              <Text style={styles.cardDescription}>Route colour and description (optional)</Text>
              <TextInput
                accessibilityLabel="Route colour and description"
                style={styles.routeInput}
                value={routeDescription}
                onChangeText={setRouteDescription}
                placeholder="e.g. Green holds on the left, starts low"
                placeholderTextColor={colors.muted}
                maxLength={300}
                multiline
                editable={!busy}
              />

              <Pressable
                style={({ pressed }) => [
                  styles.primaryButton,
                  pressed && styles.primaryButtonPressed,
                  busy && styles.primaryButtonDisabled,
                ]}
                onPress={analyzePhoto}
                disabled={busy}
              >
                <Text style={styles.primaryButtonText}>
                  {analyzingPhoto ? "Analyzing photo..." : "Analyze wall photo"}
                </Text>
              </Pressable>
            </View>
          ) : (
            <Pressable
              style={({ pressed }) => [
                styles.secondaryButton,
                styles.fullWidthButton,
                pressed && styles.secondaryButtonPressed,
              ]}
              onPress={pickPhoto}
              disabled={busy}
            >
              <Text style={styles.secondaryButtonText}>Choose wall photo</Text>
            </Pressable>
          )}
        </View>

        <View style={styles.card}>
          <View style={styles.cardHeaderRow}>
            <View style={styles.cardIconWrap}>
              <Ionicons
                name="videocam-outline"
                size={18}
                color={colors.foreground}
              />
            </View>

            <View style={styles.cardHeaderText}>
              <Text style={styles.cardTitle}>Video attempt</Text>
              <Text style={styles.cardCostLabel}>
                Video attempt · 2 credits
              </Text>
            </View>
          </View>

          <Text style={styles.cardDescription}>
            Lets your coach analyze your movement and update the coaching loop.
          </Text>

          {selectedVideo?.uri ? (
            <View style={styles.previewBlock}>
              <VideoPreview uri={selectedVideo.uri} />

              <View style={styles.previewActionsRow}>
                <Pressable
                  style={({ pressed }) => [
                    styles.secondaryButton,
                    styles.previewActionButton,
                    pressed && styles.secondaryButtonPressed,
                  ]}
                  onPress={pickVideo}
                  disabled={busy}
                >
                  <Text style={styles.secondaryButtonText}>Replace</Text>
                </Pressable>

                <Pressable
                  style={({ pressed }) => [
                    styles.secondaryButton,
                    styles.previewActionButton,
                    pressed && styles.secondaryButtonPressed,
                  ]}
                  onPress={() => setSelectedVideo(null)}
                  disabled={busy}
                >
                  <Text style={styles.secondaryButtonText}>Remove</Text>
                </Pressable>
              </View>

              <Pressable
                style={({ pressed }) => [
                  styles.primaryButton,
                  pressed && styles.primaryButtonPressed,
                  busy && styles.primaryButtonDisabled,
                ]}
                onPress={uploadAttempt}
                disabled={busy}
              >
                <Text style={styles.primaryButtonText}>
                  {uploading ? "Analyzing..." : "Analyze attempt"}
                </Text>
              </Pressable>
            </View>
          ) : (
            <View style={styles.videoChoiceRow}>
              <Pressable
                style={({ pressed }) => [
                  styles.secondaryButton,
                  styles.videoChoiceButton,
                  pressed && styles.secondaryButtonPressed,
                ]}
                onPress={openCamera}
                disabled={busy}
              >
                <Ionicons
                  name="videocam"
                  size={16}
                  color={colors.foreground}
                  style={styles.videoChoiceIcon}
                />
                <Text style={styles.secondaryButtonText}>Record video</Text>
              </Pressable>

              <Pressable
                style={({ pressed }) => [
                  styles.secondaryButton,
                  styles.videoChoiceButton,
                  pressed && styles.secondaryButtonPressed,
                ]}
                onPress={pickVideo}
                disabled={busy}
              >
                <Ionicons
                  name="albums-outline"
                  size={16}
                  color={colors.foreground}
                  style={styles.videoChoiceIcon}
                />
                <Text style={styles.secondaryButtonText}>
                  Choose from gallery
                </Text>
              </Pressable>
            </View>
          )}
        </View>
      </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  projectDetailsInput: { minHeight: 44, textAlignVertical: "center" },
  routeInput: {
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: radii.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    minHeight: 56,
    textAlignVertical: "top",
    fontFamily: fonts.sans,
    fontSize: 14,
    color: colors.foreground,
  },
  safeArea: {
    flex: 1,
    backgroundColor: colors.background,
  },
  topBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    borderBottomWidth: 1,
    borderBottomColor: colors.line,
  },
  backButton: {
    minWidth: 72,
  },
  backButtonText: {
    fontFamily: fonts.sansMedium,
    fontSize: 14,
    color: colors.muted,
  },
  wordmark: {
    fontFamily: fonts.monoBold,
    fontSize: 13,
    letterSpacing: 1.2,
    color: colors.foreground,
  },
  wordmarkAccent: {
    color: colors.accent,
  },
  topBarSpacer: {
    minWidth: 72,
  },
  scrollContent: {
    paddingHorizontal: spacing.xl,
    paddingTop: spacing.lg,
    paddingBottom: spacing.xxxl,
    gap: spacing.lg,
  },
  introSection: {
    gap: spacing.sm,
  },
  eyebrow: {
    fontFamily: fonts.monoBold,
    fontSize: 10,
    letterSpacing: 1.4,
    color: colors.muted,
    textTransform: "uppercase",
  },
  headline: {
    fontFamily: Platform.select({
      ios: "Arial",
      android: "sans-serif",
      default: "Arial",
    }),
    fontWeight: "600",
    fontSize: 26,
    lineHeight: 30,
    letterSpacing: -0.8,
    color: colors.foreground,
  },
  supportingCopy: {
    fontFamily: fonts.sans,
    fontSize: 14,
    lineHeight: 20,
    color: colors.muted,
  },
  card: {
    backgroundColor: colors.panel,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: radii.md,
    paddingVertical: spacing.lg,
    paddingHorizontal: spacing.lg,
    gap: spacing.md,
  },
  cardHeaderRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.md,
  },
  cardIconWrap: {
    width: 36,
    height: 36,
    borderRadius: radii.pill,
    borderWidth: 1,
    borderColor: colors.line,
    alignItems: "center",
    justifyContent: "center",
  },
  cardHeaderText: {
    flex: 1,
    gap: 2,
  },
  cardTitle: {
    fontFamily: fonts.sansSemiBold,
    fontSize: 16,
    color: colors.foreground,
  },
  cardCostLabel: {
    fontFamily: fonts.monoMedium,
    fontSize: 10,
    letterSpacing: 0.4,
    color: colors.accent,
    textTransform: "uppercase",
  },
  cardDescription: {
    fontFamily: fonts.sans,
    fontSize: 13,
    lineHeight: 18,
    color: colors.muted,
  },
  fullWidthButton: {
    width: "100%",
  },
  videoChoiceRow: {
    flexDirection: "row",
    gap: spacing.sm,
  },
  videoChoiceButton: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
  },
  videoChoiceIcon: {
    marginRight: spacing.xs,
  },
  secondaryButton: {
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: radii.md,
    paddingVertical: spacing.md,
    minHeight: 52,
  },
  secondaryButtonPressed: {
    borderColor: colors.accent,
  },
  secondaryButtonText: {
    fontFamily: fonts.sansMedium,
    fontSize: 14,
    color: colors.foreground,
  },
  previewBlock: {
    gap: spacing.sm,
  },
  previewMedia: {
    width: "100%",
    height: 220,
    borderRadius: radii.sm,
    backgroundColor: colors.background,
  },
  previewActionsRow: {
    flexDirection: "row",
    gap: spacing.sm,
  },
  previewActionButton: {
    flex: 1,
    minHeight: 48,
  },
  primaryButton: {
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.accent,
    borderRadius: radii.md,
    paddingVertical: spacing.md,
    minHeight: 52,
  },
  primaryButtonPressed: {
    opacity: 0.85,
  },
  primaryButtonDisabled: {
    opacity: 0.5,
  },
  primaryButtonText: {
    fontFamily: fonts.sansBold,
    fontSize: 14,
    color: colors.accentInk,
  },
});
