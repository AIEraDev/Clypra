package com.clypra.mobile.app.ui;

import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Matrix;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.Rect;
import android.graphics.RectF;
import android.media.ExifInterface;
import android.media.MediaMetadataRetriever;
import android.view.View;
import java.io.File;
import java.io.FileInputStream;
import java.nio.ByteBuffer;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Tiled video clip filmstrip matching desktop ClipFilmstrip behavior.
 */
public class FilmstripView extends View {
    private static final ExecutorService THUMB_EXEC = Executors.newSingleThreadExecutor();

    private final List<Bitmap> frames = new ArrayList<>();
    private final Paint bgPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint borderPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint handlePaint = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint badgeBgPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint textPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final RectF clipRect = new RectF();
    private final Path clipPath = new Path();
    private final Rect srcRect = new Rect();
    private final Rect dstRect = new Rect();

    private String label = "";
    private String loadedPath = "";
    private boolean selected = false;
    private String accentBorderHex = "#33559E";
    private int loadGeneration = 0;
    private int stickyOffsetPx = 0;
    private int trackKind = 4; // 4=Video/Clips, 1=Audio, 2=Text, 3=Stickers

    public FilmstripView(Context ctx) {
        super(ctx);
        bgPaint.setColor(Color.parseColor("#28477F"));
        borderPaint.setStyle(Paint.Style.STROKE);
        borderPaint.setStrokeWidth(Theme.dp(ctx, 2));
        borderPaint.setColor(Color.parseColor("#33559E"));
        handlePaint.setColor(Color.WHITE);
        badgeBgPaint.setColor(Color.parseColor("#BF0D0F14"));
        textPaint.setColor(Color.WHITE);
        textPaint.setTextSize(Theme.dp(ctx, 10));
        textPaint.setTypeface(Theme.fontBold());
    }

    public void setClipSelected(boolean selected) {
        this.selected = selected;
        borderPaint.setColor(selected ? Color.WHITE : Color.parseColor(accentBorderHex));
        invalidate();
    }

    public boolean isInLeftHandle(float x) {
        return selected && x <= Theme.dp(getContext(), 16);
    }

    public boolean isInRightHandle(float x) {
        return selected && x >= getWidth() - Theme.dp(getContext(), 16);
    }

    public void setTrackAccent(int trackIndex) {
        if (trackIndex == 0) {
            bgPaint.setColor(Color.parseColor("#28477F"));
            accentBorderHex = "#33559E";
        } else {
            bgPaint.setColor(Color.parseColor("#3B2D6E"));
            accentBorderHex = "#8B5CF6";
        }
        borderPaint.setColor(selected ? Color.WHITE : Color.parseColor(accentBorderHex));
        invalidate();
    }

    public void setStickyOffset(int offsetPx) {
        int clamped = Math.max(0, offsetPx);
        if (this.stickyOffsetPx != clamped) {
            this.stickyOffsetPx = clamped;
            invalidate();
        }
    }

    public void setTrackKind(int kind) {
        this.trackKind = kind;
        invalidate();
    }

