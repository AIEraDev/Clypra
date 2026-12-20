package com.clypra.mobile.app.ui;

import android.content.Context;
import android.graphics.Color;
import android.os.Handler;
import android.os.Looper;
import android.view.Gravity;
import android.view.MotionEvent;
import android.view.ScaleGestureDetector;
import android.view.View;
import android.widget.FrameLayout;
import android.widget.HorizontalScrollView;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

/**
 * Desktop-inspired 2D-scrollable, pinch-zoomable multi-track timeline with
 * sticky ruler, center playhead, drag-to-move/stack, magnetic snap, and trim handles.
 */
public class TimelineView extends FrameLayout implements ScaleGestureDetector.OnScaleGestureListener, View.OnScrollChangeListener {
    public interface Listener {
        void onScrub(double timeSec);
        void onClipClicked(String clipId);
        void onClipMoved(String clipId, int newTrackIndex, double newStartSec);
        void onClipTrimmed(String clipId, double newStartSec, double newDurationSec, double newTrimStartSec);
        void onAddClipClicked();
        void onAddTextClicked();
        void onMuteToggled(boolean muted);
    }

    private static final int MODE_NONE = 0;
    private static final int MODE_PENDING_LONG_PRESS = 1;
    private static final int MODE_DRAG_MOVE = 2;
    private static final int MODE_TRIM_LEFT = 3;
    private static final int MODE_TRIM_RIGHT = 4;

    private float pixelsPerSecond;
    private float minPps;
    private float maxPps;
    private double totalDurationSec = 0.0;
    private boolean isProgrammaticScroll = false;

    private final TextView timecodeView;
    private final RulerView rulerView;
    private final HorizontalScrollView rulerScroll;
    private final HorizontalScrollView tracksHScroll;
    private final ScrollView yScroll;
    private final LinearLayout tracksColumn;
    private final View leadingSpacerRuler;
    private final View trailingSpacerRuler;
    private final View leadingSpacerTracks;
    private final View trailingSpacerTracks;
    private final ScaleGestureDetector scaleDetector;
    private final Handler dragHandler = new Handler(Looper.getMainLooper());
    private Listener listener;

    private final List<TimelineClip> clips = new ArrayList<>();
    private final List<FilmstripView> clipViews = new ArrayList<>();
    private final List<TimelineClip> clipViewModels = new ArrayList<>();
    private String selectedClipId = "";

    // Active drag/trim state
    private int dragMode = MODE_NONE;
    private FilmstripView dragView = null;
    private TimelineClip dragClip = null;
    private float dragDownRawX = 0f;
    private float dragDownRawY = 0f;
    private double dragOrigStartSec = 0.0;
    private double dragOrigDurationSec = 0.0;
    private double dragOrigTrimStartSec = 0.0;
    private int dragOrigTrackIndex = 0;
    private double dragCurStartSec = 0.0;
    private double dragCurDurationSec = 0.0;
    private double dragCurTrimStartSec = 0.0;
    private int dragCurTrackIndex = 0;
    private double zoomAnchorSec = 0.0;
    private boolean pendingZoomScroll = false;
    private final Runnable longPressRunnable = () -> onLongPressTimeout();

    private void onLongPressTimeout() {
        if (dragMode == MODE_PENDING_LONG_PRESS && dragView != null) {
            dragMode = MODE_DRAG_MOVE;
            dragView.setAlpha(0.82f);
            dragView.setElevation(Theme.dp(getContext(), 6));
            if (tracksHScroll != null) tracksHScroll.requestDisallowInterceptTouchEvent(true);
            if (yScroll != null) yScroll.requestDisallowInterceptTouchEvent(true);
        }
    }

