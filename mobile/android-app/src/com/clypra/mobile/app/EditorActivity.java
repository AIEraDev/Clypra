package com.clypra.mobile.app;

import android.app.Activity;
import android.content.Intent;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.media.MediaMetadataRetriever;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.text.SpannableString;
import android.text.Spanned;
import android.text.style.ForegroundColorSpan;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.MotionEvent;
import android.view.SurfaceHolder;
import android.view.SurfaceView;
import android.view.View;
import android.widget.FrameLayout;
import android.widget.HorizontalScrollView;
import android.widget.LinearLayout;
import android.widget.TextView;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;

public class EditorActivity extends Activity implements SurfaceHolder.Callback, Runnable {
    private static final int PICK_VIDEO_REQ = 1001;
    private static final int FPS = 30;
    private static final int TOTAL_FRAMES = 150; // 5.0s @ 30fps

    private final ClypraEngine engine = new ClypraEngine();
    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private final ExecutorService renderExecutor = Executors.newSingleThreadExecutor();
    private final AtomicBoolean renderInFlight = new AtomicBoolean(false);

    private SurfaceView surfaceView;
    private FrameLayout previewContainer;
    private TextView timecodeView;
    private TextView clipBadgeView;
    private TextView playPauseBtn;
    private FrameLayout timelineArea;
    private View playheadLine;
    private View playheadKnob;
    private LinearLayout defaultToolbar;
    private LinearLayout clipToolbar;
    private LinearLayout videoTrackContainer;
    private TextView videoClipPill;
    private boolean clipSelected = false;

    private String currentVideoPath = "";
    private String currentVideoName = "sample.mov";
    private float videoAspect = 16f / 9f;
    private int currentFrame = 0;
    private long generation = 1L;
    private boolean isPlaying = false;
    private boolean surfaceReady = false;

    private int dp(int value) {
        return Math.round(TypedValue.applyDimension(
            TypedValue.COMPLEX_UNIT_DIP, value, getResources().getDisplayMetrics()
        ));
    }

    private GradientDrawable roundedRect(String fillHex, String strokeHex, int radiusDp) {
        GradientDrawable d = new GradientDrawable();
        d.setColor(Color.parseColor(fillHex));
        d.setCornerRadius(dp(radiusDp));
        if (strokeHex != null) {
            d.setStroke(dp(1), Color.parseColor(strokeHex));
        }
        return d;
    }

    @Override
    public void run() {
        if (!isPlaying) {
            return;
        }
        currentFrame = (currentFrame + 1) % TOTAL_FRAMES;
        updatePlayheadPosition();
        renderCurrentFrame();
        mainHandler.postDelayed(this, 33L);
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        currentVideoPath = copyAssetToFiles("test-effect-fixture.mov");
        updateVideoMetadata(currentVideoPath);
        engine.create();

        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setBackgroundColor(Color.parseColor("#0D0F14"));
        root.setPadding(0, dp(28), 0, 0);

        // 1. Top Bar (56dp)
        LinearLayout topBar = new LinearLayout(this);
        topBar.setOrientation(LinearLayout.HORIZONTAL);
        topBar.setGravity(Gravity.CENTER_VERTICAL);
        topBar.setPadding(dp(4), 0, dp(12), 0);
        topBar.setLayoutParams(new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT, dp(56)
        ));

        TextView backBtn = new TextView(this);
        backBtn.setText("\u2039");
        backBtn.setTextColor(Color.parseColor("#E8EAF0"));
        backBtn.setTextSize(26f);
        backBtn.setGravity(Gravity.CENTER);
        backBtn.setOnClickListener(v -> finish());
        topBar.addView(backBtn, new LinearLayout.LayoutParams(dp(44), dp(44)));

