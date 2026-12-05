package com.clypra.mobile.app;

import android.app.Activity;
import android.content.Intent;
import android.graphics.Color;
import android.graphics.Typeface;
import android.media.MediaMetadataRetriever;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.Gravity;
import android.view.SurfaceHolder;
import android.view.SurfaceView;
import android.view.View;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.SeekBar;
import android.widget.TextView;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;

public class EditorActivity extends Activity implements SurfaceHolder.Callback, Runnable, SeekBar.OnSeekBarChangeListener {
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
    private TextView clipLabelView;
    private TextView telemetryView;
    private Button playPauseBtn;
    private SeekBar timelineSeekBar;

    private String currentVideoPath = "";
    private String currentVideoName = "test-effect-fixture.mov";
    private float videoAspect = 16f / 9f;
    private int currentFrame = 0;
    private long generation = 1L;
    private boolean isPlaying = false;
    private boolean surfaceReady = false;
    private boolean showTelemetry = false;

    @Override
    public void run() {
        if (!isPlaying) {
            return;
        }
        currentFrame = (currentFrame + 1) % TOTAL_FRAMES;
        timelineSeekBar.setProgress(currentFrame);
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
        root.setPadding(24, 40, 24, 24);

        // Top Bar
        LinearLayout topBar = new LinearLayout(this);
        topBar.setOrientation(LinearLayout.HORIZONTAL);
        topBar.setGravity(Gravity.CENTER_VERTICAL);
        topBar.setPadding(0, 0, 0, 16);

        TextView title = new TextView(this);
        title.setText("Clypra");
        title.setTextColor(Color.WHITE);
        title.setTextSize(20f);
        title.setTypeface(Typeface.DEFAULT_BOLD);
        topBar.addView(title, new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f));

        Button importBtn = makeButton("Import", "#2563EB");
        importBtn.setOnClickListener(v -> openVideoPicker());
        topBar.addView(importBtn);

