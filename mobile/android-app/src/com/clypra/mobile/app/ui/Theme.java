package com.clypra.mobile.app.ui;

import android.content.Context;
import android.graphics.Color;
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