    public TimelineView(Context ctx) {
        super(ctx);
        float density = ctx.getResources().getDisplayMetrics().density;
        pixelsPerSecond = 68f * density;
        minPps = 12f * density;
        maxPps = 400f * density;
        setBackgroundColor(Color.parseColor(Theme.bg()));

        scaleDetector = new ScaleGestureDetector(ctx, this);

        LinearLayout rootCol = new LinearLayout(ctx);
        rootCol.setOrientation(LinearLayout.VERTICAL);

        // 1. Sticky Ruler Row (26dp): [Timecode] + [Zoomable Horizontal Ruler]
        FrameLayout stickyRulerHost = new FrameLayout(ctx);
        rulerScroll = new HorizontalScrollView(ctx);
        rulerScroll.setHorizontalScrollBarEnabled(false);

        LinearLayout rulerStrip = new LinearLayout(ctx);
        rulerStrip.setOrientation(LinearLayout.HORIZONTAL);
        leadingSpacerRuler = new View(ctx);
        rulerView = new RulerView(ctx);
        trailingSpacerRuler = new View(ctx);
        rulerStrip.addView(leadingSpacerRuler, new LinearLayout.LayoutParams(0, Theme.dp(ctx, 26)));
        rulerStrip.addView(rulerView, new LinearLayout.LayoutParams(400, Theme.dp(ctx, 26)));
        rulerStrip.addView(trailingSpacerRuler, new LinearLayout.LayoutParams(0, Theme.dp(ctx, 26)));
        rulerScroll.addView(rulerStrip);
        stickyRulerHost.addView(rulerScroll, new FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.MATCH_PARENT, Theme.dp(ctx, 26)
        ));

