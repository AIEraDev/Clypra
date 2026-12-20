package com.clypra.mobile.app;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import android.content.Intent;
import android.database.Cursor;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Color;
import android.graphics.Matrix;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.media.ExifInterface;
import android.media.MediaMetadataRetriever;
import android.media.MediaPlayer;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.provider.OpenableColumns;
import android.util.Log;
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
import com.clypra.mobile.app.ui.ThumbnailCache;
import com.clypra.mobile.app.ui.TimelineClip;
import com.clypra.mobile.app.ui.TimelineView;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.nio.ByteBuffer;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;

public class EditorActivity extends Activity implements SurfaceHolder.Callback, Runnable, TextWatcher, TimelineView.Listener, MediaPlayer.OnCompletionListener {
    private static final int PICK_VIDEO_REQ = 1001;
    private static final int FPS = 30;
    private int totalFrames = 150; private double totalDurationSec = 0.0;

    private final ClypraEngine engine = new ClypraEngine();
    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private final ExecutorService renderExecutor = Executors.newSingleThreadExecutor();
    private final AtomicBoolean renderInFlight = new AtomicBoolean(false);
    private volatile boolean renderPending = false;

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
    private TimelineView timelineView;
    private View playheadLine;
    private View playheadKnob;
    private LinearLayout defaultToolbar;
    private LinearLayout clipToolbar;
    private LinearLayout overlayToolbar;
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

