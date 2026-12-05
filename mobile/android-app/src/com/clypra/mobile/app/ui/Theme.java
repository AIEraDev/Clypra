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
