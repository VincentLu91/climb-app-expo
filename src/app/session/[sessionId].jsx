import { Ionicons } from "@expo/vector-icons";
import { File, Paths } from "expo-file-system";
import * as ImagePicker from "expo-image-picker";
import { router, useLocalSearchParams } from "expo-router";
import * as Sharing from "expo-sharing";
import { useVideoPlayer, VideoView } from "expo-video";
import { useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Image,
  Keyboard,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import {
  AttemptCamera,
  requestAttemptCamera,
} from "../../components/AttemptCamera";
import { useAuth } from "../../context/AuthContext";
import { apiFetch } from "../../lib/api";
import { sendSessionChatMessage } from "../../lib/chat";
import {
  analyzeClimbingAttempt,
  analyzeClimbingPhoto,
} from "../../lib/coaching";
import { uploadClimbingAttempt, uploadClimbingPhoto } from "../../lib/media";
import { capturePostHogEvent } from "../../lib/posthog";
import {
  closeProject,
  deleteSession,
  finishSession,
  updateProjectMetadata,
  getSessionDetail,
} from "../../lib/sessions";
import { projectStatusLabel } from "../../lib/projects";
import { takeWallPhoto } from "../../lib/wall-photo";
import { colors, fonts, radii, spacing } from "../../theme/tokens";

function formatSessionDate(startedAt) {
  if (!startedAt) {
    return "Unknown date";
  }

  return new Date(startedAt).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

function MessageVideo({ uri }) {
  const player = useVideoPlayer({ uri });

  return (
    <VideoView
      player={player}
      style={styles.messageMedia}
      nativeControls
      contentFit="contain"
    />
  );
}

export default function SessionScreen() {
  const { sessionId } = useLocalSearchParams();
  const { user } = useAuth();

  const [detail, setDetail] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [reload, setReload] = useState(0);
  const [chatText, setChatText] = useState("");
  const [selectedAttachment, setSelectedAttachment] = useState(null);
  const [cameraOpen, setCameraOpen] = useState(false);
  const [previewVideoId, setPreviewVideoId] = useState(null);
  const [takingPhoto, setTakingPhoto] = useState(false);
  const takingPhotoRef = useRef(false);
  const sendingRef = useRef(false);
  const [sendingChat, setSendingChat] = useState(false);
  const [finishingSession, setFinishingSession] = useState(false);
  const [editingProject, setEditingProject] = useState(false);
  const [projectName, setProjectName] = useState("");
  const [gymName, setGymName] = useState("");
  const projectUpdating = useRef(false);
  const [renderingShareClip, setRenderingShareClip] = useState(false);
  const [shareClipUrl, setShareClipUrl] = useState("");
  const [sharingClip, setSharingClip] = useState(false);
  const [isDeleteModalOpen, setIsDeleteModalOpen] = useState(false);
  const [isDeletingSession, setIsDeletingSession] = useState(false);
  const [deleteError, setDeleteError] = useState("");
  const isDeletingRef = useRef(false);
  const threadRef = useRef(null);
  const [keyboardOpen, setKeyboardOpen] = useState(false);

  useEffect(() => {
    const show = Keyboard.addListener("keyboardDidShow", () => {
      setKeyboardOpen(true);
    });
    const hide = Keyboard.addListener("keyboardDidHide", () => {
      setKeyboardOpen(false);
    });
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);

  useEffect(() => {
    let active = true;
    async function loadSession() {
      if (!user?.id || !sessionId) {
        return;
      }

      setLoading(true);
      setLoadError("");
      try {
        const data = await getSessionDetail(user.id, sessionId);
        if (active) setDetail(data);
      } catch (error) {
        if (active) setLoadError(error?.message || "Could not load project.");
      } finally {
        if (active) setLoading(false);
      }
    }

    loadSession();
    return () => {
      active = false;
    };
  }, [user?.id, sessionId, reload]);

  function revealLatestMessage() {
    if (keyboardOpen) {
      threadRef.current?.scrollToEnd({ animated: false });
    }
  }

  async function pickAttachment() {
    setPreviewVideoId(null);
    const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();

    if (!permission.granted) {
      return;
    }

    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ["images", "videos"],
      allowsEditing: false,
      quality: 1,
    });

    if (!result.canceled) {
      setSelectedAttachment(result.assets[0]);
    }
  }

  async function capturePhoto() {
    setPreviewVideoId(null);
    if (composerBusy || selectedAttachment || takingPhotoRef.current) return;
    takingPhotoRef.current = true;
    setTakingPhoto(true);
    Keyboard.dismiss();
    try {
      const photo = await takeWallPhoto();
      if (photo?.uri) setSelectedAttachment(photo);
    } finally {
      takingPhotoRef.current = false;
      setTakingPhoto(false);
    }
  }

  async function sendChat() {
    const text = chatText.trim();
    const activeSessionId = detail?.session?.id;

    if (
      sendingRef.current ||
      takingPhotoRef.current ||
      finishingSession ||
      detail?.session?.ended_at ||
      !activeSessionId ||
      !user?.id ||
      (!text && !selectedAttachment)
    ) {
      return;
    }

    setPreviewVideoId(null);
    sendingRef.current = true;
    setSendingChat(true);

    try {
      if (selectedAttachment) {
        const isVideo =
          selectedAttachment.type === "video" ||
          selectedAttachment.mimeType?.startsWith("video/");

        if (isVideo) {
          const uploadResult = await uploadClimbingAttempt({
            userId: user.id,
            video: selectedAttachment,
            sessionId: activeSessionId,
            messageText: text,
          });

          await analyzeClimbingAttempt({
            userId: user.id,
            sessionId: uploadResult.sessionId,
            analysisId: uploadResult.analysisId,
            signedUrl: uploadResult.signedUrl,
            attemptNumber: uploadResult.attemptNumber,
            previousAnalysisText: uploadResult.previousAnalysisText,
          });
        } else {
          const uploadResult = await uploadClimbingPhoto({
            userId: user.id,
            photo: selectedAttachment,
            sessionId: activeSessionId,
            messageText: text,
          });

          await analyzeClimbingPhoto({
            userId: user.id,
            sessionId: activeSessionId,
            analysisId: uploadResult.analysisId,
            imageUrl: uploadResult.signedUrl,
            prompt: text || null,
          });
        }

        const refreshedDetail = await getSessionDetail(
          user.id,
          activeSessionId,
        );

        setDetail(refreshedDetail);
        setSelectedAttachment(null);
        setChatText("");
        return;
      }

      const { userMessage, coachMessage } = await sendSessionChatMessage({
        userId: user.id,
        sessionId: activeSessionId,
        message: text,
      });

      setDetail((current) => ({
        ...current,
        messages: [...(current?.messages ?? []), userMessage, coachMessage],
      }));

      setChatText("");
    } catch (error) {
      Alert.alert(
        "Could not complete your message",
        error?.message ||
          "Check your connection and review the project before resending.",
      );
    } finally {
      sendingRef.current = false;
      setSendingChat(false);
    }
  }

  async function renderShareClip() {
    const activeSessionId = detail?.session?.id;
    const upload = detail?.latestUpload;
    const analysis = detail?.latestAnalysis;

    if (
      renderingShareClip ||
      !activeSessionId ||
      !upload?.media_path ||
      !analysis?.result
    ) {
      return;
    }

    setPreviewVideoId(null);
    setRenderingShareClip(true);

    try {
      const response = await apiFetch("/api/render-share-clip", {
        method: "POST",
        body: JSON.stringify({
          sessionId: activeSessionId,
          mediaPath: upload.media_path,
          coachingCaption: analysis.result,
        }),
      });

      const result = await response.json();

      if (!response.ok) {
        throw new Error(result.error || "Failed to render share clip.");
      }

      setShareClipUrl(result.signedUrl);

      capturePostHogEvent("share_clip_generated", {
        session_id: activeSessionId,
      });
    } catch (error) {
      Alert.alert("Clip not generated", error?.message || "Please try again.");
    } finally {
      setRenderingShareClip(false);
    }
  }

  async function shareRenderedClip() {
    if (!shareClipUrl || sharingClip) {
      return;
    }

    setSharingClip(true);

    try {
      const sharingAvailable = await Sharing.isAvailableAsync();

      if (!sharingAvailable) {
        throw new Error("Sharing is not available on this device.");
      }

      const destination = new File(
        Paths.cache,
        `climb-share-${Date.now()}.mp4`,
      );

      const downloadedFile = await File.downloadFileAsync(
        shareClipUrl,
        destination,
      );

      await Sharing.shareAsync(downloadedFile.uri, {
        mimeType: "video/mp4",
        dialogTitle: "Share climbing clip",
      });

      capturePostHogEvent("share_clip_native_share_invoked", {
        session_id: detail?.session?.id,
      });
    } catch (error) {
      Alert.alert("Could not share clip", error?.message || "Please try again.");
    } finally {
      setSharingClip(false);
    }
  }

  function beginProjectEdit() {
    setProjectName(session.project_name ?? "");
    setGymName(session.gym_name ?? "");
    setEditingProject(true);
  }

  async function saveProjectDetails() {
    if (projectUpdating.current || sendingRef.current || finishingSession || !session?.id) return;
    projectUpdating.current = true;
    setFinishingSession(true);
    try {
      const updated = await updateProjectMetadata(user.id, session.id, projectName, gymName);
      setDetail((current) => ({ ...current, session: updated }));
      setEditingProject(false);
    } catch (error) {
      Alert.alert("Could not update project", error?.message || "Please try again.");
    } finally {
      projectUpdating.current = false;
      setFinishingSession(false);
    }
  }

  function confirmCloseProject(outcome) {
    if (composerBusy || selectedAttachment || chatText.trim() || projectUpdating.current) {
      Alert.alert("Finish your current message first", "Send or remove the draft before closing this project.");
      return;
    }
    const sent = outcome === "sent";
    Alert.alert(
      sent ? "Mark project as sent?" : "Archive this project?",
      "Your attempts and coaching history will be kept. Closing does not use credits.",
      [
        { text: "Cancel", style: "cancel" },
        { text: sent ? "Mark sent" : "Archive", onPress: async () => {
          if (projectUpdating.current || sendingRef.current) return;
          projectUpdating.current = true;
          setFinishingSession(true);
          try {
            const updated = await closeProject(user.id, session.id, outcome);
            setDetail((current) => ({ ...current, session: updated }));
            setEditingProject(false);
          } catch (error) {
            Alert.alert("Could not close project", error?.message || "Please try again.");
          } finally {
            projectUpdating.current = false;
            setFinishingSession(false);
          }
        } },
      ],
    );
  }

  async function finishCurrentSession() {
    if (finishingSession || projectUpdating.current || sendingRef.current || !session?.id || !session.ended_at) {
      return;
    }

    projectUpdating.current = true;
    setFinishingSession(true);

    try {
      const result = await finishSession(session.id);

      setDetail((current) => ({
        ...current,
        session: {
          ...current.session,
          ended_at: current.session.ended_at,
          session_summary: result.sessionSummary,
          next_session_focus: result.nextSessionFocus,
        },
      }));
    } catch (error) {
      Alert.alert(
        "Could not generate project summary",
        error?.message || "Check your project before trying again.",
      );
    } finally {
      projectUpdating.current = false;
      setFinishingSession(false);
    }
  }

  function openDeleteModal() {
    if (isDeletingRef.current || composerBusy) {
      return;
    }
    setDeleteError("");
    setIsDeleteModalOpen(true);
  }

  function closeDeleteModal() {
    if (isDeletingRef.current) {
      return;
    }
    setIsDeleteModalOpen(false);
    setDeleteError("");
  }

  async function handleConfirmDelete() {
    if (isDeletingRef.current) {
      return;
    }

    isDeletingRef.current = true;
    setIsDeletingSession(true);
    setDeleteError("");

    try {
      await deleteSession(detail?.session?.id);
      setIsDeleteModalOpen(false);
      router.replace("/history");
    } catch (error) {
      console.error("Failed to delete coaching session:", error);
      setDeleteError(
        error?.message || "Failed to delete this project. Please try again.",
      );
      isDeletingRef.current = false;
      setIsDeletingSession(false);
    }
  }

  if (loading) {
    return (
      <SafeAreaView style={styles.safeArea}>
        <View style={styles.center}>
          <ActivityIndicator color={colors.accent} />
        </View>
      </SafeAreaView>
    );
  }

  if (loadError || !detail) {
    return (
      <SafeAreaView style={styles.safeArea}>
        <View style={styles.errorContainer}>
          <Text style={styles.errorText}>
            {loadError || "Could not load project."}
          </Text>
          <Pressable
            style={styles.primaryButton}
            onPress={() => setReload((value) => value + 1)}
          >
            <Text style={styles.primaryButtonText}>Retry loading</Text>
          </Pressable>
          <Pressable
            style={styles.secondaryActionButton}
            onPress={() => router.replace("/history")}
          >
            <Text style={styles.secondaryActionText}>Back to projects</Text>
          </Pressable>
        </View>
      </SafeAreaView>
    );
  }

  const { session, latestUpload, latestAnalysis, progressState, messages } =
    detail;

  const composerBusy = sendingChat || finishingSession || isDeletingSession || takingPhoto;
  const hasFocusData =
    progressState &&
    (progressState.active_limiter ||
      progressState.current_experiment ||
      progressState.next_attempt_test ||
      progressState.progress_note);

  const selectedAttachmentIsVideo =
    selectedAttachment?.type === "video" ||
    selectedAttachment?.mimeType?.startsWith("video/");

  return (
    <SafeAreaView style={styles.safeArea} edges={["top", "bottom"]}>
      <View style={styles.topBar}>
        <Pressable
          style={styles.backButton}
          onPress={() => router.replace("/history")}
        >
          <Text style={styles.backButtonText}>‹ Projects</Text>
        </Pressable>

        <Text style={styles.wordmark}>
          CLIMB<Text style={styles.wordmarkAccent}>/</Text>COACH
        </Text>

        <View style={styles.topBarSpacer} />
      </View>

      <KeyboardAvoidingView style={styles.flex} behavior="padding">
        <ScrollView
          ref={threadRef}
          style={styles.flex}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="none"
          onLayout={revealLatestMessage}
          onContentSizeChange={revealLatestMessage}
          contentContainerStyle={styles.scrollContent}
          showsVerticalScrollIndicator={false}
        >
          <View style={styles.introRow}>
            <View style={styles.introTextBlock}>
              <Text style={styles.eyebrow}>CLIMBING PROJECT</Text>
              <Text style={styles.sessionTitle}>{session.project_name || "Untitled project"}</Text>

              <View style={styles.statusRow}>
                <View
                  style={[
                    styles.statusPill,
                    session.ended_at
                      ? styles.statusPillFinished
                      : styles.statusPillProgress,
                  ]}
                >
                  <Text
                    style={[
                      styles.statusPillText,
                      session.ended_at
                        ? styles.statusPillTextFinished
                        : styles.statusPillTextProgress,
                    ]}
                  >
                    {projectStatusLabel(session)}
                  </Text>
                </View>

                <Text style={styles.sessionDate}>
                  Started {formatSessionDate(session.started_at)}
                </Text>
              </View>
              {session.gym_name ? <Text style={styles.sessionDate}>{session.gym_name}</Text> : null}
              <Pressable disabled={composerBusy} onPress={beginProjectEdit}>
                <Text style={styles.projectEditText}>Edit project details</Text>
              </Pressable>
            </View>

            <Pressable
              style={({ pressed }) => [
                styles.deleteButton,
                pressed && styles.deleteButtonPressed,
                isDeletingSession && styles.deleteButtonDisabled,
              ]}
              onPress={openDeleteModal}
              disabled={composerBusy}
            >
              <Text style={styles.deleteButtonText}>Delete project</Text>
            </Pressable>
          </View>

          {editingProject ? (
            <View style={styles.summaryCard}>
              <Text style={styles.summaryText}>Project name (optional)</Text>
              <TextInput style={styles.projectInput} value={projectName} onChangeText={setProjectName}
                maxLength={80} editable={!composerBusy} placeholder="e.g. Red V3 – overhang"
                placeholderTextColor={colors.muted} accessibilityLabel="Project name" />
              <Text style={styles.summaryText}>Gym (optional)</Text>
              <TextInput style={styles.projectInput} value={gymName} onChangeText={setGymName}
                maxLength={80} editable={!composerBusy} placeholder="Gym name"
                placeholderTextColor={colors.muted} accessibilityLabel="Gym name" />
              <Pressable style={styles.secondaryActionButton} disabled={composerBusy} onPress={saveProjectDetails}>
                <Text style={styles.secondaryActionText}>{finishingSession ? "Saving..." : "Save details"}</Text>
              </Pressable>
              <Pressable style={styles.secondaryActionButton} disabled={composerBusy} onPress={() => setEditingProject(false)}>
                <Text style={styles.secondaryActionText}>Cancel</Text>
              </Pressable>
            </View>
          ) : null}
          {!session.ended_at && !editingProject ? (
            <View style={styles.projectActions}>
              <Pressable style={[styles.secondaryActionButton, styles.projectAction]} disabled={composerBusy} onPress={() => confirmCloseProject("sent")}>
                <Text style={styles.secondaryActionText}>Mark sent</Text>
              </Pressable>
              <Pressable style={[styles.secondaryActionButton, styles.projectAction]} disabled={composerBusy} onPress={() => confirmCloseProject("archived")}>
                <Text style={styles.secondaryActionText}>Archive</Text>
              </Pressable>
            </View>
          ) : null}

          <View style={styles.focusCard}>
            <View style={styles.focusHeaderRow}>
              <Text style={styles.eyebrow}>CLIMBER COACHING FOCUS</Text>
              <View style={styles.liveDot} />
            </View>

            {hasFocusData ? (
              <View style={styles.focusList}>
                {progressState.active_limiter ? (
                  <View style={styles.focusRow}>
                    <Text style={styles.focusRowLabel}>Limiter</Text>
                    <Text style={styles.focusRowValue}>
                      {progressState.active_limiter}
                    </Text>
                  </View>
                ) : null}

                {progressState.current_experiment ? (
                  <View style={styles.focusRow}>
                    <Text style={styles.focusRowLabel}>Current test</Text>
                    <Text style={styles.focusRowValue}>
                      {progressState.current_experiment}
                    </Text>
                  </View>
                ) : null}

                {progressState.next_attempt_test ? (
                  <View style={styles.focusRow}>
                    <Text style={styles.focusRowLabel}>Next attempt</Text>
                    <Text style={styles.focusRowValue}>
                      {progressState.next_attempt_test}
                    </Text>
                  </View>
                ) : null}

                {progressState.progress_note ? (
                  <Text style={styles.focusNote}>
                    {progressState.progress_note}
                  </Text>
                ) : null}
              </View>
            ) : (
              <Text style={styles.focusEmpty}>No coaching state yet.</Text>
            )}
          </View>

          <View style={styles.attemptCard}>
            <Text style={styles.eyebrow}>LATEST ATTEMPT</Text>

            {latestUpload ? (
              <>
                <Text style={styles.attemptNumber}>
                  Attempt {latestUpload.attempt_number}
                </Text>
                <Text style={styles.attemptResult}>
                  {latestAnalysis?.result ?? "No completed analysis yet."}
                </Text>
              </>
            ) : (
              <Text style={styles.attemptEmpty}>No video attempts yet.</Text>
            )}
          </View>

          {session.session_summary ? (
            <View style={styles.summaryCard}>
              <Text style={styles.eyebrow}>PROJECT SUMMARY</Text>
              <Text style={styles.summaryText}>{session.session_summary}</Text>
            </View>
          ) : null}

          {session.next_session_focus ? (
            <View style={styles.summaryCard}>
              <Text style={styles.eyebrow}>NEXT CLIMBING FOCUS</Text>
              <Text style={styles.summaryText}>
                {session.next_session_focus}
              </Text>
            </View>
          ) : null}

          {session.ended_at && (!session.session_summary || !session.next_session_focus) && messages.length > 0 ? (
            <Pressable style={styles.secondaryActionButton} disabled={composerBusy} onPress={finishCurrentSession}>
              <Text style={styles.secondaryActionText}>
                {finishingSession ? "Generating..." : "Generate AI project summary · 1 credit"}
              </Text>
            </Pressable>
          ) : null}

          <View style={styles.conversationSection}>
            <Text style={styles.eyebrow}>CONVERSATION</Text>

            {messages.length === 0 ? (
              <Text style={styles.emptyMessages}>No messages yet.</Text>
            ) : (
              messages.map((message) => {
                const isUser = message.sender?.toLowerCase() === "user";

                const senderDisplayLabel = isUser
                  ? "You"
                  : message.sender === "ChatGPT"
                  ? "Coach"
                  : message.sender;

                return (
                  <View
                    key={message.id}
                    style={[
                      styles.messageBubble,
                      isUser ? styles.userBubble : styles.coachBubble,
                    ]}
                  >
                    <Text
                      style={[
                        styles.senderLabel,
                        isUser
                          ? styles.userSenderLabel
                          : styles.coachSenderLabel,
                      ]}
                    >
                      {senderDisplayLabel}
                    </Text>

                    {message.attachment?.media_type === "video" &&
                    message.attachment?.attempt_number ? (
                      <Text style={styles.attemptLabel}>
                        Attempt {message.attachment.attempt_number}
                      </Text>
                    ) : null}

                    {message.attachment?.signedUrl ? (
                      message.attachment.media_type === "video" ? (
                        previewVideoId === message.id ? (
                          <View>
                            <MessageVideo uri={message.attachment.signedUrl} />
                            <Pressable onPress={() => setPreviewVideoId(null)}>
                              <Text style={styles.projectEditText}>Close video</Text>
                            </Pressable>
                          </View>
                        ) : (
                          <Pressable onPress={() => setPreviewVideoId(message.id)} style={styles.secondaryActionButton}>
                            <Text style={styles.secondaryActionText}>Play attempt video</Text>
                          </Pressable>
                        )
                      ) : (
                        <Image
                          source={{ uri: message.attachment.signedUrl }}
                          style={styles.messageMedia}
                          resizeMode="contain"
                        />
                      )
                    ) : null}

                    {message.message &&
                    message.message !==
                      `Attempt ${message.attachment?.attempt_number}` ? (
                      <Text
                        style={[
                          styles.messageText,
                          isUser && styles.userMessageText,
                        ]}
                      >
                        {message.message}
                      </Text>
                    ) : null}
                  </View>
                );
              })
            )}
          </View>
        </ScrollView>

        {!session.ended_at ? (
          <View style={styles.composerContainer}>
            {cameraOpen ? (
              <AttemptCamera
                review
                onCancel={() => setCameraOpen(false)}
                onRecorded={(clip) => {
                  setCameraOpen(false);
                  setSelectedAttachment(clip);
                }}
              />
            ) : null}
            {selectedAttachment ? (
              <View style={styles.attachmentPreview}>
                <View style={styles.attachmentPreviewInfo}>
                  <Text style={styles.attachmentPreviewText} numberOfLines={1}>
                    {selectedAttachment.fileName ??
                      (selectedAttachmentIsVideo
                        ? "Video selected"
                        : "Photo selected")}
                  </Text>
                  <Text style={styles.attachmentCostLabel}>
                    {selectedAttachmentIsVideo
                      ? "Video attempt · 2 credits"
                      : "Photo analysis · 1 credit"}
                  </Text>
                </View>

                <Pressable
                  disabled={composerBusy}
                  onPress={() => setSelectedAttachment(null)}
                >
                  <Text style={styles.removeAttachment}>Remove</Text>
                </Pressable>
              </View>
            ) : null}

            <View style={styles.composerHeader}>
              <Text style={styles.composerLabel}>
                {selectedAttachment ? "ADD A NOTE" : "TEXT CHAT · FREE"}
              </Text>
              {!selectedAttachment ? (
                <Pressable
                  accessibilityRole="button"
                  style={({ pressed }) => [
                    styles.recordAttempt,
                    (pressed || composerBusy) && styles.sendButtonDisabled,
                  ]}
                  disabled={composerBusy}
                  onPress={async () => {
                    setPreviewVideoId(null);
                    if (await requestAttemptCamera()) setCameraOpen(true);
                  }}
                >
                  <Ionicons name="videocam" size={17} color={colors.accent} />
                  <Text style={styles.recordAttemptText}>
                    {latestUpload ? "Record next attempt" : "Record first attempt"}
                  </Text>
                </Pressable>
              ) : null}
            </View>

            {!selectedAttachment ? (
              <Pressable
                accessibilityRole="button"
                style={({ pressed }) => [
                  styles.recordAttempt,
                  (pressed || composerBusy) && styles.sendButtonDisabled,
                ]}
                onPress={capturePhoto}
                disabled={composerBusy}
              >
                <Ionicons name="camera" size={17} color={colors.accent} />
                <Text style={styles.recordAttemptText}>Take wall photo</Text>
              </Pressable>
            ) : null}

            <View style={styles.composerRow}>
              <Pressable
                style={styles.attachButton}
                onPress={pickAttachment}
                accessibilityLabel="Choose a photo or video from your gallery"
                disabled={composerBusy}
              >
                <Text style={styles.attachButtonText}>+</Text>
              </Pressable>

              <TextInput
                editable={!composerBusy}
                value={chatText}
                onChangeText={setChatText}
                placeholder={selectedAttachment && !selectedAttachmentIsVideo ? "Route colour and description..." : "Ask your coach..."}
                placeholderTextColor={colors.muted}
                multiline
                style={styles.chatInput}
              />

              <Pressable
                style={({ pressed }) => [
                  styles.sendButton,
                  pressed && styles.sendButtonPressed,
                  (composerBusy || (!chatText.trim() && !selectedAttachment)) &&
                    styles.sendButtonDisabled,
                ]}
                onPress={sendChat}
                disabled={
                  composerBusy || (!chatText.trim() && !selectedAttachment)
                }
              >
                <Text style={styles.sendButtonText}>
                  {sendingChat ? "..." : "Send"}
                </Text>
              </Pressable>
            </View>

            {!keyboardOpen ? (
              <>
                <Text style={styles.mediaCostHint}>
                  Photo analysis · 1 credit&nbsp;&nbsp;·&nbsp;&nbsp;Video
                  attempt · 2 credits
                </Text>

                <Pressable
                  style={({ pressed }) => [
                    styles.secondaryActionButton,
                    pressed && styles.secondaryActionButtonPressed,
                  ]}
                  onPress={() => router.push("/capture")}
                >
                  <Text style={styles.secondaryActionText}>
                    Start a different project
                  </Text>
                </Pressable>


              </>
            ) : null}
          </View>
        ) : null}

        {session.ended_at &&
        latestUpload?.media_path &&
        latestAnalysis?.result ? (
          <View style={styles.shareSection}>
            <Pressable
              style={({ pressed }) => [
                styles.primaryButton,
                pressed && styles.primaryButtonPressed,
                renderingShareClip && styles.primaryButtonDisabled,
              ]}
              onPress={renderShareClip}
              disabled={renderingShareClip}
            >
              <Text style={styles.primaryButtonText}>
                {renderingShareClip
                  ? "Generating share clip..."
                  : "Generate share clip"}
              </Text>
            </Pressable>

            {shareClipUrl ? (
              <>
                <Text style={styles.shareEyebrow}>SHARE CLIP PREVIEW</Text>

                <MessageVideo uri={shareClipUrl} />

                <Pressable
                  style={({ pressed }) => [
                    styles.secondaryActionButton,
                    pressed && styles.secondaryActionButtonPressed,
                  ]}
                  onPress={shareRenderedClip}
                  disabled={sharingClip}
                >
                  <Text style={styles.secondaryActionText}>
                    {sharingClip ? "Preparing share..." : "Share clip"}
                  </Text>
                </Pressable>
              </>
            ) : null}
          </View>
        ) : null}
      </KeyboardAvoidingView>

      <Modal
        visible={isDeleteModalOpen}
        transparent
        animationType="fade"
        statusBarTranslucent
        onRequestClose={() => {
          if (!isDeletingSession) {
            closeDeleteModal();
          }
        }}
      >
        <View style={styles.modalBackdrop}>
          <Pressable
            style={StyleSheet.absoluteFillObject}
            onPress={closeDeleteModal}
            disabled={isDeletingSession}
          />

          <View
            style={styles.modalPanel}
            accessible
            accessibilityRole="alert"
            accessibilityViewIsModal
            accessibilityLabel="Delete this project?"
          >
            <Text style={styles.modalHeading}>Delete this project?</Text>
            <Text style={styles.modalBody}>
              This permanently deletes this project, its coaching conversation,
              analyses, and photos/videos. Your ongoing coaching progress will
              be kept.
            </Text>

            {deleteError ? (
              <Text style={styles.modalError}>{deleteError}</Text>
            ) : null}

            <View style={styles.modalActions}>
              <Pressable
                style={({ pressed }) => [
                  styles.modalCancelButton,
                  pressed && styles.modalCancelButtonPressed,
                ]}
                onPress={closeDeleteModal}
                disabled={isDeletingSession}
              >
                <Text style={styles.modalCancelText}>Cancel</Text>
              </Pressable>

              <Pressable
                style={({ pressed }) => [
                  styles.modalConfirmButton,
                  pressed && styles.modalConfirmButtonPressed,
                  isDeletingSession && styles.modalConfirmButtonDisabled,
                ]}
                onPress={handleConfirmDelete}
                disabled={isDeletingSession}
              >
                <Text style={styles.modalConfirmText}>
                  {isDeletingSession ? "Deleting..." : "Delete permanently"}
                </Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  projectActions: { flexDirection: "row", gap: spacing.sm },
  projectAction: { flex: 1 },
  projectEditText: { color: colors.accent, fontFamily: fonts.sansMedium, fontSize: 13, paddingVertical: spacing.sm },
  projectInput: { borderWidth: 1, borderColor: colors.line, color: colors.foreground, borderRadius: radii.md, padding: spacing.md, fontFamily: fonts.sans, fontSize: 14 },
  safeArea: {
    flex: 1,
    backgroundColor: colors.background,
  },
  flex: {
    flex: 1,
  },
  center: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  errorContainer: {
    flex: 1,
    gap: spacing.md,
    alignItems: "stretch",
    justifyContent: "center",
    paddingHorizontal: spacing.xl,
  },
  errorText: {
    fontFamily: fonts.sansMedium,
    fontSize: 14,
    color: colors.warm,
    textAlign: "center",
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
    paddingBottom: spacing.xl,
    gap: spacing.lg,
  },
  introRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    justifyContent: "space-between",
    gap: spacing.md,
  },
  introTextBlock: {
    flex: 1,
    gap: spacing.sm,
  },
  eyebrow: {
    fontFamily: fonts.monoBold,
    fontSize: 10,
    letterSpacing: 1.4,
    color: colors.muted,
    textTransform: "uppercase",
  },
  sessionTitle: {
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
  statusRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    gap: spacing.sm,
  },
  statusPill: {
    borderRadius: radii.pill,
    paddingVertical: 3,
    paddingHorizontal: spacing.sm,
    borderWidth: 1,
  },
  statusPillFinished: {
    backgroundColor: colors.accent,
    borderColor: colors.accent,
  },
  statusPillProgress: {
    backgroundColor: "transparent",
    borderColor: colors.line,
  },
  statusPillText: {
    fontFamily: fonts.monoMedium,
    fontSize: 10,
    letterSpacing: 0.6,
    textTransform: "uppercase",
  },
  statusPillTextFinished: {
    color: colors.accentInk,
  },
  statusPillTextProgress: {
    color: colors.muted,
  },
  sessionDate: {
    fontFamily: fonts.mono,
    fontSize: 11,
    letterSpacing: 0.4,
    color: colors.muted,
  },
  deleteButton: {
    borderWidth: 1,
    borderColor: colors.warm,
    backgroundColor: "transparent",
    borderRadius: radii.sm,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.md,
    alignSelf: "flex-start",
  },
  deleteButtonPressed: {
    opacity: 0.8,
  },
  deleteButtonDisabled: {
    opacity: 0.6,
  },
  deleteButtonText: {
    fontFamily: fonts.monoMedium,
    fontSize: 11,
    letterSpacing: 0.4,
    color: colors.warm,
  },
  focusCard: {
    backgroundColor: colors.panel,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: radii.md,
    paddingVertical: spacing.lg,
    paddingHorizontal: spacing.xl,
    gap: spacing.sm,
  },
  focusHeaderRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  liveDot: {
    width: 6,
    height: 6,
    borderRadius: radii.pill,
    backgroundColor: colors.accent,
  },
  focusList: {
    gap: spacing.sm,
  },
  focusRow: {
    gap: 2,
  },
  focusRowLabel: {
    fontFamily: fonts.monoBold,
    fontSize: 9,
    letterSpacing: 1,
    color: colors.muted,
    textTransform: "uppercase",
  },
  focusRowValue: {
    fontFamily: fonts.sans,
    fontSize: 14,
    lineHeight: 19,
    color: colors.foreground,
  },
  focusNote: {
    fontFamily: fonts.sans,
    fontSize: 13,
    lineHeight: 18,
    color: colors.muted,
  },
  focusEmpty: {
    fontFamily: fonts.sans,
    fontSize: 13,
    color: colors.muted,
  },
  attemptCard: {
    backgroundColor: colors.panel,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: radii.md,
    paddingVertical: spacing.lg,
    paddingHorizontal: spacing.xl,
    gap: spacing.xs,
  },
  attemptNumber: {
    fontFamily: fonts.monoMedium,
    fontSize: 12,
    letterSpacing: 0.4,
    color: colors.accent,
    marginTop: spacing.xs,
  },
  attemptResult: {
    fontFamily: fonts.sans,
    fontSize: 14,
    lineHeight: 20,
    color: colors.foreground,
  },
  attemptEmpty: {
    fontFamily: fonts.sans,
    fontSize: 13,
    color: colors.muted,
  },
  summaryCard: {
    backgroundColor: colors.panel,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: radii.md,
    paddingVertical: spacing.lg,
    paddingHorizontal: spacing.xl,
    gap: spacing.xs,
  },
  summaryText: {
    fontFamily: fonts.sans,
    fontSize: 14,
    lineHeight: 20,
    color: colors.foreground,
  },
  conversationSection: {
    gap: spacing.md,
  },
  emptyMessages: {
    fontFamily: fonts.sans,
    fontSize: 13,
    color: colors.muted,
  },
  messageBubble: {
    borderRadius: radii.md,
    borderWidth: 1,
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.lg,
    gap: spacing.xs,
  },
  coachBubble: {
    backgroundColor: colors.panel,
    borderColor: colors.line,
  },
  userBubble: {
    backgroundColor: colors.panelSoft,
    borderColor: colors.accent,
  },
  senderLabel: {
    fontFamily: fonts.monoBold,
    fontSize: 9,
    letterSpacing: 1,
    textTransform: "uppercase",
  },
  coachSenderLabel: {
    color: colors.muted,
    textAlign: "left",
  },
  userSenderLabel: {
    color: colors.muted,
    textAlign: "right",
  },
  attemptLabel: {
    fontFamily: fonts.monoMedium,
    fontSize: 11,
    letterSpacing: 0.4,
    color: colors.accent,
  },
  messageMedia: {
    width: "100%",
    height: 220,
    borderRadius: radii.sm,
    backgroundColor: colors.background,
  },
  messageText: {
    fontFamily: fonts.sans,
    fontSize: 14,
    lineHeight: 20,
    color: colors.foreground,
  },
  userMessageText: {
    color: colors.accent,
    textAlign: "right",
  },
  composerContainer: {
    borderTopWidth: 1,
    borderTopColor: colors.line,
    backgroundColor: colors.background,
    paddingHorizontal: spacing.xl,
    paddingTop: spacing.md,
    paddingBottom: spacing.lg,
    gap: spacing.sm,
  },
  attachmentPreview: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: radii.md,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.md,
  },
  attachmentPreviewInfo: {
    flex: 1,
    gap: 2,
  },
  attachmentPreviewText: {
    fontFamily: fonts.sansMedium,
    fontSize: 13,
    color: colors.foreground,
  },
  attachmentCostLabel: {
    fontFamily: fonts.monoMedium,
    fontSize: 10,
    letterSpacing: 0.4,
    color: colors.accent,
  },
  removeAttachment: {
    fontFamily: fonts.sansMedium,
    fontSize: 13,
    color: colors.muted,
  },
  composerHeader: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    justifyContent: "space-between",
    gap: spacing.xs,
  },
  recordAttempt: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    minHeight: 44,
    paddingHorizontal: spacing.md,
    borderRadius: radii.md,
    backgroundColor: colors.accentInk,
    gap: spacing.sm,
  },
  recordAttemptText: {
    fontFamily: fonts.sansSemiBold,
    fontSize: 14,
    color: colors.accent,
  },
  composerLabel: {
    fontFamily: fonts.monoMedium,
    fontSize: 9,
    letterSpacing: 1,
    color: colors.muted,
    textTransform: "uppercase",
  },
  composerRow: {
    flexDirection: "row",
    alignItems: "flex-end",
    gap: spacing.sm,
  },
  attachButton: {
    width: 44,
    height: 44,
    borderRadius: radii.pill,
    borderWidth: 1,
    borderColor: colors.line,
    alignItems: "center",
    justifyContent: "center",
  },
  attachButtonText: {
    fontFamily: fonts.sansBold,
    fontSize: 22,
    lineHeight: 24,
    color: colors.foreground,
  },
  chatInput: {
    flex: 1,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: radii.md,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.md,
    minHeight: 44,
    maxHeight: 120,
    textAlignVertical: "top",
    fontFamily: fonts.sans,
    fontSize: 14,
    color: colors.foreground,
    backgroundColor: colors.panelSoft,
  },
  sendButton: {
    minHeight: 44,
    paddingHorizontal: spacing.lg,
    backgroundColor: colors.accent,
    borderRadius: radii.md,
    alignItems: "center",
    justifyContent: "center",
  },
  sendButtonPressed: {
    opacity: 0.85,
  },
  sendButtonDisabled: {
    opacity: 0.4,
  },
  sendButtonText: {
    fontFamily: fonts.sansBold,
    fontSize: 14,
    color: colors.accentInk,
  },
  mediaCostHint: {
    fontFamily: fonts.mono,
    fontSize: 10,
    letterSpacing: 0.3,
    color: colors.muted,
  },
  secondaryActionButton: {
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: radii.md,
    paddingVertical: spacing.md,
    minHeight: 48,
  },
  secondaryActionButtonPressed: {
    borderColor: colors.accent,
  },
  secondaryActionText: {
    fontFamily: fonts.sansMedium,
    fontSize: 14,
    color: colors.foreground,
  },
  finishButton: {
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
    borderColor: colors.accent,
    borderRadius: radii.md,
    paddingVertical: spacing.md,
    minHeight: 48,
  },
  finishButtonPressed: {
    backgroundColor: colors.panelSoft,
  },
  finishButtonDisabled: {
    opacity: 0.5,
  },
  finishButtonText: {
    fontFamily: fonts.sansBold,
    fontSize: 14,
    color: colors.accent,
  },
  shareSection: {
    borderTopWidth: 1,
    borderTopColor: colors.line,
    paddingHorizontal: spacing.xl,
    paddingTop: spacing.md,
    paddingBottom: spacing.lg,
    gap: spacing.md,
  },
  primaryButton: {
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.accent,
    borderRadius: radii.md,
    paddingVertical: spacing.lg,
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
    fontSize: 15,
    color: colors.accentInk,
  },
  shareEyebrow: {
    fontFamily: fonts.monoBold,
    fontSize: 10,
    letterSpacing: 1.4,
    color: colors.muted,
    textTransform: "uppercase",
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: "rgba(8, 10, 9, 0.72)",
    alignItems: "center",
    justifyContent: "center",
    padding: spacing.xl,
  },
  modalPanel: {
    width: "100%",
    maxWidth: 420,
    backgroundColor: colors.panel,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: radii.sm,
    padding: spacing.xl,
  },
  modalHeading: {
    fontFamily: fonts.sansSemiBold,
    fontSize: 20,
    letterSpacing: -0.4,
    color: colors.foreground,
    marginBottom: spacing.md,
  },
  modalBody: {
    fontFamily: fonts.sans,
    fontSize: 13,
    lineHeight: 19,
    color: colors.muted,
  },
  modalError: {
    fontFamily: fonts.sansMedium,
    fontSize: 13,
    lineHeight: 19,
    color: colors.warm,
    marginTop: spacing.md,
  },
  modalActions: {
    flexDirection: "row",
    justifyContent: "flex-end",
    gap: spacing.sm,
    marginTop: spacing.xl,
  },
  modalCancelButton: {
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: radii.sm,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.md,
  },
  modalCancelButtonPressed: {
    opacity: 0.8,
  },
  modalCancelText: {
    fontFamily: fonts.sansMedium,
    fontSize: 12,
    color: colors.muted,
  },
  modalConfirmButton: {
    borderWidth: 1,
    borderColor: colors.warm,
    borderRadius: radii.sm,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.md,
  },
  modalConfirmButtonPressed: {
    opacity: 0.8,
  },
  modalConfirmButtonDisabled: {
    opacity: 0.6,
  },
  modalConfirmText: {
    fontFamily: fonts.sansMedium,
    fontSize: 12,
    color: colors.warm,
  },
});
