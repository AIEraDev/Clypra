package com.clypra.mobile.app.ui;

import android.content.Context;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.ColorFilter;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.PixelFormat;
import android.graphics.RectF;
import android.graphics.Typeface;
import android.graphics.drawable.Drawable;
import android.graphics.drawable.GradientDrawable;
import android.util.TypedValue;

/**
 * Centralized Clypra mobile theme tokens aligned with desktop src/store/themeRegistry.ts.
 */
public final class Theme {
    public static final String BG = "#0b0e12";
    public static final String PREVIEW_BG = "#07080B";
    public static final String CARD = "#12171d";
    public static final String CARD_RAISED = "#1a2028";
    public static final String BORDER = "#27313b";
    public static final String FG = "#edf2f4";
    public static final String MUTED = "#788991";
    public static final String ACCENT = "#5ab8d4";
    public static final String ACCENT_FG = "#0b0e12";
    public static final String DESTRUCTIVE = "#e26061";
    public static final String SUCCESS = "#4FB39A";

    public static boolean isDark = true;

    public static String bg() { return isDark ? BG : "#f4f6f8"; }
    public static String card() { return isDark ? CARD : "#ffffff"; }
    public static String cardRaised() { return isDark ? CARD_RAISED : "#e8ecf0"; }
    public static String border() { return isDark ? BORDER : "#d0d8e0"; }
    public static String fg() { return isDark ? FG : "#0b0e12"; }
    public static String muted() { return isDark ? MUTED : "#53636d"; }
    public static String accent() { return isDark ? ACCENT : "#2a7d99"; }

    public static Drawable searchIcon(final Context ctx) {
        return new Drawable() {
            @Override
            public void draw(Canvas canvas) {
                Paint p = new Paint(Paint.ANTI_ALIAS_FLAG);
                p.setColor(Color.parseColor(fg()));
                p.setStyle(Paint.Style.STROKE);
                p.setStrokeWidth(dp(ctx, 2));
                p.setStrokeCap(Paint.Cap.ROUND);
                int w = getBounds().width();
                int h = getBounds().height();
                float cx = w * 0.44f;
                float cy = h * 0.44f;
                float r = Math.min(w, h) * 0.24f;
                canvas.drawCircle(cx, cy, r, p);
                canvas.drawLine(cx + r * 0.72f, cy + r * 0.72f, w * 0.78f, h * 0.78f, p);
            }
            @Override public void setAlpha(int alpha) {}
            @Override public void setColorFilter(ColorFilter cf) {}
            @Override public int getOpacity() { return PixelFormat.TRANSLUCENT; }
        };
    }

    public static Drawable themeIcon(final Context ctx) {
        return new Drawable() {
            @Override
            public void draw(Canvas canvas) {
                Paint p = new Paint(Paint.ANTI_ALIAS_FLAG);
                p.setColor(Color.parseColor(fg()));
                p.setStyle(Paint.Style.STROKE);
                p.setStrokeWidth(dp(ctx, 2));
                p.setStrokeCap(Paint.Cap.ROUND);
                int w = getBounds().width();
                int h = getBounds().height();
                float cx = w * 0.5f;
                float cy = h * 0.5f;
                float r = Math.min(w, h) * 0.18f;
                canvas.drawCircle(cx, cy, r, p);
                for (int i = 0; i < 8; i++) {
                    double a = i * Math.PI / 4.0;
                    float x1 = cx + (float) Math.cos(a) * (r * 1.45f);
                    float y1 = cy + (float) Math.sin(a) * (r * 1.45f);
                    float x2 = cx + (float) Math.cos(a) * (r * 1.95f);
                    float y2 = cy + (float) Math.sin(a) * (r * 1.95f);
                    canvas.drawLine(x1, y1, x2, y2, p);
                }
            }
            @Override public void setAlpha(int alpha) {}
            @Override public void setColorFilter(ColorFilter cf) {}
            @Override public int getOpacity() { return PixelFormat.TRANSLUCENT; }
        };
    }

