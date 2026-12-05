package com.clypra.mobile.app;

import android.app.Activity;
import android.content.Intent;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.os.Bundle;
import android.text.Editable;
import android.text.TextWatcher;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.widget.EditText;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import java.io.InputStream;

import com.clypra.mobile.app.ui.Theme;

public class HomeActivity extends Activity {
    private static final String BG = "#0b0e12";
    private static final String CARD = "#12171d";
    private static final String CARD_RAISED = "#1a2028";
    private static final String BORDER = "#27313b";
    private static final String FG = "#edf2f4";
    private static final String MUTED = "#788991";
    private static final String ACCENT = "#5ab8d4";
    private static final String ACCENT_FG = "#0b0e12";

    private String selectedAspect = "9:16";
    private final LinearLayout[] aspectCards = new LinearLayout[4];
    private final String[] aspectValues = {"16:9", "9:16", "1:1", "21:9"};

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

        Theme.isDark = getSharedPreferences("clypra_prefs", MODE_PRIVATE).getBoolean("dark_mode", true);

        ScrollView rootScroll = new ScrollView(this);
        rootScroll.setBackgroundColor(Color.parseColor(Theme.bg()));

        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setPadding(dp(16), dp(16), dp(16), dp(16));

        // 1. Top Header (Clypra logo + Search & Theme pills)
        LinearLayout header = new LinearLayout(this);
        header.setOrientation(LinearLayout.HORIZONTAL);
        header.setGravity(Gravity.CENTER_VERTICAL);
        header.setPadding(0, 0, 0, dp(16));

        ImageView logoView = new ImageView(this);
        logoView.setScaleType(ImageView.ScaleType.FIT_START);
        try (InputStream in = getAssets().open("clypra_logo.png")) {
            Bitmap bmp = BitmapFactory.decodeStream(in);
            logoView.setImageBitmap(bmp);
        } catch (Exception ignored) {
        }
        header.addView(logoView, new LinearLayout.LayoutParams(dp(40), dp(40)));
        header.addView(new View(this), new LinearLayout.LayoutParams(0, 1, 1f));

        ImageView searchBtn = new ImageView(this);
        searchBtn.setImageDrawable(Theme.searchIcon(this));
        searchBtn.setBackground(roundedRect(Theme.card(), Theme.border(), 12));
        searchBtn.setPadding(dp(8), dp(8), dp(8), dp(8));
        LinearLayout.LayoutParams sbLp = new LinearLayout.LayoutParams(dp(40), dp(40));
        sbLp.rightMargin = dp(8);
        header.addView(searchBtn, sbLp);

        ImageView themeBtn = new ImageView(this);
        themeBtn.setImageDrawable(Theme.themeIcon(this));
        themeBtn.setBackground(roundedRect(Theme.card(), Theme.border(), 12));
        themeBtn.setPadding(dp(8), dp(8), dp(8), dp(8));
        themeBtn.setOnClickListener(v -> {
            Theme.isDark = !Theme.isDark;
            getSharedPreferences("clypra_prefs", MODE_PRIVATE).edit().putBoolean("dark_mode", Theme.isDark).apply();
            recreate();
        });
        header.addView(themeBtn, new LinearLayout.LayoutParams(dp(40), dp(40)));

        root.addView(header);