        TextView title = new TextView(this);
        title.setText("Untitled project");
        title.setTextColor(Color.parseColor("#E8EAF0"));
        title.setTextSize(15f);
        title.setTypeface(Typeface.DEFAULT_BOLD);
        topBar.addView(title, new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f));

        TextView diagBtn = new TextView(this);
        diagBtn.setText("\u223F");
        diagBtn.setTextColor(Color.parseColor("#9AA3B5"));
        diagBtn.setTextSize(18f);
        diagBtn.setGravity(Gravity.CENTER);
        topBar.addView(diagBtn, new LinearLayout.LayoutParams(dp(44), dp(44)));

        TextView exportBtn = new TextView(this);
        exportBtn.setText("Export");
        exportBtn.setTextColor(Color.parseColor("#0B1020"));
        exportBtn.setTextSize(14f);
        exportBtn.setTypeface(Typeface.DEFAULT_BOLD);
        exportBtn.setGravity(Gravity.CENTER);
        exportBtn.setBackground(roundedRect("#5B8CFF", null, 22));
        exportBtn.setPadding(dp(18), 0, dp(18), 0);
        topBar.addView(exportBtn, new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.WRAP_CONTENT, dp(40)
        ));

        root.addView(topBar);

        // 2. Preview Area (#07080B)
        previewContainer = new FrameLayout(this);
        previewContainer.setBackgroundColor(Color.parseColor("#07080B"));

        surfaceView = new SurfaceView(this);
        surfaceView.getHolder().addCallback(this);
        previewContainer.addView(surfaceView, new FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT, Gravity.CENTER
        ));

        TextView previewBadge = new TextView(this);
        previewBadge.setText("Preview \u00B7 16:9");
        previewBadge.setTextColor(Color.parseColor("#9AA3B5"));
        previewBadge.setTextSize(11f);
        previewBadge.setTypeface(Typeface.MONOSPACE);
        FrameLayout.LayoutParams badgeLp = new FrameLayout.LayoutParams(
            LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT, Gravity.BOTTOM | Gravity.START
        );
        badgeLp.setMargins(dp(10), 0, 0, dp(8));
        previewContainer.addView(previewBadge, badgeLp);

        root.addView(previewContainer, new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT, 0, 1f
        ));

        previewContainer.addOnLayoutChangeListener((v, l, t, r, b, ol, ot, or, ob) -> {
            int w = r - l;
            int h = b - t;
            if (w > 0 && h > 0) {
                fitSurfaceToAspect(w, h, videoAspect);
            }
        });

        // 3. Transport Bar (60dp)
        LinearLayout transport = new LinearLayout(this);
        transport.setOrientation(LinearLayout.HORIZONTAL);
        transport.setGravity(Gravity.CENTER_VERTICAL);
        transport.setPadding(dp(16), 0, dp(8), 0);
        transport.setLayoutParams(new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT, dp(60)
        ));

        timecodeView = new TextView(this);
        timecodeView.setTypeface(Typeface.MONOSPACE);
        timecodeView.setTextSize(13f);
        updateTimecodeText(0.0);
        transport.addView(timecodeView, new LinearLayout.LayoutParams(
            0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f
        ));

        LinearLayout centerBtns = new LinearLayout(this);
        centerBtns.setOrientation(LinearLayout.HORIZONTAL);
        centerBtns.setGravity(Gravity.CENTER_VERTICAL);

        TextView prevBtn = new TextView(this);
        prevBtn.setText("|\u25C0");
        prevBtn.setTextColor(Color.parseColor("#E8EAF0"));
        prevBtn.setTextSize(15f);
        prevBtn.setGravity(Gravity.CENTER);
        prevBtn.setOnClickListener(v -> {
            pausePlayback();
            currentFrame = (currentFrame - 1 + TOTAL_FRAMES) % TOTAL_FRAMES;
            updatePlayheadPosition();
            renderCurrentFrame();
        });
        centerBtns.addView(prevBtn, new LinearLayout.LayoutParams(dp(44), dp(44)));

        playPauseBtn = new TextView(this);
        playPauseBtn.setText("\u25B6");
        playPauseBtn.setTextColor(Color.parseColor("#0B1020"));
        playPauseBtn.setTextSize(18f);
        playPauseBtn.setGravity(Gravity.CENTER);
        playPauseBtn.setBackground(roundedRect("#5B8CFF", null, 24));
        playPauseBtn.setOnClickListener(v -> togglePlayback());
        LinearLayout.LayoutParams ppLp = new LinearLayout.LayoutParams(dp(48), dp(48));
        ppLp.setMargins(dp(4), 0, dp(4), 0);
        centerBtns.addView(playPauseBtn, ppLp);

        TextView nextBtn = new TextView(this);
        nextBtn.setText("\u25B6|");
        nextBtn.setTextColor(Color.parseColor("#E8EAF0"));
        nextBtn.setTextSize(15f);
        nextBtn.setGravity(Gravity.CENTER);
        nextBtn.setOnClickListener(v -> {
            pausePlayback();
            currentFrame = (currentFrame + 1) % TOTAL_FRAMES;
            updatePlayheadPosition();
            renderCurrentFrame();
        });
        centerBtns.addView(nextBtn, new LinearLayout.LayoutParams(dp(44), dp(44)));

        transport.addView(centerBtns);

        LinearLayout rightWrap = new LinearLayout(this);
        rightWrap.setGravity(Gravity.END | Gravity.CENTER_VERTICAL);
        TextView undoBtn = new TextView(this);
        undoBtn.setText("\u21BA");
        undoBtn.setTextColor(Color.parseColor("#E8EAF0"));
        undoBtn.setTextSize(20f);
        undoBtn.setGravity(Gravity.CENTER);
        rightWrap.addView(undoBtn, new LinearLayout.LayoutParams(dp(44), dp(44)));
        transport.addView(rightWrap, new LinearLayout.LayoutParams(
            0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f
        ));

        root.addView(transport);

        // 4. Multi-Track Timeline (280dp)
        View tlTopBorder = new View(this);
        tlTopBorder.setBackgroundColor(Color.parseColor("#2A3140"));
        root.addView(tlTopBorder, new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT, dp(1)
        ));

        timelineArea = new FrameLayout(this);
        timelineArea.setBackgroundColor(Color.parseColor("#0D0F14"));
        timelineArea.setLayoutParams(new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT, dp(264)
        ));

        LinearLayout tracksCol = new LinearLayout(this);
        tracksCol.setOrientation(LinearLayout.VERTICAL);

        // Time ruler (28dp)
        LinearLayout ruler = new LinearLayout(this);
        ruler.setOrientation(LinearLayout.HORIZONTAL);
        ruler.setGravity(Gravity.CENTER_VERTICAL);
        ruler.setPadding(dp(44), 0, dp(12), 0);
        String[] ticks = {"0:00", "0:01", "0:02", "0:03", "0:04"};
        for (String t : ticks) {
            TextView tv = new TextView(this);
            tv.setText(t);
            tv.setTextColor(Color.parseColor("#9AA3B5"));
            tv.setTextSize(10f);
            tv.setTypeface(Typeface.MONOSPACE);
            ruler.addView(tv, new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f));
        }
        tracksCol.addView(ruler, new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT, dp(28)
        ));

        View rulerBorder = new View(this);
        rulerBorder.setBackgroundColor(Color.parseColor("#2A3140"));
        tracksCol.addView(rulerBorder, new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT, dp(1)
        ));

        // Track 1: Text
        tracksCol.addView(makeTrackRow("T", "Your text", "#5B3F99", "#8C6BD6", dp(70), dp(140)));
        // Track 2: Overlay
        tracksCol.addView(makeTrackRow("\u25EB", "reaction.mp4", "#2A6B5B", "#4FB39A", dp(105), dp(105)));
        // Track 3: Video
        LinearLayout videoRow = makeTrackRow("\u25A6", currentVideoName, "#28477F", "#33559E", 0, LinearLayout.LayoutParams.MATCH_PARENT);
        videoTrackContainer = (LinearLayout) videoRow.getChildAt(1);
        videoClipPill = (TextView) videoTrackContainer.getChildAt(0);
        clipBadgeView = videoClipPill;
        videoClipPill.setOnClickListener(v -> setClipSelected(!clipSelected));
        tracksCol.addView(videoRow);
        // Track 4: Audio
        tracksCol.addView(makeTrackRow("\u266B", "Audio", "#1E3A4A", "#3F8FB5", 0, LinearLayout.LayoutParams.MATCH_PARENT));

        timelineArea.addView(tracksCol, new FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT
        ));

        // Playhead line + knob
        playheadLine = new View(this);
        playheadLine.setBackgroundColor(Color.WHITE);
        FrameLayout.LayoutParams lineLp = new FrameLayout.LayoutParams(dp(2), dp(256));
        lineLp.leftMargin = dp(40);
        timelineArea.addView(playheadLine, lineLp);

        playheadKnob = new View(this);
        playheadKnob.setBackground(roundedRect("#FFFFFF", null, 7));
        FrameLayout.LayoutParams knobLp = new FrameLayout.LayoutParams(dp(14), dp(14));
        knobLp.leftMargin = dp(34);
        knobLp.topMargin = dp(3);
        timelineArea.addView(playheadKnob, knobLp);

        timelineArea.setOnTouchListener((v, event) -> {
            if (event.getAction() == MotionEvent.ACTION_DOWN || event.getAction() == MotionEvent.ACTION_MOVE) {
                pausePlayback();
                int trackLeft = dp(40);
                int trackW = Math.max(1, timelineArea.getWidth() - trackLeft);
                float ratio = Math.max(0f, Math.min(1f, (event.getX() - trackLeft) / trackW));
                currentFrame = Math.min(TOTAL_FRAMES - 1, Math.round(ratio * (TOTAL_FRAMES - 1)));
                updatePlayheadPosition();
                renderCurrentFrame();
                return true;
            }
            return false;
        });

        root.addView(timelineArea);

        // 5. Scrollable Bottom Toolbar
        View tbTopBorder = new View(this);
        tbTopBorder.setBackgroundColor(Color.parseColor("#2A3140"));
        root.addView(tbTopBorder, new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT, dp(1)
        ));

        HorizontalScrollView toolbarScroll = new HorizontalScrollView(this);
        toolbarScroll.setHorizontalScrollBarEnabled(false);
        FrameLayout toolbarHost = new FrameLayout(this);

        defaultToolbar = new LinearLayout(this);
        defaultToolbar.setOrientation(LinearLayout.HORIZONTAL);
        defaultToolbar.setPadding(dp(4), dp(4), dp(4), dp(12));

        defaultToolbar.addView(makeToolItem("\u2702", "Edit", null, "#E8EAF0"));
        defaultToolbar.addView(makeToolItem("\u266B", "Audio", null, "#E8EAF0"));
        defaultToolbar.addView(makeToolItem("T", "Text", null, "#E8EAF0"));
        defaultToolbar.addView(makeToolItem("\u263A", "Stickers", null, "#E8EAF0"));
        defaultToolbar.addView(makeToolItem("\u25A6", "Clips", v -> openVideoPicker(), "#E8EAF0"));
        defaultToolbar.addView(makeToolItem("\u2726", "Effects", null, "#E8EAF0"));
        defaultToolbar.addView(makeToolItem("\u2261", "Captions", null, "#E8EAF0"));

        clipToolbar = new LinearLayout(this);
        clipToolbar.setOrientation(LinearLayout.HORIZONTAL);
        clipToolbar.setPadding(dp(4), dp(4), dp(4), dp(12));
        clipToolbar.setVisibility(View.GONE);

        clipToolbar.addView(makeToolItem("\u2039", "Back", v -> setClipSelected(false), "#E8EAF0"));
        clipToolbar.addView(makeToolItem("\u2702", "Split", null, "#E8EAF0"));
        clipToolbar.addView(makeToolItem("\u23F1", "Speed", null, "#E8EAF0"));
        clipToolbar.addView(makeToolItem("\uD83D\uDD0A", "Volume", null, "#E8EAF0"));
        clipToolbar.addView(makeToolItem("\u29C9", "Duplicate", null, "#E8EAF0"));
        clipToolbar.addView(makeToolItem("\u2715", "Delete", null, "#EF4444"));

        toolbarHost.addView(defaultToolbar);
        toolbarHost.addView(clipToolbar);
        toolbarScroll.addView(toolbarHost);
        root.addView(toolbarScroll, new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT, dp(76)
        ));

        setContentView(root);
    }

    private LinearLayout makeTrackRow(String icon, String label, String fillHex, String strokeHex, int leftMarginPx, int widthPx) {
        LinearLayout row = new LinearLayout(this);
        row.setOrientation(LinearLayout.HORIZONTAL);
        row.setGravity(Gravity.CENTER_VERTICAL);
        LinearLayout.LayoutParams rowLp = new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT, dp(52)
        );
        rowLp.topMargin = dp(6);
        row.setLayoutParams(rowLp);

        TextView iconTv = new TextView(this);
        iconTv.setText(icon);
        iconTv.setTextColor(Color.parseColor("#9AA3B5"));
        iconTv.setTextSize(15f);
        iconTv.setGravity(Gravity.CENTER);
        row.addView(iconTv, new LinearLayout.LayoutParams(dp(40), dp(52)));

        LinearLayout trackContainer = new LinearLayout(this);
        trackContainer.setOrientation(LinearLayout.HORIZONTAL);

        TextView pill = new TextView(this);
        pill.setText(label);
        pill.setTextColor(Color.WHITE);
        pill.setTextSize(11f);
        pill.setTypeface(Typeface.DEFAULT_BOLD);
        pill.setBackground(roundedRect(fillHex, strokeHex, 6));
        pill.setPadding(dp(8), dp(6), dp(8), dp(6));

        LinearLayout.LayoutParams pillLp = new LinearLayout.LayoutParams(widthPx, dp(48));
        pillLp.leftMargin = leftMarginPx;
        trackContainer.addView(pill, pillLp);

        row.addView(trackContainer, new LinearLayout.LayoutParams(
            0, dp(52), 1f
        ));
        return row;
    }

    private void setClipSelected(boolean selected) {
        clipSelected = selected;
        defaultToolbar.setVisibility(selected ? View.GONE : View.VISIBLE);
        clipToolbar.setVisibility(selected ? View.VISIBLE : View.GONE);
        if (videoClipPill != null) {
            videoClipPill.setBackground(roundedRect("#28477F", selected ? "#FFFFFF" : "#33559E", 6));
        }
    }

    private LinearLayout makeToolItem(String icon, String label, View.OnClickListener onClick, String colorHex) {
        LinearLayout item = new LinearLayout(this);
        item.setOrientation(LinearLayout.VERTICAL);
        item.setGravity(Gravity.CENTER);
        item.setLayoutParams(new LinearLayout.LayoutParams(dp(72), dp(60)));
        if (onClick != null) {
            item.setOnClickListener(onClick);
        }

        TextView ic = new TextView(this);
        ic.setText(icon);
        ic.setTextColor(Color.parseColor(colorHex));
        ic.setTextSize(18f);
        ic.setGravity(Gravity.CENTER);
        item.addView(ic);

        TextView lb = new TextView(this);
        lb.setText(label);
        lb.setTextColor(Color.parseColor(colorHex));
        lb.setTextSize(11f);
        lb.setGravity(Gravity.CENTER);
        LinearLayout.LayoutParams lbLp = new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT
        );
        lbLp.topMargin = dp(4);
        item.addView(lb, lbLp);
        return item;
    }

    private void updatePlayheadPosition() {
        int trackLeft = dp(40);
        int trackW = Math.max(1, timelineArea.getWidth() - trackLeft);
        float ratio = (float) currentFrame / (float) (TOTAL_FRAMES - 1);
        int x = trackLeft + Math.round(ratio * trackW);

        FrameLayout.LayoutParams lineLp = (FrameLayout.LayoutParams) playheadLine.getLayoutParams();
        lineLp.leftMargin = x;
        playheadLine.setLayoutParams(lineLp);

        FrameLayout.LayoutParams knobLp = (FrameLayout.LayoutParams) playheadKnob.getLayoutParams();
        knobLp.leftMargin = x - dp(6);
        playheadKnob.setLayoutParams(knobLp);
    }

    private void updateTimecodeText(double sec) {
        String cur = String.format(Locale.US, "00:%05.2f", sec);
        String full = cur + " / 00:05.00";
        SpannableString ss = new SpannableString(full);
        ss.setSpan(new ForegroundColorSpan(Color.parseColor("#E8EAF0")), 0, cur.length(), Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
        ss.setSpan(new ForegroundColorSpan(Color.parseColor("#9AA3B5")), cur.length(), full.length(), Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
        timecodeView.setText(ss);
    }

    private void fitSurfaceToAspect(int containerW, int containerH, float targetAspect) {
        float containerAspect = (float) containerW / (float) containerH;
        int targetW;
        int targetH;
        if (containerAspect > targetAspect) {
            targetH = containerH;
            targetW = Math.round(containerH * targetAspect);
        } else {
            targetW = containerW;
            targetH = Math.round(containerW / targetAspect);
        }
        FrameLayout.LayoutParams lp = (FrameLayout.LayoutParams) surfaceView.getLayoutParams();
        if (lp.width != targetW || lp.height != targetH) {
            lp.width = targetW;
            lp.height = targetH;
            lp.gravity = Gravity.CENTER;
            surfaceView.setLayoutParams(lp);
        }
    }

    private void togglePlayback() {
        if (isPlaying) {
            pausePlayback();
        } else {
            isPlaying = true;
            playPauseBtn.setText("\u23F8");
            mainHandler.post(this);
        }
    }

    private void pausePlayback() {
        isPlaying = false;
        playPauseBtn.setText("\u25B6");
        mainHandler.removeCallbacks(this);
    }

    private void openVideoPicker() {
        pausePlayback();
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.setType("video/*");
        startActivityForResult(intent, PICK_VIDEO_REQ);
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode == PICK_VIDEO_REQ && resultCode == RESULT_OK && data != null && data.getData() != null) {
            Uri uri = data.getData();
            String copied = copyUriToFiles(uri, "imported_clip.mp4");
            if (!copied.isEmpty()) {
                currentVideoPath = copied;
                currentVideoName = "imported_clip.mp4";
                updateVideoMetadata(currentVideoPath);
                if (previewContainer.getWidth() > 0 && previewContainer.getHeight() > 0) {
                    fitSurfaceToAspect(previewContainer.getWidth(), previewContainer.getHeight(), videoAspect);
                }
                if (clipBadgeView != null) {
                    clipBadgeView.setText(currentVideoName);
                }
                currentFrame = 0;
                updatePlayheadPosition();
                renderCurrentFrame();
            }
        }
    }

    @Override public void surfaceCreated(SurfaceHolder holder) {}

    @Override
    public void surfaceChanged(SurfaceHolder holder, int format, int width, int height) {
        if (width <= 0 || height <= 0) {
            return;
        }
        engine.attachSurface(holder.getSurface(), width, height);
        surfaceReady = true;
        renderCurrentFrame();
    }

    @Override
    public void surfaceDestroyed(SurfaceHolder holder) {
        pausePlayback();
        surfaceReady = false;
        engine.surfaceLost();
    }

    @Override
    protected void onPause() {
        super.onPause();
        pausePlayback();
        engine.suspend();
    }

    @Override
    protected void onResume() {
        super.onResume();
        engine.resume();
        if (surfaceReady) {
            renderCurrentFrame();
        }
    }

    @Override
    protected void onDestroy() {
        super.onDestroy();
        pausePlayback();
        renderExecutor.shutdownNow();
        engine.destroy();
    }

    private void renderCurrentFrame() {
        if (!surfaceReady) {
            return;
        }
        final int frame = currentFrame;
        final double sec = (double) frame / (double) FPS;
        updateTimecodeText(sec);

        if (!renderInFlight.compareAndSet(false, true)) {
            return;
        }
        final long ticks = Math.round(sec * 1_000_000.0);
        final String sceneJson = buildSceneJson(currentVideoPath, frame, ticks);
        renderExecutor.execute(() -> {
            try {
                engine.loadScene(sceneJson);
                engine.renderToSurface();
            } finally {
                renderInFlight.set(false);
            }
        });
    }

    private String buildSceneJson(String videoPath, int frameIndex, long ticks) {
        String escaped = videoPath.replace("\\", "\\\\").replace("\"", "\\\"");
        String videoLayers = escaped.isEmpty() ? "[]" : "[{"
            + "\"layerId\":\"clip-1\","
            + "\"assetId\":\"active-clip\","
            + "\"videoPath\":\"" + escaped + "\","
            + "\"sourceTime\":{\"frameIndex\":" + frameIndex + ",\"ticks\":" + ticks + ",\"timescale\":1000000},"
            + "\"x\":0.0,\"y\":0.0,\"width\":1280.0,\"height\":720.0,"
            + "\"opacity\":1.0,\"zIndex\":0,\"blendMode\":\"normal\""
            + "}]";
        return "{"
            + "\"contractVersion\":2,"
            + "\"requestId\":\"ui-" + (generation++) + "\","
            + "\"frameTime\":{\"frameIndex\":" + frameIndex + ",\"ticks\":" + ticks + ",\"timescale\":1000000},"
            + "\"project\":{"
            + "  \"schemaVersion\":1,"
            + "  \"projectRevision\":\"android-app-1\","
            + "  \"frameRate\":30,"
            + "  \"canvasWidth\":1280,"
            + "  \"canvasHeight\":720,"
            + "  \"clearColor\":[0.05,0.06,0.08,1.0],"
            + "  \"videoLayers\":" + videoLayers
            + "},"
            + "\"outputWidth\":1280,"
            + "\"outputHeight\":720,"
            + "\"quality\":\"full\","
            + "\"colorPolicy\":{"
            + "  \"version\":1,"
            + "  \"workingSpace\":\"linear-rec709\","
            + "  \"outputFormat\":\"rgba8Srgb\","
            + "  \"toneMapHdrToSdr\":true,"
            + "  \"displayProfile\":\"srgb-reference\""
            + "},"
            + "\"renderGraphVersion\":1,"
            + "\"generation\":" + generation
            + "}";
    }

    private void updateVideoMetadata(String path) {
        if (path == null || path.isEmpty()) {
            return;
        }
        MediaMetadataRetriever retriever = new MediaMetadataRetriever();
        try {
            retriever.setDataSource(path);
            String wStr = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_WIDTH);
            String hStr = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_HEIGHT);
            String rStr = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_ROTATION);
            int w = wStr != null ? Integer.parseInt(wStr) : 1280;
            int h = hStr != null ? Integer.parseInt(hStr) : 720;
            int rot = rStr != null ? Integer.parseInt(rStr) : 0;
            if (rot == 90 || rot == 270) {
                int tmp = w;
                w = h;
                h = tmp;
            }
            if (w > 0 && h > 0) {
                videoAspect = (float) w / (float) h;
            }
        } catch (Exception ignored) {
        } finally {
            try {
                retriever.release();
            } catch (Exception ignored) {
            }
        }
    }

    private String copyAssetToFiles(String assetName) {
        File outFile = new File(getFilesDir(), assetName);
        if (outFile.exists() && outFile.length() > 0) {
            return outFile.getAbsolutePath();
        }
        try (InputStream in = getAssets().open(assetName);
             FileOutputStream out = new FileOutputStream(outFile)) {
            byte[] buf = new byte[8192];
            int n;
            while ((n = in.read(buf)) > 0) {
                out.write(buf, 0, n);
            }
            return outFile.getAbsolutePath();
        } catch (Exception e) {
            return "";
        }
    }

    private String copyUriToFiles(Uri uri, String targetName) {
        File outFile = new File(getFilesDir(), targetName);
        try (InputStream in = getContentResolver().openInputStream(uri);
             FileOutputStream out = new FileOutputStream(outFile)) {
            if (in == null) {
                return "";
            }
            byte[] buf = new byte[16384];
            int n;
            while ((n = in.read(buf)) > 0) {
                out.write(buf, 0, n);
            }
            return outFile.getAbsolutePath();
        } catch (Exception e) {
            return "";
        }
    }
}
