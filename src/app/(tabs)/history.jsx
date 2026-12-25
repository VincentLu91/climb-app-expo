import { Ionicons } from "@expo/vector-icons";
import { Image } from "expo-image";
import { useVideoPlayer, VideoView } from "expo-video";
import { router, useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";
import {
  ActivityIndicator,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { useAuth } from "../../context/AuthContext";
import { getSessions } from "../../lib/sessions";
import { projectStatus, projectStatusLabel } from "../../lib/projects";

const filters = [
  ["all", "All"],
  ["active", "In progress"],
  ["sent", "Sent"],
  ["archived", "Archived"],
];

function FirstVideo({ uri }) {
  const player = useVideoPlayer({ uri });
  return <VideoView player={player} nativeControls contentFit="contain" style={styles.videoPreview} />;
}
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

export default function HistoryTab() {
  const { user } = useAuth();

  const [sessions, setSessions] = useState([]);
  const [loading, setLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState("");
  const [filter, setFilter] = useState("all");
  const [previewUrl, setPreviewUrl] = useState(null);

  const loadSessions = useCallback(async () => {
    if (!user?.id) {
      return;
    }

    try {
      const data = await getSessions(user.id);
      setSessions(data);
      setErrorMessage("");
    } catch (error) {
      setErrorMessage(error?.message ?? "Could not load projects.");
    } finally {
      setLoading(false);
    }
  }, [user?.id]);

  useFocusEffect(
    useCallback(() => {
      loadSessions();
      return () => setPreviewUrl(null);
    }, [loadSessions]),
  );

  const visibleProjects = sessions
    .filter((project) => filter === "all" || projectStatus(project) === filter)
    .sort((a, b) => Number(Boolean(a.ended_at)) - Number(Boolean(b.ended_at)));

  return (
    <SafeAreaView style={styles.safeArea} edges={["top"]}>
      <ScrollView
        contentContainerStyle={styles.container}
        showsVerticalScrollIndicator={false}
      >
        <Text style={styles.wordmark}>
          CLIMB<Text style={styles.wordmarkAccent}>/</Text>COACH
        </Text>

        <View style={styles.hero}>
          <Text style={styles.eyebrow}>YOUR COACHING LOG</Text>

          <Text style={styles.headline}>My projects</Text>

          {!loading && !errorMessage ? (
            <Text style={styles.count}>
              {sessions.length} {sessions.length === 1 ? "project" : "projects"}
            </Text>
          ) : null}
        </View>

        <Pressable style={styles.newProject} onPress={() => router.push("/capture")}>
          <Text style={styles.newProjectText}>+ New project</Text>
        </Pressable>

        <View style={styles.filterRow}>
          {filters.map(([value, label]) => (
            <Pressable
              key={value}
              accessibilityRole="button"
              accessibilityState={{ selected: filter === value }}
              style={[styles.filter, filter === value && styles.filterSelected]}
              onPress={() => setFilter(value)}
            >
              <Text style={[styles.filterText, filter === value && styles.filterTextSelected]}>{label}</Text>
            </Pressable>
          ))}
        </View>

        {loading ? (
          <View style={styles.stateBox}>
            <ActivityIndicator color={colors.accent} />
          </View>
        ) : null}

        {!loading && errorMessage ? (
          <View style={styles.errorPanel}>
            <Text style={styles.errorText}>{errorMessage}</Text>
          </View>
        ) : null}

        {!loading && !errorMessage && visibleProjects.length === 0 ? (
          <View style={styles.emptyPanel}>
            <Text style={styles.emptyTitle}>No projects here yet.</Text>
            <Text style={styles.emptySubtitle}>
              Start a project, or choose another filter.
            </Text>
          </View>
        ) : null}

        {!loading && !errorMessage
          ? visibleProjects.map((session) => (
              <View key={session.id} style={styles.card}>
                <Pressable
                  onPress={() => router.push(`/session/${session.id}`)}
                  accessibilityRole="button"
                >
                  <View style={styles.cardTopRow}>
                    <Text style={styles.cardDate}>Started {formatSessionDate(session.started_at)}</Text>
                    <View style={[styles.statusPill, session.project_outcome === "sent"
                      ? styles.statusPillFinished : styles.statusPillProgress]}>
                      <Text style={[styles.statusPillText, session.project_outcome === "sent"
                        ? styles.statusPillTextFinished : styles.statusPillTextProgress]}>
                        {projectStatusLabel(session)}
                      </Text>
                    </View>
                  </View>
                  <View style={[styles.cardBodyRow, styles.cardMediaRow]}>
                    {session.cover?.media_type === "image" && session.cover.signedUrl ? (
                      <Image source={session.cover.signedUrl} style={styles.cover} contentFit="cover" />
                    ) : (
                      <View style={[styles.cover, styles.coverPlaceholder]}>
                        <Ionicons
                          name={session.cover?.media_type === "video" ? "videocam-outline" : "image-outline"}
                          size={24}
                          color={colors.muted}
                        />
                      </View>
                    )}
                    <View style={styles.cardBody}>
                      <Text style={styles.cardSummary} numberOfLines={2}>
                        {session.project_name || "Untitled project"}
                      </Text>
                      {session.gym_name ? <Text style={styles.focusText} numberOfLines={1}>{session.gym_name}</Text> : null}
                      <Text style={styles.cardDate}>{session.attemptCount} {session.attemptCount === 1 ? "attempt" : "attempts"}</Text>
                      {session.session_summary ? <Text style={styles.focusText} numberOfLines={2}>{session.session_summary}</Text> : null}
                    </View>
                    <Text style={styles.cardArrow}>›</Text>
                  </View>
                </Pressable>
                {session.cover?.media_type === "video" && session.cover.signedUrl ? (
                  <Pressable accessibilityRole="button" style={styles.previewLink} onPress={() => setPreviewUrl(session.cover.signedUrl)}>
                    <Text style={styles.previewText}>Preview first video</Text>
                  </Pressable>
                ) : null}
              </View>
            ))
          : null}
      </ScrollView>
      {previewUrl ? (
        <Modal visible onRequestClose={() => setPreviewUrl(null)} animationType="fade">
          <SafeAreaView style={[styles.safeArea, styles.previewModal]}>
            <Pressable style={styles.newProject} onPress={() => setPreviewUrl(null)}>
              <Text style={styles.newProjectText}>Close preview</Text>
            </Pressable>
            <FirstVideo uri={previewUrl} />
          </SafeAreaView>
        </Modal>
      ) : null}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  newProject: { borderWidth: 1, borderColor: colors.accent, padding: spacing.md, borderRadius: radii.md, alignItems: "center" },
  newProjectText: { color: colors.accent, fontFamily: fonts.sansSemiBold, fontSize: 15 },
  filterRow: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm },
  filter: { paddingVertical: spacing.sm, paddingHorizontal: spacing.md, borderWidth: 1, borderColor: colors.line, borderRadius: radii.pill },
  filterSelected: { borderColor: colors.accent, backgroundColor: colors.accent },
  filterText: { color: colors.muted, fontFamily: fonts.sansMedium, fontSize: 12 },
  filterTextSelected: { color: colors.accentInk },
  cover: { width: 76, height: 76, borderRadius: radii.md, backgroundColor: colors.panelSoft },
  coverPlaceholder: { alignItems: "center", justifyContent: "center" },
  cardMediaRow: { marginTop: spacing.md },
  previewLink: { alignSelf: "flex-start", paddingVertical: spacing.sm },
  previewText: { fontFamily: fonts.sansMedium, color: colors.accent, fontSize: 13 },
  previewModal: { padding: spacing.lg, justifyContent: "center", gap: spacing.lg },
  videoPreview: { width: "100%", height: 360, backgroundColor: colors.panel },
  safeArea: {
    flex: 1,
    backgroundColor: colors.background,
  },
  container: {
    flexGrow: 1,
    paddingHorizontal: spacing.xl,
    paddingTop: spacing.lg,
    paddingBottom: spacing.xxxl,
    gap: spacing.lg,
  },
  wordmark: {
    fontFamily: fonts.monoBold,
    fontSize: 14,
    letterSpacing: 1.5,
    color: colors.foreground,
  },
  wordmarkAccent: {
    color: colors.accent,
  },
  hero: {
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
    fontSize: 32,
    lineHeight: 34,
    letterSpacing: -1.2,
    color: colors.foreground,
  },
  count: {
    fontFamily: fonts.mono,
    fontSize: 12,
    color: colors.muted,
  },
  stateBox: {
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: spacing.xxxl,
  },
  errorPanel: {
    backgroundColor: colors.panel,
    borderWidth: 1,
    borderColor: colors.warm,
    borderRadius: radii.md,
    paddingVertical: spacing.lg,
    paddingHorizontal: spacing.xl,
  },
  errorText: {
    fontFamily: fonts.sansMedium,
    fontSize: 14,
    color: colors.warm,
  },
  emptyPanel: {
    alignItems: "center",
    backgroundColor: colors.panel,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: radii.md,
    paddingVertical: spacing.xxxl,
    paddingHorizontal: spacing.xl,
    gap: spacing.xs,
  },
  emptyTitle: {
    fontFamily: fonts.sansSemiBold,
    fontSize: 16,
    color: colors.foreground,
    textAlign: "center",
  },
  emptySubtitle: {
    fontFamily: fonts.sans,
    fontSize: 13,
    color: colors.muted,
    textAlign: "center",
  },
  card: {
    backgroundColor: colors.panel,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: radii.md,
    paddingVertical: spacing.lg,
    paddingHorizontal: spacing.lg,
    gap: spacing.sm,
  },
  cardPressed: {
    borderColor: colors.accent,
  },
  cardTopRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  cardDate: {
    fontFamily: fonts.mono,
    fontSize: 11,
    letterSpacing: 0.4,
    color: colors.muted,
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
  cardBodyRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    justifyContent: "space-between",
    gap: spacing.md,
  },
  cardBody: {
    flex: 1,
    gap: spacing.sm,
  },
  cardSummary: {
    fontFamily: fonts.sansMedium,
    fontSize: 15,
    lineHeight: 20,
    color: colors.foreground,
  },
  focusBlock: {
    gap: 2,
  },
  focusLabel: {
    fontFamily: fonts.monoBold,
    fontSize: 9,
    letterSpacing: 1,
    color: colors.accent,
    textTransform: "uppercase",
  },
  focusText: {
    fontFamily: fonts.sans,
    fontSize: 13,
    lineHeight: 18,
    color: colors.muted,
  },
  cardArrow: {
    fontFamily: fonts.sansBold,
    fontSize: 22,
    color: colors.muted,
  },
});
