package com.clypra.mobile.spike;

import android.app.Activity;
import android.graphics.Color;
import android.os.Bundle;
import android.view.Gravity;
import android.view.Surface;
import android.view.SurfaceHolder;
import android.view.SurfaceView;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.TextView;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;

public class MainActivity extends Activity implements SurfaceHolder.Callback {
    static {
        System.loadLibrary("clypra_engine_ffi");
        System.loadLibrary("clypra_android_jni");
    }

    private native int nativeApiVersion();
    private native long nativeCreate(String configJson);
    private native void nativeDestroy(long handle);
    private native String nativeAttachSurface(long handle, Surface surface, int width, int height);
    private native String nativeResizeSurface(long handle, int width, int height);
    private native String nativeSurfaceLost(long handle);
    private native String nativeLoadScene(long handle, String sceneJson);
    private native String nativeRenderToSurface(long handle, double timestampSec);
    private native String nativeSuspend(long handle);
    private native String nativeResume(long handle);
    private native String nativeTelemetryJson(long handle);

    private long engineHandle = 0L;
    private double currentTimeSec = 0.25;
    private String fixturePath = "";
    private TextView statusView;
    private SurfaceView surfaceView;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        fixturePath = copyAssetToFiles("test-effect-fixture.mov");
        int apiVer = nativeApiVersion();
        engineHandle = nativeCreate(null);

        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setBackgroundColor(Color.parseColor("#111318"));
        root.setPadding(24, 48, 24, 24);

        statusView = new TextView(this);
        statusView.setTextColor(Color.WHITE);
        statusView.setTextSize(13f);
        statusView.setText("Clypra Android Spike | API v" + apiVer + " | handle=" + engineHandle);
        root.addView(statusView, new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT,
            LinearLayout.LayoutParams.WRAP_CONTENT
        ));

        surfaceView = new SurfaceView(this);
        surfaceView.getHolder().addCallback(this);
        LinearLayout.LayoutParams svParams = new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT, 0, 1.0f
        );
        svParams.topMargin = 16;
        svParams.bottomMargin = 16;
        root.addView(surfaceView, svParams);

        LinearLayout controls = new LinearLayout(this);
        controls.setOrientation(LinearLayout.HORIZONTAL);
        controls.setGravity(Gravity.CENTER);

        Button nextFrameBtn = new Button(this);
        nextFrameBtn.setText("Next Frame");
        nextFrameBtn.setOnClickListener(v -> {
            currentTimeSec = (currentTimeSec + 0.25) % 2.0;
            renderFrame("NextFrame");
        });

        Button suspendBtn = new Button(this);
        suspendBtn.setText("Suspend");
        suspendBtn.setOnClickListener(v -> {
            String res = nativeSuspend(engineHandle);
            updateStatus("Suspend: " + res);
        });

        Button resumeBtn = new Button(this);
        resumeBtn.setText("Resume");
        resumeBtn.setOnClickListener(v -> {
            String res = nativeResume(engineHandle);
            renderFrame("Resume(" + res + ")");
        });

        controls.addView(nextFrameBtn);
        controls.addView(suspendBtn);
        controls.addView(resumeBtn);
        root.addView(controls);

        setContentView(root);
    }

    @Override
    public void surfaceCreated(SurfaceHolder holder) {
        // Wait for surfaceChanged for concrete dimensions
    }

    @Override
    public void surfaceChanged(SurfaceHolder holder, int format, int width, int height) {
        if (engineHandle == 0L || width <= 0 || height <= 0) {
            return;
        }
        String attachRes = nativeAttachSurface(engineHandle, holder.getSurface(), width, height);
        String sceneRes = nativeLoadScene(engineHandle, buildSampleSceneJson(fixturePath));
        String renderRes = nativeRenderToSurface(engineHandle, currentTimeSec);
        updateStatus("Attach=" + attachRes + " Scene=" + sceneRes + " Render=" + renderRes);
    }

    @Override
    public void surfaceDestroyed(SurfaceHolder holder) {
        if (engineHandle != 0L) {
            nativeSurfaceLost(engineHandle);
        }
    }

    @Override
    protected void onDestroy() {
        super.onDestroy();
        if (engineHandle != 0L) {
            nativeDestroy(engineHandle);
            engineHandle = 0L;
        }
    }

    private void renderFrame(String label) {
        if (engineHandle == 0L) {
            return;
        }
        String res = nativeRenderToSurface(engineHandle, currentTimeSec);
        updateStatus(label + " t=" + String.format("%.2f", currentTimeSec) + "s -> " + res);
    }

    private void updateStatus(String prefix) {
        String telemetry = engineHandle != 0L ? nativeTelemetryJson(engineHandle) : "{}";
        statusView.setText(prefix + "\n" + telemetry);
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
        } catch (Exception e) {
            return "";
        }
        return outFile.getAbsolutePath();
    }

    private String buildSampleSceneJson(String videoPath) {
        String escaped = videoPath.replace("\\", "\\\\").replace("\"", "\\\"");
        String videoLayers = escaped.isEmpty() ? "[]" : "[{"
            + "\"layerId\":\"clip-1\","
            + "\"assetId\":\"fixture\","
            + "\"videoPath\":\"" + escaped + "\","
            + "\"sourceTime\":{\"frameIndex\":12,\"ticks\":400000,\"timescale\":1000000},"
            + "\"x\":0.0,\"y\":0.0,\"width\":1280.0,\"height\":720.0,"
            + "\"opacity\":1.0,\"zIndex\":0,\"blendMode\":\"normal\""
            + "}]";
        return "{"
            + "\"contractVersion\":2,"
            + "\"requestId\":\"android-req-1\","
            + "\"frameTime\":{\"frameIndex\":12,\"ticks\":400000,\"timescale\":1000000},"
            + "\"project\":{"
            + "  \"schemaVersion\":1,"
            + "  \"projectRevision\":\"android-spike-1\","
            + "  \"frameRate\":30,"
            + "  \"canvasWidth\":1280,"
            + "  \"canvasHeight\":720,"
            + "  \"clearColor\":[0.12,0.45,0.85,1.0],"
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
            + "\"generation\":1"
            + "}";
    }
}
