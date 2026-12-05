package com.clypra.mobile.app;

import android.app.Activity;
import android.content.Intent;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.os.Bundle;
import android.text.SpannableString;
import android.text.style.UnderlineSpan;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

public class HomeActivity extends Activity {

    private int dp(int value) {
        return Math.round(TypedValue.applyDimension(
            TypedValue.COMPLEX_UNIT_DIP, value, getResources().getDisplayMetrics()
        ));
    }

    private GradientDrawable roundedRect(String fillHex, String strokeHex, int radiusDp) {
        GradientDrawable d = new GradientDrawable();
        d.setColor(Color.parseColor(fillHex));
        d.setCornerRadius(dp(radiusDp));
        if (strokeHex != null) {
            d.setStroke(dp(1), Color.parseColor(strokeHex));
        }
        return d;
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setBackgroundColor(Color.parseColor("#0B0D12"));
        root.setPadding(dp(20), dp(44), dp(20), dp(20));

        // Top Header: "Clypra" + Settings/Theme icon
        LinearLayout header = new LinearLayout(this);
        header.setOrientation(LinearLayout.HORIZONTAL);
        header.setGravity(Gravity.CENTER_VERTICAL);
        header.setPadding(0, 0, 0, dp(20));

        TextView brand = new TextView(this);
        brand.setText("Clypra");
        brand.setTextColor(Color.WHITE);
        brand.setTextSize(26f);
        brand.setTypeface(Typeface.DEFAULT_BOLD);
        header.addView(brand, new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f));

        TextView settingsIcon = new TextView(this);
        settingsIcon.setText("\u2699");
        settingsIcon.setTextColor(Color.parseColor("#D1D5DB"));
        settingsIcon.setTextSize(22f);
        settingsIcon.setPadding(dp(8), dp(4), dp(4), dp(4));
        header.addView(settingsIcon);

        root.addView(header);

