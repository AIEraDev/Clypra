package com.clypra.mobile.app;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import android.content.Intent;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.media.MediaMetadataRetriever;
import android.media.MediaPlayer;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.text.Editable;
import android.text.SpannableString;
import android.text.Spanned;
import android.text.TextWatcher;
import android.text.style.ForegroundColorSpan;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.MotionEvent;
import android.view.SurfaceHolder;
import android.view.SurfaceView;
import android.view.View;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.HorizontalScrollView;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.TextView;
import com.clypra.mobile.app.ui.Theme;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;

public class EditorActivity extends Activity implements SurfaceHolder.Callback, Runnable, TextWatcher {
    private static final int PICK_VIDEO_REQ = 1001;
    private static final int FPS = 30;
    private int totalFrames = 150; private double totalDurationSec = 0.0;

    private final ClypraEngine engine = new ClypraEngine();
    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private final ExecutorService renderExecutor = Executors.newSingleThreadExecutor();
    private final AtomicBoolean renderInFlight = new AtomicBoolean(false);

    private SurfaceView surfaceView;
    private SurfaceView playbackSurfaceView;
    private MediaPlayer mediaPlayer;
    private boolean playbackSurfaceReady = false;
    private FrameLayout previewContainer;
    private TextView timecodeView;
    private TextView clipBadgeView;
    private TextView textTrackPill;
    private TextView overlayTrackPill;
    private TextView audioTrackPill;
    private ImageView playPauseBtn;
    private ImageView undoBtn;
    private ImageView redoBtn;
    private View tbTopBorder;
    private HorizontalScrollView toolbarScroll;
    private boolean isFullscreen = false;
    private final java.util.List<String> undoStack = new java.util.ArrayList<>();
    private final java.util.List<String> redoStack = new java.util.ArrayList<>();
    private FrameLayout timelineArea;
    private View playheadLine;
    private View playheadKnob;
    private LinearLayout defaultToolbar;
    private LinearLayout clipToolbar;
    private LinearLayout videoTrackContainer;
    private TextView videoClipPill;
    private LinearLayout addTextSheet;
    private FrameLayout textPreviewOverlay;
    private TextView textPreviewLabel;
    private float playbackSpeed = 1.0f;
    private boolean isMuted = false;
    private boolean clipSelected = false;
    private String activeTextContent = "";
    private String activeTextStyle = "Plain";
    private EditText textInput;
    private final LinearLayout[] styleCards = new LinearLayout[6];

    private String currentVideoPath = "";
    private String currentVideoName = "";
    private String selectedAspect = "9:16";
    private int canvasW = 720;
    private int canvasH = 1280;
    private int videoRotationDeg = 0;
    private float videoAspect = 9f / 16f;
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
        currentFrame = (currentFrame + 1) % Math.max(1, totalFrames);
        updatePlayheadPosition();
        renderCurrentFrame();
        mainHandler.postDelayed(this, Math.max(16L, Math.round(33.0 / playbackSpeed)));
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        selectedAspect = getIntent() != null ? getIntent().getStringExtra("aspectRatio") : "9:16";
        if (selectedAspect == null || selectedAspect.isEmpty()) {
            selectedAspect = "9:16";
        }
        applyAspectPreset(selectedAspect);
        String extraUri = getIntent() != null ? getIntent().getStringExtra("videoUri") : null;
        if (extraUri != null && !extraUri.isEmpty()) {
            String copied = copyUriToFiles(Uri.parse(extraUri), "camera_booth.mp4");
            if (!copied.isEmpty()) {
                currentVideoPath = copied;
                currentVideoName = "camera_booth.mp4";
                updateVideoMetadata(currentVideoPath);
                saveRecentProject(currentVideoName, "00:05", selectedAspect);
            }
        } else if (getIntent() == null || !getIntent().getBooleanExtra("openPicker", false)) {
            saveRecentProject("Untitled project", "00:00", selectedAspect);
        }
        engine.create();
        if (getIntent() != null && getIntent().getBooleanExtra("openPicker", false)) {
            mainHandler.post(this::openVideoPicker);
        }

        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setBackgroundColor(Color.parseColor("#0D0F14"));
        root.setPadding(0, dp(0), 0, 0);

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
        diagBtn.setOnClickListener(v -> showDiagnosticsDialog());
        topBar.addView(diagBtn, new LinearLayout.LayoutParams(dp(44), dp(44)));