    public static Drawable folderIcon(final Context ctx) {
        return new Drawable() {
            @Override
            public void draw(Canvas canvas) {
                Paint p = new Paint(Paint.ANTI_ALIAS_FLAG);
                p.setColor(Color.parseColor(accent()));
                p.setStyle(Paint.Style.STROKE);
                p.setStrokeWidth(dp(ctx, 2));
                p.setStrokeJoin(Paint.Join.ROUND);
                int w = getBounds().width();
                int h = getBounds().height();
                Path path = new Path();
                path.moveTo(w * 0.15f, h * 0.28f);
                path.lineTo(w * 0.42f, h * 0.28f);
                path.lineTo(w * 0.50f, h * 0.36f);
                path.lineTo(w * 0.85f, h * 0.36f);
                path.lineTo(w * 0.85f, h * 0.76f);
                path.lineTo(w * 0.15f, h * 0.76f);
                path.close();
                canvas.drawPath(path, p);
            }
            @Override public void setAlpha(int alpha) {}
            @Override public void setColorFilter(ColorFilter cf) {}
            @Override public int getOpacity() { return PixelFormat.TRANSLUCENT; }
        };
    }

    public static Drawable cameraIcon(final Context ctx) {
        return new Drawable() {
            @Override
            public void draw(Canvas canvas) {
                Paint p = new Paint(Paint.ANTI_ALIAS_FLAG);
                p.setColor(Color.parseColor(DESTRUCTIVE));
                p.setStyle(Paint.Style.STROKE);
                p.setStrokeWidth(dp(ctx, 2));
                p.setStrokeJoin(Paint.Join.ROUND);
                int w = getBounds().width();
                int h = getBounds().height();
                canvas.drawRoundRect(new RectF(w * 0.14f, h * 0.30f, w * 0.86f, h * 0.76f), dp(ctx, 3), dp(ctx, 3), p);
                canvas.drawCircle(w * 0.50f, h * 0.53f, Math.min(w, h) * 0.14f, p);
                canvas.drawLine(w * 0.36f, h * 0.30f, w * 0.42f, h * 0.22f, p);
                canvas.drawLine(w * 0.42f, h * 0.22f, w * 0.58f, h * 0.22f, p);
                canvas.drawLine(w * 0.58f, h * 0.22f, w * 0.64f, h * 0.30f, p);
            }
            @Override public void setAlpha(int alpha) {}
            @Override public void setColorFilter(ColorFilter cf) {}
            @Override public int getOpacity() { return PixelFormat.TRANSLUCENT; }
        };
    }

    public static Drawable plusIcon(final Context ctx, final String colorHex) {
        return new Drawable() {
            @Override
            public void draw(Canvas canvas) {
                Paint p = new Paint(Paint.ANTI_ALIAS_FLAG);
                p.setColor(Color.parseColor(colorHex));
                p.setStyle(Paint.Style.STROKE);
                p.setStrokeWidth(dp(ctx, 2));
                p.setStrokeCap(Paint.Cap.ROUND);
                float sx = getBounds().width() / 24f;
                float sy = getBounds().height() / 24f;
                canvas.drawLine(5 * sx, 12 * sy, 19 * sx, 12 * sy, p);
                canvas.drawLine(12 * sx, 5 * sy, 12 * sx, 19 * sy, p);
            }
            @Override public void setAlpha(int alpha) {}
            @Override public void setColorFilter(ColorFilter cf) {}
            @Override public int getOpacity() { return PixelFormat.TRANSLUCENT; }
        };
    }

