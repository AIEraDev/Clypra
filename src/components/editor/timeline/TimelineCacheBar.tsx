import React, { useMemo } from "react";
import { useTimelineStore } from "@/store/timelineStore";
import { timeToPixel, pixelToTime } from "@/lib/timeline/timelineViewport";
import {
  computeTimelineCacheSegments,
  useTimelineCacheStore,
  type TimelineCacheSegmentState,
} from "@/core/playback/timelineCacheStatus";
import { useI18n } from "@/i18n/I18nProvider";

interface TimelineCacheBarProps {
  pixelsPerSecond: number;
  scrollLeft: number;
  startOffset?: number;
  viewportWidthPx: number;
}

const SEGMENT_CLASS: Record<TimelineCacheSegmentState, string> = {
  cached: "bg-emerald-500/80",
  "heavy-uncached": "bg-amber-500/85",
  dropped: "bg-red-500/90",
};

/**
 * Renders a compact 3px status strip along the top of the TimelineRuler showing
 * cached sections vs. heavy uncached / frame-dropping sections (Release 7).
 */
export const TimelineCacheBar: React.FC<TimelineCacheBarProps> = ({
  pixelsPerSecond,
  scrollLeft,
  startOffset = 0,
  viewportWidthPx,
}) => {
  const { t } = useI18n();
  const clips = useTimelineStore((s) => s.clips);
  const tracks = useTimelineStore((s) => s.tracks);
  const cachedBuckets = useTimelineCacheStore((s) => s.cachedBuckets);
  const droppedBuckets = useTimelineCacheStore((s) => s.droppedBuckets);

  const visibleStartTime = Math.max(
    0,
    pixelToTime(Math.max(0, scrollLeft - startOffset), pixelsPerSecond),
  );
  const visibleEndTime = Math.max(
    visibleStartTime + 1,
    pixelToTime(
      Math.max(0, scrollLeft + Math.max(viewportWidthPx, 1) - startOffset),
      pixelsPerSecond,
    ),
  );

  const segments = useMemo(
    () =>
      computeTimelineCacheSegments(
        clips,
        tracks,
        visibleStartTime,
        visibleEndTime,
        cachedBuckets,
        droppedBuckets,
      ),
    [
      clips,
      tracks,
      visibleStartTime,
      visibleEndTime,
      cachedBuckets,
      droppedBuckets,
    ],
  );

  if (segments.length === 0) {
    return null;
  }

  const labelForState = (state: TimelineCacheSegmentState) => {
    switch (state) {
      case "cached":
        return t("timeline.cacheBar.cached");
      case "heavy-uncached":
        return t("timeline.cacheBar.heavyUncached");
      case "dropped":
        return t("timeline.cacheBar.dropped");
    }
  };

  return (
    <div
      data-testid="timeline-cache-bar"
      className="absolute top-0 left-0 right-0 h-[1px] pointer-events-none z-10"
      aria-label={t("timeline.cacheBar.ariaLabel")}
    >
      {segments.map((seg) => {
        const left = timeToPixel(seg.startTime, pixelsPerSecond) + startOffset;
        const width = Math.max(
          2,
          (seg.endTime - seg.startTime) * pixelsPerSecond,
        );
        return (
          <div
            key={`${seg.state}-${seg.startTime}`}
            data-cache-state={seg.state}
            title={labelForState(seg.state)}
            className={`absolute top-0 h-[1px] rounded-xs ${SEGMENT_CLASS[seg.state]}`}
            style={{ left, width }}
          />
        );
      })}
    </div>
  );
};