        final EditText searchInput = new EditText(this);
        searchInput.setHint("Search recent projects...");
        searchInput.setHintTextColor(Color.parseColor(Theme.muted()));
        searchInput.setTextColor(Color.parseColor(Theme.fg()));
        searchInput.setTextSize(14f);
        searchInput.setBackground(roundedRect(Theme.card(), Theme.border(), 12));
        searchInput.setPadding(dp(14), dp(10), dp(14), dp(10));
        searchInput.setVisibility(View.GONE);
        LinearLayout.LayoutParams siLp = new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT
        );
        siLp.bottomMargin = dp(12);
        root.addView(searchInput, siLp);
        searchBtn.setOnClickListener(v -> {
            boolean show = searchInput.getVisibility() != View.VISIBLE;
            searchInput.setVisibility(show ? View.VISIBLE : View.GONE);
            if (!show) {
                searchInput.setText("");
            }
        });

        // 2. Hero Card: "Start a new project"
        LinearLayout heroCard = new LinearLayout(this);
        heroCard.setOrientation(LinearLayout.VERTICAL);
        heroCard.setBackground(roundedRect(CARD, BORDER, 18));
        heroCard.setPadding(dp(16), dp(18), dp(16), dp(16));
        LinearLayout.LayoutParams hcLp = new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT
        );
        hcLp.bottomMargin = dp(14);
        root.addView(heroCard, hcLp);

        TextView heroTitle = new TextView(this);
        heroTitle.setText("Start a new project");
        heroTitle.setTextColor(Color.parseColor(FG));
        heroTitle.setTextSize(22f);
        heroTitle.setTypeface(Typeface.DEFAULT_BOLD);
        heroCard.addView(heroTitle);

        TextView heroSub = new TextView(this);
        heroSub.setText("Begin with a 9:16 vertical canvas, or pick another shape.");
        heroSub.setTextColor(Color.parseColor(MUTED));
        heroSub.setTextSize(13f);
        LinearLayout.LayoutParams hsLp = new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT
        );
        hsLp.topMargin = dp(4);
        hsLp.bottomMargin = dp(16);
        heroCard.addView(heroSub, hsLp);

        // Split "+ New Project" button
        LinearLayout newProjBtn = new LinearLayout(this);
        newProjBtn.setOrientation(LinearLayout.HORIZONTAL);
        newProjBtn.setGravity(Gravity.CENTER_VERTICAL);
        newProjBtn.setBackground(roundedRect(ACCENT, null, 14));
        newProjBtn.setPadding(dp(16), dp(14), dp(16), dp(14));
        newProjBtn.setOnClickListener(v -> openEditor(false));

        TextView newProjTxt = new TextView(this);
        newProjTxt.setText("+   New Project");
        newProjTxt.setTextColor(Color.parseColor(ACCENT_FG));
        newProjTxt.setTextSize(15f);
        newProjTxt.setTypeface(Typeface.DEFAULT_BOLD);
        newProjTxt.setGravity(Gravity.CENTER);
        newProjBtn.addView(newProjTxt, new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f));

        TextView chevron = new TextView(this);
        chevron.setText("\u2304");
        chevron.setTextColor(Color.parseColor(ACCENT_FG));
        chevron.setTextSize(16f);
        newProjBtn.addView(chevron);

        LinearLayout.LayoutParams npLp = new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT
        );
        npLp.bottomMargin = dp(14);
        heroCard.addView(newProjBtn, npLp);

        // 2x2 Aspect Ratio Grid
        LinearLayout row1 = new LinearLayout(this);
        row1.setOrientation(LinearLayout.HORIZONTAL);
        aspectCards[0] = makeAspectCard(0, "\u25AD", "16:9", "16:9 Widescreen", "YouTube");
        aspectCards[1] = makeAspectCard(1, "\u25AF", "9:16", "9:16 Vertical", "Reels");
        LinearLayout.LayoutParams c0Lp = new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f);
        c0Lp.rightMargin = dp(10);
        row1.addView(aspectCards[0], c0Lp);
        row1.addView(aspectCards[1], new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f));
        LinearLayout.LayoutParams r1Lp = new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT
        );
        r1Lp.bottomMargin = dp(10);
        heroCard.addView(row1, r1Lp);

        LinearLayout row2 = new LinearLayout(this);
        row2.setOrientation(LinearLayout.HORIZONTAL);
        aspectCards[2] = makeAspectCard(2, "\u25A1", "1:1", "1:1 Square", "Social Feed");
        aspectCards[3] = makeAspectCard(3, "\u25AC", "21:9", "21:9 Ultra-Wide", "Cinematic");
        LinearLayout.LayoutParams c2Lp = new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f);
        c2Lp.rightMargin = dp(10);
        row2.addView(aspectCards[2], c2Lp);
        row2.addView(aspectCards[3], new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f));
        heroCard.addView(row2);

        // 3. Import Media & Templates
        root.addView(makeActionCard("\uD83D\uDCC1", ACCENT, CARD_RAISED, "Import Media", "Start from your media files", v -> openEditor(true)));
        root.addView(makeActionCard("\u229E", ACCENT, CARD_RAISED, "Templates", "Start from a creator preset", null));

        // 4. STUDIO CAPTURE TOOLS
        TextView studioLbl = new TextView(this);
        studioLbl.setText("STUDIO CAPTURE TOOLS");
        studioLbl.setTextColor(Color.parseColor(MUTED));
        studioLbl.setTextSize(11f);
        studioLbl.setTypeface(Typeface.DEFAULT_BOLD);
        studioLbl.setLetterSpacing(0.08f);
        LinearLayout.LayoutParams slLp = new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT
        );
        slLp.topMargin = dp(10);
        slLp.bottomMargin = dp(10);
        root.addView(studioLbl, slLp);

        root.addView(makeActionCard("\uD83D\uDCF7", "#e26061", "#26191D", "Camera Booth", "Record with your phone camera", null));
        root.addView(makeActionCard("\uD83D\uDCF6", "#4FB39A", "#142622", "Send to Desktop", "Beam media over Wi-Fi", null));

        // 5. RECENT PROJECTS
        LinearLayout recentHeader = new LinearLayout(this);
        recentHeader.setOrientation(LinearLayout.HORIZONTAL);
        recentHeader.setGravity(Gravity.CENTER_VERTICAL);
        LinearLayout.LayoutParams rhLp = new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT
        );
        rhLp.topMargin = dp(14);
        rhLp.bottomMargin = dp(10);
        root.addView(recentHeader, rhLp);

        TextView recentLbl = new TextView(this);
        recentLbl.setText("\u25F7  RECENT PROJECTS");
        recentLbl.setTextColor(Color.parseColor(MUTED));
        recentLbl.setTextSize(11f);
        recentLbl.setTypeface(Typeface.DEFAULT_BOLD);
        recentLbl.setLetterSpacing(0.08f);
        recentHeader.addView(recentLbl, new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f));

        String saved = getSharedPreferences("clypra_prefs", MODE_PRIVATE).getString("recent_projects", "");
        if (saved.isEmpty()) {
            TextView empty = new TextView(this);
            empty.setText("No recent projects yet. Tap + New Project or Import Media.");
            empty.setTextColor(Color.parseColor(MUTED));
            empty.setTextSize(12f);
            empty.setPadding(dp(4), dp(8), dp(4), dp(8));
            root.addView(empty);
        } else {
            for (String line : saved.split("\n")) {
                String[] parts = line.split("\\|");
                if (parts.length >= 3) {
                    root.addView(makeRecentCard(parts[0], parts[1] + " \u00B7 " + parts[2]));
                }
            }
        }

        rootScroll.addView(root);
        setContentView(rootScroll);
    }

    private TextView makeIconPill(String icon) {
        TextView tv = new TextView(this);
        tv.setText(icon);
        tv.setTextColor(Color.parseColor(FG));
        tv.setTextSize(16f);
        tv.setGravity(Gravity.CENTER);
        tv.setBackground(roundedRect(CARD, BORDER, 12));
        return tv;
    }

    private LinearLayout makeAspectCard(final int idx, String icon, String ratio, String title, String sub) {
        boolean isSelected = ratio.equals(selectedAspect);
        LinearLayout card = new LinearLayout(this);
        card.setOrientation(LinearLayout.VERTICAL);
        card.setBackground(roundedRect(CARD_RAISED, isSelected ? ACCENT : BORDER, 12));
        card.setPadding(dp(12), dp(12), dp(12), dp(12));
        card.setOnClickListener(v -> selectAspect(idx));

        LinearLayout top = new LinearLayout(this);
        top.setOrientation(LinearLayout.HORIZONTAL);
        top.setGravity(Gravity.CENTER_VERTICAL);
        TextView ic = new TextView(this);
        ic.setText(icon);
        ic.setTextColor(Color.parseColor(isSelected ? ACCENT : FG));
        ic.setTextSize(16f);
        top.addView(ic, new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f));

        TextView badge = new TextView(this);
        badge.setText(ratio);
        badge.setTextColor(Color.parseColor(FG));
        badge.setTextSize(10f);
        badge.setTypeface(Typeface.MONOSPACE);
        badge.setBackground(roundedRect(CARD, null, 6));
        badge.setPadding(dp(6), dp(2), dp(6), dp(2));
        top.addView(badge);
        card.addView(top);

        TextView t = new TextView(this);
        t.setText(title);
        t.setTextColor(Color.parseColor(FG));
        t.setTextSize(13f);
        t.setTypeface(Typeface.DEFAULT_BOLD);
        LinearLayout.LayoutParams tLp = new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT
        );
        tLp.topMargin = dp(10);
        card.addView(t, tLp);

        TextView s = new TextView(this);
        s.setText(sub);
        s.setTextColor(Color.parseColor(MUTED));
        s.setTextSize(11f);
        card.addView(s);
        return card;
    }

    private void selectAspect(int idx) {
        selectedAspect = aspectValues[idx];
        for (int i = 0; i < aspectCards.length; i++) {
            if (aspectCards[i] != null) {
                aspectCards[i].setBackground(roundedRect(CARD_RAISED, i == idx ? ACCENT : BORDER, 12));
            }
        }
    }

    private View makeActionCard(String icon, String iconColor, String iconBg, String titleText, String subText, View.OnClickListener onClick) {
        LinearLayout card = new LinearLayout(this);
        card.setOrientation(LinearLayout.HORIZONTAL);
        card.setGravity(Gravity.CENTER_VERTICAL);
        card.setBackground(roundedRect(CARD, BORDER, 14));
        card.setPadding(dp(14), dp(14), dp(14), dp(14));
        if (onClick != null) {
            card.setOnClickListener(onClick);
        }
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT
        );
        lp.bottomMargin = dp(10);
        card.setLayoutParams(lp);

        TextView ic = new TextView(this);
        ic.setText(icon);
        ic.setTextColor(Color.parseColor(iconColor));
        ic.setTextSize(18f);
        ic.setGravity(Gravity.CENTER);
        ic.setBackground(roundedRect(iconBg, null, 10));
        LinearLayout.LayoutParams icLp = new LinearLayout.LayoutParams(dp(42), dp(42));
        icLp.rightMargin = dp(14);
        card.addView(ic, icLp);

        LinearLayout col = new LinearLayout(this);
        col.setOrientation(LinearLayout.VERTICAL);
        TextView t = new TextView(this);
        t.setText(titleText);
        t.setTextColor(Color.parseColor(FG));
        t.setTextSize(15f);
        t.setTypeface(Typeface.DEFAULT_BOLD);
        col.addView(t);

        TextView s = new TextView(this);
        s.setText(subText);
        s.setTextColor(Color.parseColor(MUTED));
        s.setTextSize(12f);
        col.addView(s);
        card.addView(col, new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f));
        return card;
    }

    private View makeRecentCard(String titleText, String subtitleText) {
        LinearLayout card = new LinearLayout(this);
        card.setOrientation(LinearLayout.HORIZONTAL);
        card.setGravity(Gravity.CENTER_VERTICAL);
        card.setBackground(roundedRect(CARD, BORDER, 14));
        card.setPadding(dp(12), dp(12), dp(14), dp(12));
        card.setOnClickListener(v -> openEditor(false));

        LinearLayout.LayoutParams cardLp = new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT
        );
        cardLp.bottomMargin = dp(10);
        card.setLayoutParams(cardLp);

        TextView thumb = new TextView(this);
        thumb.setText(selectedAspect);
        thumb.setTextColor(Color.parseColor(FG));
        thumb.setTextSize(10f);
        thumb.setTypeface(Typeface.MONOSPACE);
        thumb.setGravity(Gravity.BOTTOM | Gravity.START);
        thumb.setPadding(dp(6), dp(4), dp(6), dp(4));
        thumb.setBackground(roundedRect(CARD_RAISED, null, 8));
        LinearLayout.LayoutParams thumbLp = new LinearLayout.LayoutParams(dp(64), dp(40));
        thumbLp.rightMargin = dp(12);
        card.addView(thumb, thumbLp);

        LinearLayout textCol = new LinearLayout(this);
        textCol.setOrientation(LinearLayout.VERTICAL);
        TextView title = new TextView(this);
        title.setText(titleText);
        title.setTextColor(Color.parseColor(FG));
        title.setTextSize(14f);
        title.setTypeface(Typeface.DEFAULT_BOLD);
        textCol.addView(title);

        TextView subtitle = new TextView(this);
        subtitle.setText(subtitleText);
        subtitle.setTextColor(Color.parseColor(MUTED));
        subtitle.setTextSize(11f);
        textCol.addView(subtitle);

        card.addView(textCol, new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f));

        TextView more = new TextView(this);
        more.setText("\u22EF");
        more.setTextColor(Color.parseColor(MUTED));
        more.setTextSize(18f);
        card.addView(more);
        return card;
    }

    private void openEditor(boolean openPicker) {
        Intent intent = new Intent(this, EditorActivity.class);
        intent.putExtra("openPicker", openPicker);
        intent.putExtra("aspectRatio", selectedAspect);
        startActivity(intent);
    }
}
