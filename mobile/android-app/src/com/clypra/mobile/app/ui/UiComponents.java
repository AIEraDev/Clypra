package com.clypra.mobile.app.ui;

import android.content.Context;
import android.graphics.Color;
import android.graphics.Typeface;
import android.view.Gravity;
import android.view.View;
import android.widget.LinearLayout;
import android.widget.TextView;

/**
 * Reusable UI components for Clypra Mobile screens.
 */
public final class UiComponents {
    private UiComponents() {}

    public static TextView iconPill(Context ctx, String icon) {
        TextView tv = new TextView(ctx);
        tv.setText(icon);
        tv.setTextColor(Color.parseColor(Theme.FG));
        tv.setTextSize(16f);
        tv.setGravity(Gravity.CENTER);
        tv.setBackground(Theme.roundedRect(ctx, Theme.CARD, Theme.BORDER, 12));
        return tv;
    }

    public static LinearLayout actionCard(
        Context ctx, String icon, String iconColor, String iconBg,
        String titleText, String subText, View.OnClickListener onClick
    ) {
        LinearLayout card = new LinearLayout(ctx);
        card.setOrientation(LinearLayout.HORIZONTAL);
        card.setGravity(Gravity.CENTER_VERTICAL);
        card.setBackground(Theme.roundedRect(ctx, Theme.CARD, Theme.BORDER, 14));
        card.setPadding(Theme.dp(ctx, 14), Theme.dp(ctx, 14), Theme.dp(ctx, 14), Theme.dp(ctx, 14));
        if (onClick != null) {
            card.setOnClickListener(onClick);
        }
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT
        );
        lp.bottomMargin = Theme.dp(ctx, 10);
        card.setLayoutParams(lp);

        TextView ic = new TextView(ctx);
        ic.setText(icon);
        ic.setTextColor(Color.parseColor(iconColor));
        ic.setTextSize(18f);
        ic.setGravity(Gravity.CENTER);
        ic.setBackground(Theme.roundedRect(ctx, iconBg, null, 10));
        LinearLayout.LayoutParams icLp = new LinearLayout.LayoutParams(Theme.dp(ctx, 42), Theme.dp(ctx, 42));
        icLp.rightMargin = Theme.dp(ctx, 14);
        card.addView(ic, icLp);

        LinearLayout col = new LinearLayout(ctx);
        col.setOrientation(LinearLayout.VERTICAL);
        TextView t = new TextView(ctx);
        t.setText(titleText);
        t.setTextColor(Color.parseColor(Theme.FG));
        t.setTextSize(15f);
        t.setTypeface(Typeface.DEFAULT_BOLD);
        col.addView(t);

        TextView s = new TextView(ctx);
        s.setText(subText);
        s.setTextColor(Color.parseColor(Theme.MUTED));
        s.setTextSize(12f);
        col.addView(s);
        card.addView(col, new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f));
        return card;
    }

    public static LinearLayout aspectCard(
        Context ctx, String icon, String ratio, String title, String sub,
        boolean isSelected, View.OnClickListener onClick
    ) {
        LinearLayout card = new LinearLayout(ctx);
        card.setOrientation(LinearLayout.VERTICAL);
        card.setBackground(Theme.roundedRect(ctx, Theme.CARD_RAISED, isSelected ? Theme.ACCENT : Theme.BORDER, 12));
        card.setPadding(Theme.dp(ctx, 12), Theme.dp(ctx, 12), Theme.dp(ctx, 12), Theme.dp(ctx, 12));
        card.setOnClickListener(onClick);

        LinearLayout top = new LinearLayout(ctx);
        top.setOrientation(LinearLayout.HORIZONTAL);
        top.setGravity(Gravity.CENTER_VERTICAL);
        TextView ic = new TextView(ctx);
        ic.setText(icon);
        ic.setTextColor(Color.parseColor(isSelected ? Theme.ACCENT : Theme.FG));
        ic.setTextSize(16f);
        top.addView(ic, new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f));

        TextView badge = new TextView(ctx);
        badge.setText(ratio);
        badge.setTextColor(Color.parseColor(Theme.FG));
        badge.setTextSize(10f);
        badge.setTypeface(Typeface.MONOSPACE);
        badge.setBackground(Theme.roundedRect(ctx, Theme.CARD, null, 6));
        badge.setPadding(Theme.dp(ctx, 6), Theme.dp(ctx, 2), Theme.dp(ctx, 6), Theme.dp(ctx, 2));
        top.addView(badge);
        card.addView(top);

        TextView t = new TextView(ctx);
        t.setText(title);
        t.setTextColor(Color.parseColor(Theme.FG));
        t.setTextSize(13f);
        t.setTypeface(Typeface.DEFAULT_BOLD);
        LinearLayout.LayoutParams tLp = new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT
        );
        tLp.topMargin = Theme.dp(ctx, 10);
        card.addView(t, tLp);

        TextView s = new TextView(ctx);
        s.setText(sub);
        s.setTextColor(Color.parseColor(Theme.MUTED));
        s.setTextSize(11f);
        card.addView(s);
        return card;
    }

    public static LinearLayout recentProjectCard(
        Context ctx, String aspectBadge, String titleText, String subtitleText, View.OnClickListener onClick
    ) {
        LinearLayout card = new LinearLayout(ctx);
        card.setOrientation(LinearLayout.HORIZONTAL);
        card.setGravity(Gravity.CENTER_VERTICAL);
        card.setBackground(Theme.roundedRect(ctx, Theme.CARD, Theme.BORDER, 14));
        card.setPadding(Theme.dp(ctx, 12), Theme.dp(ctx, 12), Theme.dp(ctx, 14), Theme.dp(ctx, 12));
        card.setOnClickListener(onClick);

        LinearLayout.LayoutParams cardLp = new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT
        );
        cardLp.bottomMargin = Theme.dp(ctx, 10);
        card.setLayoutParams(cardLp);

        TextView thumb = new TextView(ctx);
        thumb.setText(aspectBadge);
        thumb.setTextColor(Color.parseColor(Theme.FG));
        thumb.setTextSize(10f);
        thumb.setTypeface(Typeface.MONOSPACE);
        thumb.setGravity(Gravity.BOTTOM | Gravity.START);
        thumb.setPadding(Theme.dp(ctx, 6), Theme.dp(ctx, 4), Theme.dp(ctx, 6), Theme.dp(ctx, 4));
        thumb.setBackground(Theme.roundedRect(ctx, Theme.CARD_RAISED, null, 8));
        LinearLayout.LayoutParams thumbLp = new LinearLayout.LayoutParams(Theme.dp(ctx, 64), Theme.dp(ctx, 40));
        thumbLp.rightMargin = Theme.dp(ctx, 12);
        card.addView(thumb, thumbLp);

        LinearLayout textCol = new LinearLayout(ctx);
        textCol.setOrientation(LinearLayout.VERTICAL);
        TextView title = new TextView(ctx);
        title.setText(titleText);
        title.setTextColor(Color.parseColor(Theme.FG));
        title.setTextSize(14f);
        title.setTypeface(Typeface.DEFAULT_BOLD);
        textCol.addView(title);

        TextView subtitle = new TextView(ctx);
        subtitle.setText(subtitleText);
        subtitle.setTextColor(Color.parseColor(Theme.MUTED));
        subtitle.setTextSize(11f);
        textCol.addView(subtitle);

        card.addView(textCol, new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f));

        TextView more = new TextView(ctx);
        more.setText("\u22EF");
        more.setTextColor(Color.parseColor(Theme.MUTED));
        more.setTextSize(18f);
        card.addView(more);
        return card;
    }
}
