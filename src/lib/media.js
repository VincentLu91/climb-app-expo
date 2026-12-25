import { Platform } from "react-native";

import { capturePostHogEvent } from "./posthog";
import { supabase } from "./supabase";
import { createProject } from "./sessions";
import { getLocalVideoFile, validateVideoSize } from "./video-file";

function safeFileName(name) {
  return (name || "climbing-attempt.mp4").replace(/[^a-zA-Z0-9._-]/g, "-");
}

async function assertOpenProject(userId, sessionId) {
  const { data, error } = await supabase
    .from("coaching_sessions")
    .select("id, ended_at")
    .eq("id", sessionId)
    .eq("user_id", userId)
    .maybeSingle();
  if (error) throw error;
  if (!data || data.ended_at) throw new Error("This project is missing or closed.");
}

export async function uploadClimbingAttempt({
  userId,
  video,
  sessionId = null,
  messageText = "",
  projectName = "",
  gymName = "",
}) {
  if (!userId) {
    throw new Error("You must be logged in.");
  }

  if (!video?.uri) {
    throw new Error("Choose a video first.");
  }

  // Check the file before making any storage or analysis requests.
  const localFile = Platform.OS === "web" ? null : getLocalVideoFile(video.uri);
  if (!localFile && video.fileSize != null) validateVideoSize(video.fileSize);

  let activeSessionId = sessionId;
  let attemptNumber = 1;
  let previousAnalysisText = null;
  let createdNewSession = false;

  if (activeSessionId) {
    await assertOpenProject(userId, activeSessionId);

    const { data: previousUpload, error: previousUploadError } = await supabase
      .from("uploads")
      .select("id, attempt_number")
      .eq("coaching_session_id", activeSessionId)
      .eq("user_id", userId)
      .eq("media_type", "video")
      .order("attempt_number", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (previousUploadError) {
      throw previousUploadError;
    }

    if (previousUpload) {
      attemptNumber = (previousUpload.attempt_number ?? 0) + 1;

      const { data: previousAnalysis, error: previousAnalysisError } =
        await supabase
          .from("analyses")
          .select("result")
          .eq("upload_id", previousUpload.id)
          .eq("status", "completed")
          .maybeSingle();

      if (previousAnalysisError) {
        throw previousAnalysisError;
      }

      previousAnalysisText = previousAnalysis?.result ?? null;
    }
  }

  const fileName = safeFileName(video.fileName);
  const filePath = `${userId}/${Date.now()}-${fileName}`;

  if (localFile) {
    // Stream from native disk instead of constructing a video-sized JS
    // ArrayBuffer (and additional native/bridge copies) on Android or iOS.
    const {
      data: { session },
      error: sessionError,
    } = await supabase.auth.getSession();
    if (sessionError) throw sessionError;
    if (!session?.access_token || session.user?.id !== userId) {
      throw new Error("Please sign in again before uploading your video.");
    }

    const storageUrl = process.env.EXPO_PUBLIC_SUPABASE_URL.replace(/\/+$/, "");
    const encodedPath = filePath.split("/").map(encodeURIComponent).join("/");
    const result = await localFile.upload(
      `${storageUrl}/storage/v1/object/climbing-media/${encodedPath}`,
      {
        httpMethod: "POST",
        headers: {
          apikey: process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
          Authorization: `Bearer ${session.access_token}`,
          "Content-Type": video.mimeType || "video/mp4",
          "Cache-Control": "max-age=3600",
          "x-upsert": "false",
        },
      },
    );

    if (result.status < 200 || result.status >= 300) {
      let message = "";
      try {
        const error = JSON.parse(result.body);
        message = error.message || error.error || "";
      } catch {
        // Keep errors from the storage server understandable and bounded.
      }
      if (
        result.status === 413 ||
        /(?:size limit|too large|object size)/i.test(message)
      ) {
        throw new Error(
          "This video exceeds the storage upload limit. Try a smaller video or record a new attempt in the app.",
        );
      }
      throw new Error(
        `Video upload failed (HTTP ${result.status}). Check your connection and try again.`,
      );
    }
  } else {
    // Preserve the existing web uploader; native uploads never use this path.
    const response = await fetch(video.uri);
    const fileBuffer = await response.arrayBuffer();
    validateVideoSize(fileBuffer.byteLength);
    const { error: storageError } = await supabase.storage
      .from("climbing-media")
      .upload(filePath, fileBuffer, {
        contentType: video.mimeType || "video/mp4",
        upsert: false,
      });

    if (storageError) throw storageError;
  }

  if (!activeSessionId) {
    activeSessionId = await createProject(userId, projectName, gymName);
    createdNewSession = true;
  }

  const { data: upload, error: uploadError } = await supabase
    .from("uploads")
    .insert({
      user_id: userId,
      media_path: filePath,
      media_type: "video",
      coaching_session_id: activeSessionId,
      attempt_number: attemptNumber,
    })
    .select("id")
    .single();

  if (uploadError) {
    throw uploadError;
  }

  const { data: analysis, error: analysisError } = await supabase
    .from("analyses")
    .insert({
      upload_id: upload.id,
      status: "pending",
    })
    .select("id")
    .single();

  if (analysisError) {
    throw analysisError;
  }

  const { error: chatError } = await supabase.from("chat_history").insert({
    user_id: userId,
    coaching_session_id: activeSessionId,
    upload_id: upload.id,
    message: messageText.trim() || `Attempt ${attemptNumber}`,
    sender: "User",
  });

  if (chatError) {
    throw chatError;
  }

  const { data: signedUrlData, error: signedUrlError } = await supabase.storage
    .from("climbing-media")
    .createSignedUrl(filePath, 3600);

  if (signedUrlError) {
    throw signedUrlError;
  }

  if (createdNewSession) {
    capturePostHogEvent("climbing_session_started", {
      session_id: activeSessionId,
    });
  }

  return {
    sessionId: activeSessionId,
    uploadId: upload.id,
    analysisId: analysis.id,
    attemptNumber,
    previousAnalysisText,
    filePath,
    signedUrl: signedUrlData.signedUrl,
  };
}

export async function uploadClimbingPhoto({
  userId,
  photo,
  sessionId = null,
  messageText = "",
  projectName = "",
  gymName = "",
}) {
  if (!userId) {
    throw new Error("You must be logged in.");
  }

  if (!photo?.uri) {
    throw new Error("Choose a photo first.");
  }

  if (sessionId) await assertOpenProject(userId, sessionId);

  const fileName = safeFileName(photo.fileName || "climbing-wall.jpg");
  const filePath = `${userId}/${Date.now()}-${fileName}`;

  const response = await fetch(photo.uri);
  const fileBuffer = await response.arrayBuffer();

  const { error: storageError } = await supabase.storage
    .from("climbing-media")
    .upload(filePath, fileBuffer, {
      contentType: photo.mimeType || "image/jpeg",
      upsert: false,
    });

  if (storageError) {
    throw storageError;
  }

  // A photo can start a problem, but only videos count as attempts.
  const activeSessionId = sessionId || (await createProject(userId, projectName, gymName));
  const { data: upload, error: uploadError } = await supabase
    .from("uploads")
    .insert({
      user_id: userId,
      media_path: filePath,
      media_type: "image",
      coaching_session_id: activeSessionId,
    })
    .select("id")
    .single();

  if (uploadError) {
    throw uploadError;
  }

  const { data: analysis, error: analysisError } = await supabase
    .from("analyses")
    .insert({
      upload_id: upload.id,
      status: "pending",
    })
    .select("id")
    .single();

  if (analysisError) {
    throw analysisError;
  }

  const { error: chatError } = await supabase.from("chat_history").insert({
    user_id: userId,
    coaching_session_id: activeSessionId,
    upload_id: upload.id,
    message: messageText.trim() || "Wall/problem photo",
    sender: "User",
  });

  if (chatError) {
    throw chatError;
  }

  const { data: signedUrlData, error: signedUrlError } = await supabase.storage
    .from("climbing-media")
    .createSignedUrl(filePath, 3600);

  if (signedUrlError) {
    throw signedUrlError;
  }

  if (!sessionId) {
    capturePostHogEvent("climbing_session_started", {
      session_id: activeSessionId,
    });
  }

  return {
    sessionId: activeSessionId,
    uploadId: upload.id,
    analysisId: analysis.id,
    filePath,
    signedUrl: signedUrlData.signedUrl,
  };
}
