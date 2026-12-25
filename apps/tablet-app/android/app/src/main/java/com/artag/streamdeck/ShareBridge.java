package com.artag.streamdeck;

import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.provider.OpenableColumns;
import android.util.Base64;
import android.webkit.MimeTypeMap;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.RandomAccessFile;
import java.util.List;
import org.json.JSONObject;

final class ShareBridge {
    private final Activity activity;
    private String pendingSharedText = null;
    private String pendingSharedTitle = null;
    private File pendingSharedFile = null;
    private String pendingSharedFileName = null;
    private String pendingSharedFileMime = null;

    ShareBridge(Activity activity) {
        this.activity = activity;
    }

    boolean captureShareIntent(Intent intent) {
        if (intent == null) return false;
        String action = intent.getAction();
        String type = intent.getType();
        if (!Intent.ACTION_SEND.equals(action)) return false;

        Uri streamUri = Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
            ? intent.getParcelableExtra(Intent.EXTRA_STREAM, Uri.class)
            : intent.getParcelableExtra(Intent.EXTRA_STREAM);
        if (streamUri != null) {
            try {
                String mime = type != null ? type : activity.getContentResolver().getType(streamUri);
                if (mime == null || mime.trim().isEmpty()) mime = "application/octet-stream";
                String name = resolveDisplayName(streamUri);
                if (name == null || name.trim().isEmpty()) {
                    String ext = MimeTypeMap.getSingleton().getExtensionFromMimeType(mime);
                    name = "shared_" + System.currentTimeMillis() + (ext != null ? "." + ext : ".bin");
                }
                name = name.replaceAll("[\\\\/:*?\"<>|\\p{Cntrl}]+", "_").trim();
                File outDir = new File(activity.getCacheDir(), "shared_inbox");
                if (!outDir.exists()) outDir.mkdirs();
                File outFile = new File(outDir, name);
                try (InputStream in = activity.getContentResolver().openInputStream(streamUri);
                     FileOutputStream out = new FileOutputStream(outFile)) {
                    if (in == null) return false;
                    byte[] buf = new byte[65536];
                    int n;
                    while ((n = in.read(buf)) != -1) out.write(buf, 0, n);
                }
                pendingSharedFile = outFile;
                pendingSharedFileName = name;
                pendingSharedFileMime = mime;
                return true;
            } catch (Exception ignored) {
                return false;
            }
        }

        if (type != null && type.startsWith("text/")) {
            String text = intent.getStringExtra(Intent.EXTRA_TEXT);
            if (text != null && !text.trim().isEmpty()) {
                pendingSharedText = text.trim();
                String subj = intent.getStringExtra(Intent.EXTRA_SUBJECT);
                pendingSharedTitle = subj != null ? subj.trim() : "";
                return true;
            }
        }
        return false;
    }