    private String projectId = "";
    private String currentVideoPath = "";
    private String currentVideoName = "";
    private final List<TimelineClip> clips = new ArrayList<>();
    private String selectedClipId = "";
    private boolean pendingImportAsOverlay = false;
    private int nextClipSeq = 1;
    private String activeMediaPlayerClipId = "";
    private double activeMediaPlayerClipStartSec = 0.0;
    private double activeMediaPlayerClipEndSec = 0.0;
    private double activeMediaPlayerTrimStartSec = 0.0;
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
        if (mediaPlayer != null && mediaPlayer.isPlaying()) {
            double localSec = mediaPlayer.getCurrentPosition() / 1000.0;
            double timelineSec = activeMediaPlayerClipStartSec + Math.max(0.0, localSec - activeMediaPlayerTrimStartSec);
            if (timelineSec >= activeMediaPlayerClipEndSec - 0.02) {
                if (timelineSec + 0.02 >= totalDurationSec) {
                    currentFrame = Math.max(0, totalFrames - 1);
                    updatePlayheadPosition();
                    pausePlayback();
                    return;
                }
                currentFrame = Math.min(Math.max(0, totalFrames - 1), (int) Math.round(timelineSec * FPS));
                updatePlayheadPosition();
                updateTimecodeText(timelineSec);
                startHardwarePlayback();
                return;
            }
            currentFrame = Math.min(Math.max(0, totalFrames - 1), (int) Math.round(timelineSec * FPS));
            updatePlayheadPosition();
            updateTimecodeText(timelineSec);
            mainHandler.postDelayed(this, 33L);
            return;
        }
        if (currentFrame + 1 >= Math.max(1, totalFrames)) {
            currentFrame = Math.max(0, totalFrames - 1);
            updatePlayheadPosition();
            pausePlayback();
            return;
        }
        currentFrame = currentFrame + 1;
        double nextSec = (double) currentFrame / (double) FPS;
        List<TimelineClip> nextActive = getActiveClipsAtTime(nextSec);
        if (nextActive.size() == 1 && !nextActive.get(0).isImage) {
            updatePlayheadPosition();
            updateTimecodeText(nextSec);
            startHardwarePlayback();
            return;
        }
        updatePlayheadPosition();
        renderCurrentFrame();
        mainHandler.postDelayed(this, Math.max(16L, Math.round(33.0 / playbackSpeed)));
    }

    @Override
    public void onCompletion(MediaPlayer mp) {
        currentFrame = Math.max(0, totalFrames - 1);
        updatePlayheadPosition();
        pausePlayback();
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        Theme.isDark = getSharedPreferences("clypra_prefs", MODE_PRIVATE).getBoolean("dark_mode", true);
        super.onCreate(savedInstanceState);
        getWindow().addFlags(android.view.WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);

        selectedAspect = getIntent() != null ? getIntent().getStringExtra("aspectRatio") : "9:16";
        if (selectedAspect == null || selectedAspect.isEmpty()) {
            selectedAspect = "9:16";
        }
        applyAspectPreset(selectedAspect);
        String extraProjectId = getIntent() != null ? getIntent().getStringExtra("projectId") : null;
        projectId = (extraProjectId != null && !extraProjectId.isEmpty())
            ? extraProjectId
            : ("proj_" + System.currentTimeMillis());
        String extraUri = getIntent() != null ? getIntent().getStringExtra("videoUri") : null;
        String extraPath = getIntent() != null ? getIntent().getStringExtra("videoPath") : null;
        String extraName = getIntent() != null ? getIntent().getStringExtra("videoName") : null;
        String savedProjectSnap = (extraProjectId != null && !extraProjectId.isEmpty())
            ? getSharedPreferences("clypra_prefs", MODE_PRIVATE).getString("project_state_" + projectId, "")
            : "";
        if (!savedProjectSnap.isEmpty()) {
            applySnapshotData(savedProjectSnap);
            syncLegacyFromClips();
            persistProjectState();
        } else if (extraUri != null && !extraUri.isEmpty()) {
            String copied = copyUriToFiles(Uri.parse(extraUri), "camera_booth.mp4");
            if (!copied.isEmpty()) {
                TimelineClip c = probeMediaClip(copied, "camera_booth.mp4", 0, 0.0);
                clips.add(c);
                syncLegacyFromClips();
                persistProjectState();
            }
        } else if (extraPath != null && !extraPath.isEmpty() && new File(extraPath).exists()) {
            String name = (extraName != null && !extraName.isEmpty()) ? extraName : new File(extraPath).getName();
            TimelineClip c = probeMediaClip(extraPath, name, 0, 0.0);
            clips.add(c);
            syncLegacyFromClips();
            persistProjectState();
        } else if (getIntent() == null || !getIntent().getBooleanExtra("openPicker", false)) {
            persistProjectState();
        }
        engine.create();
        if (getIntent() != null && getIntent().getBooleanExtra("openPicker", false)) {
            mainHandler.post(() -> openVideoPicker(false));
        }

        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setBackgroundColor(Color.parseColor(Theme.bg()));
        root.setPadding(0, dp(0), 0, 0);

        // 1. Top Bar
        LinearLayout topBar = new LinearLayout(this);
        topBar.setOrientation(LinearLayout.HORIZONTAL);
        topBar.setGravity(Gravity.CENTER_VERTICAL);
        topBar.setPadding(dp(6), 0, dp(6), 0);
        topBar.setLayoutParams(new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT, dp(45)
        ));

        ImageView closeBtn = new ImageView(this);
        closeBtn.setImageDrawable(Theme.closeIcon(this, Theme.fg()));
        closeBtn.setPadding(dp(5), dp(5), dp(5), dp(5));
        closeBtn.setOnClickListener(v -> finish());
        topBar.addView(closeBtn, new LinearLayout.LayoutParams(dp(40), dp(40)));

        topBar.addView(new View(this), new LinearLayout.LayoutParams(0, 1, 1f));

        ImageView addTopBtn = new ImageView(this);
        addTopBtn.setImageDrawable(Theme.plusIcon(this, Theme.fg()));
        addTopBtn.setPadding(dp(7), dp(7), dp(7), dp(7));
        addTopBtn.setBackground(roundedRect(Theme.cardRaised(), Theme.border(), 5));
        addTopBtn.setOnClickListener(v -> openVideoPicker(false));
        LinearLayout.LayoutParams abLp = new LinearLayout.LayoutParams(dp(32), dp(32));
        abLp.rightMargin = dp(8);
        topBar.addView(addTopBtn, abLp);

        TextView exportBtn = new TextView(this);
        exportBtn.setText("Export");
        exportBtn.setTextColor(Color.WHITE);
        exportBtn.setTextSize(14f);
        exportBtn.setTypeface(Typeface.DEFAULT_BOLD);
        exportBtn.setGravity(Gravity.CENTER);
        exportBtn.setBackground(roundedRect(Theme.accent(), null, 6));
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

        textPreviewOverlay = new FrameLayout(this);
        textPreviewOverlay.setBackgroundColor(Color.parseColor("#1F2430"));
        textPreviewOverlay.setVisibility(View.GONE);
        textPreviewLabel = new TextView(this);
        textPreviewLabel.setText("Your text");
        textPreviewLabel.setTextColor(Color.WHITE);
        textPreviewLabel.setTextSize(22f);
        textPreviewLabel.setTypeface(Typeface.DEFAULT_BOLD);
        textPreviewLabel.setGravity(Gravity.CENTER);
        textPreviewLabel.setBackground(roundedRect("#1F2430", Theme.muted(), 4));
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
        fullBtn.setImageDrawable(Theme.transportIcon(this, Theme.fg(), 0));
        fullBtn.setPadding(dp(7), dp(7), dp(7), dp(7));
        fullBtn.setOnClickListener(v -> toggleFullscreen());
        leftWrap.addView(fullBtn, new LinearLayout.LayoutParams(dp(32), dp(32)));
        transport.addView(leftWrap, new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f));

        playPauseBtn = new ImageView(this);
        playPauseBtn.setImageDrawable(Theme.transportIcon(this, Theme.fg(), 1));
        playPauseBtn.setPadding(dp(7), dp(7), dp(7), dp(7));
        playPauseBtn.setOnClickListener(v -> togglePlayback());
        transport.addView(playPauseBtn, new LinearLayout.LayoutParams(dp(34), dp(34)));

        LinearLayout rightWrap = new LinearLayout(this);
        rightWrap.setGravity(Gravity.END | Gravity.CENTER_VERTICAL);
        undoBtn = new ImageView(this);
        undoBtn.setImageDrawable(Theme.transportIcon(this, Theme.muted(), 3));
        undoBtn.setPadding(dp(7), dp(7), dp(7), dp(7));
        undoBtn.setOnClickListener(v -> performUndo());
        rightWrap.addView(undoBtn, new LinearLayout.LayoutParams(dp(32), dp(32)));

        redoBtn = new ImageView(this);
        redoBtn.setImageDrawable(Theme.transportIcon(this, Theme.muted(), 4));
        redoBtn.setPadding(dp(7), dp(7), dp(7), dp(7));
        redoBtn.setOnClickListener(v -> performRedo());
        rightWrap.addView(redoBtn, new LinearLayout.LayoutParams(dp(32), dp(32)));
        transport.addView(rightWrap, new LinearLayout.LayoutParams(
            0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f
        ));

        root.addView(transport);

        // 4. 2D-Scrollable, Pinch-Zoomable TimelineView with Sticky Ruler
        timelineView = new TimelineView(this);
        timelineView.setListener(this);
        timelineView.setClips(clips, selectedClipId, totalDurationSec);
        timelineArea = timelineView;
        root.addView(timelineView, new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT, dp(176)
        ));

        // 5. Scrollable Bottom Toolbar
        tbTopBorder = new View(this);
        tbTopBorder.setBackgroundColor(Color.parseColor(Theme.border()));
        root.addView(tbTopBorder, new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT, dp(1)
        ));

        toolbarScroll = new HorizontalScrollView(this);
        toolbarScroll.setHorizontalScrollBarEnabled(false);
        toolbarScroll.setFillViewport(true);
        FrameLayout toolbarHost = new FrameLayout(this);

        defaultToolbar = new LinearLayout(this);
        defaultToolbar.setOrientation(LinearLayout.HORIZONTAL);
        defaultToolbar.setPadding(dp(2), dp(2), dp(2), dp(2));

        defaultToolbar.addView(makeToolItem(0, "Edit", null, Theme.fg()));
        defaultToolbar.addView(makeToolItem(1, "Audio", null, Theme.fg()));
        defaultToolbar.addView(makeToolItem(2, "Text", v -> showAddTextSheet(true), Theme.fg()));
        defaultToolbar.addView(makeToolItem(3, "Stickers", null, Theme.fg()));
        defaultToolbar.addView(makeToolItem(4, "Clips", v -> openVideoPicker(false), Theme.fg()));
        defaultToolbar.addView(makeToolItem(6, "Overlay", v -> showOverlayToolbar(true), Theme.fg()));
        defaultToolbar.addView(makeToolItem(5, "Effects", null, Theme.fg()));
        defaultToolbar.addView(makeToolItem(6, "Captions", null, Theme.fg()));

        clipToolbar = new LinearLayout(this);
        clipToolbar.setOrientation(LinearLayout.HORIZONTAL);
        clipToolbar.setPadding(dp(2), dp(2), dp(2), dp(2));
        clipToolbar.setVisibility(View.GONE);

        clipToolbar.addView(makeToolItem(0, "Back", v -> setClipSelected(false), Theme.fg()));
        clipToolbar.addView(makeToolItem(0, "Split", v -> {
            currentFrame = Math.min(Math.max(1, totalFrames) - 1, currentFrame + 15);
            updatePlayheadPosition();
            renderCurrentFrame();
        }, Theme.fg()));
        clipToolbar.addView(makeToolItem(5, "Speed", v -> {
            pushUndo();
            playbackSpeed = playbackSpeed == 1.0f ? 1.5f : (playbackSpeed == 1.5f ? 2.0f : (playbackSpeed == 2.0f ? 0.5f : 1.0f));
            if (clipBadgeView != null) {
                clipBadgeView.setText(currentVideoName + " (" + playbackSpeed + "x)");
            }
        }, Theme.fg()));
        clipToolbar.addView(makeToolItem(1, "Volume", v -> {
            pushUndo();
            isMuted = !isMuted;
            if (clipBadgeView != null) {
                clipBadgeView.setText(currentVideoName + (isMuted ? " (Muted)" : ""));
            }
        }, Theme.fg()));
        clipToolbar.addView(makeToolItem(4, "Duplicate", v -> {
            TimelineClip sel = findSelectedClip();
            if (sel != null) {
                pushUndo();
                double insertAt = getTrackEndSec(sel.trackIndex);
                TimelineClip dup = sel.copy("clip-" + (nextClipSeq++), sel.trackIndex, insertAt);
                clips.add(dup);
                selectedClipId = dup.id;
                refreshTimelineAndRender();
            }
        }, Theme.fg()));
        clipToolbar.addView(makeToolItem(6, "Stack", v -> {
            TimelineClip sel = findSelectedClip();
            if (sel != null) {
                pushUndo();
                int newTrack = nextOverlayTrackIndex();
                TimelineClip stacked = sel.copy("clip-" + (nextClipSeq++), newTrack, sel.startSec);
                clips.add(stacked);
                selectedClipId = stacked.id;
                refreshTimelineAndRender();
            }
        }, Theme.fg()));
        clipToolbar.addView(makeToolItem(5, "Delete", v -> {
            if (!selectedClipId.isEmpty()) {
                pushUndo();
                for (int i = clips.size() - 1; i >= 0; i--) {
                    if (clips.get(i).id.equals(selectedClipId)) {
                        clips.remove(i);
                        break;
                    }
                }
                selectedClipId = "";
                setClipSelected(false);
                refreshTimelineAndRender();
            }
        }, "#EF4444"));

        overlayToolbar = new LinearLayout(this);
        overlayToolbar.setOrientation(LinearLayout.HORIZONTAL);
        overlayToolbar.setGravity(Gravity.CENTER_VERTICAL);
        overlayToolbar.setPadding(dp(8), dp(2), dp(8), dp(2));
        overlayToolbar.setVisibility(View.GONE);

        TextView overlayBackBtn = new TextView(this);
        overlayBackBtn.setText("\u2039");
        overlayBackBtn.setTextColor(Color.parseColor(Theme.fg()));
        overlayBackBtn.setTextSize(22f);
        overlayBackBtn.setGravity(Gravity.CENTER);
        overlayBackBtn.setBackground(roundedRect(Theme.cardRaised(), Theme.border(), 8));
        overlayBackBtn.setOnClickListener(v -> showOverlayToolbar(false));
        overlayToolbar.addView(overlayBackBtn, new LinearLayout.LayoutParams(dp(36), dp(46)));

        overlayToolbar.addView(new View(this), new LinearLayout.LayoutParams(0, 1, 1f));

        LinearLayout addOverlayBtn = new LinearLayout(this);
        addOverlayBtn.setOrientation(LinearLayout.VERTICAL);
        addOverlayBtn.setGravity(Gravity.CENTER);
        addOverlayBtn.setPadding(dp(12), dp(4), dp(12), dp(4));
        addOverlayBtn.setOnClickListener(v -> openVideoPicker(true));

        ImageView addOverlayIcon = new ImageView(this);
        addOverlayIcon.setImageDrawable(Theme.plusIcon(this, Theme.fg()));
        addOverlayIcon.setPadding(dp(4), dp(4), dp(4), dp(4));
        addOverlayIcon.setBackground(roundedRect(Theme.bg(), Theme.fg(), 4));
        addOverlayBtn.addView(addOverlayIcon, new LinearLayout.LayoutParams(dp(22), dp(22)));

        TextView addOverlayLbl = new TextView(this);
        addOverlayLbl.setText("Add overlay");
        addOverlayLbl.setTextColor(Color.parseColor(Theme.fg()));
        addOverlayLbl.setTextSize(12f);
        addOverlayLbl.setTypeface(Theme.fontBold());
        LinearLayout.LayoutParams aolLp = new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT
        );
        aolLp.topMargin = dp(4);
        addOverlayBtn.addView(addOverlayLbl, aolLp);
        overlayToolbar.addView(addOverlayBtn);

        overlayToolbar.addView(new View(this), new LinearLayout.LayoutParams(0, 1, 1f));

        toolbarHost.addView(defaultToolbar);
        toolbarHost.addView(clipToolbar);
        toolbarHost.addView(overlayToolbar);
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
        iconTv.setTextColor(Color.parseColor(Theme.muted()));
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
        sheet.setBackground(roundedRect(Theme.card(), Theme.border(), 20));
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
        closeBtn.setTextColor(Color.parseColor(Theme.muted()));
        closeBtn.setTextSize(18f);
        closeBtn.setPadding(dp(8), dp(4), dp(4), dp(4));
        closeBtn.setOnClickListener(v -> showAddTextSheet(false));
        tabs.addView(closeBtn);
        sheet.addView(tabs);

        // Text input
        TextView textLbl = new TextView(this);
        textLbl.setText("Text");
        textLbl.setTextColor(Color.parseColor(Theme.muted()));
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
        textInput.setBackground(roundedRect(Theme.bg(), Theme.border(), 10));
        textInput.setPadding(dp(14), dp(12), dp(14), dp(12));
        textInput.addTextChangedListener(this);
        sheet.addView(textInput);

        // Style grid (3x2)
        TextView styleLbl = new TextView(this);
        styleLbl.setText("Style");
        styleLbl.setTextColor(Color.parseColor(Theme.muted()));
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
        row1.addView(makeStyleCard("Outline", Theme.fg(), false));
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
        addBtn.setBackground(roundedRect(Theme.accent(), null, 12));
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
        tv.setTextColor(Color.parseColor(active ? "#0B1020" : Theme.fg()));
        tv.setBackground(roundedRect(active ? Theme.accent() : Theme.cardRaised(), active ? null : Theme.border(), 16));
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
        card.setBackground(roundedRect(Theme.bg(), selected ? Theme.accent() : Theme.border(), 10));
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
        lb.setTextColor(Color.parseColor(Theme.muted()));
        lb.setTextSize(11f);
        card.addView(lb);
        return card;
    }

    private void showOverlayToolbar(boolean show) {
        if (show) {
            clipSelected = false;
            selectedClipId = "";
            if (timelineView != null) { timelineView.setClipSelected(""); }
            defaultToolbar.setVisibility(View.GONE);
            clipToolbar.setVisibility(View.GONE);
            overlayToolbar.setVisibility(View.VISIBLE);
        } else {
            overlayToolbar.setVisibility(View.GONE);
            defaultToolbar.setVisibility(clipSelected ? View.GONE : View.VISIBLE);
            clipToolbar.setVisibility(clipSelected ? View.VISIBLE : View.GONE);
        }
    }

    private void setClipSelected(boolean selected) {
        clipSelected = selected;
        if (!selected) {
            selectedClipId = "";
        }
        if (overlayToolbar != null) { overlayToolbar.setVisibility(View.GONE); }
        defaultToolbar.setVisibility(selected ? View.GONE : View.VISIBLE);
        clipToolbar.setVisibility(selected ? View.VISIBLE : View.GONE);
        if (timelineView != null) { timelineView.setClipSelected(selectedClipId); }
    }

    private LinearLayout makeToolItem(int iconKind, String label, View.OnClickListener onClick, String colorHex) {
        LinearLayout item = new LinearLayout(this);
        item.setOrientation(LinearLayout.VERTICAL);
        item.setGravity(Gravity.CENTER);
        // item.setBackground(roundedRect(Theme.cardRaised(), Theme.border(), 10));
        LinearLayout.LayoutParams itemLp = new LinearLayout.LayoutParams(dp(54), dp(48));
        itemLp.setMargins(dp(1), dp(1), dp(1), dp(1));
        item.setLayoutParams(itemLp);
        if (onClick != null) {
            item.setOnClickListener(onClick);
        }

        ImageView ic = new ImageView(this);
        ic.setImageDrawable(Theme.strokeIcon(this, colorHex, iconKind));
        item.addView(ic, new LinearLayout.LayoutParams(dp(22), dp(22)));

        TextView lb = new TextView(this);
        lb.setText(label);
        lb.setTextColor(Color.parseColor(colorHex));
        lb.setTextSize(16f);
        lb.setTypeface(Theme.fontBold());
        lb.setGravity(Gravity.CENTER);
        LinearLayout.LayoutParams lbLp = new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT
        );
        lbLp.topMargin = dp(2);
        item.addView(lb, lbLp);
        return item;
    }

    @Override public void onScrub(double timeSec) {
        pausePlayback();
        currentFrame = Math.min(Math.max(0, totalFrames - 1), (int) Math.round(timeSec * FPS));
        renderCurrentFrame();
    }
    @Override public void onClipClicked(String clipId) {
        if (clipId != null && clipId.equals(selectedClipId) && clipSelected) {
            setClipSelected(false);
        } else {
            selectedClipId = clipId != null ? clipId : "";
            setClipSelected(!selectedClipId.isEmpty());
        }
    }
    @Override public void onClipMoved(String clipId, int newTrackIndex, double newStartSec) {
        for (TimelineClip c : clips) {
            if (c.id.equals(clipId)) {
                pushUndo();
                c.trackIndex = Math.max(0, newTrackIndex);
                c.startSec = Math.max(0.0, newStartSec);
                if (c.trackIndex == 0) {
                    c.scale = 1.0f;
                    c.offsetX = 0.0f;
                    c.offsetY = 0.0f;
                } else if (c.scale >= 0.99f) {
                    c.scale = 0.55f;
                }
                selectedClipId = c.id;
                setClipSelected(true);
                refreshTimelineAndRender();
                break;
            }
        }
    }
    @Override public void onClipTrimmed(String clipId, double newStartSec, double newDurationSec, double newTrimStartSec) {
        for (TimelineClip c : clips) {
            if (c.id.equals(clipId)) {
                pushUndo();
                c.startSec = Math.max(0.0, newStartSec);
                c.durationSec = Math.max(0.2, newDurationSec);
                c.trimStartSec = Math.max(0.0, newTrimStartSec);
                selectedClipId = c.id;
                setClipSelected(true);
                refreshTimelineAndRender();
                break;
            }
        }
    }
    @Override public void onAddClipClicked() { openVideoPicker(false); }
    @Override public void onAddTextClicked() { showAddTextSheet(true); }
    @Override public void onMuteToggled(boolean muted) { pushUndo(); isMuted = muted; }

    private void updatePlayheadPosition() {
        if (timelineView != null) {
            timelineView.scrollToTime((double) currentFrame / (double) FPS);
            return;
        }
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
        if (timelineView != null) {
            timelineView.setTimecode(sec);
            return;
        }
        String cur = String.format(Locale.US, "00:%05.2f", sec);
        String full = cur + " / " + String.format(Locale.US, "00:%05.2f", totalDurationSec);
        SpannableString ss = new SpannableString(full);
        ss.setSpan(new ForegroundColorSpan(Color.parseColor(Theme.fg())), 0, cur.length(), Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
        ss.setSpan(new ForegroundColorSpan(Color.parseColor(Theme.muted())), cur.length(), full.length(), Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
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
        StringBuilder sb = new StringBuilder();
        sb.append(playbackSpeed).append("|").append(isMuted).append("|").append(activeTextContent).append("|").append(selectedClipId);
        for (TimelineClip c : clips) {
            sb.append("\n").append(c.serialize());
        }
        return sb.toString();
    }

    private void applySnapshotData(String snap) {
        if (snap == null || snap.isEmpty()) return;
        String[] lines = snap.split("\n", -1);
        String[] header = lines[0].split("\\|", -1);
        if (header.length >= 4) {
            playbackSpeed = Float.parseFloat(header[0]);
            isMuted = Boolean.parseBoolean(header[1]);
            activeTextContent = header[2];
            selectedClipId = header[3];
        }
        clips.clear();
        for (int i = 1; i < lines.length; i++) {
            TimelineClip c = TimelineClip.deserialize(lines[i]);
            if (c != null) {
                clips.add(c);
            }
        }
    }

    private void restoreSnapshot(String snap) {
        if (snap == null || snap.isEmpty()) return;
        applySnapshotData(snap);
        clipSelected = !selectedClipId.isEmpty();
        defaultToolbar.setVisibility(clipSelected ? View.GONE : View.VISIBLE);
        clipToolbar.setVisibility(clipSelected ? View.VISIBLE : View.GONE);
        refreshTimelineAndRender();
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
            undoBtn.setImageDrawable(Theme.transportIcon(this, undoStack.isEmpty() ? Theme.muted() : Theme.fg(), 3));
        }
        if (redoBtn != null) {
            redoBtn.setImageDrawable(Theme.transportIcon(this, redoStack.isEmpty() ? Theme.muted() : Theme.fg(), 4));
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
            if (clips.isEmpty()) {
                return;
            }
            if (currentFrame >= Math.max(0, totalFrames - 1)) {
                currentFrame = 0;
                updatePlayheadPosition();
            }
            isPlaying = true;
            playPauseBtn.setImageDrawable(Theme.transportIcon(this, Theme.fg(), 2));
            startHardwarePlayback();
        }
    }

    private void startHardwarePlayback() {
        double t = (double) currentFrame / (double) FPS;
        List<TimelineClip> active = getActiveClipsAtTime(t);
        if (active.size() != 1 || active.get(0).isImage) {
            if (mediaPlayer != null) {
                try {
                    mediaPlayer.release();
                } catch (Exception ignored) {
                }
                mediaPlayer = null;
            }
            activeMediaPlayerClipId = "";
            if (playbackSurfaceView != null) {
                playbackSurfaceView.setVisibility(View.GONE);
            }
            renderCurrentFrame();
            mainHandler.removeCallbacks(this);
            mainHandler.postDelayed(this, Math.max(16L, Math.round(33.0 / playbackSpeed)));
            return;
        }
        TimelineClip clip = active.get(0);
        try {
            if (mediaPlayer != null) {
                mediaPlayer.release();
                mediaPlayer = null;
            }
            mediaPlayer = new MediaPlayer();
            mediaPlayer.setDataSource(clip.path);
            mediaPlayer.setLooping(false);
            mediaPlayer.setOnCompletionListener(this);
            activeMediaPlayerClipId = clip.id;
            activeMediaPlayerClipStartSec = clip.startSec;
            activeMediaPlayerClipEndSec = clip.startSec + clip.durationSec;
            activeMediaPlayerTrimStartSec = clip.trimStartSec;
            int surfW = surfaceView.getWidth() > 0 ? surfaceView.getWidth() : previewContainer.getWidth();
            int surfH = surfaceView.getHeight() > 0 ? surfaceView.getHeight() : previewContainer.getHeight();
            float clipAspect = (clip.mediaWidth > 0 && clip.mediaHeight > 0)
                ? ((float) clip.mediaWidth / (float) clip.mediaHeight)
                : videoAspect;
            int pbW = surfW;
            int pbH = surfH;
            if (surfW > 0 && surfH > 0) {
                float surfAspect = (float) surfW / (float) surfH;
                if (surfAspect > clipAspect) {
                    pbH = surfH;
                    pbW = Math.max(1, Math.round(surfH * clipAspect));
                } else {
                    pbW = surfW;
                    pbH = Math.max(1, Math.round(surfW / clipAspect));
                }
            }
            FrameLayout.LayoutParams pbLp = new FrameLayout.LayoutParams(pbW, pbH, Gravity.CENTER);
            playbackSurfaceView.setLayoutParams(pbLp);
            playbackSurfaceView.setVisibility(View.VISIBLE);
            if (playbackSurfaceReady) {
                mediaPlayer.setDisplay(playbackSurfaceView.getHolder());
            }
            mediaPlayer.prepare();
            int seekMs = (int) Math.round(Math.max(0.0, (t - clip.startSec) + clip.trimStartSec) * 1000.0);
            mediaPlayer.seekTo(seekMs);
            mediaPlayer.start();
            mainHandler.removeCallbacks(this);
            mainHandler.post(this);
        } catch (Exception e) {
            playbackSurfaceView.setVisibility(View.GONE);
            mainHandler.removeCallbacks(this);
            mainHandler.post(this);
        }
    }

    private void pausePlayback() {
        isPlaying = false;
        playPauseBtn.setImageDrawable(Theme.transportIcon(this, Theme.fg(), 1));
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

    private void openVideoPicker(boolean asOverlay) {
        pausePlayback();
        pendingImportAsOverlay = asOverlay;
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.setType("*/*");
        intent.putExtra(Intent.EXTRA_MIME_TYPES, new String[]{"video/*", "image/*"});
        intent.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
        startActivityForResult(intent, PICK_VIDEO_REQ);
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode == PICK_VIDEO_REQ && resultCode == RESULT_OK && data != null) {
            List<Uri> uris = new ArrayList<>();
            ClipData clipData = data.getClipData();
            if (clipData != null && clipData.getItemCount() > 0) {
                for (int i = 0; i < clipData.getItemCount(); i++) {
                    Uri u = clipData.getItemAt(i).getUri();
                    if (u != null) uris.add(u);
                }
            } else if (data.getData() != null) {
                uris.add(data.getData());
            }
            if (uris.isEmpty()) return;

            pushUndo();
            double playheadSec = (double) currentFrame / (double) FPS;
            boolean wasEmpty = clips.isEmpty();
            for (Uri uri : uris) {
                String displayName = queryDisplayName(uri, "media_clip.mp4");
                String uniqueName = System.currentTimeMillis() + "_" + displayName.replaceAll("[^a-zA-Z0-9._-]", "_");
                String copied = copyUriToFiles(uri, uniqueName);
                if (copied.isEmpty()) continue;

                int targetTrack = pendingImportAsOverlay ? nextOverlayTrackIndex() : 0;
                double startAt = pendingImportAsOverlay ? playheadSec : getTrackEndSec(0);
                TimelineClip clip = probeMediaClip(copied, displayName, targetTrack, startAt);
                clips.add(clip);
                selectedClipId = clip.id;
            }
            if (wasEmpty && !clips.isEmpty()) {
                currentFrame = 0;
            }
            refreshTimelineAndRender();
            if (previewContainer.getWidth() > 0 && previewContainer.getHeight() > 0) {
                fitSurfaceToAspect(previewContainer.getWidth(), previewContainer.getHeight(), videoAspect);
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
        persistProjectState();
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
            renderPending = true;
            return;
        }
        renderPending = false;
        final long ticks = Math.round(sec * 1_000_000.0);
        final String sceneJson = buildSceneJson(frame, ticks);
        renderExecutor.execute(() -> {
            try {
                String lr = engine.loadScene(sceneJson);
                String rr = engine.renderToSurface();
                Log.i("ClypraEditor", "renderCurrentFrame frame=" + frame + " load=" + lr + " render=" + rr);
            } finally {
                renderInFlight.set(false);
                if (renderPending) {
                    renderPending = false;
                    mainHandler.post(this::renderCurrentFrame);
                }
            }
        });
    }

    private String buildSceneJson(int frameIndex, long ticks) {
        double t = (double) frameIndex / (double) FPS;
        List<TimelineClip> active = getActiveClipsAtTime(t);
        StringBuilder layersJson = new StringBuilder("[");
        for (int i = 0; i < active.size(); i++) {
            TimelineClip c = active.get(i);
            String escaped = c.path.replace("\\", "\\\\").replace("\"", "\\\"");
            double localSec = c.isImage ? 0.0 : Math.max(0.0, (t - c.startSec) + c.trimStartSec);
            long clipTicks = Math.round(localSec * 1_000_000.0);
            int clipFrame = (int) Math.round(localSec * FPS);

            float boxW = canvasW * c.scale;
            float boxH = canvasH * c.scale;
            float mediaAspect = (c.mediaWidth > 0 && c.mediaHeight > 0)
                ? ((float) c.mediaWidth / (float) c.mediaHeight)
                : ((float) canvasW / (float) canvasH);
            float drawW;
            float drawH;
            if ((boxW / boxH) > mediaAspect) {
                drawH = boxH;
                drawW = boxH * mediaAspect;
            } else {
                drawW = boxW;
                drawH = boxW / mediaAspect;
            }
            float drawX = canvasW * (0.5f + c.offsetX) - drawW * 0.5f;
            float drawY = canvasH * (0.5f + c.offsetY) - drawH * 0.5f;

            if (i > 0) layersJson.append(",");
            layersJson.append("{")
                .append("\"layerId\":\"").append(c.id).append("\",")
                .append("\"assetId\":\"").append(c.id).append("\",")
                .append("\"videoPath\":\"").append(escaped).append("\",")
                .append("\"sourceTime\":{\"frameIndex\":").append(clipFrame).append(",\"ticks\":").append(clipTicks).append(",\"timescale\":1000000},")
                .append("\"x\":").append(drawX).append(",\"y\":").append(drawY).append(",\"width\":").append(drawW).append(",\"height\":").append(drawH).append(",")
                .append("\"rotation\":").append(c.rotationDeg).append(".0,")
                .append("\"opacity\":").append(c.opacity).append(",\"zIndex\":").append(c.trackIndex).append(",\"blendMode\":\"normal\"")
                .append("}");
        }
        layersJson.append("]");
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
            + "  \"videoLayers\":" + layersJson.toString()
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

    private boolean isImageName(String name) {
        if (name == null) return false;
        String lower = name.toLowerCase(Locale.US);
        return lower.endsWith(".png") || lower.endsWith(".jpg") || lower.endsWith(".jpeg")
            || lower.endsWith(".webp") || lower.endsWith(".bmp");
    }

    private TimelineClip probeMediaClip(String path, String displayName, int trackIndex, double startSec) {
        boolean isImg = isImageName(displayName) || isImageName(path);
        double dur = 3.0;
        int w = canvasW;
        int h = canvasH;
        int rot = 0;
        if (isImg) {
            BitmapFactory.Options bounds = new BitmapFactory.Options();
            bounds.inJustDecodeBounds = true;
            BitmapFactory.decodeFile(path, bounds);
            int sample = 1;
            while (bounds.outWidth / sample > 1920 || bounds.outHeight / sample > 1920) {
                sample *= 2;
            }
            BitmapFactory.Options decOpts = new BitmapFactory.Options();
            decOpts.inSampleSize = sample;
            decOpts.inPreferredConfig = Bitmap.Config.ARGB_8888;
            Bitmap bmp = BitmapFactory.decodeFile(path, decOpts);
            if (bmp != null) {
                int exifRot = 0;
                try {
                    ExifInterface exif = new ExifInterface(path);
                    int orientation = exif.getAttributeInt(ExifInterface.TAG_ORIENTATION, ExifInterface.ORIENTATION_NORMAL);
                    if (orientation == ExifInterface.ORIENTATION_ROTATE_90) exifRot = 90;
                    else if (orientation == ExifInterface.ORIENTATION_ROTATE_180) exifRot = 180;
                    else if (orientation == ExifInterface.ORIENTATION_ROTATE_270) exifRot = 270;
                } catch (Exception ignored) {
                }
                if (exifRot != 0) {
                    Matrix m = new Matrix();
                    m.postRotate(exifRot);
                    Bitmap rotated = Bitmap.createBitmap(bmp, 0, 0, bmp.getWidth(), bmp.getHeight(), m, true);
                    if (rotated != bmp) bmp.recycle();
                    bmp = rotated;
                }
                int maxSide = Math.max(bmp.getWidth(), bmp.getHeight());
                if (maxSide > 1920) {
                    float scale = 1920f / (float) maxSide;
                    int sw = Math.max(1, Math.round(bmp.getWidth() * scale));
                    int sh = Math.max(1, Math.round(bmp.getHeight() * scale));
                    Bitmap scaled = Bitmap.createScaledBitmap(bmp, sw, sh, true);
                    if (scaled != bmp) bmp.recycle();
                    bmp = scaled;
                }
                w = bmp.getWidth();
                h = bmp.getHeight();
                rot = 0;
                String rgbaPath = path + ".rgba";
                try (FileOutputStream fos = new FileOutputStream(rgbaPath)) {
                    byte[] hdr = new byte[8];
                    hdr[0] = (byte) (w & 0xFF);
                    hdr[1] = (byte) ((w >> 8) & 0xFF);
                    hdr[2] = (byte) ((w >> 16) & 0xFF);
                    hdr[3] = (byte) ((w >> 24) & 0xFF);
                    hdr[4] = (byte) (h & 0xFF);
                    hdr[5] = (byte) ((h >> 8) & 0xFF);
                    hdr[6] = (byte) ((h >> 16) & 0xFF);
                    hdr[7] = (byte) ((h >> 24) & 0xFF);
                    fos.write(hdr);
                    ByteBuffer buf = ByteBuffer.allocate(w * h * 4);
                    bmp.copyPixelsToBuffer(buf);
                    fos.write(buf.array());
                    path = rgbaPath;
                } catch (Exception ignored) {
                }
                bmp.recycle();
            }
        } else {
            MediaMetadataRetriever retriever = new MediaMetadataRetriever();
            try {
                retriever.setDataSource(path);
                String wStr = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_WIDTH);
                String hStr = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_HEIGHT);
                String rStr = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_ROTATION);
                String dStr = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION);
                if (dStr != null) {
                    dur = Math.max(0.2, Long.parseLong(dStr) / 1000.0);
                }
                w = wStr != null ? Integer.parseInt(wStr) : 1280;
                h = hStr != null ? Integer.parseInt(hStr) : 720;
                rot = rStr != null ? Integer.parseInt(rStr) : 0;
                if (rot == 90 || rot == 270) {
                    int tmp = w;
                    w = h;
                    h = tmp;
                }
            } catch (Exception ignored) {
            } finally {
                try {
                    retriever.release();
                } catch (Exception ignored) {
                }
            }
        }
        return new TimelineClip("clip-" + (nextClipSeq++), trackIndex, path, displayName, isImg, startSec, dur, rot, w, h);
    }

    private double getTrackEndSec(int trackIndex) {
        double end = 0.0;
        for (TimelineClip c : clips) {
            if (c.trackIndex == trackIndex) {
                end = Math.max(end, c.startSec + c.durationSec);
            }
        }
        return end;
    }

    private int nextOverlayTrackIndex() {
        int max = 0;
        for (TimelineClip c : clips) {
            if (c.trackIndex > max) max = c.trackIndex;
        }
        return max + 1;
    }

    private TimelineClip findSelectedClip() {
        if (selectedClipId.isEmpty()) return null;
        for (TimelineClip c : clips) {
            if (c.id.equals(selectedClipId)) return c;
        }
        return null;
    }

    private List<TimelineClip> getActiveClipsAtTime(double t) {
        List<TimelineClip> out = new ArrayList<>();
        for (TimelineClip c : clips) {
            double end = c.startSec + c.durationSec;
            if (t >= c.startSec && (t < end || (totalDurationSec > 0.0 && Math.abs(t - totalDurationSec) < 0.04 && Math.abs(end - totalDurationSec) < 0.04))) {
                out.add(c);
            }
        }
        Collections.sort(out, (a, b) -> Integer.compare(a.trackIndex, b.trackIndex));
        return out;
    }

    private void syncLegacyFromClips() {
        double maxEnd = 0.0;
        for (TimelineClip c : clips) {
            maxEnd = Math.max(maxEnd, c.startSec + c.durationSec);
        }
        totalDurationSec = maxEnd;
        totalFrames = Math.max(1, (int) Math.round(totalDurationSec * FPS));
        if (clips.isEmpty()) {
            currentVideoPath = "";
            currentVideoName = "";
            videoRotationDeg = 0;
        } else {
            TimelineClip first = clips.get(0);
            currentVideoPath = first.path;
            currentVideoName = first.name;
            videoRotationDeg = first.rotationDeg;
        }
    }

    private void refreshTimelineAndRender() {
        syncLegacyFromClips();
        if (currentFrame >= totalFrames) {
            currentFrame = Math.max(0, totalFrames - 1);
        }
        if (timelineView != null) {
            timelineView.setClips(clips, selectedClipId, totalDurationSec);
        }
        updatePlayheadPosition();
        renderCurrentFrame();
        persistProjectState();
    }

    private void persistProjectState() {
        if (projectId == null || projectId.isEmpty()) return;
        String displayName = (currentVideoName != null && !currentVideoName.isEmpty())
            ? currentVideoName
            : "Untitled project";
        getSharedPreferences("clypra_prefs", MODE_PRIVATE)
            .edit()
            .putString("project_state_" + projectId, snapshotState())
            .apply();
        saveRecentProject(displayName, formatDuration(totalDurationSec), selectedAspect, currentVideoPath);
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

    private String formatDuration(double sec) {
        int s = Math.max(0, (int) Math.round(sec));
        return String.format(Locale.US, "%02d:%02d", s / 60, s % 60);
    }

    private void saveRecentProject(String name, String duration, String resolution, String videoPath) {
        String safePath = videoPath != null ? videoPath : "";
        if (!safePath.isEmpty()) {
            ThumbnailCache.pregenerate(this, safePath);
        }
        String entry = name + "|" + duration + "|" + resolution + "|" + safePath + "|" + projectId;
        String existing = getSharedPreferences("clypra_prefs", MODE_PRIVATE).getString("recent_projects", "");
        StringBuilder sb = new StringBuilder(entry);
        for (String line : existing.split("\n")) {
            if (line.isEmpty()) continue;
            String[] p = line.split("\\|", -1);
            boolean sameProject = (p.length >= 5 && !projectId.isEmpty() && projectId.equals(p[4]))
                || (p.length < 5 && line.startsWith(name + "|"));
            if (!sameProject) {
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

    private String queryDisplayName(Uri uri, String fallback) {
        try (Cursor c = getContentResolver().query(uri, new String[]{OpenableColumns.DISPLAY_NAME}, null, null, null)) {
            if (c != null && c.moveToFirst()) {
                int idx = c.getColumnIndex(OpenableColumns.DISPLAY_NAME);
                if (idx >= 0) {
                    String name = c.getString(idx);
                    if (name != null && !name.isEmpty()) {
                        return name;
                    }
                }
            }
        } catch (Exception ignored) {
        }
        return fallback;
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
