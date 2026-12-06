package com.clypra.mobile.app.ui;

import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.Rect;
import android.graphics.RectF;
import android.media.MediaMetadataRetriever;
import android.view.View;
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
    private final Paint badgeBgPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint textPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final RectF clipRect = new RectF();
    private final Path clipPath = new Path();
    private final Rect srcRect = new Rect();
    private final Rect dstRect = new Rect();

    private String label = "";
    private String loadedPath = "";
    private boolean selected = false;
    private int loadGeneration = 0;
    private int stickyOffsetPx = 0;
    private int trackKind = 4; // 4=Video/Clips, 1=Audio, 2=Text, 3=Stickers

    public FilmstripView(Context ctx) {
        super(ctx);
        bgPaint.setColor(Color.parseColor("#28477F"));
        borderPaint.setStyle(Paint.Style.STROKE);
        borderPaint.setStrokeWidth(Theme.dp(ctx, 2));
        borderPaint.setColor(Color.parseColor("#33559E"));
        badgeBgPaint.setColor(Color.parseColor("#BF0D0F14"));
        textPaint.setColor(Color.WHITE);
        textPaint.setTextSize(Theme.dp(ctx, 10));
        textPaint.setTypeface(Theme.fontBold());
    }

    public void setClipSelected(boolean selected) {
        this.selected = selected;
        borderPaint.setColor(selected ? Color.WHITE : Color.parseColor("#33559E"));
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
                        Bitmap scaled = Bitmap.createScaledBitmap(raw, 96, 96, true);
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

        float radius = Theme.dp(getContext(), 6);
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
                    srcRect.set(0, 0, bmp.getWidth(), bmp.getHeight());
                    dstRect.set(i * tileW, 0, (i + 1) * tileW, h);
                    canvas.drawBitmap(bmp, srcRect, dstRect, null);
                }
            }
        }

        if (!label.isEmpty()) {
            int iconSize = Theme.dp(getContext(), 12);
            int pad = Theme.dp(getContext(), 5);
            int gap = Theme.dp(getContext(), 4);
            float tw = textPaint.measureText(label);
            float badgeW = pad * 2 + iconSize + gap + tw;
            float maxLeft = Math.max(Theme.dp(getContext(), 4), w - badgeW - Theme.dp(getContext(), 4));
            float badgeLeft = Math.max(Theme.dp(getContext(), 4), Math.min(maxLeft, stickyOffsetPx + Theme.dp(getContext(), 4)));
            RectF badge = new RectF(badgeLeft, Theme.dp(getContext(), 4),
                badgeLeft + badgeW, Theme.dp(getContext(), 20));
            canvas.drawRoundRect(badge, Theme.dp(getContext(), 4), Theme.dp(getContext(), 4), badgeBgPaint);

            android.graphics.drawable.Drawable icon = Theme.strokeIcon(getContext(), "#FFFFFF", trackKind);
            int iy = Theme.dp(getContext(), 6);
            int ix = Math.round(badgeLeft + pad);
            icon.setBounds(ix, iy, ix + iconSize, iy + iconSize);
            icon.draw(canvas);

            canvas.drawText(label, ix + iconSize + gap, Theme.dp(getContext(), 15), textPaint);
        }
        canvas.restore();

        canvas.drawRoundRect(clipRect, radius, radius, borderPaint);
    }
}