        Button statsBtn = makeButton("Stats", "#1E293B");
        LinearLayout.LayoutParams statsLp = new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT
        );
        statsLp.leftMargin = 12;
        statsBtn.setOnClickListener(v -> {
            showTelemetry = !showTelemetry;
            telemetryView.setVisibility(showTelemetry ? View.VISIBLE : View.GONE);
        });
        topBar.addView(statsBtn, statsLp);

        root.addView(topBar);

        // Telemetry (collapsible)
        telemetryView = new TextView(this);
        telemetryView.setTextColor(Color.parseColor("#94A3B8"));
        telemetryView.setTextSize(11f);
        telemetryView.setBackgroundColor(Color.parseColor("#171A22"));
        telemetryView.setPadding(16, 12, 16, 12);
        telemetryView.setVisibility(View.GONE);
        root.addView(telemetryView, new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT
        ));

        // Aspect-fit Preview Container
        previewContainer = new FrameLayout(this);
        previewContainer.setBackgroundColor(Color.BLACK);
        surfaceView = new SurfaceView(this);
        surfaceView.getHolder().addCallback(this);
        FrameLayout.LayoutParams svLp = new FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT, Gravity.CENTER
        );
        previewContainer.addView(surfaceView, svLp);

        LinearLayout.LayoutParams previewLp = new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT, 0, 1f
        );
        previewLp.topMargin = 12;
        previewLp.bottomMargin = 16;
        root.addView(previewContainer, previewLp);

        previewContainer.addOnLayoutChangeListener((v, l, t, r, b, ol, ot, or, ob) -> {
            int w = r - l;
            int h = b - t;
            if (w > 0 && h > 0) {
                fitSurfaceToAspect(w, h, videoAspect);
            }
        });

        // Transport Controls
        LinearLayout transport = new LinearLayout(this);
        transport.setOrientation(LinearLayout.HORIZONTAL);
        transport.setGravity(Gravity.CENTER_VERTICAL);
        transport.setBackgroundColor(Color.parseColor("#171A22"));
        transport.setPadding(16, 12, 16, 12);

        Button stepBackBtn = makeButton("-1f", "#1E293B");
        stepBackBtn.setOnClickListener(v -> {
            pausePlayback();
            currentFrame = (currentFrame - 1 + TOTAL_FRAMES) % TOTAL_FRAMES;
            timelineSeekBar.setProgress(currentFrame);
            renderCurrentFrame();
        });
        transport.addView(stepBackBtn);

        playPauseBtn = makeButton("Play", "#2563EB");
        LinearLayout.LayoutParams ppLp = new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT
        );
        ppLp.leftMargin = 12;
        ppLp.rightMargin = 12;
        playPauseBtn.setOnClickListener(v -> togglePlayback());
        transport.addView(playPauseBtn, ppLp);

        Button stepFwdBtn = makeButton("+1f", "#1E293B");
        stepFwdBtn.setOnClickListener(v -> {
            pausePlayback();
            currentFrame = (currentFrame + 1) % TOTAL_FRAMES;
            timelineSeekBar.setProgress(currentFrame);
            renderCurrentFrame();
        });
        transport.addView(stepFwdBtn);

        timecodeView = new TextView(this);
        timecodeView.setTextColor(Color.WHITE);
        timecodeView.setTextSize(13f);
        timecodeView.setGravity(Gravity.END);
        timecodeView.setText("00:00.00 / 00:05.00");
        transport.addView(timecodeView, new LinearLayout.LayoutParams(
            0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f
        ));

        root.addView(transport);

        // Timeline Scrubber + Clip Track
        LinearLayout timelineBox = new LinearLayout(this);
        timelineBox.setOrientation(LinearLayout.VERTICAL);
        timelineBox.setBackgroundColor(Color.parseColor("#171A22"));
        timelineBox.setPadding(16, 12, 16, 16);
        LinearLayout.LayoutParams tlLp = new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT
        );
        tlLp.topMargin = 12;

        timelineSeekBar = new SeekBar(this);
        timelineSeekBar.setMax(TOTAL_FRAMES - 1);
        timelineSeekBar.setOnSeekBarChangeListener(this);
        timelineBox.addView(timelineSeekBar);

        clipLabelView = new TextView(this);
        clipLabelView.setText("V1  " + currentVideoName);
        clipLabelView.setTextColor(Color.WHITE);
        clipLabelView.setTextSize(12f);
        clipLabelView.setBackgroundColor(Color.parseColor("#1D4ED8"));
        clipLabelView.setPadding(16, 14, 16, 14);
        LinearLayout.LayoutParams clipLp = new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT
        );
        clipLp.topMargin = 10;
        timelineBox.addView(clipLabelView, clipLp);

        root.addView(timelineBox, tlLp);
        setContentView(root);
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

    private Button makeButton(String label, String hexBg) {
        Button b = new Button(this);
        b.setText(label);
        b.setTextColor(Color.WHITE);
        b.setBackgroundColor(Color.parseColor(hexBg));
        b.setAllCaps(false);
        b.setPadding(24, 12, 24, 12);
        return b;
    }

    private void togglePlayback() {
        if (isPlaying) {
            pausePlayback();
        } else {
            isPlaying = true;
            playPauseBtn.setText("Pause");
            mainHandler.post(this);
        }
    }

    private void pausePlayback() {
        isPlaying = false;
        playPauseBtn.setText("Play");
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
                clipLabelView.setText("V1  " + currentVideoName);
                currentFrame = 0;
                timelineSeekBar.setProgress(0);
                renderCurrentFrame();
            }
        }
    }

    @Override
    public void onProgressChanged(SeekBar seekBar, int progress, boolean fromUser) {
        if (fromUser) {
            currentFrame = progress;
            renderCurrentFrame();
        }
    }

    @Override public void onStartTrackingTouch(SeekBar seekBar) { pausePlayback(); }
    @Override public void onStopTrackingTouch(SeekBar seekBar) {}

    @Override public void surfaceCreated(SurfaceHolder holder) {}

    @Override
    public void surfaceChanged(SurfaceHolder holder, int format, int width, int height) {
        if (width <= 0 || height <= 0) {
            return;
        }
        String attachRes = engine.attachSurface(holder.getSurface(), width, height);
        surfaceReady = true;
        renderCurrentFrame();
        if (showTelemetry) {
            telemetryView.setText("Attach=" + attachRes + "\n" + engine.telemetryJson());
        }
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
        timecodeView.setText(String.format(Locale.US, "00:%05.2f / 00:05.00", sec));

        if (!renderInFlight.compareAndSet(false, true)) {
            return;
        }
        final long ticks = Math.round(sec * 1_000_000.0);
        final String sceneJson = buildSceneJson(currentVideoPath, frame, ticks);
        renderExecutor.execute(() -> {
            try {
                String sceneRes = engine.loadScene(sceneJson);
                String renderRes = engine.renderToSurface();
                if (showTelemetry) {
                    String tel = engine.telemetryJson();
                    mainHandler.post(() -> telemetryView.setText("Scene=" + sceneRes + " Render=" + renderRes + "\n" + tel));
                }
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
