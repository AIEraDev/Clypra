package com.clypra.mobile.app.ui;

import android.content.Context;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.graphics.Typeface;
import android.view.View;
import java.util.Locale;

/**
 * Zoomable time ruler with major/minor ticks, matching desktop TimelineRuler.
 */
public class RulerView extends View {
    private final Paint linePaint = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint minorPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint textPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
    private float pixelsPerSecond = 80f;
    private double totalDurationSec = 5.0;

    public RulerView(Context ctx) {
        super(ctx);
        linePaint.setColor(Color.parseColor(Theme.muted()));
        linePaint.setStrokeWidth(Theme.dp(ctx, 1));
        minorPaint.setColor(Color.parseColor(Theme.border()));
        minorPaint.setStrokeWidth(Theme.dp(ctx, 1));
        textPaint.setColor(Color.parseColor(Theme.muted()));
        textPaint.setTextSize(Theme.dp(ctx, 10));
        textPaint.setTypeface(Typeface.MONOSPACE);
    }

    public void setParams(float pps, double durationSec) {
        this.pixelsPerSecond = pps;
        this.totalDurationSec = durationSec;
        invalidate();
    }

    @Override
    protected void onDraw(Canvas canvas) {
        super.onDraw(canvas);
        int h = getHeight();
        int totalSec = (int) Math.ceil(totalDurationSec) + 1;
        float stepSec = pixelsPerSecond < 45f ? 2.0f : 1.0f;
        for (float s = 0f; s <= totalSec; s += stepSec) {
            float x = s * pixelsPerSecond;
            canvas.drawLine(x, h * 0.55f, x, h, linePaint);
            if (pixelsPerSecond >= 60f && s + stepSec * 0.5f <= totalSec) {
                float mx = (s + stepSec * 0.5f) * pixelsPerSecond;
                canvas.drawLine(mx, h * 0.75f, mx, h, minorPaint);
            }
            int secInt = Math.round(s);
            String label = String.format(Locale.US, "%02d:%02d", secInt / 60, secInt % 60);
            canvas.drawText(label, x + Theme.dp(getContext(), 3), h * 0.45f, textPaint);
        }
    }
}