    private String resolveDisplayName(Uri uri) {
        try (Cursor cursor = activity.getContentResolver().query(
            uri, new String[]{OpenableColumns.DISPLAY_NAME}, null, null, null
        )) {
            if (cursor != null && cursor.moveToFirst()) {
                int idx = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME);
                if (idx >= 0) return cursor.getString(idx);
            }
        } catch (Exception ignored) {}
        return uri.getLastPathSegment();
    }

    String consumeSharedIntent() {
        if (pendingSharedText == null || pendingSharedText.isEmpty()) return "";
        String text = pendingSharedText;
        String title = pendingSharedTitle == null ? "" : pendingSharedTitle;
        pendingSharedText = null;
        pendingSharedTitle = null;
        try {
            JSONObject obj = new JSONObject();
            obj.put("title", title);
            obj.put("text", text);
            return obj.toString();
        } catch (Exception e) {
            return "";
        }
    }

    String getPendingSharedFile() {
        if (pendingSharedFile == null || !pendingSharedFile.exists()) return "";
        try {
            JSONObject obj = new JSONObject();
            obj.put("name", pendingSharedFileName == null ? pendingSharedFile.getName() : pendingSharedFileName);
            obj.put("mime", pendingSharedFileMime == null ? "application/octet-stream" : pendingSharedFileMime);
            obj.put("size", pendingSharedFile.length());
            return obj.toString();
        } catch (Exception e) {
            return "";
        }
    }

    String readPendingSharedFileChunk(int offset, int length) {
        if (pendingSharedFile == null || !pendingSharedFile.exists()) return "";
        try (RandomAccessFile raf = new RandomAccessFile(pendingSharedFile, "r")) {
            if (offset < 0 || offset >= raf.length()) return "";
            int toRead = (int) Math.min(length, raf.length() - offset);
            byte[] buf = new byte[toRead];
            raf.seek(offset);
            raf.readFully(buf);
            return Base64.encodeToString(buf, Base64.NO_WRAP);
        } catch (Exception e) {
            return "";
        }
    }

    void clearPendingSharedFile() {
        try {
            if (pendingSharedFile != null && pendingSharedFile.exists()) {
                pendingSharedFile.delete();
            }
        } catch (Exception ignored) {}
        pendingSharedFile = null;
        pendingSharedFileName = null;
        pendingSharedFileMime = null;
    }

    boolean shareText(String title, String text) {
        final String shareText = text == null ? "" : text;
        final String shareTitle = title == null ? "" : title;
        if (shareText.isEmpty()) return false;
        try {
            Intent send = new Intent(Intent.ACTION_SEND);
            send.setType("text/plain");
            if (!shareTitle.isEmpty()) send.putExtra(Intent.EXTRA_SUBJECT, shareTitle);
            send.putExtra(Intent.EXTRA_TEXT, shareText);
            final Intent chooser = Intent.createChooser(send, "Compartir video");
            chooser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            activity.runOnUiThread(() -> {
                try {
                    activity.startActivity(chooser);
                } catch (Exception ignored) {}
            });
            return true;
        } catch (Exception e) {
            return false;
        }
    }

    boolean openExternalUrl(String url) {
        if (url == null || url.trim().isEmpty()) return false;
        final String cleanUrl = url.trim();
        try {
            final Intent viewIntent = new Intent(Intent.ACTION_VIEW, Uri.parse(cleanUrl));
            viewIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            PackageManager pm = activity.getPackageManager();
            Intent launchIntent = null;
            List<ResolveInfo> handlers = pm.queryIntentActivities(viewIntent, 0);
            if (handlers != null) {
                for (ResolveInfo ri : handlers) {
                    if (ri.activityInfo == null) continue;
                    String pkg = ri.activityInfo.packageName == null ? "" : ri.activityInfo.packageName.toLowerCase();
                    String appName = "";
                    try {
                        CharSequence label = ri.activityInfo.applicationInfo != null
                            ? ri.activityInfo.applicationInfo.loadLabel(pm) : null;
                        appName = label == null ? "" : label.toString().toLowerCase();
                    } catch (Exception ignored) {}
                    if (pkg.contains("comet") || pkg.contains("perplexity") || appName.contains("comet") || appName.contains("perplexity")) {
                        launchIntent = new Intent(Intent.ACTION_VIEW, Uri.parse(cleanUrl));
                        launchIntent.setClassName(ri.activityInfo.packageName, ri.activityInfo.name);
                        launchIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                        break;
                    }
                }
            }
            if (launchIntent == null) launchIntent = viewIntent;
            final Intent finalIntent = launchIntent;
            activity.runOnUiThread(() -> {
                try {
                    activity.startActivity(finalIntent);
                } catch (Exception e) {
                    try {
                        Intent chooser = Intent.createChooser(viewIntent, "Abrir video");
                        chooser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                        activity.startActivity(chooser);
                    } catch (Exception ignored) {}
                }
            });
            return true;
        } catch (Exception e) {
            return false;
        }
    }
}
