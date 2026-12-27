package com.clypra.mobile.app.ui;

import android.content.Context;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.graphics.Typeface;
import android.util.TypedValue;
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
        textPaint.setTextSize(TypedValue.applyDimension(
            TypedValue.COMPLEX_UNIT_SP, 10f, ctx.getResources().getDisplayMetrics()
        ));
        textPaint.setTypeface(Theme.mono());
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
        Paint.FontMetrics fm = textPaint.getFontMetrics();
        float textY = cy - (fm.ascent + fm.descent) * 0.5f;
        float dotR = Theme.dp(getContext(), 1);
        float minLabelSpacing = Theme.dp(getContext(), 58);
        float stepSec = 1.0f;
        if (pixelsPerSecond > minLabelSpacing * 2.2f) {
            stepSec = 0.5f;
        } else {
            while (stepSec * pixelsPerSecond < minLabelSpacing) {
                stepSec *= 2.0f;
            }
        }
        int totalSec = (int) Math.ceil(totalDurationSec) + 1;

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
                float textW = textPaint.measureText(label);
                float nextX = (s + stepSec) * pixelsPerSecond;
                float midX = x + textW + (nextX - (x + textW)) * 0.5f;
                if (midX > x + textW + dotR * 3 && midX < nextX - dotR * 3) {
                    canvas.drawCircle(midX, cy, dotR, dotPaint);
                }
            }
        }
    }
}
