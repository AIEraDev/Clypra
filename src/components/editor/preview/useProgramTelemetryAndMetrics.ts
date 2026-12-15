import { useEffect, useRef, useState } from "react";
import {
  getNativeFrameServiceSamples,
  getNativeFrameServiceStats,
  getNativeGpuStatus,
  getNativeSyncMetricsSnapshot,
  getPlaybackPolicy,
  isTauriRuntime,
  listenForEngineQoSDecision,
  listenForNativePlaybackStats,
  type NativePlaybackStatsPayload,
} from "@/lib/platform/tauri";
import {
  telemetryCollector,
  type TelemetryPreviewContext,
} from "@/services/telemetryCollector";
import { forceRepaintNativeProgramPreview } from "@/core/preview/previewRepaintCoordinator";
import type { PreviewPerformancePolicyController } from "./previewHardwarePolicy";
import type { MediaAsset, Project } from "@/types";

interface TelemetryRenderState {
  mediaAssets: MediaAsset[];
  project: Project | null | undefined;
  canvasWidth: number;
  canvasHeight: number;
}

interface UseProgramTelemetryAndMetricsParams {
  renderStateRef: React.RefObject<TelemetryRenderState>;
  previewTelemetryContextRef: React.RefObject<TelemetryPreviewContext>;
  previewPerformancePolicyRef: React.RefObject<PreviewPerformancePolicyController>;
  nativeGpuAdapterNameRef: React.RefObject<string | null>;
  nativeGpuDeviceTypeRef: React.RefObject<string | null>;
}

/**
 * Subscribes to native playback stats, engine QoS decisions, GPU capabilities,
 * and polls bounded native sync/frame telemetry samples (Phase 3).
 */