        timecodeView = new TextView(ctx);
        timecodeView.setTypeface(Theme.mono());
        timecodeView.setTextSize(10f);
        timecodeView.setTextColor(Color.parseColor(Theme.fg()));
        timecodeView.setBackgroundColor(Color.parseColor(Theme.bg()));
        timecodeView.setIncludeFontPadding(false);
        timecodeView.setGravity(Gravity.CENTER_VERTICAL);
        timecodeView.setPadding(Theme.dp(ctx, 10), 0, Theme.dp(ctx, 8), 0);
        timecodeView.setText("00:00 / 00:00");
        stickyRulerHost.addView(timecodeView, new FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.WRAP_CONTENT, Theme.dp(ctx, 26), Gravity.START | Gravity.CENTER_VERTICAL
        ));

        rootCol.addView(stickyRulerHost, new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT, Theme.dp(ctx, 26)
        ));

        // 2. Vertically Scrollable Tracks Area (Y-axis) + Horizontally Scrollable Clips (X-axis)
        yScroll = new ScrollView(ctx);
        yScroll.setVerticalScrollBarEnabled(false);
        yScroll.setFillViewport(true);

        FrameLayout tracksHost = new FrameLayout(ctx);

        tracksHScroll = new HorizontalScrollView(ctx);
        tracksHScroll.setHorizontalScrollBarEnabled(false);
        tracksHScroll.setFillViewport(true);

        LinearLayout hStrip = new LinearLayout(ctx);
        hStrip.setOrientation(LinearLayout.HORIZONTAL);
        leadingSpacerTracks = new View(ctx);
        tracksColumn = new LinearLayout(ctx);
        tracksColumn.setOrientation(LinearLayout.VERTICAL);
        trailingSpacerTracks = new View(ctx);

        hStrip.addView(leadingSpacerTracks, new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.MATCH_PARENT));
        hStrip.addView(tracksColumn, new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT
        ));
        hStrip.addView(trailingSpacerTracks, new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.MATCH_PARENT));
        tracksHScroll.addView(hStrip);
        tracksHost.addView(tracksHScroll, new FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT
        ));

        yScroll.addView(tracksHost);

        rootCol.addView(yScroll, new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT, 0, 1f
        ));

        addView(rootCol, new FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT
        ));

        // 3. Center-Pinned White Playhead
        View playhead = new View(ctx);
        playhead.setBackgroundColor(Color.parseColor(Theme.fg()));
        FrameLayout.LayoutParams phLp = new FrameLayout.LayoutParams(Theme.dp(ctx, 2), FrameLayout.LayoutParams.MATCH_PARENT, Gravity.CENTER_HORIZONTAL);
        phLp.topMargin = Theme.dp(ctx, 22);
        addView(playhead, phLp);

        tracksHScroll.setOnScrollChangeListener(this);
        rulerScroll.setOnScrollChangeListener(this);
    }

    @Override
    public void onScrollChange(View v, int scrollX, int scrollY, int oldX, int oldY) {
        if (v == rulerScroll) {
            if (tracksHScroll.getScrollX() != scrollX) {
                tracksHScroll.scrollTo(scrollX, 0);
            }
        } else {
            if (rulerScroll.getScrollX() != scrollX) {
                rulerScroll.scrollTo(scrollX, 0);
            }
        }
        int leadW = leadingSpacerTracks.getLayoutParams().width;
        for (int i = 0; i < clipViews.size(); i++) {
            FilmstripView fv = clipViews.get(i);
            TimelineClip c = clipViewModels.get(i);
            int clipLeft = (int) Math.round(c.startSec * pixelsPerSecond);
            fv.setStickyOffset((scrollX - leadW) - clipLeft);
        }
        if (!isProgrammaticScroll && !pendingZoomScroll && listener != null) {
            double sec = Math.max(0.0, Math.min(totalDurationSec, scrollX / (double) pixelsPerSecond));
            listener.onScrub(sec);
        }
    }

    @Override
    protected void onLayout(boolean changed, int left, int top, int right, int bottom) {
        super.onLayout(changed, left, top, right, bottom);
        if (changed) {
            updateDimensions();
        }
        if (pendingZoomScroll) {
            pendingZoomScroll = false;
            scrollToTime(zoomAnchorSec);
        }
    }

    @Override
    public boolean dispatchTouchEvent(MotionEvent ev) {
        scaleDetector.onTouchEvent(ev);
        if (ev.getPointerCount() >= 2 || scaleDetector.isInProgress()) {
            cancelClipDrag();
            tracksHScroll.requestDisallowInterceptTouchEvent(true);
            rulerScroll.requestDisallowInterceptTouchEvent(true);
            yScroll.requestDisallowInterceptTouchEvent(true);
        }
        return super.dispatchTouchEvent(ev);
    }

    @Override
    public boolean onInterceptTouchEvent(MotionEvent ev) {
        scaleDetector.onTouchEvent(ev);
        if (ev.getPointerCount() >= 2 || scaleDetector.isInProgress()) {
            return true;
        }
        return super.onInterceptTouchEvent(ev);
    }

    @Override
    public boolean onTouchEvent(MotionEvent ev) {
        scaleDetector.onTouchEvent(ev);
        return true;
    }

    private void cancelClipDrag() {
        dragHandler.removeCallbacks(longPressRunnable);
        if (dragView != null) {
            dragView.setAlpha(1.0f);
            dragView.setElevation(0f);
            dragView.setTranslationY(0f);
        }
        dragMode = MODE_NONE;
        dragView = null;
        dragClip = null;
    }

    public void setListener(Listener l) {
        this.listener = l;
    }

    public void setClips(List<TimelineClip> newClips, String selectedId, double totalDurationSec) {
        cancelClipDrag();
        this.clips.clear();
        if (newClips != null) {
            this.clips.addAll(newClips);
        }
        this.selectedClipId = selectedId != null ? selectedId : "";
        this.totalDurationSec = Math.max(0.0, totalDurationSec);
        rebuildTrackRows();
        updateDimensions();
    }

    public void setClipSelected(String clipId) {
        this.selectedClipId = clipId != null ? clipId : "";
        for (int i = 0; i < clipViews.size(); i++) {
            clipViews.get(i).setClipSelected(clipViewModels.get(i).id.equals(this.selectedClipId));
        }
    }

    private void rebuildTrackRows() {
        tracksColumn.removeAllViews();
        clipViews.clear();
        clipViewModels.clear();
        if (clips.isEmpty()) {
            return;
        }

        int maxTrack = 0;
        for (TimelineClip c : clips) {
            if (c.trackIndex > maxTrack) {
                maxTrack = c.trackIndex;
            }
        }

        Context ctx = getContext();
        int minPillW = Theme.dp(ctx, 24);
        int contentW = Math.max(Theme.dp(ctx, 120), (int) Math.round(Math.max(1.0, totalDurationSec) * pixelsPerSecond));

        for (int t = 0; t <= maxTrack; t++) {
            boolean hasTrackClips = false;
            for (TimelineClip c : clips) {
                if (c.trackIndex == t) {
                    hasTrackClips = true;
                    break;
                }
            }
            if (!hasTrackClips && t > 0) {
                continue;
            }

            int rowH = t == 0 ? Theme.dp(ctx, 50) : Theme.dp(ctx, 42);
            int pillH = t == 0 ? Theme.dp(ctx, 42) : Theme.dp(ctx, 34);
            FrameLayout rowFrame = new FrameLayout(ctx);
            rowFrame.setPadding(0, Theme.dp(ctx, 4), 0, Theme.dp(ctx, 4));

            for (TimelineClip c : clips) {
                if (c.trackIndex != t) continue;
                FilmstripView fv = new FilmstripView(ctx);
                fv.setTrackAccent(c.trackIndex);
                fv.setClip(c.path, c.name, c.durationSec);
                fv.setClipSelected(c.id.equals(this.selectedClipId));
                attachClipTouchHandler(fv, c);

                int leftPx = Math.max(0, (int) Math.round(c.startSec * pixelsPerSecond));
                int wPx = Math.max(minPillW, (int) Math.round(c.durationSec * pixelsPerSecond));
                FrameLayout.LayoutParams lp = new FrameLayout.LayoutParams(wPx, pillH);
                lp.leftMargin = leftPx;
                lp.gravity = Gravity.CENTER_VERTICAL;
                rowFrame.addView(fv, lp);

                clipViews.add(fv);
                clipViewModels.add(c);
            }

            tracksColumn.addView(rowFrame, new LinearLayout.LayoutParams(contentW, rowH));
        }
    }

    private void attachClipTouchHandler(FilmstripView fv, TimelineClip c) {
        fv.setOnTouchListener((v, ev) -> {
            if (ev.getPointerCount() >= 2 || scaleDetector.isInProgress()) {
                cancelClipDrag();
                return false;
            }
            int action = ev.getActionMasked();
            float slop = Theme.dp(getContext(), 8);
            if (action == MotionEvent.ACTION_DOWN) {
                dragHandler.removeCallbacks(longPressRunnable);
                dragView = fv;
                dragClip = c;
                dragDownRawX = ev.getRawX();
                dragDownRawY = ev.getRawY();
                dragOrigStartSec = c.startSec;
                dragOrigDurationSec = c.durationSec;
                dragOrigTrimStartSec = c.trimStartSec;
                dragOrigTrackIndex = c.trackIndex;
                dragCurStartSec = c.startSec;
                dragCurDurationSec = c.durationSec;
                dragCurTrimStartSec = c.trimStartSec;
                dragCurTrackIndex = c.trackIndex;

                if (fv.isInLeftHandle(ev.getX())) {
                    dragMode = MODE_TRIM_LEFT;
                    tracksHScroll.requestDisallowInterceptTouchEvent(true);
                    yScroll.requestDisallowInterceptTouchEvent(true);
                } else if (fv.isInRightHandle(ev.getX())) {
                    dragMode = MODE_TRIM_RIGHT;
                    tracksHScroll.requestDisallowInterceptTouchEvent(true);
                    yScroll.requestDisallowInterceptTouchEvent(true);
                } else {
                    dragMode = MODE_PENDING_LONG_PRESS;
                    dragHandler.postDelayed(longPressRunnable, 200L);
                }
                return true;
            } else if (action == MotionEvent.ACTION_MOVE) {
                if (dragView != fv) return false;
                float dx = ev.getRawX() - dragDownRawX;
                float dy = ev.getRawY() - dragDownRawY;
                if (dragMode == MODE_PENDING_LONG_PRESS) {
                    if (Math.hypot(dx, dy) > slop) {
                        dragHandler.removeCallbacks(longPressRunnable);
                        dragMode = MODE_NONE;
                        return false;
                    }
                    return true;
                }
                if (dragMode == MODE_DRAG_MOVE) {
                    double rawStart = Math.max(0.0, dragOrigStartSec + dx / (double) pixelsPerSecond);
                    dragCurStartSec = snapTime(rawStart, c.id);
                    int rowStep = Math.round(dy / (float) Theme.dp(getContext(), 44));
                    dragCurTrackIndex = Math.max(0, dragOrigTrackIndex + rowStep);

                    FrameLayout.LayoutParams lp = (FrameLayout.LayoutParams) fv.getLayoutParams();
                    lp.leftMargin = Math.max(0, (int) Math.round(dragCurStartSec * pixelsPerSecond));
                    fv.setLayoutParams(lp);
                    fv.setTranslationY((dragCurTrackIndex - dragOrigTrackIndex) * Theme.dp(getContext(), 44));
                    return true;
                }
                if (dragMode == MODE_TRIM_LEFT) {
                    double deltaSec = dx / (double) pixelsPerSecond;
                    double maxAdvance = dragOrigDurationSec - 0.2;
                    double minAdvance = -dragOrigTrimStartSec;
                    if (deltaSec < minAdvance) deltaSec = minAdvance;
                    if (deltaSec > maxAdvance) deltaSec = maxAdvance;
                    dragCurStartSec = Math.max(0.0, dragOrigStartSec + deltaSec);
                    double applied = dragCurStartSec - dragOrigStartSec;
                    dragCurDurationSec = Math.max(0.2, dragOrigDurationSec - applied);
                    dragCurTrimStartSec = Math.max(0.0, dragOrigTrimStartSec + applied);

                    FrameLayout.LayoutParams lp = (FrameLayout.LayoutParams) fv.getLayoutParams();
                    lp.leftMargin = Math.max(0, (int) Math.round(dragCurStartSec * pixelsPerSecond));
                    lp.width = Math.max(Theme.dp(getContext(), 24), (int) Math.round(dragCurDurationSec * pixelsPerSecond));
                    fv.setLayoutParams(lp);
                    return true;
                }
                if (dragMode == MODE_TRIM_RIGHT) {
                    double deltaSec = dx / (double) pixelsPerSecond;
                    double maxDur = c.isImage ? 60.0 : Math.max(0.2, c.mediaDurationSec - dragOrigTrimStartSec);
                    dragCurDurationSec = Math.max(0.2, Math.min(maxDur, dragOrigDurationSec + deltaSec));

                    FrameLayout.LayoutParams lp = (FrameLayout.LayoutParams) fv.getLayoutParams();
                    lp.width = Math.max(Theme.dp(getContext(), 24), (int) Math.round(dragCurDurationSec * pixelsPerSecond));
                    fv.setLayoutParams(lp);
                    return true;
                }
            } else if (action == MotionEvent.ACTION_UP || action == MotionEvent.ACTION_CANCEL) {
                dragHandler.removeCallbacks(longPressRunnable);
                int finishedMode = dragMode;
                fv.setAlpha(1.0f);
                fv.setElevation(0f);
                fv.setTranslationY(0f);
                dragMode = MODE_NONE;
                dragView = null;
                dragClip = null;
                if (action == MotionEvent.ACTION_UP && listener != null) {
                    if (finishedMode == MODE_PENDING_LONG_PRESS) {
                        listener.onClipClicked(c.id);
                    } else if (finishedMode == MODE_DRAG_MOVE) {
                        listener.onClipMoved(c.id, dragCurTrackIndex, dragCurStartSec);
                    } else if (finishedMode == MODE_TRIM_LEFT || finishedMode == MODE_TRIM_RIGHT) {
                        listener.onClipTrimmed(c.id, dragCurStartSec, dragCurDurationSec, dragCurTrimStartSec);
                    }
                }
                return true;
            }
            return false;
        });
    }

    private double snapTime(double candidateSec, String ignoreClipId) {
        double thresholdSec = Theme.dp(getContext(), 10) / (double) pixelsPerSecond;
        double best = candidateSec;
        double bestDist = thresholdSec;

        if (Math.abs(candidateSec) < bestDist) {
            best = 0.0;
            bestDist = Math.abs(candidateSec);
        }
        double playheadSec = tracksHScroll.getScrollX() / (double) pixelsPerSecond;
        if (Math.abs(candidateSec - playheadSec) < bestDist) {
            best = playheadSec;
            bestDist = Math.abs(candidateSec - playheadSec);
        }
        for (TimelineClip other : clips) {
            if (other.id.equals(ignoreClipId)) continue;
            if (Math.abs(candidateSec - other.startSec) < bestDist) {
                best = other.startSec;
                bestDist = Math.abs(candidateSec - other.startSec);
            }
            double end = other.startSec + other.durationSec;
            if (Math.abs(candidateSec - end) < bestDist) {
                best = end;
                bestDist = Math.abs(candidateSec - end);
            }
        }
        return best;
    }

    public void setTimecode(double sec) {
        int curSec = Math.max(0, (int) Math.floor(sec));
        int totSec = Math.max(0, (int) Math.round(totalDurationSec));
        String cur = String.format(Locale.US, "%02d:%02d", curSec / 60, curSec % 60);
        String tot = String.format(Locale.US, "%02d:%02d", totSec / 60, totSec % 60);
        timecodeView.setText(cur + " / " + tot);
    }

    public void scrollToTime(double sec) {
        isProgrammaticScroll = true;
        int x = Math.max(0, (int) Math.round(sec * pixelsPerSecond));
        tracksHScroll.scrollTo(x, 0);
        rulerScroll.scrollTo(x, 0);
        isProgrammaticScroll = false;
    }

    private void updateDimensions() {
        int halfW = Math.max(100, getWidth() / 2);
        double effectiveDur = Math.max(1.0, totalDurationSec);
        int contentW = Math.max(Theme.dp(getContext(), 120), (int) Math.round(effectiveDur * pixelsPerSecond));

        leadingSpacerRuler.getLayoutParams().width = halfW;
        trailingSpacerRuler.getLayoutParams().width = halfW;
        rulerView.getLayoutParams().width = contentW;
        rulerView.requestLayout();

        leadingSpacerTracks.getLayoutParams().width = halfW;
        trailingSpacerTracks.getLayoutParams().width = halfW;

        for (int i = 0; i < tracksColumn.getChildCount(); i++) {
            View row = tracksColumn.getChildAt(i);
            row.getLayoutParams().width = contentW;
            row.requestLayout();
        }
        int minPillW = Theme.dp(getContext(), 24);
        for (int i = 0; i < clipViews.size(); i++) {
            FilmstripView fv = clipViews.get(i);
            TimelineClip c = clipViewModels.get(i);
            FrameLayout.LayoutParams lp = (FrameLayout.LayoutParams) fv.getLayoutParams();
            lp.leftMargin = Math.max(0, (int) Math.round(c.startSec * pixelsPerSecond));
            lp.width = Math.max(minPillW, (int) Math.round(c.durationSec * pixelsPerSecond));
            fv.setLayoutParams(lp);
        }
        rulerView.setParams(pixelsPerSecond, effectiveDur);
    }

    @Override
    public boolean onScaleBegin(ScaleGestureDetector detector) {
        zoomAnchorSec = tracksHScroll.getScrollX() / (double) pixelsPerSecond;
        return true;
    }

    @Override
    public boolean onScale(ScaleGestureDetector detector) {
        float factor = detector.getScaleFactor();
        if (!Float.isFinite(factor) || factor <= 0f) return false;
        pixelsPerSecond = Math.max(minPps, Math.min(maxPps, pixelsPerSecond * factor));
        pendingZoomScroll = true;
        updateDimensions();
        return true;
    }

    @Override
    public void onScaleEnd(ScaleGestureDetector detector) {
        pendingZoomScroll = false;
        scrollToTime(zoomAnchorSec);
    }
}
