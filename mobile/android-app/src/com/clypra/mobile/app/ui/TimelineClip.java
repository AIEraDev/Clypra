package com.clypra.mobile.app.ui;

import java.util.Locale;

/**
 * Represents a single media clip placed on a timeline track.
 * trackIndex == 0 is the main video track; trackIndex >= 1 are stacked overlay tracks.
 */
public class TimelineClip {
    public String id;
    public int trackIndex;
    public String path;
    public String name;
    public boolean isImage;
    public double startSec;
    public double durationSec;
    public double mediaDurationSec;
    public double trimStartSec;
    public int rotationDeg;
    public int mediaWidth;
    public int mediaHeight;
    public float scale = 1.0f;
    public float offsetX = 0.0f;
    public float offsetY = 0.0f;
    public float opacity = 1.0f;

    public TimelineClip() {
    }

    public TimelineClip(
        String id,
        int trackIndex,
        String path,
        String name,
        boolean isImage,
        double startSec,
        double durationSec,
        int rotationDeg,
        int mediaWidth,
        int mediaHeight
    ) {
        this.id = id;
        this.trackIndex = trackIndex;
        this.path = path != null ? path : "";
        this.name = name != null ? name : "Clip";
        this.isImage = isImage;
        this.startSec = Math.max(0.0, startSec);
        this.durationSec = Math.max(0.1, durationSec);
        this.mediaDurationSec = this.durationSec;
        this.trimStartSec = 0.0;
        this.rotationDeg = rotationDeg;
        this.mediaWidth = mediaWidth > 0 ? mediaWidth : 1280;
        this.mediaHeight = mediaHeight > 0 ? mediaHeight : 720;
        this.scale = trackIndex == 0 ? 1.0f : 0.55f;
        this.offsetX = 0.0f;
        this.offsetY = 0.0f;
        this.opacity = 1.0f;
    }

    public TimelineClip copy(String newId, int newTrackIndex, double newStartSec) {
        TimelineClip c = new TimelineClip(
            newId,
            newTrackIndex,
            path,
            name,
            isImage,
            newStartSec,
            durationSec,
            rotationDeg,
            mediaWidth,
            mediaHeight
        );
        c.mediaDurationSec = mediaDurationSec;
        c.trimStartSec = trimStartSec;
        c.scale = newTrackIndex == 0 ? 1.0f : (scale >= 0.99f ? 0.55f : scale);
        c.offsetX = offsetX;
        c.offsetY = offsetY;
        c.opacity = opacity;
        return c;
    }

    public String serialize() {
        return safe(id) + "\t"
            + trackIndex + "\t"
            + safe(path) + "\t"
            + safe(name) + "\t"
            + isImage + "\t"
            + String.format(Locale.US, "%.4f", startSec) + "\t"
            + String.format(Locale.US, "%.4f", durationSec) + "\t"
            + String.format(Locale.US, "%.4f", mediaDurationSec) + "\t"
            + String.format(Locale.US, "%.4f", trimStartSec) + "\t"
            + rotationDeg + "\t"
            + mediaWidth + "\t"
            + mediaHeight + "\t"
            + String.format(Locale.US, "%.4f", scale) + "\t"
            + String.format(Locale.US, "%.4f", offsetX) + "\t"
            + String.format(Locale.US, "%.4f", offsetY) + "\t"
            + String.format(Locale.US, "%.4f", opacity);
    }

    public static TimelineClip deserialize(String line) {
        if (line == null || line.isEmpty()) return null;
        String[] p = line.split("\t", -1);
        if (p.length < 16) return null;
        try {
            TimelineClip c = new TimelineClip();
            c.id = p[0];
            c.trackIndex = Integer.parseInt(p[1]);
            c.path = p[2];
            c.name = p[3];
            c.isImage = Boolean.parseBoolean(p[4]);
            c.startSec = Double.parseDouble(p[5]);
            c.durationSec = Double.parseDouble(p[6]);
            c.mediaDurationSec = Double.parseDouble(p[7]);
            c.trimStartSec = Double.parseDouble(p[8]);
            c.rotationDeg = Integer.parseInt(p[9]);
            c.mediaWidth = Integer.parseInt(p[10]);
            c.mediaHeight = Integer.parseInt(p[11]);
            c.scale = Float.parseFloat(p[12]);
            c.offsetX = Float.parseFloat(p[13]);
            c.offsetY = Float.parseFloat(p[14]);
            c.opacity = Float.parseFloat(p[15]);
            return c;
        } catch (Exception e) {
            return null;
        }
    }

    private static String safe(String s) {
        if (s == null) return "";
        return s.replace("\t", " ").replace("\n", " ");
    }
}
