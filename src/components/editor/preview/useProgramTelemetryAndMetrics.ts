import { useEffect, useState } from "react";
import {
  getNativeGpuStatus,
  getPlaybackPolicy,
  isTauriRuntime,
  listenForEngineQoSDecision,
  listenForNativePlaybackStats,
  type NativePlaybackStatsPayload,
} from "@/lib/platform/tauri";
import { forceRepaintNativeProgramPreview } from "@/core/preview/previewRepaintCoordinator";
import type { PreviewPerformancePolicyController } from "./previewHardwarePolicy";

interface UseProgramTelemetryAndMetricsParams {
  previewPerformancePolicyRef: React.RefObject<PreviewPerformancePolicyController>;
  nativeGpuAdapterNameRef: React.RefObject<string | null>;
  nativeGpuDeviceTypeRef: React.RefObject<string | null>;
}

/**
 * Subscribes to native playback stats, engine QoS decisions, and GPU capabilities.
 */
export function useProgramTelemetryAndMetrics({
  previewPerformancePolicyRef,
  nativeGpuAdapterNameRef,
  nativeGpuDeviceTypeRef,
}: UseProgramTelemetryAndMetricsParams) {
  const [playbackStats, setPlaybackStats] =
    useState<NativePlaybackStatsPayload | null>(null);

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
    if (!isTauriRuntime()) return;
    getNativeGpuStatus()
      .then((status) => {
        if (status) {
          nativeGpuAdapterNameRef.current = status.adapterName;
          nativeGpuDeviceTypeRef.current = status.deviceType ?? null;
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
  }, [
    previewPerformancePolicyRef,
    nativeGpuAdapterNameRef,
    nativeGpuDeviceTypeRef,
  ]);

  return { playbackStats };
}
