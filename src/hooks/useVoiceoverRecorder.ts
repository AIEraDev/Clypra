import { useRef, useCallback, useEffect } from "react";
import { toast } from "sonner";
import { invoke } from "@tauri-apps/api/core";
import { useRecordingStore } from "@/store/recordingStore";
import { useTimelineStore, getInsertIndexForNewTrack } from "@/store/timelineStore";
import { useHistoryStore } from "@/store/historyStore";
import { useProjectStore } from "@/store/projectStore";
import { AddClipCommand } from "@/core/history/commands";
import { getPlaybackClock } from "@/core/playback";
import { getActiveSessionOrNull } from "@/core/runtime/ProjectSession";
import { platform } from "@/core/platform";
import { isTauriRuntime } from "@/lib/platform/tauri";
import { createAudioClip } from "@/lib/timeline/timelineClip";
import { generateId } from "@/lib/utils";
import type { Clip, Track, TrackType } from "@/types";

export function encodePcmWav(chunks: Float32Array[], sampleRate: number): Uint8Array {
  const totalSamples = chunks.reduce((sum, c) => sum + c.length, 0);
  const dataByteLength = totalSamples * 2;
  const buffer = new ArrayBuffer(44 + dataByteLength);
  const view = new DataView(buffer);

  const writeString = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i += 1) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeString(0, "RIFF");
  view.setUint32(4, 36 + dataByteLength, true);
  writeString(8, "WAVE");
  writeString(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeString(36, "data");
  view.setUint32(40, dataByteLength, true);

  let offset = 44;
  for (const chunk of chunks) {
    for (let i = 0; i < chunk.length; i += 1) {
      const clamped = Math.max(-1, Math.min(1, chunk[i]));
      view.setInt16(offset, clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff, true);
      offset += 2;
    }
  }

  return new Uint8Array(buffer);
}

/**
 * Resolve an audio track that does not overlap any existing clip at `startTime`,
 * preferring an existing "Voiceover" track, then any audio track, or creating a new one.
 */
export function resolveVoiceoverTargetTrackId(
  tracks: Track[],
  clips: Clip[],
  startTime: number,
  insertTrackAt: (type: TrackType, index: number) => string,
  renameTrack: (trackId: string, name: string) => void,
): string {
  const hasCollisionAtStart = (trackId: string) =>
    clips.some(
      (c) =>
        c.trackId === trackId &&
        startTime >= c.startTime - 0.01 &&
        startTime < c.startTime + c.duration,
    );

  const audioTracks = tracks.filter((t) => t.type === "audio");
  const preferredVoiceover = audioTracks.find(
    (t) => t.name.toLowerCase().includes("voiceover") && !hasCollisionAtStart(t.id),
  );
  if (preferredVoiceover) return preferredVoiceover.id;

  const freeAudioTrack = audioTracks.find((t) => !hasCollisionAtStart(t.id));
  if (freeAudioTrack) return freeAudioTrack.id;

  const insertIndex = getInsertIndexForNewTrack(tracks, "audio");
  const newTrackId = insertTrackAt("audio", insertIndex);
  const voiceoverCount = audioTracks.filter((t) =>
    t.name.toLowerCase().includes("voiceover"),
  ).length;
  renameTrack(newTrackId, voiceoverCount > 0 ? `Voiceover ${voiceoverCount + 1}` : "Voiceover");
  return newTrackId;
}

interface NativeCaptureResult {
  path: string;
  durationSecs: number;
  sizeBytes: number;
  sampleRate: number;
}

interface ActiveCaptureSession {
  mode: "native" | "web";
  stream?: MediaStream;
  audioCtx?: AudioContext;
  source?: MediaStreamAudioSourceNode;
  processor?: ScriptProcessorNode;
  silentGain?: GainNode;
  chunks: Float32Array[];
  sampleRate: number;
  startTimeMs: number;
  startTimelineTime: number;
  targetTrackId: string;
  isCapturing: boolean;
  startedPlayback: boolean;
  telemetryTimer?: ReturnType<typeof setInterval>;
}