export function useProgramTelemetryAndMetrics({
  renderStateRef,
  previewTelemetryContextRef,
  previewPerformancePolicyRef,
  nativeGpuAdapterNameRef,
  nativeGpuDeviceTypeRef,
}: UseProgramTelemetryAndMetricsParams) {
  const [playbackStats, setPlaybackStats] =
    useState<NativePlaybackStatsPayload | null>(null);
  const lastNativeSampleSequenceRef = useRef(0);

  useEffect(() => {
    let unlisten: (() => void) | undefined;
    void listenForNativePlaybackStats((stats) => {
      setPlaybackStats(stats);
    })
      .then((fn) => {
        unlisten = fn;
      })
      .catch(() => undefined);

    return () => {
      if (unlisten) unlisten();
    };
  }, []);

  useEffect(() => {
    let unlisten: (() => void) | undefined;
    void listenForEngineQoSDecision(() => {
      getPlaybackPolicy()
        .then((policy) => {
          previewPerformancePolicyRef.current?.updateFromNativeSnapshot(policy);
          forceRepaintNativeProgramPreview();
        })
        .catch(() => {});
    })
      .then((fn) => {
        unlisten = fn;
      })
      .catch(() => undefined);

    return () => {
      if (unlisten) unlisten();
    };
  }, [previewPerformancePolicyRef]);

  useEffect(() => {
    if (isTauriRuntime()) {
      getNativeGpuStatus()
        .then((status) => {
          if (status) {
            nativeGpuAdapterNameRef.current = status.adapterName;
            nativeGpuDeviceTypeRef.current = status.deviceType ?? null;
            telemetryCollector.updateFromNativeGpu({
              adapterName: status.adapterName,
              backend: status.backend,
              deviceType: status.deviceType,
              vendorId: status.vendorId,
              deviceId: status.deviceId,
              driver: status.driver,
              driverInfo: status.driverInfo,
              isSoftwareAdapter: status.isSoftwareAdapter,
            });
            forceRepaintNativeProgramPreview();
          }
        })
        .catch(() => {});

      getPlaybackPolicy()
        .then((policy) => {
          previewPerformancePolicyRef.current?.updateFromNativeSnapshot(policy);
          forceRepaintNativeProgramPreview();
        })
        .catch(() => {});
    }

    let active = true;
    const flushMetrics = async () => {
      const afterSequence = lastNativeSampleSequenceRef.current;
      const [nativeSync, nativeRender, nativeSampleBatch] = await Promise.all([
        getNativeSyncMetricsSnapshot().catch(() => null),
        getNativeFrameServiceStats().catch(() => null),
        getNativeFrameServiceSamples(afterSequence, 256).catch(() => null),
      ]);
      if (!active) return;

      const state = renderStateRef.current;
      const policyCtrl = previewPerformancePolicyRef.current;
      const telemetryCtx = previewTelemetryContextRef.current;
      if (!state || !policyCtrl || !telemetryCtx) return;

      if (
        nativeSampleBatch &&
        nativeSampleBatch.latestSequence < lastNativeSampleSequenceRef.current
      ) {
        lastNativeSampleSequenceRef.current = 0;
      }

      const videoAsset = state.mediaAssets.find((a) => a.type === "video");
      const profile = {
        width: videoAsset?.width || state.project?.canvasWidth || 3840,
        height: videoAsset?.height || state.project?.canvasHeight || 2160,
        nominalFps: state.project?.frameRate || 60,
      };

      const samples = nativeSampleBatch?.samples ?? [];
      if (nativeSampleBatch) {
        for (let index = 0; index < samples.length; index += 1) {
          const sample = samples[index];
          const isTransportDrop =
            sample.dropReason === "lookahead-miss" ||
            sample.dropReason === "cancelled" ||
            sample.dropReason === "stale";
          if (!isTransportDrop) {
            policyCtrl.observe(
              {
                totalTimeUs: sample.totalTimeUs,
                dropped: sample.dropped === true,
              },
              nativeGpuAdapterNameRef.current,
              nativeGpuDeviceTypeRef.current,
            );
          }
          const sequence = nativeSampleBatch.firstSequence + index;
          telemetryCollector.recordNativeSyncSnapshot(
            nativeSync,
            { ...(nativeRender ?? {}), lastSample: sample },
            profile,
            telemetryCtx,
            `sequence:${sequence}:${sample.requestId}:${sample.frameIndex}`,
            policyCtrl.policyFor(
              nativeGpuAdapterNameRef.current,
              state.canvasWidth,
              state.canvasHeight,
              profile.width,
              profile.height,
              nativeGpuDeviceTypeRef.current,
            ).capabilityPolicy,
          );
        }
        lastNativeSampleSequenceRef.current = nativeSampleBatch.nextSequence;
      } else {
        const lastNativeSample = nativeRender?.lastSample;
        const nativeSampleCursor =
          lastNativeSample && nativeRender?.lastSampleSequence !== undefined
            ? `sequence:${nativeRender.lastSampleSequence}:${lastNativeSample.requestId}:${lastNativeSample.frameIndex}`
            : null;
        if (
          nativeSampleCursor &&
          nativeRender?.lastSampleSequence !== undefined &&
          nativeRender.lastSampleSequence > afterSequence
        ) {
          lastNativeSampleSequenceRef.current = nativeRender.lastSampleSequence;
          telemetryCollector.recordNativeSyncSnapshot(
            nativeSync,
            nativeRender,
            profile,
            telemetryCtx,
            nativeSampleCursor,
            policyCtrl.policyFor(
              nativeGpuAdapterNameRef.current,
              state.canvasWidth,
              state.canvasHeight,
              profile.width,
              profile.height,
              nativeGpuDeviceTypeRef.current,
            ).capabilityPolicy,
          );
        }
      }
    };

    void flushMetrics();
    const interval = window.setInterval(() => void flushMetrics(), 1000);
    return () => {
      active = false;
      window.clearInterval(interval);
      lastNativeSampleSequenceRef.current = 0;
    };
  }, [
    renderStateRef,
    previewTelemetryContextRef,
    previewPerformancePolicyRef,
    nativeGpuAdapterNameRef,
    nativeGpuDeviceTypeRef,
  ]);

  return { playbackStats };
}