        // Primary CTA: "+ New project"
        TextView newProjectBtn = new TextView(this);
        newProjectBtn.setText("+   New project");
        newProjectBtn.setTextColor(Color.parseColor("#0B0D12"));
        newProjectBtn.setTextSize(16f);
        newProjectBtn.setTypeface(Typeface.DEFAULT_BOLD);
        newProjectBtn.setGravity(Gravity.CENTER);
        newProjectBtn.setBackground(roundedRect("#6094FF", null, 14));
        newProjectBtn.setPadding(dp(16), dp(16), dp(16), dp(16));
        newProjectBtn.setOnClickListener(v -> openEditor());
        LinearLayout.LayoutParams newLp = new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT
        );
        newLp.bottomMargin = dp(12);
        root.addView(newProjectBtn, newLp);

        // Secondary CTA: "Import a video"
        TextView importBtn = new TextView(this);
        importBtn.setText("\u2B07   Import a video");
        importBtn.setTextColor(Color.WHITE);
        importBtn.setTextSize(16f);
        importBtn.setTypeface(Typeface.DEFAULT_BOLD);
        importBtn.setGravity(Gravity.CENTER);
        importBtn.setBackground(roundedRect("#141821", "#262B36", 14));
        importBtn.setPadding(dp(16), dp(16), dp(16), dp(16));
        importBtn.setOnClickListener(v -> {
            Intent intent = new Intent(this, EditorActivity.class);
            intent.putExtra("openPicker", true);
            startActivity(intent);
        });
        LinearLayout.LayoutParams impLp = new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT
        );
        impLp.bottomMargin = dp(28);
        root.addView(importBtn, impLp);

        // "RECENT" section label
        TextView recentLabel = new TextView(this);
        recentLabel.setText("RECENT");
        recentLabel.setTextColor(Color.parseColor("#8E96A4"));
        recentLabel.setTextSize(12f);
        recentLabel.setTypeface(Typeface.DEFAULT_BOLD);
        recentLabel.setLetterSpacing(0.08f);
        LinearLayout.LayoutParams recLp = new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT
        );
        recLp.bottomMargin = dp(12);
        root.addView(recentLabel, recLp);

        // Scrollable Recent Projects List (from SharedPreferences)
        ScrollView scroll = new ScrollView(this);
        LinearLayout recentList = new LinearLayout(this);
        recentList.setOrientation(LinearLayout.VERTICAL);

        String saved = getSharedPreferences("clypra_prefs", MODE_PRIVATE).getString("recent_projects", "");
        if (saved.isEmpty()) {
            TextView empty = new TextView(this);
            empty.setText("No recent projects yet.\nTap + New project or Import a video.");
            empty.setTextColor(Color.parseColor("#8E96A4"));
            empty.setTextSize(13f);
            empty.setPadding(dp(4), dp(12), dp(4), dp(12));
            recentList.addView(empty);
        } else {
            for (String line : saved.split("\n")) {
                String[] parts = line.split("\\|");
                if (parts.length >= 3) {
                    recentList.addView(makeRecentCard(parts[0], parts[1] + " \u00B7 " + parts[2]));
                }
            }
        }

        scroll.addView(recentList);
        root.addView(scroll, new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT, 0, 1f
        ));

        // Bottom Footer Divider
        View divider = new View(this);
        divider.setBackgroundColor(Color.parseColor("#1F242E"));
        LinearLayout.LayoutParams divLp = new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT, dp(1)
        );
        divLp.topMargin = dp(12);
        divLp.bottomMargin = dp(14);
        root.addView(divider, divLp);

        // Footer Text
        TextView footerInfo = new TextView(this);
        footerInfo.setText("Performance data sharing is on, to help find and fix bugs.");
        footerInfo.setTextColor(Color.parseColor("#8E96A4"));
        footerInfo.setTextSize(12f);
        root.addView(footerInfo);

        TextView footerLink = new TextView(this);
        SpannableString linkText = new SpannableString("Change in Settings");
        linkText.setSpan(new UnderlineSpan(), 0, linkText.length(), 0);
        footerLink.setText(linkText);
        footerLink.setTextColor(Color.parseColor("#6094FF"));
        footerLink.setTextSize(12f);
        LinearLayout.LayoutParams linkLp = new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT
        );
        linkLp.topMargin = dp(4);
        root.addView(footerLink, linkLp);

        setContentView(root);
    }

    private View makeRecentCard(String titleText, String subtitleText) {
        LinearLayout card = new LinearLayout(this);
        card.setOrientation(LinearLayout.HORIZONTAL);
        card.setGravity(Gravity.CENTER_VERTICAL);
        card.setBackground(roundedRect("#141821", "#1F242E", 14));
        card.setPadding(dp(12), dp(12), dp(14), dp(12));
        card.setOnClickListener(v -> openEditor());

        LinearLayout.LayoutParams cardLp = new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT
        );
        cardLp.bottomMargin = dp(12);
        card.setLayoutParams(cardLp);

        // Thumbnail placeholder
        TextView thumb = new TextView(this);
        thumb.setText("\u25A6");
        thumb.setTextColor(Color.parseColor("#8E96A4"));
        thumb.setTextSize(18f);
        thumb.setGravity(Gravity.CENTER);
        thumb.setBackground(roundedRect("#202531", null, 10));
        LinearLayout.LayoutParams thumbLp = new LinearLayout.LayoutParams(dp(56), dp(42));
        thumbLp.rightMargin = dp(14);
        card.addView(thumb, thumbLp);

        // Title + Subtitle
        LinearLayout textCol = new LinearLayout(this);
        textCol.setOrientation(LinearLayout.VERTICAL);

        TextView title = new TextView(this);
        title.setText(titleText);
        title.setTextColor(Color.WHITE);
        title.setTextSize(15f);
        title.setTypeface(Typeface.DEFAULT_BOLD);
        textCol.addView(title);

        TextView subtitle = new TextView(this);
        subtitle.setText(subtitleText);
        subtitle.setTextColor(Color.parseColor("#8E96A4"));
        subtitle.setTextSize(12f);
        LinearLayout.LayoutParams subLp = new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT
        );
        subLp.topMargin = dp(2);
        textCol.addView(subtitle, subLp);

        card.addView(textCol, new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f));

        // Overflow menu icon
        TextView more = new TextView(this);
        more.setText("\u22EE");
        more.setTextColor(Color.parseColor("#8E96A4"));
        more.setTextSize(18f);
        more.setPadding(dp(8), dp(4), dp(4), dp(4));
        card.addView(more);

        return card;
    }

    private void openEditor() {
        startActivity(new Intent(this, EditorActivity.class));
    }
}
