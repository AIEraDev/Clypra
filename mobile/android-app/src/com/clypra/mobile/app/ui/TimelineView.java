package com.clypra.mobile.app.ui;

import android.content.Context;
import android.graphics.Color;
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
import java.util.Collections;
import java.util.List;
import java.util.Locale;

/**
 * Desktop-inspired 2D-scrollable, pinch-zoomable multi-track timeline with sticky ruler and center playhead.
 */
public class TimelineView extends FrameLayout implements ScaleGestureDetector.OnScaleGestureListener, View.OnScrollChangeListener {
    public interface Listener {
        void onScrub(double timeSec);
        void onClipClicked(String clipId);
        void onAddClipClicked();
        void onAddTextClicked();
        void onMuteToggled(boolean muted);
    }

    private float pixelsPerSecond;
    private float minPps;
    private float maxPps;
    private double totalDurationSec = 0.0;
    private boolean isProgrammaticScroll = false;

    private final TextView timecodeView;
    private final RulerView rulerView;
    private final HorizontalScrollView rulerScroll;
    private final HorizontalScrollView tracksHScroll;
    private final LinearLayout tracksColumn;
    private final View leadingSpacerRuler;
    private final View trailingSpacerRuler;
    private final View leadingSpacerTracks;
    private final View trailingSpacerTracks;
    private final ScaleGestureDetector scaleDetector;
    private Listener listener;

    private final List<TimelineClip> clips = new ArrayList<>();
    private final List<FilmstripView> clipViews = new ArrayList<>();
    private final List<TimelineClip> clipViewModels = new ArrayList<>();
    private String selectedClipId = "";

    public TimelineView(Context ctx) {
        super(ctx);
        float density = ctx.getResources().getDisplayMetrics().density;
        pixelsPerSecond = 68f * density;
        minPps = 20f * density;
        maxPps = 260f * density;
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
        ScrollView yScroll = new ScrollView(ctx);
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
        if (!isProgrammaticScroll && listener != null) {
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
    }

    @Override
    public boolean dispatchTouchEvent(MotionEvent ev) {
        scaleDetector.onTouchEvent(ev);
        if (ev.getPointerCount() >= 2 || scaleDetector.isInProgress()) {
            tracksHScroll.requestDisallowInterceptTouchEvent(true);
            rulerScroll.requestDisallowInterceptTouchEvent(true);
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

    public void setListener(Listener l) {
        this.listener = l;
    }

    public void setClips(List<TimelineClip> newClips, String selectedId, double totalDurationSec) {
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
                final String clipId = c.id;
                fv.setOnClickListener(v -> {
                    if (listener != null) listener.onClipClicked(clipId);
                });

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
    public boolean onScale(ScaleGestureDetector detector) {
        double anchorSec = tracksHScroll.getScrollX() / (double) pixelsPerSecond;
        pixelsPerSecond = Math.max(minPps, Math.min(maxPps, pixelsPerSecond * detector.getScaleFactor()));
        updateDimensions();
        scrollToTime(anchorSec);
        return true;
    }

    @Override public boolean onScaleBegin(ScaleGestureDetector detector) { return true; }
    @Override public void onScaleEnd(ScaleGestureDetector detector) {}
}