    public static Drawable closeIcon(final Context ctx, final String colorHex) {
        return new Drawable() {
            @Override
            public void draw(Canvas canvas) {
                Paint p = new Paint(Paint.ANTI_ALIAS_FLAG);
                p.setColor(Color.parseColor(colorHex));
                p.setStyle(Paint.Style.STROKE);
                p.setStrokeWidth(dp(ctx, 2));
                p.setStrokeCap(Paint.Cap.ROUND);
                float sx = getBounds().width() / 24f;
                float sy = getBounds().height() / 24f;
                canvas.drawLine(18 * sx, 6 * sy, 6 * sx, 18 * sy, p);
                canvas.drawLine(6 * sx, 6 * sy, 18 * sx, 18 * sy, p);
            }
            @Override public void setAlpha(int alpha) {}
            @Override public void setColorFilter(ColorFilter cf) {}
            @Override public int getOpacity() { return PixelFormat.TRANSLUCENT; }
        };
    }

    public static Drawable transportIcon(final Context ctx, final String colorHex, final int kind) {
        return new Drawable() {
            @Override
            public void draw(Canvas canvas) {
                Paint p = new Paint(Paint.ANTI_ALIAS_FLAG);
                p.setColor(Color.parseColor(colorHex));
                p.setStyle(Paint.Style.STROKE);
                p.setStrokeWidth(dp(ctx, 2));
                p.setStrokeCap(Paint.Cap.ROUND);
                p.setStrokeJoin(Paint.Join.ROUND);
                float sx = getBounds().width() / 24f;
                float sy = getBounds().height() / 24f;
                if (kind == 0) { // Lucide Maximize2
                    canvas.drawLine(15 * sx, 3 * sy, 21 * sx, 3 * sy, p);
                    canvas.drawLine(21 * sx, 3 * sy, 21 * sx, 9 * sy, p);
                    canvas.drawLine(9 * sx, 21 * sy, 3 * sx, 21 * sy, p);
                    canvas.drawLine(3 * sx, 21 * sy, 3 * sx, 15 * sy, p);
                    canvas.drawLine(21 * sx, 3 * sy, 14 * sx, 10 * sy, p);
                    canvas.drawLine(3 * sx, 21 * sy, 10 * sx, 14 * sy, p);
                } else if (kind == 1) { // Lucide Play
                    Path tri = new Path();
                    tri.moveTo(6 * sx, 4 * sy);
                    tri.lineTo(20 * sx, 12 * sy);
                    tri.lineTo(6 * sx, 20 * sy);
                    tri.close();
                    canvas.drawPath(tri, p);
                } else if (kind == 2) { // Lucide Pause
                    canvas.drawLine(8 * sx, 5 * sy, 8 * sx, 19 * sy, p);
                    canvas.drawLine(16 * sx, 5 * sy, 16 * sx, 19 * sy, p);
                } else if (kind == 3) { // Lucide Undo2
                    canvas.drawLine(9 * sx, 14 * sy, 4 * sx, 9 * sy, p);
                    canvas.drawLine(4 * sx, 9 * sy, 9 * sx, 4 * sy, p);
                    Path arc = new Path();
                    arc.moveTo(4 * sx, 9 * sy);
                    arc.lineTo(14.5f * sx, 9 * sy);
                    arc.quadTo(20 * sx, 9 * sy, 20 * sx, 14.5f * sy);
                    arc.quadTo(20 * sx, 20 * sy, 14.5f * sx, 20 * sy);
                    arc.lineTo(11 * sx, 20 * sy);
                    canvas.drawPath(arc, p);
                } else { // Lucide Redo2
                    canvas.drawLine(15 * sx, 14 * sy, 20 * sx, 9 * sy, p);
                    canvas.drawLine(20 * sx, 9 * sy, 15 * sx, 4 * sy, p);
                    Path arc = new Path();
                    arc.moveTo(20 * sx, 9 * sy);
                    arc.lineTo(9.5f * sx, 9 * sy);
                    arc.quadTo(4 * sx, 9 * sy, 4 * sx, 14.5f * sy);
                    arc.quadTo(4 * sx, 20 * sy, 9.5f * sx, 20 * sy);
                    arc.lineTo(13 * sx, 20 * sy);
                    canvas.drawPath(arc, p);
                }
            }
            @Override public void setAlpha(int alpha) {}
            @Override public void setColorFilter(ColorFilter cf) {}
            @Override public int getOpacity() { return PixelFormat.TRANSLUCENT; }
        };
    }

