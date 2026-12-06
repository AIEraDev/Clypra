package com.clypra.mobile.app.ui;

import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.media.MediaMetadataRetriever;
import android.widget.ImageView;
import java.io.File;
import java.io.FileOutputStream;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Disk-backed project thumbnail generator and loader (inspired by desktop UnifiedDiskCacheManager).
 */
public final class ThumbnailCache {
    private static final ExecutorService EXEC = Executors.newSingleThreadExecutor();

    private ThumbnailCache() {}

    public static File cacheFile(Context ctx, String videoPath) {
        File dir = new File(ctx.getFilesDir(), "thumbs");
        if (!dir.exists()) {
            dir.mkdirs();
        }
        String key = Integer.toHexString(videoPath.hashCode());
        return new File(dir, "thumb_" + key + ".jpg");
    }

    public static void loadInto(final Context ctx, final String videoPath, final ImageView target) {
        if (videoPath == null || videoPath.isEmpty()) {
            return;
        }
        final File out = cacheFile(ctx, videoPath);
        if (out.exists() && out.length() > 0) {
            Bitmap cached = BitmapFactory.decodeFile(out.getAbsolutePath());
            if (cached != null) {
                target.setImageBitmap(cached);
                return;
            }
        }
        EXEC.execute(() -> {
            Bitmap bmp = generateAndSave(ctx, videoPath, out);
            if (bmp != null) {
                target.post(() -> target.setImageBitmap(bmp));
            }
        });
    }

    public static void pregenerate(final Context ctx, final String videoPath) {
        if (videoPath == null || videoPath.isEmpty()) {
            return;
        }
        final File out = cacheFile(ctx, videoPath);
        if (out.exists() && out.length() > 0) {
            return;
        }
        EXEC.execute(() -> generateAndSave(ctx, videoPath, out));
    }

    private static Bitmap generateAndSave(Context ctx, String videoPath, File out) {
        MediaMetadataRetriever retriever = new MediaMetadataRetriever();
        try {
            retriever.setDataSource(videoPath);
            Bitmap raw = retriever.getFrameAtTime(0L, MediaMetadataRetriever.OPTION_CLOSEST_SYNC);
            if (raw == null) {
                return null;
            }
            int rw = raw.getWidth();
            int rh = raw.getHeight();
            int targetH = 160;
            int targetW = Math.max(1, Math.round((float) rw * targetH / Math.max(1, rh)));
            Bitmap scaled = Bitmap.createScaledBitmap(raw, targetW, targetH, true);
            if (scaled != raw) {
                raw.recycle();
            }
            try (FileOutputStream fos = new FileOutputStream(out)) {
                scaled.compress(Bitmap.CompressFormat.JPEG, 85, fos);
            }
            return scaled;
        } catch (Exception ignored) {
            return null;
        } finally {
            try {
                retriever.release();
            } catch (Exception ignored) {
            }
        }
    }
}
