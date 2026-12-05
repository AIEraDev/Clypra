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
import java.util.Locale;

/**
 * Desktop-inspired 2D-scrollable, pinch-zoomable timeline with sticky ruler and center playhead.
 */
public class TimelineView extends FrameLayout implements ScaleGestureDetector.OnScaleGestureListener, View.OnScrollChangeListener {
    public interface Listener {
        void onScrub(double timeSec);
        void onClipClicked();
        void onAddClipClicked();
        void onAddTextClicked();
        void onMuteToggled(boolean muted);
    }

    private float pixelsPerSecond;
    private float minPps;
    private float maxPps;
    private double totalDurationSec = 5.0;
    private boolean isProgrammaticScroll = false;
    private boolean isMuted = false;

    private final TextView timecodeView;
    private final RulerView rulerView;
    private final HorizontalScrollView rulerScroll;
    private final HorizontalScrollView tracksHScroll;
    private final LinearLayout tracksColumn;
    private final TextView videoClipPill;
    private final TextView textTrackPill;
    private final View leadingSpacerRuler;
    private final View trailingSpacerRuler;
    private final View leadingSpacerTracks;
    private final View trailingSpacerTracks;
    private final ScaleGestureDetector scaleDetector;
    private Listener listener;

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
        timecodeView.setBackgroundColor(Color.parseColor(Theme.isDark ? "#CC0D0F14" : "#CCF4F6F8"));
        timecodeView.setPadding(Theme.dp(ctx, 10), Theme.dp(ctx, 4), Theme.dp(ctx, 8), Theme.dp(ctx, 4));
        timecodeView.setText("00:00.00 / 00:00.00");
        stickyRulerHost.addView(timecodeView, new FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.WRAP_CONTENT, Theme.dp(ctx, 26), Gravity.START | Gravity.CENTER_VERTICAL
        ));

        rootCol.addView(stickyRulerHost, new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT, Theme.dp(ctx, 26)
        ));

        // 2. Vertically Scrollable Tracks Area (Y-axis) + Horizontally Scrollable Clips (X-axis)
        ScrollView yScroll = new ScrollView(ctx);
        yScroll.setVerticalScrollBarEnabled(false);

        FrameLayout tracksHost = new FrameLayout(ctx);

        tracksHScroll = new HorizontalScrollView(ctx);
        tracksHScroll.setHorizontalScrollBarEnabled(false);

        LinearLayout hStrip = new LinearLayout(ctx);
        hStrip.setOrientation(LinearLayout.HORIZONTAL);
        leadingSpacerTracks = new View(ctx);
        tracksColumn = new LinearLayout(ctx);
        tracksColumn.setOrientation(LinearLayout.VERTICAL);
        trailingSpacerTracks = new View(ctx);

        // Video Clip Row (56dp): [Clip] [+]
        LinearLayout videoRow = new LinearLayout(ctx);
        videoRow.setOrientation(LinearLayout.HORIZONTAL);
        videoRow.setGravity(Gravity.CENTER_VERTICAL);
        videoRow.setPadding(0, Theme.dp(ctx, 4), 0, Theme.dp(ctx, 4));

        videoClipPill = new TextView(ctx);
        videoClipPill.setTextColor(Color.WHITE);
        videoClipPill.setTextSize(11f);
        videoClipPill.setBackground(Theme.roundedRect(ctx, "#28477F", "#33559E", 6));
        videoClipPill.setPadding(Theme.dp(ctx, 8), Theme.dp(ctx, 6), Theme.dp(ctx, 8), Theme.dp(ctx, 6));
        videoClipPill.setVisibility(View.INVISIBLE);
        videoClipPill.setOnClickListener(v -> {
            if (listener != null) listener.onClipClicked();
        });
        videoRow.addView(videoClipPill, new LinearLayout.LayoutParams(400, Theme.dp(ctx, 42)));

        TextView addPlus = new TextView(ctx);
        addPlus.setText("+");
        addPlus.setTextColor(Color.parseColor("#0B0E12"));
        addPlus.setTextSize(18f);
        addPlus.setTypeface(Theme.fontBold());
        addPlus.setGravity(Gravity.CENTER);
        addPlus.setBackground(Theme.roundedRect(ctx, "#FFFFFF", null, 6));
        addPlus.setOnClickListener(v -> {
            if (listener != null) listener.onAddClipClicked();
        });
        LinearLayout.LayoutParams pLp = new LinearLayout.LayoutParams(Theme.dp(ctx, 32), Theme.dp(ctx, 32));
        pLp.leftMargin = Theme.dp(ctx, 8);
        videoRow.addView(addPlus, pLp);

        tracksColumn.addView(videoRow, new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.WRAP_CONTENT, Theme.dp(ctx, 56)
        ));

        hStrip.addView(leadingSpacerTracks, new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.MATCH_PARENT));
        hStrip.addView(tracksColumn, new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT
        ));
        hStrip.addView(trailingSpacerTracks, new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.MATCH_PARENT));
        tracksHScroll.addView(hStrip);
        tracksHost.addView(tracksHScroll, new FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.WRAP_CONTENT
        ));

        // Sticky Left Controls Column (stays pinned at left edge, never overflows off-screen)
        LinearLayout stickyLeftCol = new LinearLayout(ctx);
        stickyLeftCol.setOrientation(LinearLayout.VERTICAL);
        stickyLeftCol.setBackgroundColor(Color.parseColor(Theme.isDark ? "#E60D0F14" : "#E6F4F6F8"));
        stickyLeftCol.setPadding(Theme.dp(ctx, 10), Theme.dp(ctx, 7), Theme.dp(ctx, 8), Theme.dp(ctx, 4));

        final TextView muteBtn = new TextView(ctx);
        muteBtn.setText("Mute");
        muteBtn.setTextColor(Color.parseColor(Theme.muted()));
        muteBtn.setTextSize(10f);
        muteBtn.setGravity(Gravity.CENTER);
        muteBtn.setBackground(Theme.roundedRect(ctx, Theme.cardRaised(), Theme.border(), 6));
        muteBtn.setOnClickListener(v -> {
            isMuted = !isMuted;
            muteBtn.setText(isMuted ? "Muted" : "Mute");
            if (listener != null) listener.onMuteToggled(isMuted);
        });
        LinearLayout.LayoutParams mLp = new LinearLayout.LayoutParams(Theme.dp(ctx, 42), Theme.dp(ctx, 42));
        mLp.bottomMargin = Theme.dp(ctx, 7);
        stickyLeftCol.addView(muteBtn, mLp);

        TextView addAudio = new TextView(ctx);
        addAudio.setText("+ Add audio");
        addAudio.setTextColor(Color.parseColor("#9AA3B5"));
        addAudio.setTextSize(12f);
        addAudio.setGravity(Gravity.CENTER_VERTICAL);
        stickyLeftCol.addView(addAudio, new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.WRAP_CONTENT, Theme.dp(ctx, 32)
        ));

        textTrackPill = new TextView(ctx);
        textTrackPill.setText("+ Add text");
        textTrackPill.setTextColor(Color.parseColor("#9AA3B5"));
        textTrackPill.setTextSize(12f);
        textTrackPill.setGravity(Gravity.CENTER_VERTICAL);
        textTrackPill.setOnClickListener(v -> {
            if (listener != null) listener.onAddTextClicked();
        });
        stickyLeftCol.addView(textTrackPill, new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.WRAP_CONTENT, Theme.dp(ctx, 32)
        ));

        tracksHost.addView(stickyLeftCol, new FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.WRAP_CONTENT, FrameLayout.LayoutParams.WRAP_CONTENT, Gravity.START | Gravity.TOP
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
    }

    @Override
    public void onScrollChange(View v, int scrollX, int scrollY, int oldX, int oldY) {
        rulerScroll.scrollTo(scrollX, 0);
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

    public void setClipInfo(String name, double durationSec, boolean hasClip) {
        this.totalDurationSec = Math.max(1.0, durationSec);
        videoClipPill.setText(name);
        videoClipPill.setVisibility(hasClip ? View.VISIBLE : View.INVISIBLE);
        updateDimensions();
    }

    public void setClipSelected(boolean selected) {
        videoClipPill.setBackground(Theme.roundedRect(
            getContext(), "#28477F", selected ? "#FFFFFF" : "#33559E", 6
        ));
    }

    public void setTextTrackLabel(String text) {
        textTrackPill.setText(text == null || text.isEmpty() ? "+ Add text" : text);
    }

    public void setTimecode(double sec) {
        String cur = String.format(Locale.US, "00:%05.2f", sec);
        String tot = String.format(Locale.US, "00:%05.2f", totalDurationSec);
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
        int contentW = Math.max(Theme.dp(getContext(), 120), (int) Math.round(totalDurationSec * pixelsPerSecond));

        leadingSpacerRuler.getLayoutParams().width = halfW;
        trailingSpacerRuler.getLayoutParams().width = halfW;
        rulerView.getLayoutParams().width = contentW;
        rulerView.requestLayout();

        leadingSpacerTracks.getLayoutParams().width = halfW;
        trailingSpacerTracks.getLayoutParams().width = halfW;
        videoClipPill.getLayoutParams().width = contentW;
        videoClipPill.requestLayout();
        rulerView.setParams(pixelsPerSecond, totalDurationSec);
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
