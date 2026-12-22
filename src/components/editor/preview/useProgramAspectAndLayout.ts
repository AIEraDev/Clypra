import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { PreviewLayoutManager } from "@/core/preview/PreviewLayoutManager";
import { refitClipsForCanvasChange } from "@/lib/timeline/refitClips";
import {
  useViewportKeyboardShortcuts,
  useViewportPan,
  useViewportWheelZoom,
} from "../viewport/ViewportControls";
import { getCanvasBackgroundLayer } from "./canvasBackground";
import { CANVAS_DIMENSIONS } from "./programReadbackCanvas";
import type { AspectRatio, Project } from "@/types";

interface UseProgramAspectAndLayoutParams {
  project: Project | null | undefined;
  hasActiveBodyCutout: boolean;
  updateProject: (updates: Partial<Project>) => void;
  dimensions: { width: number; height: number };
  viewport: { zoom: number; panX: number; panY: number };
  previewContainerRef: React.RefObject<HTMLDivElement | null>;
  setAspectMenuOpen: React.Dispatch<React.SetStateAction<boolean>>;
}

/**
 * Manages program preview canvas dimensions, aspect ratio preset switching,
 * viewport pan/zoom bindings, and display transform calculation (Phase 2).
 */
export function useProgramAspectAndLayout({
  project,
  hasActiveBodyCutout,
  updateProject,
  dimensions,
  viewport,
  previewContainerRef,
  setAspectMenuOpen,
}: UseProgramAspectAndLayoutParams) {
  const [previewAspectPreset, setPreviewAspectPreset] = useState<AspectRatio>(
    project?.aspectRatio ?? "original",
  );
  const originalCanvasDimsRef = useRef<{
    projectId: string;
    width: number;
    height: number;
  } | null>(null);

  const canvasWidth = project?.canvasWidth ?? 1920;
  const canvasHeight = project?.canvasHeight ?? 1080;

  useViewportKeyboardShortcuts(
    canvasWidth,
    canvasHeight,
    dimensions.width,
    dimensions.height,
    previewContainerRef as React.RefObject<HTMLElement>,
  );
  useViewportWheelZoom(previewContainerRef as React.RefObject<HTMLElement>);

  const displayTransform = useMemo(() => {
    return PreviewLayoutManager.compute({
      canvasWidth,
      canvasHeight,
      containerWidth: dimensions.width,
      containerHeight: dimensions.height,
      mode: "fit",
      padding: 16,
      zoom: viewport.zoom,
      panX: viewport.panX,
      panY: viewport.panY,
    });
  }, [
    canvasWidth,
    canvasHeight,
    viewport.panX,
    viewport.panY,
    viewport.zoom,
    dimensions.width,
    dimensions.height,
  ]);

  const { scale, offsetX, offsetY, displayWidth, displayHeight } =
    displayTransform;

  const { isPanning, spacePressed } = useViewportPan(
    previewContainerRef as React.RefObject<HTMLElement>,
    { displayWidth, displayHeight },
  );

  const nativeSurfaceViewportReady = displayWidth > 0 && displayHeight > 0;

  const previewBackgroundLayer = useMemo(() => {
    return getCanvasBackgroundLayer(project?.canvasBackground, {
      transparentForCutout:
        !project?.canvasBackground && hasActiveBodyCutout,
    });
  }, [hasActiveBodyCutout, project]);

  const selectAspectPreset = useCallback(
    (p: AspectRatio) => {
      setPreviewAspectPreset(p);
      setAspectMenuOpen(false);

      if (!project) return;

      if (p === "original") {
        if (originalCanvasDimsRef.current) {
          updateProject({
            canvasWidth: originalCanvasDimsRef.current.width,
            canvasHeight: originalCanvasDimsRef.current.height,
            aspectRatio: "original",
          });
          refitClipsForCanvasChange(
            originalCanvasDimsRef.current.width,
            originalCanvasDimsRef.current.height,
            project.canvasWidth,
            project.canvasHeight,
          );
        }
      } else {
        const dims = CANVAS_DIMENSIONS[p];
        updateProject({
          canvasWidth: dims.width,
          canvasHeight: dims.height,
          aspectRatio: p,
        });
        refitClipsForCanvasChange(
          dims.width,
          dims.height,
          project.canvasWidth,
          project.canvasHeight,
        );
      }
    },
    [project, updateProject, setAspectMenuOpen],
  );

  useEffect(() => {
    if (!project) return;
    if (originalCanvasDimsRef.current?.projectId !== project.id) {
      originalCanvasDimsRef.current = {
        projectId: project.id,
        width: project.canvasWidth,
        height: project.canvasHeight,
      };
    }
  }, [project?.id]);

  useEffect(() => {
    if (!project || !originalCanvasDimsRef.current) return;
    if (project.aspectRatio === "original") {
      originalCanvasDimsRef.current = {
        projectId: project.id,
        width: project.canvasWidth,
        height: project.canvasHeight,
      };
    }
  }, [
    project?.canvasWidth,
    project?.canvasHeight,
    project?.aspectRatio,
    project?.id,
  ]);

  useEffect(() => {
    if (project?.aspectRatio) {
      setPreviewAspectPreset(project.aspectRatio);
    }
  }, [project?.id, project?.aspectRatio]);

  return {
    canvasWidth,
    canvasHeight,
    scale,
    offsetX,
    offsetY,
    displayWidth,
    displayHeight,
    isPanning,
    spacePressed,
    nativeSurfaceViewportReady,
    previewBackgroundLayer,
    previewAspectPreset,
    selectAspectPreset,
  };
}
