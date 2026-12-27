package com.clypra.mobile.app;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Intent;
import android.provider.MediaStore;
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
import android.view.MotionEvent;
import android.view.View;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import java.io.InputStream;

import com.clypra.mobile.app.ui.Theme;
import com.clypra.mobile.app.ui.ThumbnailCache;

public class HomeActivity extends Activity {
    private static final String BG = "#0b0e12";
    private static final String CARD = "#12171d";
    private static final String CARD_RAISED = "#1a2028";
    private static final String BORDER = "#27313b";
    private static final String FG = "#edf2f4";
    private static final String MUTED = "#788991";
    private static final String ACCENT = "#5ab8d4";
    private static final String ACCENT_FG = "#0b0e12";

    private static final int REQ_CAMERA_CAPTURE = 2001;
    private LinearLayout recentListContainer;
    private String selectedAspect = "9:16";
    private View drawerScrim;
    private LinearLayout projectDrawer;
    private TextView drawerTitle;
    private String drawerProjectTitle = "";
    private String drawerProjectAspect = "9:16";
    private String drawerProjectPath = "";
    private String drawerProjectId = "";
    private float drawerDragStartY = 0f;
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
        getWindow().addFlags(android.view.WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);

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
        heroCard.setBackground(roundedRect(Theme.card(), Theme.border(), 10));
        heroCard.setPadding(dp(8), dp(8), dp(8), dp(8));
        LinearLayout.LayoutParams hcLp = new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT
        );
        hcLp.bottomMargin = dp(14);
        root.addView(heroCard, hcLp);

        // New Project button (text only)
        TextView newProjBtn = new TextView(this);
        newProjBtn.setText("New Project");
        newProjBtn.setTextColor(Color.parseColor(ACCENT_FG));
        newProjBtn.setTextSize(15f);
        newProjBtn.setTypeface(Theme.fontBold());
        newProjBtn.setGravity(Gravity.CENTER);
        newProjBtn.setBackground(roundedRect(Theme.accent(), null, 10));
        newProjBtn.setPadding(dp(16), dp(14), dp(16), dp(14));
        newProjBtn.setOnClickListener(v -> openEditor(false));

        LinearLayout.LayoutParams npLp = new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT
        );
        npLp.bottomMargin = dp(10);
        heroCard.addView(newProjBtn, npLp);

        // 2x2 Aspect Ratio Grid
        LinearLayout row1 = new LinearLayout(this);
        row1.setOrientation(LinearLayout.HORIZONTAL);
        aspectCards[0] = makeAspectCard(0, "16:9", "Widescreen");
        aspectCards[1] = makeAspectCard(1, "9:16", "Vertical");
        LinearLayout.LayoutParams c0Lp = new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f);
        c0Lp.rightMargin = dp(8);
        row1.addView(aspectCards[0], c0Lp);
        row1.addView(aspectCards[1], new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f));
        LinearLayout.LayoutParams r1Lp = new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT
        );
        r1Lp.bottomMargin = dp(8);
        heroCard.addView(row1, r1Lp);

        LinearLayout row2 = new LinearLayout(this);
        row2.setOrientation(LinearLayout.HORIZONTAL);
        aspectCards[2] = makeAspectCard(2, "1:1", "Square");
        aspectCards[3] = makeAspectCard(3, "21:9", "Ultra-Wide");
        LinearLayout.LayoutParams c2Lp = new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f);
        c2Lp.rightMargin = dp(8);
        row2.addView(aspectCards[2], c2Lp);
        row2.addView(aspectCards[3], new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f));
        heroCard.addView(row2);

        // 3. Import Media
        root.addView(makeActionCard(Theme.folderIcon(this), Theme.cardRaised(), "Import Media", "Start from your media files", v -> openEditor(true)));

        // Camera Booth
        root.addView(makeActionCard(Theme.cameraIcon(this), "#26191D", "Camera Booth", "Record with your phone camera", v -> {
            Intent cam = new Intent(MediaStore.ACTION_VIDEO_CAPTURE);
            startActivityForResult(cam, REQ_CAMERA_CAPTURE);
        }));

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
        recentLbl.setText("RECENT PROJECTS");
        recentLbl.setTextColor(Color.parseColor(MUTED));
        recentLbl.setTextSize(11f);
        recentLbl.setTypeface(Typeface.DEFAULT_BOLD);
        recentLbl.setLetterSpacing(0.08f);
        recentHeader.addView(recentLbl, new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f));

        recentListContainer = new LinearLayout(this);
        recentListContainer.setOrientation(LinearLayout.VERTICAL);
        root.addView(recentListContainer);
        refreshRecentProjects();

        rootScroll.addView(root);

        FrameLayout outerHost = new FrameLayout(this);
        outerHost.addView(rootScroll, new FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT
        ));

        drawerScrim = new View(this);
        drawerScrim.setBackgroundColor(Color.parseColor("#80000000"));
        drawerScrim.setVisibility(View.GONE);
        drawerScrim.setOnClickListener(v -> hideProjectDrawer());
        outerHost.addView(drawerScrim, new FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT
        ));

        projectDrawer = buildProjectDrawer();
        projectDrawer.setVisibility(View.GONE);
        outerHost.addView(projectDrawer, new FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.WRAP_CONTENT, Gravity.BOTTOM
        ));

        setContentView(outerHost);
    }

    @Override
    protected void onResume() {
        super.onResume();
        refreshRecentProjects();
    }

    private void refreshRecentProjects() {
        if (recentListContainer == null) {
            return;
        }
        recentListContainer.removeAllViews();
        String saved = getSharedPreferences("clypra_prefs", MODE_PRIVATE).getString("recent_projects", "");
        if (saved.isEmpty()) {
            TextView empty = new TextView(this);
            empty.setText("No recent projects yet. Tap New Project or Import Media.");
            empty.setTextColor(Color.parseColor(Theme.muted()));
            empty.setTextSize(12f);
            empty.setPadding(dp(4), dp(8), dp(4), dp(8));
            recentListContainer.addView(empty);
        } else {
            for (String line : saved.split("\n")) {
                String[] parts = line.split("\\|", -1);
                if (parts.length >= 3) {
                    String path = parts.length >= 4 ? parts[3] : "";
                    String projId = parts.length >= 5 ? parts[4] : "";
                    recentListContainer.addView(makeRecentCard(parts[0], parts[1] + " \u00B7 " + parts[2], parts[2], path, projId));
                }
            }
        }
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

    private LinearLayout makeAspectCard(final int idx, String ratio, String label) {
        boolean isSelected = ratio.equals(selectedAspect);
        LinearLayout card = new LinearLayout(this);
        card.setOrientation(LinearLayout.VERTICAL);
        card.setGravity(Gravity.CENTER);
        card.setBackground(roundedRect(Theme.cardRaised(), isSelected ? Theme.accent() : Theme.border(), 10));
        card.setPadding(dp(10), dp(10), dp(10), dp(10));
        card.setOnClickListener(v -> selectAspect(idx));

        TextView r = new TextView(this);
        r.setText(ratio);
        r.setTextColor(Color.parseColor(isSelected ? Theme.accent() : Theme.fg()));
        r.setTextSize(14f);
        r.setTypeface(Theme.fontBold());
        card.addView(r);

        TextView s = new TextView(this);
        s.setText(label);
        s.setTextColor(Color.parseColor(Theme.muted()));
        s.setTextSize(11f);
        s.setTypeface(Theme.font());
        card.addView(s);
        return card;
    }

    private void selectAspect(int idx) {
        selectedAspect = aspectValues[idx];
        for (int i = 0; i < aspectCards.length; i++) {
            if (aspectCards[i] != null) {
                aspectCards[i].setBackground(roundedRect(Theme.cardRaised(), i == idx ? Theme.accent() : Theme.border(), 12));
            }
        }
    }

    private View makeActionCard(android.graphics.drawable.Drawable iconDrawable, String iconBg, String titleText, String subText, View.OnClickListener onClick) {
        LinearLayout card = new LinearLayout(this);
        card.setOrientation(LinearLayout.HORIZONTAL);
        card.setGravity(Gravity.CENTER_VERTICAL);
        card.setBackground(roundedRect(Theme.card(), Theme.border(), 10));
        card.setPadding(dp(8), dp(8), dp(8), dp(8));
        if (onClick != null) {
            card.setOnClickListener(onClick);
        }
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT
        );
        lp.bottomMargin = dp(10);
        card.setLayoutParams(lp);

        ImageView ic = new ImageView(this);
        ic.setImageDrawable(iconDrawable);
        ic.setBackground(roundedRect(iconBg, null, 10));
        ic.setPadding(dp(8), dp(8), dp(8), dp(8));
        LinearLayout.LayoutParams icLp = new LinearLayout.LayoutParams(dp(42), dp(42));
        icLp.rightMargin = dp(14);
        card.addView(ic, icLp);

        LinearLayout col = new LinearLayout(this);
        col.setOrientation(LinearLayout.VERTICAL);
        TextView t = new TextView(this);
        t.setText(titleText);
        t.setTextColor(Color.parseColor(Theme.fg()));
        t.setTextSize(15f);
        t.setTypeface(Typeface.DEFAULT_BOLD);
        col.addView(t);

        TextView s = new TextView(this);
        s.setText(subText);
        s.setTextColor(Color.parseColor(Theme.muted()));
        s.setTextSize(12f);
        col.addView(s);
        card.addView(col, new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f));
        return card;
    }

    private View makeRecentCard(String titleText, String subtitleText, String aspect, String videoPath, String projectId) {
        LinearLayout card = new LinearLayout(this);
        card.setOrientation(LinearLayout.HORIZONTAL);
        card.setGravity(Gravity.CENTER_VERTICAL);
        card.setBackground(roundedRect(Theme.card(), Theme.border(), 10));
        card.setPadding(dp(8), dp(8), dp(8), dp(8));
        card.setOnClickListener(v -> openSavedProject(titleText, aspect, videoPath, projectId));

        LinearLayout.LayoutParams cardLp = new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT
        );
        cardLp.bottomMargin = dp(10);
        card.setLayoutParams(cardLp);

        FrameLayout thumbHost = new FrameLayout(this);
        thumbHost.setBackground(roundedRect(Theme.cardRaised(), null, 8));
        thumbHost.setClipToOutline(true);

        ImageView thumbImg = new ImageView(this);
        thumbImg.setScaleType(ImageView.ScaleType.CENTER_CROP);
        ThumbnailCache.loadInto(this, videoPath, thumbImg);
        thumbHost.addView(thumbImg, new FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT
        ));

        LinearLayout.LayoutParams thumbLp = new LinearLayout.LayoutParams(dp(64), dp(42));
        thumbLp.rightMargin = dp(14);
        card.addView(thumbHost, thumbLp);

        LinearLayout textCol = new LinearLayout(this);
        textCol.setOrientation(LinearLayout.VERTICAL);
        TextView title = new TextView(this);
        title.setText(titleText);
        title.setTextColor(Color.parseColor(Theme.fg()));
        title.setTextSize(14f);
        title.setTypeface(Typeface.DEFAULT_BOLD);
        textCol.addView(title);

        TextView subtitle = new TextView(this);
        subtitle.setText(subtitleText);
        subtitle.setTextColor(Color.parseColor(Theme.muted()));
        subtitle.setTextSize(11f);
        textCol.addView(subtitle);

        card.addView(textCol, new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f));

        card.setOnLongClickListener(v -> {
            showProjectDrawer(titleText, aspect, videoPath, projectId);
            return true;
        });
        return card;
    }

    private LinearLayout buildProjectDrawer() {
        LinearLayout drawer = new LinearLayout(this);
        drawer.setOrientation(LinearLayout.VERTICAL);
        drawer.setBackground(roundedRect(Theme.card(), Theme.border(), 16));
        drawer.setPadding(dp(16), dp(10), dp(16), dp(24));

        View handle = new View(this);
        handle.setBackground(roundedRect(Theme.border(), null, 2));
        LinearLayout.LayoutParams hLp = new LinearLayout.LayoutParams(dp(40), dp(4));
        hLp.gravity = Gravity.CENTER_HORIZONTAL;
        hLp.bottomMargin = dp(14);
        drawer.addView(handle, hLp);

        drawerTitle = new TextView(this);
        drawerTitle.setTextColor(Color.parseColor(Theme.fg()));
        drawerTitle.setTextSize(16f);
        drawerTitle.setTypeface(Theme.fontBold());
        LinearLayout.LayoutParams dtLp = new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT
        );
        dtLp.bottomMargin = dp(12);
        drawer.addView(drawerTitle, dtLp);

        TextView openRow = new TextView(this);
        openRow.setText("Open");
        openRow.setTextColor(Color.parseColor(Theme.fg()));
        openRow.setTextSize(15f);
        openRow.setTypeface(Theme.font());
        openRow.setBackground(roundedRect(Theme.cardRaised(), null, 10));
        openRow.setPadding(dp(14), dp(12), dp(14), dp(12));
        openRow.setOnClickListener(v -> {
            hideProjectDrawer();
            openSavedProject(drawerProjectTitle, drawerProjectAspect, drawerProjectPath, drawerProjectId);
        });
        LinearLayout.LayoutParams orLp = new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT
        );
        orLp.bottomMargin = dp(8);
        drawer.addView(openRow, orLp);

        TextView delRow = new TextView(this);
        delRow.setText("Delete");
        delRow.setTextColor(Color.parseColor(Theme.DESTRUCTIVE));
        delRow.setTextSize(15f);
        delRow.setTypeface(Theme.font());
        delRow.setBackground(roundedRect(Theme.cardRaised(), null, 10));
        delRow.setPadding(dp(14), dp(12), dp(14), dp(12));
        delRow.setOnClickListener(v -> {
            hideProjectDrawer();
            deleteRecentProject(drawerProjectTitle, drawerProjectId);
        });
        drawer.addView(delRow);

        drawer.setOnTouchListener((v, event) -> {
            if (event.getAction() == MotionEvent.ACTION_DOWN) {
                drawerDragStartY = event.getRawY();
                return true;
            } else if (event.getAction() == MotionEvent.ACTION_MOVE) {
                float dy = Math.max(0f, event.getRawY() - drawerDragStartY);
                drawer.setTranslationY(dy);
                return true;
            } else if (event.getAction() == MotionEvent.ACTION_UP || event.getAction() == MotionEvent.ACTION_CANCEL) {
                if (drawer.getTranslationY() > dp(60)) {
                    hideProjectDrawer();
                } else {
                    drawer.animate().translationY(0f).setDuration(150).start();
                }
                return true;
            }
            return false;
        });

        return drawer;
    }

    private void showProjectDrawer(String title, String aspect, String videoPath, String projectId) {
        drawerProjectTitle = title;
        drawerProjectAspect = aspect;
        drawerProjectPath = videoPath;
        drawerProjectId = projectId != null ? projectId : "";
        if (drawerTitle != null) {
            drawerTitle.setText(title);
        }
        if (projectDrawer != null) {
            if (drawerScrim != null) {
            drawerScrim.setAlpha(0f);
            drawerScrim.setVisibility(View.VISIBLE);
            drawerScrim.animate().alpha(1f).setDuration(200).start();
        }
        projectDrawer.setAlpha(0f);
        projectDrawer.setVisibility(View.VISIBLE);
            projectDrawer.post(() -> {
                float h = projectDrawer.getHeight() > 0 ? projectDrawer.getHeight() : dp(260);
                projectDrawer.setTranslationY(h);
                projectDrawer.setAlpha(1f);
                projectDrawer.animate().translationY(0f).setDuration(200).start();
            });
        }
    }

    private void hideProjectDrawer() {
        if (drawerScrim != null) {
            drawerScrim.animate()
                .alpha(0f)
                .setDuration(180)
                .withEndAction(() -> drawerScrim.setVisibility(View.GONE))
                .start();
        }
        if (projectDrawer != null) {
            float h = projectDrawer.getHeight() > 0 ? projectDrawer.getHeight() : dp(260);
            projectDrawer.animate()
                .translationY(h)
                .setDuration(180)
                .withEndAction(() -> {
                    projectDrawer.setVisibility(View.GONE);
                    projectDrawer.setTranslationY(0f);
                })
                .start();
        }
    }

    private void deleteRecentProject(String titleToRemove, String projectIdToRemove) {
        String saved = getSharedPreferences("clypra_prefs", MODE_PRIVATE).getString("recent_projects", "");
        StringBuilder sb = new StringBuilder();
        for (String line : saved.split("\n")) {
            if (line.isEmpty()) continue;
            String[] p = line.split("\\|", -1);
            boolean match = (projectIdToRemove != null && !projectIdToRemove.isEmpty() && p.length >= 5 && projectIdToRemove.equals(p[4]))
                || ((projectIdToRemove == null || projectIdToRemove.isEmpty()) && line.startsWith(titleToRemove + "|"));
            if (!match) {
                if (sb.length() > 0) sb.append("\n");
                sb.append(line);
            }
        }
        android.content.SharedPreferences.Editor ed = getSharedPreferences("clypra_prefs", MODE_PRIVATE)
            .edit()
            .putString("recent_projects", sb.toString());
        if (projectIdToRemove != null && !projectIdToRemove.isEmpty()) {
            ed.remove("project_state_" + projectIdToRemove);
        }
        ed.apply();
        recreate();
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode == REQ_CAMERA_CAPTURE && resultCode == RESULT_OK && data != null && data.getData() != null) {
            Intent intent = new Intent(this, EditorActivity.class);
            intent.putExtra("videoUri", data.getData().toString());
            intent.putExtra("aspectRatio", selectedAspect);
            startActivity(intent);
        }
    }

    private void openSavedProject(String name, String aspect, String videoPath, String projectId) {
        Intent intent = new Intent(this, EditorActivity.class);
        intent.putExtra("aspectRatio", aspect != null && !aspect.isEmpty() ? aspect : selectedAspect);
        if (projectId != null && !projectId.isEmpty()) {
            intent.putExtra("projectId", projectId);
        }
        if (videoPath != null && !videoPath.isEmpty()) {
            intent.putExtra("videoPath", videoPath);
            intent.putExtra("videoName", name);
        }
        startActivity(intent);
    }

    private void openEditor(boolean openPicker) {
        Intent intent = new Intent(this, EditorActivity.class);
        intent.putExtra("openPicker", openPicker);
        intent.putExtra("aspectRatio", selectedAspect);
        startActivity(intent);
    }
}