    public static Drawable strokeIcon(final Context ctx, final String colorHex, final int kind) {
        return new Drawable() {
            @Override
            public void draw(Canvas canvas) {
                Paint p = new Paint(Paint.ANTI_ALIAS_FLAG);
                p.setColor(Color.parseColor(colorHex));
                p.setStyle(Paint.Style.STROKE);
                p.setStrokeWidth(dp(ctx, 2));
                p.setStrokeCap(Paint.Cap.ROUND);
                p.setStrokeJoin(Paint.Join.ROUND);
                float sx = getBounds().width() / 24f;
                float sy = getBounds().height() / 24f;
                if (kind == 0) { // SplitAtPlayheadIcon
                    Paint fill = new Paint(p);
                    fill.setStyle(Paint.Style.FILL);
                    Path cap = new Path();
                    cap.moveTo(9 * sx, 3 * sy);
                    cap.lineTo(15 * sx, 3 * sy);
                    cap.lineTo(15 * sx, 6 * sy);
                    cap.lineTo(12 * sx, 8.5f * sy);
                    cap.lineTo(9 * sx, 6 * sy);
                    cap.close();
                    canvas.drawPath(cap, fill);
                    canvas.drawLine(12 * sx, 9 * sy, 12 * sx, 21 * sy, p);
                    canvas.drawRoundRect(new RectF(3 * sx, 12 * sy, 8.5f * sx, 19 * sy), 2 * sx, 2 * sy, p);
                    canvas.drawRoundRect(new RectF(15.5f * sx, 12 * sy, 21 * sx, 19 * sy), 2 * sx, 2 * sy, p);
                } else if (kind == 1) { // AudioTabIcon (5-bar waveform)
                    canvas.drawLine(4 * sx, 9 * sy, 4 * sx, 15 * sy, p);
                    canvas.drawLine(8 * sx, 5 * sy, 8 * sx, 19 * sy, p);
                    canvas.drawLine(12 * sx, 4 * sy, 12 * sx, 20 * sy, p);
                    canvas.drawLine(16 * sx, 7 * sy, 16 * sx, 17 * sy, p);
                    canvas.drawLine(20 * sx, 10 * sy, 20 * sx, 14 * sy, p);
                } else if (kind == 2) { // TextTabIcon
                    Path top = new Path();
                    top.moveTo(5 * sx, 7 * sy);
                    top.lineTo(5 * sx, 5 * sy);
                    top.lineTo(19 * sx, 5 * sy);
                    top.lineTo(19 * sx, 7 * sy);
                    canvas.drawPath(top, p);
                    canvas.drawLine(12 * sx, 5 * sy, 12 * sx, 19 * sy, p);
                    canvas.drawLine(9 * sx, 19 * sy, 15 * sx, 19 * sy, p);
                } else if (kind == 3) { // StickersTabIcon (peeled corner + smiley)
                    Path sheet = new Path();
                    sheet.moveTo(21 * sx, 12 * sy);
                    sheet.lineTo(21 * sx, 5 * sy);
                    sheet.quadTo(21 * sx, 3 * sy, 19 * sx, 3 * sy);
                    sheet.lineTo(5 * sx, 3 * sy);
                    sheet.quadTo(3 * sx, 3 * sy, 3 * sx, 5 * sy);
                    sheet.lineTo(3 * sx, 19 * sy);
                    sheet.quadTo(3 * sx, 21 * sy, 5 * sx, 21 * sy);
                    sheet.lineTo(12 * sx, 21 * sy);
                    canvas.drawPath(sheet, p);
                    Path flap = new Path();
                    flap.moveTo(12 * sx, 21 * sy);
                    flap.lineTo(12 * sx, 15 * sy);
                    flap.quadTo(12 * sx, 12 * sy, 15 * sx, 12 * sy);
                    flap.lineTo(21 * sx, 12 * sy);
                    flap.close();
                    canvas.drawPath(flap, p);
                    canvas.drawCircle(7 * sx, 8 * sy, 0.7f * sx, p);
                    canvas.drawCircle(11 * sx, 8 * sy, 0.7f * sx, p);
                    canvas.drawArc(new RectF(7 * sx, 10 * sy, 11 * sx, 14 * sy), 15, 150, false, p);
                } else if (kind == 4) { // ClipsTabIcon
                    canvas.drawRoundRect(new RectF(3 * sx, 4 * sy, 21 * sx, 20 * sy), 2 * sx, 2 * sy, p);
                    canvas.drawCircle(9 * sx, 8.5f * sy, 0.6f * sx, p);
                    canvas.drawCircle(15 * sx, 8.5f * sy, 0.6f * sx, p);
                    canvas.drawArc(new RectF(8.5f * sx, 9.5f * sy, 15.5f * sx, 16 * sy), 0, 180, true, p);
                } else if (kind == 5) { // EffectsTabIcon
                    Path sp = new Path();
                    sp.moveTo(9 * sx, 6 * sy);
                    sp.lineTo(10.5f * sx, 10.5f * sy);
                    sp.lineTo(15 * sx, 12 * sy);
                    sp.lineTo(10.5f * sx, 13.5f * sy);
                    sp.lineTo(9 * sx, 18 * sy);
                    sp.lineTo(7.5f * sx, 13.5f * sy);
                    sp.lineTo(3 * sx, 12 * sy);
                    sp.lineTo(7.5f * sx, 10.5f * sy);
                    sp.close();
                    canvas.drawPath(sp, p);
                    canvas.drawLine(18 * sx, 3 * sy, 18 * sx, 7 * sy, p);
                    canvas.drawLine(16 * sx, 5 * sy, 20 * sx, 5 * sy, p);
                    canvas.drawLine(18 * sx, 15 * sy, 18 * sx, 19 * sy, p);
                    canvas.drawLine(16 * sx, 17 * sy, 20 * sx, 17 * sy, p);
                } else { // CaptionsTabIcon
                    canvas.drawRoundRect(new RectF(3 * sx, 4 * sy, 21 * sx, 20 * sy), 2 * sx, 2 * sy, p);
                    canvas.drawLine(7 * sx, 12 * sy, 17 * sx, 12 * sy, p);
                    canvas.drawLine(9 * sx, 16 * sy, 15 * sx, 16 * sy, p);
                }
            }
            @Override public void setAlpha(int alpha) {}
            @Override public void setColorFilter(ColorFilter cf) {}
            @Override public int getOpacity() { return PixelFormat.TRANSLUCENT; }
        };
    }

    public static Typeface font() { return Typeface.create("sans-serif", Typeface.NORMAL); }
    public static Typeface fontBold() { return Typeface.create("sans-serif-medium", Typeface.BOLD); }
    public static Typeface mono() { return Typeface.create("monospace", Typeface.NORMAL); }

    private Theme() {}

    public static int dp(Context ctx, int value) {
        return Math.round(TypedValue.applyDimension(
            TypedValue.COMPLEX_UNIT_DIP, value, ctx.getResources().getDisplayMetrics()
        ));
    }

    public static GradientDrawable roundedRect(Context ctx, String fillHex, String strokeHex, int radiusDp) {
        GradientDrawable d = new GradientDrawable();
        d.setColor(Color.parseColor(fillHex));
        d.setCornerRadius(dp(ctx, radiusDp));
        if (strokeHex != null) {
            d.setStroke(dp(ctx, 1), Color.parseColor(strokeHex));
        }
        return d;
    }
}