export function useVoiceoverRecorder() {
  const sessionRef = useRef<ActiveCaptureSession | null>(null);
  const countdownTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cancelledRef = useRef(false);

  const {
    voiceoverActive,
    voiceoverCountdown,
    voiceoverInputLevel,
    voiceoverElapsedSec,
    setVoiceoverActive,
    setVoiceoverAudioBlob,
    setVoiceoverCountdown,
    setVoiceoverTelemetry,
    setVoiceoverTargetTrackId,
    setRecordingError,
  } = useRecordingStore();

  const cleanupSession = useCallback((session: ActiveCaptureSession | null) => {
    if (countdownTimerRef.current) {
      clearTimeout(countdownTimerRef.current);
      countdownTimerRef.current = null;
    }
    if (!session) return;
    if (session.telemetryTimer) {
      clearInterval(session.telemetryTimer);
      session.telemetryTimer = undefined;
    }
    if (session.mode === "web") {
      try {
        if (session.processor) {
          session.processor.onaudioprocess = null;
          session.processor.disconnect();
        }
        session.source?.disconnect();
        session.silentGain?.disconnect();
      } catch {
        // Ignore already-disconnected nodes
      }
      session.stream?.getTracks().forEach((track) => track.stop());
      void session.audioCtx?.close().catch(() => undefined);
    }
  }, []);

  const pauseTransportIfStarted = useCallback((startedPlayback: boolean) => {
    if (!startedPlayback) return;
    const authority = getActiveSessionOrNull()?.transportAuthority;
    if (authority) {
      authority.pause();
    } else {
      getPlaybackClock().pause();
    }
  }, []);

  const commitClipToTimeline = useCallback(
    (audioPath: string, duration: number, sizeBytes: number, startTimelineTime: number, targetTrackId: string) => {
      const mediaId = generateId("media");
      const clipName = `Voiceover ${new Date().toLocaleTimeString([], {
        hour: "2-digit",
        minute: "2-digit",
      })}`;

      useProjectStore.getState().addMediaAsset({
        id: mediaId,
        name: clipName,
        path: audioPath,
        type: "audio",
        duration,
        size: sizeBytes,
      });

      const newClip = createAudioClip({
        trackId: targetTrackId,
        mediaId,
        name: clipName,
        startTime: startTimelineTime,
        duration,
        path: audioPath,
        origin: "recorded",
      });

      useHistoryStore.getState().execute(new AddClipCommand(newClip));
    },
    [],
  );

  const beginCaptureAndPlayback = useCallback(
    async (session: ActiveCaptureSession) => {
      session.chunks.length = 0;
      session.startTimeMs = Date.now();
      session.isCapturing = true;
      if (session.mode === "native") {
        await invoke("begin_voiceover_capture_recording");
      }
      setVoiceoverCountdown(null);
      setVoiceoverTargetTrackId(session.targetTrackId);
      setVoiceoverActive(true, session.startTimelineTime);

      const timeline = useTimelineStore.getState();
      if (timeline.clips.length > 0 || getPlaybackClock().duration > 0) {
        const authority = getActiveSessionOrNull()?.transportAuthority;
        if (authority) {
          authority.play();
        } else {
          getPlaybackClock().play();
        }
        session.startedPlayback = true;
      }
    },
    [setVoiceoverActive, setVoiceoverCountdown, setVoiceoverTargetTrackId],
  );

  const startVoiceover = useCallback(async () => {
    if (sessionRef.current || useRecordingStore.getState().voiceoverCountdown !== null) return;
    cancelledRef.current = false;

    try {
      setRecordingError(null);

      const { voiceoverSelectedDeviceId, voiceoverCountdownEnabled } =
        useRecordingStore.getState();
      const timelineStartTime = getPlaybackClock().time;
      const timeline = useTimelineStore.getState();
      const targetTrackId = resolveVoiceoverTargetTrackId(
        timeline.tracks,
        timeline.clips,
        timelineStartTime,
        timeline.insertTrackAt,
        (id, name) => {
          useTimelineStore.setState((state) => ({
            tracks: state.tracks.map((t) => (t.id === id ? { ...t, name } : t)),
          }));
        },
      );

      let session: ActiveCaptureSession;

      if (isTauriRuntime()) {
        const sampleRate = await invoke<number>("start_voiceover_capture", {
          deviceName: voiceoverSelectedDeviceId || null,
          startImmediately: !voiceoverCountdownEnabled,
        });
        if (cancelledRef.current) {
          await invoke("stop_voiceover_capture", { discard: true }).catch(() => undefined);
          return;
        }
        session = {
          mode: "native",
          chunks: [],
          sampleRate: sampleRate || 48000,
          startTimeMs: Date.now(),
          startTimelineTime: timelineStartTime,
          targetTrackId,
          isCapturing: !voiceoverCountdownEnabled,
          startedPlayback: false,
        };
        session.telemetryTimer = setInterval(() => {
          if (sessionRef.current !== session) return;
          void invoke<number>("get_voiceover_input_level")
            .then((level) => {
              if (sessionRef.current !== session) return;
              const elapsed = session.isCapturing ? (Date.now() - session.startTimeMs) / 1000 : 0;
              setVoiceoverTelemetry(level, elapsed);
            })
            .catch(() => undefined);
        }, 66);
      } else {
        if (!navigator.mediaDevices?.getUserMedia) {
          throw new Error("Microphone recording is not supported in this environment.");
        }
        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (!AudioCtx) {
          throw new Error("Web Audio API is unavailable for voiceover capture.");
        }

        const stream = await navigator.mediaDevices.getUserMedia({
          audio: voiceoverSelectedDeviceId
            ? { deviceId: { exact: voiceoverSelectedDeviceId } }
            : true,
        });

        if (cancelledRef.current) {
          stream.getTracks().forEach((track) => track.stop());
          return;
        }

        const audioCtx = new AudioCtx();
        if (audioCtx.state === "suspended") {
          await audioCtx.resume();
        }

        const source = audioCtx.createMediaStreamSource(stream);
        const processor = audioCtx.createScriptProcessor(4096, 1, 1);
        const silentGain = audioCtx.createGain();
        silentGain.gain.value = 0;

        const chunks: Float32Array[] = [];
        let lastTelemetryAt = 0;

        session = {
          mode: "web",
          stream,
          audioCtx,
          source,
          processor,
          silentGain,
          chunks,
          sampleRate: audioCtx.sampleRate || 48000,
          startTimeMs: Date.now(),
          startTimelineTime: timelineStartTime,
          targetTrackId,
          isCapturing: false,
          startedPlayback: false,
        };

        processor.onaudioprocess = (event: AudioProcessingEvent) => {
          const input = event.inputBuffer.getChannelData(0);
          if (!input || input.length === 0) return;

          if (session.isCapturing) {
            chunks.push(new Float32Array(input));
          }

          const now = performance.now();
          if (now - lastTelemetryAt >= 66) {
            lastTelemetryAt = now;
            let sumSq = 0;
            for (let i = 0; i < input.length; i += 1) {
              sumSq += input[i] * input[i];
            }
            const rms = Math.sqrt(sumSq / input.length);
            const normalizedLevel = Math.min(1, rms * 4.5);
            const elapsedSec = session.isCapturing ? (Date.now() - session.startTimeMs) / 1000 : 0;
            setVoiceoverTelemetry(normalizedLevel, elapsedSec);
          }
        };

        source.connect(processor);
        processor.connect(silentGain);
        silentGain.connect(audioCtx.destination);
      }

      sessionRef.current = session;

      if (voiceoverCountdownEnabled) {
        let count = 3;
        setVoiceoverCountdown(count);
        const stepCountdown = () => {
          if (cancelledRef.current || sessionRef.current !== session) return;
          count -= 1;
          if (count > 0) {
            setVoiceoverCountdown(count);
            countdownTimerRef.current = setTimeout(stepCountdown, 1000);
          } else {
            void beginCaptureAndPlayback(session).catch((err) => {
              const msg = err instanceof Error ? err.message : String(err);
              setRecordingError(msg);
              toast.error(msg);
            });
          }
        };
        countdownTimerRef.current = setTimeout(stepCountdown, 1000);
      } else {
        await beginCaptureAndPlayback(session);
      }
    } catch (err: any) {
      console.error("[VoiceoverRecorder] Microphone access failed:", err);
      const message =
        typeof err === "string" ? err : err?.message || "Microphone access denied or unavailable.";
      setVoiceoverCountdown(null);
      setVoiceoverActive(false);
      setRecordingError(message);
      toast.error(message);
    }
  }, [
    beginCaptureAndPlayback,
    setRecordingError,
    setVoiceoverActive,
    setVoiceoverCountdown,
    setVoiceoverTelemetry,
  ]);

  const cancelVoiceover = useCallback(() => {
    cancelledRef.current = true;
    const session = sessionRef.current;
    sessionRef.current = null;
    setVoiceoverCountdown(null);
    setVoiceoverActive(false);
    cleanupSession(session);
    pauseTransportIfStarted(Boolean(session?.startedPlayback));
    if (session?.mode === "native") {
      void invoke("stop_voiceover_capture", { discard: true }).catch(() => undefined);
    }
  }, [cleanupSession, pauseTransportIfStarted, setVoiceoverActive, setVoiceoverCountdown]);

  const stopVoiceover = useCallback(async () => {
    const session = sessionRef.current;
    sessionRef.current = null;
    setVoiceoverCountdown(null);
    setVoiceoverActive(false);

    if (!session) return;

    const {
      mode,
      chunks,
      sampleRate,
      startTimeMs,
      startTimelineTime,
      targetTrackId,
      isCapturing,
      startedPlayback,
    } = session;
    cleanupSession(session);
    pauseTransportIfStarted(startedPlayback);

    if (!isCapturing) {
      if (mode === "native") {
        void invoke("stop_voiceover_capture", { discard: true }).catch(() => undefined);
      }
      return;
    }

    if (mode === "native") {
      try {
        const result = await invoke<NativeCaptureResult | null>("stop_voiceover_capture", {
          discard: false,
        });
        if (!result) {
          const msg = "No audio was captured from the microphone.";
          setRecordingError(msg);
          toast.error(msg);
          return;
        }
        commitClipToTimeline(
          result.path,
          result.durationSecs,
          result.sizeBytes,
          startTimelineTime,
          targetTrackId,
        );
      } catch (err: any) {
        const msg =
          typeof err === "string" ? err : err?.message || "Failed to save voiceover recording.";
        setRecordingError(msg);
        toast.error(msg);
      }
      return;
    }

    const totalSamples = chunks.reduce((sum, c) => sum + c.length, 0);
    if (totalSamples === 0) {
      const msg = "No audio was captured from the microphone.";
      setRecordingError(msg);
      toast.error(msg);
      return;
    }

    const wavBytes = encodePcmWav(chunks, sampleRate);
    const wavBlob = new Blob([wavBytes.slice().buffer], { type: "audio/wav" });
    setVoiceoverAudioBlob(wavBlob);

    const duration = Math.max(
      0.5,
      totalSamples / Math.max(1, sampleRate),
      (Date.now() - startTimeMs) / 1000,
    );
    const fileName = `voiceover_${Date.now()}.wav`;

    let audioPath: string;
    try {
      audioPath = await platform.saveRecording(fileName, wavBytes);
    } catch (saveErr) {
      console.warn(
        "[VoiceoverRecorder] Native saveRecording failed, falling back to object URL:",
        saveErr,
      );
      audioPath = URL.createObjectURL(wavBlob);
    }

    commitClipToTimeline(audioPath, duration, wavBytes.byteLength, startTimelineTime, targetTrackId);
  }, [
    cleanupSession,
    commitClipToTimeline,
    pauseTransportIfStarted,
    setRecordingError,
    setVoiceoverActive,
    setVoiceoverAudioBlob,
    setVoiceoverCountdown,
  ]);

  // Allow Esc to cancel countdown or active recording, and clean up on unmount.
  useEffect(() => {
    if (!voiceoverActive && voiceoverCountdown === null) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        cancelVoiceover();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [voiceoverActive, voiceoverCountdown, cancelVoiceover]);

  useEffect(() => {
    return () => {
      if (sessionRef.current || countdownTimerRef.current) {
        cancelledRef.current = true;
        const active = sessionRef.current;
        cleanupSession(active);
        sessionRef.current = null;
        if (active?.mode === "native") {
          void invoke("stop_voiceover_capture", { discard: true }).catch(() => undefined);
        }
      }
    };
  }, [cleanupSession]);

  return {
    voiceoverActive,
    voiceoverCountdown,
    voiceoverInputLevel,
    voiceoverElapsedSec,
    startVoiceover,
    stopVoiceover,
    cancelVoiceover,
  };
}
