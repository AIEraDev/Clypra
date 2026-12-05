package com.clypra.mobile.app.ui;

import android.content.Context;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.graphics.Typeface;
import android.view.View;
import java.util.Locale;

/**
 * CapCut-style zoomable time ruler using dots between time/frame labels.
 */
public class RulerView extends View {
    private final Paint dotPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint textPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
    private float pixelsPerSecond = 80f;
    private double totalDurationSec = 5.0;

    public RulerView(Context ctx) {
        super(ctx);
        dotPaint.setColor(Color.parseColor(Theme.muted()));
        dotPaint.setStyle(Paint.Style.FILL);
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
        float cy = getHeight() * 0.5f;
        float textY = cy + Theme.dp(getContext(), 3);
        float dotR = Theme.dp(getContext(), 1);
        int totalSec = (int) Math.ceil(totalDurationSec) + 1;
        float stepSec = pixelsPerSecond < 45f ? 2.0f : (pixelsPerSecond > 160f ? 0.5f : 1.0f);

        for (float s = 0f; s <= totalSec; s += stepSec) {
            float x = s * pixelsPerSecond;
            String label;
            if (stepSec < 1.0f && Math.abs(s - Math.round(s)) > 0.01f) {
                int f = Math.round((s - (float) Math.floor(s)) * 30f);
                label = f + "f";
            } else {
                int secInt = Math.round(s);
                label = String.format(Locale.US, "%02d:%02d", secInt / 60, secInt % 60);
            }
            canvas.drawText(label, x, textY, textPaint);

            if (s + stepSec <= totalSec) {
                float midX = (s + stepSec * 0.5f) * pixelsPerSecond + Theme.dp(getContext(), 14);
                canvas.drawCircle(midX, cy, dotR, dotPaint);
            }
        }
    }
}