        TextView exportBtn = new TextView(this);
        exportBtn.setText("Export");
        exportBtn.setTextColor(Color.parseColor("#0B1020"));
        exportBtn.setTextSize(14f);
        exportBtn.setTypeface(Typeface.DEFAULT_BOLD);
        exportBtn.setGravity(Gravity.CENTER);
        exportBtn.setBackground(roundedRect("#5B8CFF", null, 6));
        exportBtn.setPadding(dp(14), 0, dp(14), 0);
        exportBtn.setOnClickListener(v -> showExportDialog());
        topBar.addView(exportBtn, new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.WRAP_CONTENT, dp(32)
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

        playbackSurfaceView = new SurfaceView(this);
        playbackSurfaceView.setVisibility(View.GONE);
        playbackSurfaceView.getHolder().addCallback(this);
        previewContainer.addView(playbackSurfaceView, new FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT, Gravity.CENTER
        ));

        TextView previewBadge = new TextView(this);
        previewBadge.setText("Preview \u00B7 " + selectedAspect);
        previewBadge.setTextColor(Color.parseColor("#9AA3B5"));
        previewBadge.setTextSize(11f);
        previewBadge.setTypeface(Typeface.MONOSPACE);
        FrameLayout.LayoutParams badgeLp = new FrameLayout.LayoutParams(
            LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT, Gravity.BOTTOM | Gravity.START
        );
        badgeLp.setMargins(dp(10), 0, 0, dp(8));
        previewContainer.addView(previewBadge, badgeLp);

