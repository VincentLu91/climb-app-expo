import { apiFetch } from "./api";
import { capturePostHogEvent } from "./posthog";
import { supabase } from "./supabase";
import { firstProjectMedia, PROJECT_FIELDS, projectMetadata } from "./projects";

export async function getSessions(userId) {
  const { data, error } = await supabase
    .from("coaching_sessions")
    .select(`${PROJECT_FIELDS}, uploads(id, media_path, media_type, created_at)`)
    .eq("user_id", userId)
    .order("started_at", { ascending: false });

  if (error) {
    throw error;
  }

  const projects = (data ?? []).map(({ uploads, ...session }) => ({
    ...session,
    attemptCount: (uploads ?? []).filter((upload) => upload.media_type === "video").length,
    cover: firstProjectMedia(uploads ?? []),
  }));

  const paths = projects.map((project) => project.cover?.media_path).filter(Boolean);
  const signedUrls = new Map();
  if (paths.length > 0) {
    const { data: signed, error: signingError } = await supabase.storage
      .from("climbing-media")
      .createSignedUrls(paths, 3600);
    if (!signingError) {
      for (const item of signed ?? []) {
        if (item.signedUrl) signedUrls.set(item.path, item.signedUrl);
      }
    }
  }

  return projects.map((project) => ({
    ...project,
    cover: project.cover
      ? { ...project.cover, signedUrl: signedUrls.get(project.cover.media_path) ?? null }
      : null,
  }));
}

export async function getSessionDetail(userId, sessionId) {
  const { data: session, error: sessionError } = await supabase
    .from("coaching_sessions")
    .select(PROJECT_FIELDS)
    .eq("id", sessionId)
    .eq("user_id", userId)
    .maybeSingle();

  if (sessionError) {
    throw sessionError;
  }

  if (!session) {
    throw new Error("Session not found.");
  }

  const { data: latestUpload, error: uploadError } = await supabase
    .from("uploads")
    .select("id, media_path, attempt_number")
    .eq("coaching_session_id", sessionId)
    .eq("media_type", "video")
    .order("attempt_number", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (uploadError) {
    throw uploadError;
  }

  let latestAnalysis = null;

  if (latestUpload?.id) {
    const { data, error } = await supabase
      .from("analyses")
      .select("result, status")
      .eq("upload_id", latestUpload.id)
      .eq("status", "completed")
      .maybeSingle();

    if (error) {
      throw error;
    }

    latestAnalysis = data;
  }

  const { data: progressState, error: progressError } = await supabase
    .from("climber_progress_state")
    .select(
      "active_limiter, progress_note, current_experiment, next_attempt_test",
    )
    .eq("user_id", userId)
    .maybeSingle();

  if (progressError) {
    throw progressError;
  }

  const { data: chatHistory, error: chatError } = await supabase
    .from("chat_history")
    .select(
      `
    id,
    message,
    sender,
    upload_id,
    created_at,
    uploads (
      media_path,
      media_type,
      attempt_number
    )
  `,
    )
    .eq("user_id", userId)
    .eq("coaching_session_id", sessionId)
    .order("created_at", { ascending: true });

  if (chatError) {
    throw chatError;
  }

  const messages = await Promise.all(
    (chatHistory ?? []).map(async (item) => {
      let attachment = null;

      if (item.uploads?.media_path) {
        const { data: signedUrlData, error: signedUrlError } =
          await supabase.storage
            .from("climbing-media")
            .createSignedUrl(item.uploads.media_path, 3600);

        if (signedUrlError) {
          throw signedUrlError;
        }

        attachment = {
          media_path: item.uploads.media_path,
          media_type: item.uploads.media_type,
          attempt_number: item.uploads.attempt_number,
          signedUrl: signedUrlData?.signedUrl ?? null,
        };
      }

      return {
        id: item.id,
        message: item.message,
        sender: item.sender,
        upload_id: item.upload_id,
        created_at: item.created_at,
        attachment,
      };
    }),
  );

  return {
    session,
    latestUpload,
    latestAnalysis,
    progressState,
    messages,
  };
}

export async function finishSession(sessionId) {
  if (!sessionId) {
    throw new Error("Missing coaching session.");
  }

  const response = await apiFetch("/api/finish-session", {
    method: "POST",
    body: JSON.stringify({
      sessionId,
    }),
  });

  const data = await response.json();

  if (!response.ok) {
    const error = new Error(data.error ?? "Could not finish coaching session.");

    error.code = data.code;
    throw error;
  }

  capturePostHogEvent("climbing_session_finished", {
    session_id: sessionId,
  });

  return data;
}

export async function deleteSession(sessionId) {
  if (!sessionId) {
    throw new Error("Missing coaching session.");
  }

  const response = await apiFetch(`/api/coaching-sessions/${sessionId}`, {
    method: "DELETE",
  });

  const data = await response.json().catch(() => ({}));

  if (!response.ok) {
    throw new Error(
      data.error || "Failed to delete this session. Please try again.",
    );
  }

  return data;
}

export async function createProject(userId, name = "", gym = "") {
  const { data, error } = await supabase
    .from("coaching_sessions")
    .insert({ user_id: userId, ...projectMetadata(name, gym) })
    .select("id")
    .single();
  if (error) throw error;
  return data.id;
}

export async function updateProjectMetadata(userId, sessionId, name, gym) {
  const { data, error } = await supabase
    .from("coaching_sessions")
    .update(projectMetadata(name, gym))
    .eq("user_id", userId)
    .eq("id", sessionId)
    .select(PROJECT_FIELDS)
    .single();
  if (error) throw error;
  return data;
}

export async function closeProject(userId, sessionId, outcome) {
  if (!["sent", "archived"].includes(outcome)) throw new Error("Invalid project outcome.");
  const { data, error } = await supabase
    .from("coaching_sessions")
    .update({ ended_at: new Date().toISOString(), project_outcome: outcome })
    .eq("user_id", userId)
    .eq("id", sessionId)
    .is("ended_at", null)
    .select(PROJECT_FIELDS)
    .maybeSingle();
  if (error) throw error;
  if (!data) throw new Error("This project is already closed. Refresh your projects.");
  return data;
}