    public void setClip(final String path, String name, final double durationSec) {
        this.label = name != null ? name : "";
        if (path == null || path.isEmpty()) {
            loadedPath = "";
            synchronized (frames) {
                frames.clear();
            }
            invalidate();
            return;
        }
        if (path.equals(loadedPath)) {
            invalidate();
            return;
        }
        loadedPath = path;
        final int gen = ++loadGeneration;
        synchronized (frames) {
            frames.clear();
        }
        invalidate();

        THUMB_EXEC.execute(() -> {
            String lower = path.toLowerCase();
            if (lower.endsWith(".rgba")) {
                try (FileInputStream fis = new FileInputStream(new File(path))) {
                    byte[] hdr = new byte[8];
                    if (fis.read(hdr) == 8) {
                        int w = (hdr[0] & 0xFF) | ((hdr[1] & 0xFF) << 8) | ((hdr[2] & 0xFF) << 16) | ((hdr[3] & 0xFF) << 24);
                        int h = (hdr[4] & 0xFF) | ((hdr[5] & 0xFF) << 8) | ((hdr[6] & 0xFF) << 16) | ((hdr[7] & 0xFF) << 24);
                        if (w > 0 && h > 0) {
                            byte[] pixels = new byte[w * h * 4];
                            int off = 0;
                            while (off < pixels.length) {
                                int n = fis.read(pixels, off, pixels.length - off);
                                if (n <= 0) break;
                                off += n;
                            }
                            if (off == pixels.length && gen == loadGeneration) {
                                Bitmap raw = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888);
                                raw.copyPixelsFromBuffer(ByteBuffer.wrap(pixels));
                                int targetH = 96;
                                int targetW = Math.max(1, Math.round((float) w * targetH / Math.max(1, h)));
                                Bitmap scaled = Bitmap.createScaledBitmap(raw, targetW, targetH, true);
                                if (scaled != raw) raw.recycle();
                                synchronized (frames) {
                                    if (gen == loadGeneration) {
                                        frames.add(scaled);
                                    }
                                }
                                postInvalidate();
                            }
                        }
                    }
                } catch (Exception ignored) {
                }
                return;
            }
            if (lower.endsWith(".png") || lower.endsWith(".jpg") || lower.endsWith(".jpeg")
                    || lower.endsWith(".webp") || lower.endsWith(".bmp")) {
                try {
                    BitmapFactory.Options opts = new BitmapFactory.Options();
                    opts.inJustDecodeBounds = true;
                    BitmapFactory.decodeFile(path, opts);
                    int sample = 1;
                    while (opts.outHeight / sample > 240 && opts.outWidth / sample > 240) {
                        sample *= 2;
                    }
                    BitmapFactory.Options decOpts = new BitmapFactory.Options();
                    decOpts.inSampleSize = sample;
                    Bitmap raw = BitmapFactory.decodeFile(path, decOpts);
                    if (raw != null && gen == loadGeneration) {
                        int rotDeg = 0;
                        try {
                            ExifInterface exif = new ExifInterface(path);
                            int ori = exif.getAttributeInt(ExifInterface.TAG_ORIENTATION, ExifInterface.ORIENTATION_NORMAL);
                            if (ori == ExifInterface.ORIENTATION_ROTATE_90) rotDeg = 90;
                            else if (ori == ExifInterface.ORIENTATION_ROTATE_180) rotDeg = 180;
                            else if (ori == ExifInterface.ORIENTATION_ROTATE_270) rotDeg = 270;
                        } catch (Exception ignored) {
                        }
                        if (rotDeg != 0) {
                            Matrix m = new Matrix();
                            m.postRotate(rotDeg);
                            Bitmap rotated = Bitmap.createBitmap(raw, 0, 0, raw.getWidth(), raw.getHeight(), m, true);
                            if (rotated != raw) raw.recycle();
                            raw = rotated;
                        }
                        int rw = raw.getWidth();
                        int rh = raw.getHeight();
                        int targetH = 96;
                        int targetW = Math.max(1, Math.round((float) rw * targetH / Math.max(1, rh)));
                        Bitmap scaled = Bitmap.createScaledBitmap(raw, targetW, targetH, true);
                        if (scaled != raw) raw.recycle();
                        synchronized (frames) {
                            if (gen == loadGeneration) {
                                frames.add(scaled);
                            }
                        }
                        postInvalidate();
                    }
                } catch (Exception ignored) {
                }
                return;
            }
            MediaMetadataRetriever retriever = new MediaMetadataRetriever();
            try {
                retriever.setDataSource(path);
                int count = 12;
                long durUs = Math.max(1_000_000L, Math.round(durationSec * 1_000_000.0));
                for (int i = 0; i < count; i++) {
                    if (gen != loadGeneration) break;
                    long tUs = (durUs * i) / count;
                    Bitmap raw = retriever.getFrameAtTime(tUs, MediaMetadataRetriever.OPTION_CLOSEST_SYNC);
                    if (raw != null) {
                        int rw = raw.getWidth();
                        int rh = raw.getHeight();
                        int targetH = 96;
                        int targetW = Math.max(1, Math.round((float) rw * targetH / Math.max(1, rh)));
                        Bitmap scaled = Bitmap.createScaledBitmap(raw, targetW, targetH, true);
                        if (scaled != raw) raw.recycle();
                        synchronized (frames) {
                            if (gen == loadGeneration) {
                                frames.add(scaled);
                            }
                        }
                        postInvalidate();
                    }
                }
            } catch (Exception ignored) {
            } finally {
                try {
                    retriever.release();
                } catch (Exception ignored) {
                }
            }
        });
    }

    @Override
    protected void onDraw(Canvas canvas) {
        super.onDraw(canvas);
        int w = getWidth();
        int h = getHeight();
        if (w <= 0 || h <= 0) return;

        float radius = 0f;
        clipRect.set(0, 0, w, h);
        clipPath.reset();
        clipPath.addRoundRect(clipRect, radius, radius, Path.Direction.CW);

        canvas.save();
        canvas.clipPath(clipPath);
        canvas.drawRect(clipRect, bgPaint);

        synchronized (frames) {
            if (!frames.isEmpty()) {
                int tileW = h; // square filmstrip tiles
                int numTiles = Math.max(1, (w + tileW - 1) / tileW);
                for (int i = 0; i < numTiles; i++) {
                    int idx = (i * frames.size()) / numTiles;
                    if (idx >= frames.size()) idx = frames.size() - 1;
                    Bitmap bmp = frames.get(idx);
                    int bw = bmp.getWidth();
                    int bh = bmp.getHeight();
                    int cropSide = Math.min(bw, bh);
                    int cx = (bw - cropSide) / 2;
                    int cy = (bh - cropSide) / 2;
                    srcRect.set(cx, cy, cx + cropSide, cy + cropSide);
                    dstRect.set(i * tileW, 0, (i + 1) * tileW, h);
                    canvas.drawBitmap(bmp, srcRect, dstRect, null);
                }
            }
        }

        canvas.restore();

        canvas.drawRoundRect(clipRect, radius, radius, borderPaint);

        if (selected && w >= Theme.dp(getContext(), 28)) {
            int hw = Theme.dp(getContext(), 7);
            canvas.drawRect(0, 0, hw, h, handlePaint);
            canvas.drawRect(w - hw, 0, w, h, handlePaint);
        }
    }
}