        textPreviewOverlay = new FrameLayout(this);
        textPreviewOverlay.setBackgroundColor(Color.parseColor("#1F2430"));
        textPreviewOverlay.setVisibility(View.GONE);
        textPreviewLabel = new TextView(this);
        textPreviewLabel.setText("Your text");
        textPreviewLabel.setTextColor(Color.WHITE);
        textPreviewLabel.setTextSize(22f);
        textPreviewLabel.setTypeface(Typeface.DEFAULT_BOLD);
        textPreviewLabel.setGravity(Gravity.CENTER);
        textPreviewLabel.setBackground(roundedRect("#1F2430", "#9AA3B5", 4));
        textPreviewLabel.setPadding(dp(24), dp(10), dp(24), dp(10));
        textPreviewOverlay.addView(textPreviewLabel, new FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.WRAP_CONTENT, FrameLayout.LayoutParams.WRAP_CONTENT, Gravity.CENTER
        ));
        previewContainer.addView(textPreviewOverlay, new FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT
        ));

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

        // 3. CapCut Transport Bar (36dp): Fullscreen | Play/Pause | Undo & Redo (Lucide icons)
        LinearLayout transport = new LinearLayout(this);
        transport.setOrientation(LinearLayout.HORIZONTAL);
        transport.setGravity(Gravity.CENTER_VERTICAL);
        transport.setPadding(dp(12), 0, dp(12), 0);
        transport.setLayoutParams(new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT, dp(36)
        ));

        LinearLayout leftWrap = new LinearLayout(this);
        leftWrap.setGravity(Gravity.START | Gravity.CENTER_VERTICAL);
        ImageView fullBtn = new ImageView(this);
        fullBtn.setImageDrawable(Theme.transportIcon(this, "#E8EAF0", 0));
        fullBtn.setPadding(dp(7), dp(7), dp(7), dp(7));
        fullBtn.setOnClickListener(v -> toggleFullscreen());
        leftWrap.addView(fullBtn, new LinearLayout.LayoutParams(dp(32), dp(32)));
        transport.addView(leftWrap, new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f));

        playPauseBtn = new ImageView(this);
        playPauseBtn.setImageDrawable(Theme.transportIcon(this, "#E8EAF0", 1));
        playPauseBtn.setPadding(dp(7), dp(7), dp(7), dp(7));
        playPauseBtn.setOnClickListener(v -> togglePlayback());
        transport.addView(playPauseBtn, new LinearLayout.LayoutParams(dp(34), dp(34)));

        LinearLayout rightWrap = new LinearLayout(this);
        rightWrap.setGravity(Gravity.END | Gravity.CENTER_VERTICAL);
        undoBtn = new ImageView(this);
        undoBtn.setImageDrawable(Theme.transportIcon(this, "#788991", 3));
        undoBtn.setPadding(dp(7), dp(7), dp(7), dp(7));
        undoBtn.setOnClickListener(v -> performUndo());
        rightWrap.addView(undoBtn, new LinearLayout.LayoutParams(dp(32), dp(32)));

        redoBtn = new ImageView(this);
        redoBtn.setImageDrawable(Theme.transportIcon(this, "#788991", 4));
        redoBtn.setPadding(dp(7), dp(7), dp(7), dp(7));
        redoBtn.setOnClickListener(v -> performRedo());
        rightWrap.addView(redoBtn, new LinearLayout.LayoutParams(dp(32), dp(32)));
        transport.addView(rightWrap, new LinearLayout.LayoutParams(
            0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f
        ));

        root.addView(transport);

        // 4. CapCut-style Timeline (176dp)
        timelineArea = new FrameLayout(this);
        timelineArea.setBackgroundColor(Color.parseColor("#0D0F14"));
        timelineArea.setLayoutParams(new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT, dp(176)
        ));

        LinearLayout tracksCol = new LinearLayout(this);
        tracksCol.setOrientation(LinearLayout.VERTICAL);

        // Timecode + Ruler Row (26dp)
        LinearLayout rulerRow = new LinearLayout(this);
        rulerRow.setOrientation(LinearLayout.HORIZONTAL);
        rulerRow.setGravity(Gravity.CENTER_VERTICAL);
        rulerRow.setPadding(dp(12), 0, dp(12), 0);

        timecodeView = new TextView(this);
        timecodeView.setTypeface(Typeface.MONOSPACE);
        timecodeView.setTextSize(11f);
        updateTimecodeText(0.0);
        rulerRow.addView(timecodeView, new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f));

        TextView rulerTicks = new TextView(this);
        rulerTicks.setText("00:00  \u2022  00:01  \u2022  00:02  \u2022  00:03");
        rulerTicks.setTextColor(Color.parseColor("#788991"));
        rulerTicks.setTextSize(10f);
        rulerTicks.setTypeface(Typeface.MONOSPACE);
        rulerRow.addView(rulerTicks, new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f));

        tracksCol.addView(rulerRow, new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT, dp(26)
        ));

        // Main Video Track Row (56dp): [Mute] [Cover] | [Video Clip] [+]
        LinearLayout videoRow = new LinearLayout(this);
        videoRow.setOrientation(LinearLayout.HORIZONTAL);
        videoRow.setGravity(Gravity.CENTER_VERTICAL);
        videoRow.setPadding(dp(12), dp(4), dp(12), dp(4));
        videoRow.setLayoutParams(new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT, dp(56)
        ));

        TextView muteBtn = new TextView(this);
        muteBtn.setText("\uD83D\uDD0A\nMute");
        muteBtn.setTextColor(Color.parseColor("#9AA3B5"));
        muteBtn.setTextSize(10f);
        muteBtn.setGravity(Gravity.CENTER);
        muteBtn.setOnClickListener(v -> {
            isMuted = !isMuted;
            muteBtn.setText(isMuted ? "\uD83D\uDD07\nMuted" : "\uD83D\uDD0A\nMute");
        });
        videoRow.addView(muteBtn, new LinearLayout.LayoutParams(dp(42), dp(44)));

        TextView coverBox = new TextView(this);
        coverBox.setText("Cover");
        coverBox.setTextColor(Color.parseColor("#9AA3B5"));
        coverBox.setTextSize(10f);
        coverBox.setGravity(Gravity.CENTER);
        coverBox.setBackground(roundedRect("#1A2028", "#27313b", 6));
        LinearLayout.LayoutParams covLp = new LinearLayout.LayoutParams(dp(44), dp(44));
        covLp.leftMargin = dp(8);
        videoRow.addView(coverBox, covLp);

        videoTrackContainer = new LinearLayout(this);
        videoTrackContainer.setOrientation(LinearLayout.HORIZONTAL);
        videoTrackContainer.setGravity(Gravity.CENTER_VERTICAL);
        videoClipPill = new TextView(this);
        videoClipPill.setText(currentVideoName);
        videoClipPill.setTextColor(Color.WHITE);
        videoClipPill.setTextSize(11f);
        videoClipPill.setBackground(roundedRect("#28477F", "#33559E", 6));
        videoClipPill.setPadding(dp(8), dp(6), dp(8), dp(6));
        videoClipPill.setVisibility(currentVideoPath.isEmpty() ? View.INVISIBLE : View.VISIBLE);
        videoClipPill.setOnClickListener(v -> setClipSelected(!clipSelected));
        clipBadgeView = videoClipPill;
        videoTrackContainer.addView(videoClipPill, new LinearLayout.LayoutParams(0, dp(42), 1f));
        videoRow.addView(videoTrackContainer, new LinearLayout.LayoutParams(0, dp(44), 1f));

        TextView addClipPlus = new TextView(this);
        addClipPlus.setText("+");
        addClipPlus.setTextColor(Color.parseColor("#0B0E12"));
        addClipPlus.setTextSize(20f);
        addClipPlus.setTypeface(Typeface.DEFAULT_BOLD);
        addClipPlus.setGravity(Gravity.CENTER);
        addClipPlus.setBackground(roundedRect("#FFFFFF", null, 6));
        addClipPlus.setOnClickListener(v -> openVideoPicker());
        videoRow.addView(addClipPlus, new LinearLayout.LayoutParams(dp(34), dp(34)));

        tracksCol.addView(videoRow);

        // Quick-add Audio row
        LinearLayout addAudioRow = new LinearLayout(this);
        addAudioRow.setOrientation(LinearLayout.HORIZONTAL);
        addAudioRow.setGravity(Gravity.CENTER_VERTICAL);
        addAudioRow.setPadding(dp(12), dp(2), dp(12), dp(2));
        TextView audioBadge = new TextView(this);
        audioBadge.setText("\u266B");
        audioBadge.setTextColor(Color.parseColor("#9AA3B5"));
        audioBadge.setGravity(Gravity.CENTER);
        audioBadge.setBackground(roundedRect("#1A2028", null, 6));
        addAudioRow.addView(audioBadge, new LinearLayout.LayoutParams(dp(28), dp(28)));
        TextView addAudioLbl = new TextView(this);
        addAudioLbl.setText("  + Add audio");
        addAudioLbl.setTextColor(Color.parseColor("#9AA3B5"));
        addAudioLbl.setTextSize(12f);
        addAudioRow.addView(addAudioLbl);
        tracksCol.addView(addAudioRow, new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT, dp(34)
        ));

        // Quick-add Text row
        LinearLayout addTextRow = new LinearLayout(this);
        addTextRow.setOrientation(LinearLayout.HORIZONTAL);
        addTextRow.setGravity(Gravity.CENTER_VERTICAL);
        addTextRow.setPadding(dp(12), dp(2), dp(12), dp(2));
        addTextRow.setOnClickListener(v -> showAddTextSheet(true));
        TextView textBadge = new TextView(this);
        textBadge.setText("T");
        textBadge.setTextColor(Color.parseColor("#9AA3B5"));
        textBadge.setGravity(Gravity.CENTER);
        textBadge.setBackground(roundedRect("#1A2028", null, 6));
        addTextRow.addView(textBadge, new LinearLayout.LayoutParams(dp(28), dp(28)));
        textTrackPill = new TextView(this);
        textTrackPill.setText("  + Add text");
        textTrackPill.setTextColor(Color.parseColor("#9AA3B5"));
        textTrackPill.setTextSize(12f);
        addTextRow.addView(textTrackPill);
        tracksCol.addView(addTextRow, new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT, dp(34)
        ));

        timelineArea.addView(tracksCol, new FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT
        ));

        // Center-pinned white playhead
        playheadLine = new View(this);
        playheadLine.setBackgroundColor(Color.WHITE);
        FrameLayout.LayoutParams lineLp = new FrameLayout.LayoutParams(dp(2), dp(148), Gravity.CENTER_HORIZONTAL);
        lineLp.topMargin = dp(26);
        timelineArea.addView(playheadLine, lineLp);

        playheadKnob = new View(this);
        playheadKnob.setVisibility(View.GONE);
        timelineArea.addView(playheadKnob, new FrameLayout.LayoutParams(1, 1));

        root.addView(timelineArea);

        // 5. Scrollable Bottom Toolbar
        tbTopBorder = new View(this);
        tbTopBorder.setBackgroundColor(Color.parseColor("#2A3140"));
        root.addView(tbTopBorder, new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT, dp(1)
        ));

        toolbarScroll = new HorizontalScrollView(this);
        toolbarScroll.setHorizontalScrollBarEnabled(false);
        FrameLayout toolbarHost = new FrameLayout(this);

        defaultToolbar = new LinearLayout(this);
        defaultToolbar.setOrientation(LinearLayout.HORIZONTAL);
        defaultToolbar.setPadding(dp(2), dp(2), dp(2), dp(2));

        defaultToolbar.addView(makeToolItem("\u2702", "Edit", null, "#E8EAF0"));
        defaultToolbar.addView(makeToolItem("\u266B", "Audio", null, "#E8EAF0"));
        defaultToolbar.addView(makeToolItem("T", "Text", v -> showAddTextSheet(true), "#E8EAF0"));
        defaultToolbar.addView(makeToolItem("\u263A", "Stickers", null, "#E8EAF0"));
        defaultToolbar.addView(makeToolItem("\u25A6", "Clips", v -> openVideoPicker(), "#E8EAF0"));
        defaultToolbar.addView(makeToolItem("\u2726", "Effects", null, "#E8EAF0"));
        defaultToolbar.addView(makeToolItem("\u2261", "Captions", null, "#E8EAF0"));

        clipToolbar = new LinearLayout(this);
        clipToolbar.setOrientation(LinearLayout.HORIZONTAL);
        clipToolbar.setPadding(dp(2), dp(2), dp(2), dp(2));
        clipToolbar.setVisibility(View.GONE);

        clipToolbar.addView(makeToolItem("\u2039", "Back", v -> setClipSelected(false), "#E8EAF0"));
        clipToolbar.addView(makeToolItem("\u2702", "Split", v -> {
            currentFrame = Math.min(Math.max(1, totalFrames) - 1, currentFrame + 15);
            updatePlayheadPosition();
            renderCurrentFrame();
        }, "#E8EAF0"));
        clipToolbar.addView(makeToolItem("\u23F1", "Speed", v -> {
            playbackSpeed = playbackSpeed == 1.0f ? 1.5f : (playbackSpeed == 1.5f ? 2.0f : (playbackSpeed == 2.0f ? 0.5f : 1.0f));
            if (clipBadgeView != null) {
                clipBadgeView.setText(currentVideoName + " (" + playbackSpeed + "x)");
            }
        }, "#E8EAF0"));
        clipToolbar.addView(makeToolItem("\uD83D\uDD0A", "Volume", v -> {
            isMuted = !isMuted;
            if (clipBadgeView != null) {
                clipBadgeView.setText(currentVideoName + (isMuted ? " (Muted)" : ""));
            }
        }, "#E8EAF0"));
        clipToolbar.addView(makeToolItem("\u29C9", "Duplicate", v -> {
            if (clipBadgeView != null) {
                clipBadgeView.setText(currentVideoName + " x2");
            }
        }, "#E8EAF0"));
        clipToolbar.addView(makeToolItem("\u2715", "Delete", v -> {
            currentVideoPath = "";
            currentVideoName = "Empty";
            if (clipBadgeView != null) {
                clipBadgeView.setText("No clip");
            }
            setClipSelected(false);
            renderCurrentFrame();
        }, "#EF4444"));

        toolbarHost.addView(defaultToolbar);
        toolbarHost.addView(clipToolbar);
        toolbarScroll.addView(toolbarHost);
        root.addView(toolbarScroll, new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT, dp(60)
        ));

        FrameLayout outerHost = new FrameLayout(this);
        outerHost.addView(root, new FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT
        ));

        addTextSheet = buildAddTextSheet();
        addTextSheet.setVisibility(View.GONE);
        FrameLayout.LayoutParams sheetLp = new FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.WRAP_CONTENT, Gravity.BOTTOM
        );
        outerHost.addView(addTextSheet, sheetLp);

        setContentView(outerHost);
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

    private void showAddTextSheet(boolean show) {
        if (addTextSheet != null) {
            addTextSheet.setVisibility(show ? View.VISIBLE : View.GONE);
        }
        if (textPreviewOverlay != null) {
            textPreviewOverlay.setVisibility(show ? View.VISIBLE : View.GONE);
        }
    }

    private LinearLayout buildAddTextSheet() {
        LinearLayout sheet = new LinearLayout(this);
        sheet.setOrientation(LinearLayout.VERTICAL);
        sheet.setBackground(roundedRect("#141821", "#2A3140", 20));
        sheet.setPadding(dp(18), dp(10), dp(18), dp(20));

        // Drag handle
        View handle = new View(this);
        handle.setBackground(roundedRect("#3A4254", null, 2));
        LinearLayout.LayoutParams hLp = new LinearLayout.LayoutParams(dp(36), dp(4));
        hLp.gravity = Gravity.CENTER_HORIZONTAL;
        hLp.bottomMargin = dp(14);
        sheet.addView(handle, hLp);

        // Tabs row: Add, Styles, Motion + Close
        LinearLayout tabs = new LinearLayout(this);
        tabs.setOrientation(LinearLayout.HORIZONTAL);
        tabs.setGravity(Gravity.CENTER_VERTICAL);
        tabs.addView(makeTabPill("Add", true));
        tabs.addView(makeTabPill("Styles", false));
        tabs.addView(makeTabPill("Motion", false));
        tabs.addView(new View(this), new LinearLayout.LayoutParams(0, 1, 1f));
        TextView closeBtn = new TextView(this);
        closeBtn.setText("\u2715");
        closeBtn.setTextColor(Color.parseColor("#9AA3B5"));
        closeBtn.setTextSize(18f);
        closeBtn.setPadding(dp(8), dp(4), dp(4), dp(4));
        closeBtn.setOnClickListener(v -> showAddTextSheet(false));
        tabs.addView(closeBtn);
        sheet.addView(tabs);

        // Text input
        TextView textLbl = new TextView(this);
        textLbl.setText("Text");
        textLbl.setTextColor(Color.parseColor("#9AA3B5"));
        textLbl.setTextSize(12f);
        LinearLayout.LayoutParams tlLp = new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT
        );
        tlLp.topMargin = dp(14);
        tlLp.bottomMargin = dp(6);
        sheet.addView(textLbl, tlLp);

        textInput = new EditText(this);
        textInput.setText("Your text");
        textInput.setTextColor(Color.WHITE);
        textInput.setTextSize(15f);
        textInput.setBackground(roundedRect("#0D0F14", "#2A3140", 10));
        textInput.setPadding(dp(14), dp(12), dp(14), dp(12));
        textInput.addTextChangedListener(this);
        sheet.addView(textInput);

        // Style grid (3x2)
        TextView styleLbl = new TextView(this);
        styleLbl.setText("Style");
        styleLbl.setTextColor(Color.parseColor("#9AA3B5"));
        styleLbl.setTextSize(12f);
        LinearLayout.LayoutParams slLp = new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT
        );
        slLp.topMargin = dp(14);
        slLp.bottomMargin = dp(8);
        sheet.addView(styleLbl, slLp);

        LinearLayout row1 = new LinearLayout(this);
        row1.setOrientation(LinearLayout.HORIZONTAL);
        row1.addView(makeStyleCard("Plain", "#FFFFFF", true));
        row1.addView(makeStyleCard("Bold", "#FACC15", false));
        row1.addView(makeStyleCard("Outline", "#E8EAF0", false));
        sheet.addView(row1);

        LinearLayout row2 = new LinearLayout(this);
        row2.setOrientation(LinearLayout.HORIZONTAL);
        row2.addView(makeStyleCard("Shadow", "#FFFFFF", false));
        row2.addView(makeStyleCard("Highlight", "#FACC15", false));
        row2.addView(makeStyleCard("Neon", "#67E8F9", false));
        LinearLayout.LayoutParams r2Lp = new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT
        );
        r2Lp.topMargin = dp(8);
        sheet.addView(row2, r2Lp);

        // Add to timeline CTA
        TextView addBtn = new TextView(this);
        addBtn.setText("Add to timeline");
        addBtn.setTextColor(Color.parseColor("#0B1020"));
        addBtn.setTextSize(15f);
        addBtn.setTypeface(Typeface.DEFAULT_BOLD);
        addBtn.setGravity(Gravity.CENTER);
        addBtn.setBackground(roundedRect("#5B8CFF", null, 12));
        addBtn.setPadding(dp(16), dp(14), dp(16), dp(14));
        addBtn.setOnClickListener(v -> {
            String txt = textInput != null ? textInput.getText().toString().trim() : "";
            if (!txt.isEmpty() && textTrackPill != null) {
                pushUndo();
                activeTextContent = txt;
                textTrackPill.setText(txt + " (" + activeTextStyle + ")");
                textTrackPill.setVisibility(View.VISIBLE);
            }
            showAddTextSheet(false);
        });
        LinearLayout.LayoutParams abLp = new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT
        );
        abLp.topMargin = dp(16);
        sheet.addView(addBtn, abLp);

        return sheet;
    }

    private void showDiagnosticsDialog() {
        String raw = engine.telemetryJson();
        new AlertDialog.Builder(this)
            .setTitle("Diagnostics")
            .setMessage("Engine Telemetry:\n" + raw + "\n\nDecode path: \u2014\nFrame time p95: \u2014\nSeek latency: \u2014\n\nNo project names, file paths or media are sent.")
            .setPositiveButton("Copy log", (d, w) -> {
                ClipboardManager cm = (ClipboardManager) getSystemService(Context.CLIPBOARD_SERVICE);
                if (cm != null) {
                    cm.setPrimaryClip(ClipData.newPlainText("Clypra Telemetry", raw));
                }
            })
            .setNeutralButton("Share log", (d, w) -> {
                Intent share = new Intent(Intent.ACTION_SEND);
                share.setType("text/plain");
                share.putExtra(Intent.EXTRA_TEXT, raw);
                startActivity(Intent.createChooser(share, "Share Clypra Diagnostics"));
            })
            .setNegativeButton("Close", null)
            .show();
    }

    private void showExportDialog() {
        new AlertDialog.Builder(this)
            .setTitle("Export")
            .setMessage("Target: 1280\u00D7720 \u00B7 30fps \u00B7 H.264\nClip: " + currentVideoName + "\n\nExport encode pipeline will be wired next.")
            .setPositiveButton("OK", null)
            .show();
    }

    @Override public void beforeTextChanged(CharSequence s, int start, int count, int after) {}
    @Override public void onTextChanged(CharSequence s, int start, int before, int count) {
        if (textPreviewLabel != null) {
            textPreviewLabel.setText(s.length() > 0 ? s.toString() : "Your text");
        }
    }
    @Override public void afterTextChanged(Editable s) {}

    private TextView makeTabPill(String label, boolean active) {
        TextView tv = new TextView(this);
        tv.setText(label);
        tv.setTextSize(13f);
        tv.setTypeface(Typeface.DEFAULT_BOLD);
        tv.setTextColor(Color.parseColor(active ? "#0B1020" : "#E8EAF0"));
        tv.setBackground(roundedRect(active ? "#5B8CFF" : "#1B202C", active ? null : "#2A3140", 16));
        tv.setPadding(dp(16), dp(8), dp(16), dp(8));
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT
        );
        lp.rightMargin = dp(8);
        tv.setLayoutParams(lp);
        return tv;
    }

    private LinearLayout makeStyleCard(String label, String sampleColor, boolean selected) {
        LinearLayout card = new LinearLayout(this);
        card.setOrientation(LinearLayout.VERTICAL);
        card.setGravity(Gravity.CENTER);
        card.setBackground(roundedRect("#0D0F14", selected ? "#5B8CFF" : "#2A3140", 10));
        card.setPadding(dp(8), dp(12), dp(8), dp(10));
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f);
        lp.rightMargin = dp(6);
        card.setLayoutParams(lp);

        TextView aa = new TextView(this);
        aa.setText("Aa");
        aa.setTextColor(Color.parseColor(sampleColor));
        aa.setTextSize(20f);
        aa.setTypeface(Typeface.DEFAULT_BOLD);
        card.addView(aa);

        TextView lb = new TextView(this);
        lb.setText(label);
        lb.setTextColor(Color.parseColor("#9AA3B5"));
        lb.setTextSize(11f);
        card.addView(lb);
        return card;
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
        float ratio = (float) currentFrame / (float) (Math.max(1, totalFrames) - 1);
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
        String full = cur + " / " + String.format(Locale.US, "00:%05.2f", totalDurationSec);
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

    private String snapshotState() {
        return currentVideoPath + "|" + currentVideoName + "|" + playbackSpeed + "|" + isMuted + "|" + activeTextContent;
    }

    private void restoreSnapshot(String snap) {
        String[] p = snap.split("\\|", -1);
        if (p.length >= 5) {
            currentVideoPath = p[0];
            currentVideoName = p[1];
            playbackSpeed = Float.parseFloat(p[2]);
            isMuted = Boolean.parseBoolean(p[3]);
            activeTextContent = p[4];
            if (clipBadgeView != null) {
                clipBadgeView.setText(currentVideoName.isEmpty() ? "" : currentVideoName);
                clipBadgeView.setVisibility(currentVideoPath.isEmpty() ? View.INVISIBLE : View.VISIBLE);
            }
            if (textTrackPill != null) {
                textTrackPill.setText(activeTextContent.isEmpty() ? "  + Add text" : activeTextContent);
            }
            renderCurrentFrame();
        }
    }

    private void pushUndo() {
        undoStack.add(snapshotState());
        redoStack.clear();
        updateUndoRedoIcons();
    }

    private void performUndo() {
        if (undoStack.isEmpty()) return;
        redoStack.add(snapshotState());
        String prev = undoStack.remove(undoStack.size() - 1);
        restoreSnapshot(prev);
        updateUndoRedoIcons();
    }

    private void performRedo() {
        if (redoStack.isEmpty()) return;
        undoStack.add(snapshotState());
        String next = redoStack.remove(redoStack.size() - 1);
        restoreSnapshot(next);
        updateUndoRedoIcons();
    }

    private void updateUndoRedoIcons() {
        if (undoBtn != null) {
            undoBtn.setImageDrawable(Theme.transportIcon(this, undoStack.isEmpty() ? "#788991" : "#E8EAF0", 3));
        }
        if (redoBtn != null) {
            redoBtn.setImageDrawable(Theme.transportIcon(this, redoStack.isEmpty() ? "#788991" : "#E8EAF0", 4));
        }
    }

    private void toggleFullscreen() {
        isFullscreen = !isFullscreen;
        int vis = isFullscreen ? View.GONE : View.VISIBLE;
        if (timelineArea != null) timelineArea.setVisibility(vis);
        if (tbTopBorder != null) tbTopBorder.setVisibility(vis);
        if (toolbarScroll != null) toolbarScroll.setVisibility(vis);
    }

    private void togglePlayback() {
        if (isPlaying) {
            pausePlayback();
        } else {
            if (currentVideoPath == null || currentVideoPath.isEmpty()) {
                return;
            }
            isPlaying = true;
            playPauseBtn.setImageDrawable(Theme.transportIcon(this, "#E8EAF0", 2));
            startHardwarePlayback();
        }
    }

    private void startHardwarePlayback() {
        try {
            if (mediaPlayer != null) {
                mediaPlayer.release();
                mediaPlayer = null;
            }
            mediaPlayer = new MediaPlayer();
            mediaPlayer.setDataSource(currentVideoPath);
            mediaPlayer.setLooping(true);
            playbackSurfaceView.setLayoutParams(surfaceView.getLayoutParams());
            playbackSurfaceView.setVisibility(View.VISIBLE);
            if (playbackSurfaceReady) {
                mediaPlayer.setDisplay(playbackSurfaceView.getHolder());
            }
            mediaPlayer.prepare();
            int seekMs = (int) Math.round(((double) currentFrame / (double) FPS) * 1000.0);
            mediaPlayer.seekTo(seekMs);
            mediaPlayer.start();
            mainHandler.post(this);
        } catch (Exception e) {
            playbackSurfaceView.setVisibility(View.GONE);
            mainHandler.post(this);
        }
    }

    private void pausePlayback() {
        isPlaying = false;
        playPauseBtn.setImageDrawable(Theme.transportIcon(this, "#E8EAF0", 1));
        mainHandler.removeCallbacks(this);
        if (mediaPlayer != null) {
            try {
                if (mediaPlayer.isPlaying()) {
                    currentFrame = Math.min(Math.max(0, totalFrames - 1),
                        (int) Math.round((mediaPlayer.getCurrentPosition() / 1000.0) * FPS));
                    mediaPlayer.pause();
                }
                mediaPlayer.release();
            } catch (Exception ignored) {
            }
            mediaPlayer = null;
        }
        if (playbackSurfaceView != null) {
            playbackSurfaceView.setVisibility(View.GONE);
        }
        renderCurrentFrame();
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
                pushUndo();
                currentVideoPath = copied;
                currentVideoName = "imported_clip.mp4";
                updateVideoMetadata(currentVideoPath);
                if (previewContainer.getWidth() > 0 && previewContainer.getHeight() > 0) {
                    fitSurfaceToAspect(previewContainer.getWidth(), previewContainer.getHeight(), videoAspect);
                }
                if (clipBadgeView != null) {
                    clipBadgeView.setText(currentVideoName);
                    clipBadgeView.setVisibility(View.VISIBLE);
                }
                saveRecentProject(currentVideoName, "00:05", "1280\u00D7720");
                currentFrame = 0;
                updatePlayheadPosition();
                renderCurrentFrame();
            }
        }
    }

    @Override public void surfaceCreated(SurfaceHolder holder) {
        if (playbackSurfaceView != null && holder == playbackSurfaceView.getHolder()) {
            playbackSurfaceReady = true;
            if (mediaPlayer != null) {
                mediaPlayer.setDisplay(holder);
            }
        }
    }

    @Override
    public void surfaceChanged(SurfaceHolder holder, int format, int width, int height) {
        if (playbackSurfaceView != null && holder == playbackSurfaceView.getHolder()) {
            return;
        }
        if (width <= 0 || height <= 0) {
            return;
        }
        if (!surfaceReady) {
            engine.attachSurface(holder.getSurface(), width, height);
            surfaceReady = true;
        } else {
            engine.resizeSurface(width, height);
        }
        renderCurrentFrame();
    }

    @Override
    public void surfaceDestroyed(SurfaceHolder holder) {
        if (playbackSurfaceView != null && holder == playbackSurfaceView.getHolder()) {
            playbackSurfaceReady = false;
            if (mediaPlayer != null) {
                mediaPlayer.setDisplay(null);
            }
            return;
        }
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
            + "\"x\":0.0,\"y\":0.0,\"width\":" + canvasW + ".0,\"height\":" + canvasH + ".0,"
            + "\"rotation\":" + videoRotationDeg + ".0,"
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
            + "  \"canvasWidth\":" + canvasW + ","
            + "  \"canvasHeight\":" + canvasH + ","
            + "  \"clearColor\":[0.05,0.06,0.08,1.0],"
            + "  \"videoLayers\":" + videoLayers
            + "},"
            + "\"outputWidth\":" + canvasW + ","
            + "\"outputHeight\":" + canvasH + ","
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

    private void applyAspectPreset(String ratio) {
        if ("16:9".equals(ratio)) {
            canvasW = 1280; canvasH = 720; videoAspect = 16f / 9f;
        } else if ("1:1".equals(ratio)) {
            canvasW = 1080; canvasH = 1080; videoAspect = 1f;
        } else if ("21:9".equals(ratio)) {
            canvasW = 1680; canvasH = 720; videoAspect = 21f / 9f;
        } else {
            canvasW = 720; canvasH = 1280; videoAspect = 9f / 16f;
        }
    }

    private void saveRecentProject(String name, String duration, String resolution) {
        String entry = name + "|" + duration + "|" + resolution;
        String existing = getSharedPreferences("clypra_prefs", MODE_PRIVATE).getString("recent_projects", "");
        StringBuilder sb = new StringBuilder(entry);
        for (String line : existing.split("\n")) {
            if (!line.isEmpty() && !line.startsWith(name + "|")) {
                sb.append("\n").append(line);
            }
        }
        getSharedPreferences("clypra_prefs", MODE_PRIVATE)
            .edit()
            .putString("recent_projects", sb.toString())
            .apply();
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
            String dStr = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION);
            if (dStr != null) { long ms = Long.parseLong(dStr); totalDurationSec = Math.max(0.0, ms / 1000.0); totalFrames = Math.max(1, (int) Math.round(totalDurationSec * FPS)); }
            int w = wStr != null ? Integer.parseInt(wStr) : 1280;
            int h = hStr != null ? Integer.parseInt(hStr) : 720;
            int rot = rStr != null ? Integer.parseInt(rStr) : 0;
            videoRotationDeg = rot;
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
