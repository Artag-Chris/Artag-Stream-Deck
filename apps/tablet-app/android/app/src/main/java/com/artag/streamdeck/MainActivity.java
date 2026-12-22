package com.artag.streamdeck;

import android.Manifest;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.os.Build;
import android.os.Bundle;
import android.webkit.JavascriptInterface;
import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;
import androidx.core.view.WindowCompat;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    private static final int REQ_POST_NOTIF = 4201;
    private String pendingSharedText = null;
    private String pendingSharedTitle = null;
    private java.io.File pendingSharedFile = null;
    private String pendingSharedFileName = null;
    private String pendingSharedFileMime = null;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        WindowCompat.setDecorFitsSystemWindows(getWindow(), true);
        DeckAlertService.ensureChannels(this);
        captureShareIntent(getIntent());

        if (getBridge() != null && getBridge().getWebView() != null) {
            getBridge().getWebView().addJavascriptInterface(new NativeBridge(), "ArtagNative");
        }
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        if (captureShareIntent(intent) && getBridge() != null && getBridge().getWebView() != null) {
            getBridge().getWebView().post(() ->
                getBridge().getWebView().evaluateJavascript(
                    "window.dispatchEvent(new CustomEvent('artag-shared-intent'));", null
                )
            );
        }
    }

    private boolean captureShareIntent(Intent intent) {
        if (intent == null) return false;
        String action = intent.getAction();
        String type = intent.getType();
        if (!Intent.ACTION_SEND.equals(action)) return false;

        // 1. File / Image stream (Gallery, WhatsApp, Files)
        android.net.Uri streamUri = Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
            ? intent.getParcelableExtra(Intent.EXTRA_STREAM, android.net.Uri.class)
            : intent.getParcelableExtra(Intent.EXTRA_STREAM);
        if (streamUri != null) {
            try {
                String mime = type != null ? type : getContentResolver().getType(streamUri);
                if (mime == null || mime.trim().isEmpty()) mime = "application/octet-stream";
                String name = resolveDisplayName(streamUri);
                if (name == null || name.trim().isEmpty()) {
                    String ext = android.webkit.MimeTypeMap.getSingleton().getExtensionFromMimeType(mime);
                    name = "shared_" + System.currentTimeMillis() + (ext != null ? "." + ext : ".bin");
                }
                name = name.replaceAll("[\\\\/:*?\"<>|\\p{Cntrl}]+", "_").trim();
                java.io.File outDir = new java.io.File(getCacheDir(), "shared_inbox");
                if (!outDir.exists()) outDir.mkdirs();
                java.io.File outFile = new java.io.File(outDir, name);
                try (java.io.InputStream in = getContentResolver().openInputStream(streamUri);
                     java.io.FileOutputStream out = new java.io.FileOutputStream(outFile)) {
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

        // 2. Plain text / URL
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

    private String resolveDisplayName(android.net.Uri uri) {
        try (android.database.Cursor cursor = getContentResolver().query(
            uri, new String[]{android.provider.OpenableColumns.DISPLAY_NAME}, null, null, null
        )) {
            if (cursor != null && cursor.moveToFirst()) {
                int idx = cursor.getColumnIndex(android.provider.OpenableColumns.DISPLAY_NAME);
                if (idx >= 0) return cursor.getString(idx);
            }
        } catch (Exception ignored) {}
        return uri.getLastPathSegment();
    }

    private class NativeBridge {
        @JavascriptInterface
        public void requestNotificationPermission() {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                if (ContextCompat.checkSelfPermission(MainActivity.this, Manifest.permission.POST_NOTIFICATIONS)
                    != PackageManager.PERMISSION_GRANTED) {
                    runOnUiThread(() -> ActivityCompat.requestPermissions(
                        MainActivity.this,
                        new String[]{Manifest.permission.POST_NOTIFICATIONS},
                        REQ_POST_NOTIF
                    ));
                }
            }
        }

        @JavascriptInterface
        public void notifyTaskDone(String title, String body) {
            DeckAlertService.showTaskNotification(MainActivity.this, title, body);
        }

        @JavascriptInterface
        public String consumeSharedIntent() {
            if (pendingSharedText == null || pendingSharedText.isEmpty()) return "";
            String text = pendingSharedText;
            String title = pendingSharedTitle == null ? "" : pendingSharedTitle;
            pendingSharedText = null;
            pendingSharedTitle = null;
            try {
                org.json.JSONObject obj = new org.json.JSONObject();
                obj.put("title", title);
                obj.put("text", text);
                return obj.toString();
            } catch (Exception e) {
                return "";
            }
        }

        @JavascriptInterface
        public String getPendingSharedFile() {
            if (pendingSharedFile == null || !pendingSharedFile.exists()) return "";
            try {
                org.json.JSONObject obj = new org.json.JSONObject();
                obj.put("name", pendingSharedFileName == null ? pendingSharedFile.getName() : pendingSharedFileName);
                obj.put("mime", pendingSharedFileMime == null ? "application/octet-stream" : pendingSharedFileMime);
                obj.put("size", pendingSharedFile.length());
                return obj.toString();
            } catch (Exception e) {
                return "";
            }
        }

        @JavascriptInterface
        public String readPendingSharedFileChunk(int offset, int length) {
            if (pendingSharedFile == null || !pendingSharedFile.exists()) return "";
            try (java.io.RandomAccessFile raf = new java.io.RandomAccessFile(pendingSharedFile, "r")) {
                if (offset < 0 || offset >= raf.length()) return "";
                int toRead = (int) Math.min(length, raf.length() - offset);
                byte[] buf = new byte[toRead];
                raf.seek(offset);
                raf.readFully(buf);
                return android.util.Base64.encodeToString(buf, android.util.Base64.NO_WRAP);
            } catch (Exception e) {
                return "";
            }
        }

        @JavascriptInterface
        public void clearPendingSharedFile() {
            try {
                if (pendingSharedFile != null && pendingSharedFile.exists()) {
                    pendingSharedFile.delete();
                }
            } catch (Exception ignored) {}
            pendingSharedFile = null;
            pendingSharedFileName = null;
            pendingSharedFileMime = null;
        }

        @JavascriptInterface
        public boolean shareText(String title, String text) {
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
                runOnUiThread(() -> {
                    try {
                        startActivity(chooser);
                    } catch (Exception ignored) {}
                });
                return true;
            } catch (Exception e) {
                return false;
            }
        }

        @JavascriptInterface
        public boolean openExternalUrl(String url) {
            if (url == null || url.trim().isEmpty()) return false;
            final String cleanUrl = url.trim();
            try {
                final Intent viewIntent = new Intent(Intent.ACTION_VIEW, android.net.Uri.parse(cleanUrl));
                viewIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                PackageManager pm = getPackageManager();
                Intent launchIntent = null;
                java.util.List<android.content.pm.ResolveInfo> handlers = pm.queryIntentActivities(viewIntent, 0);
                if (handlers != null) {
                    for (android.content.pm.ResolveInfo ri : handlers) {
                        if (ri.activityInfo == null) continue;
                        String pkg = ri.activityInfo.packageName == null ? "" : ri.activityInfo.packageName.toLowerCase();
                        String appName = "";
                        try {
                            CharSequence label = ri.activityInfo.applicationInfo != null
                                ? ri.activityInfo.applicationInfo.loadLabel(pm) : null;
                            appName = label == null ? "" : label.toString().toLowerCase();
                        } catch (Exception ignored) {}
                        if (pkg.contains("comet") || pkg.contains("perplexity") || appName.contains("comet") || appName.contains("perplexity")) {
                            launchIntent = new Intent(Intent.ACTION_VIEW, android.net.Uri.parse(cleanUrl));
                            launchIntent.setClassName(ri.activityInfo.packageName, ri.activityInfo.name);
                            launchIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                            break;
                        }
                    }
                }
                if (launchIntent == null) launchIntent = viewIntent;
                final Intent finalIntent = launchIntent;
                runOnUiThread(() -> {
                    try {
                        startActivity(finalIntent);
                    } catch (Exception e) {
                        try {
                            Intent chooser = Intent.createChooser(viewIntent, "Abrir video");
                            chooser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                            startActivity(chooser);
                        } catch (Exception ignored) {}
                    }
                });
                return true;
            } catch (Exception e) {
                return false;
            }
        }

        @JavascriptInterface
        public boolean openAndroidApp(String packageName) {
            if (packageName == null || packageName.isEmpty()) return false;
            try {
                PackageManager pm = getPackageManager();
                Intent launch = pm.getLaunchIntentForPackage(packageName);

                if (launch == null) {
                    Intent query = new Intent(Intent.ACTION_MAIN);
                    query.addCategory(Intent.CATEGORY_LAUNCHER);
                    query.setPackage(packageName);
                    java.util.List<android.content.pm.ResolveInfo> acts = pm.queryIntentActivities(query, 0);
                    if (acts != null && !acts.isEmpty()) {
                        android.content.pm.ActivityInfo ai = acts.get(0).activityInfo;
                        launch = new Intent(Intent.ACTION_MAIN);
                        launch.addCategory(Intent.CATEGORY_LAUNCHER);
                        launch.setClassName(ai.packageName, ai.name);
                    }
                }

                if (launch == null && "com.limelight".equals(packageName)) {
                    launch = new Intent(Intent.ACTION_MAIN);
                    launch.addCategory(Intent.CATEGORY_LAUNCHER);
                    launch.setClassName("com.limelight", "com.limelight.PcView");
                }

                if (launch == null) return false;
                final Intent finalIntent = launch;
                finalIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                runOnUiThread(() -> {
                    try {
                        startActivity(finalIntent);
                    } catch (Exception ignored) {}
                });
                return true;
            } catch (Exception e) {
                return false;
            }
        }

        @JavascriptInterface
        public boolean sendLocalWol(String mac) {
            if (mac == null) return false;
            String clean = mac.trim().replace(":", "").replace("-", "");
            if (!clean.matches("^[0-9a-fA-F]{12}$")) return false;
            byte[] macBytes = new byte[6];
            for (int i = 0; i < 6; i++) {
                macBytes[i] = (byte) Integer.parseInt(clean.substring(i * 2, i * 2 + 2), 16);
            }
            byte[] packet = new byte[102];
            for (int i = 0; i < 6; i++) packet[i] = (byte) 0xFF;
            for (int i = 6; i < packet.length; i += 6) {
                System.arraycopy(macBytes, 0, packet, i, 6);
            }
            new Thread(() -> {
                try (java.net.DatagramSocket socket = new java.net.DatagramSocket()) {
                    socket.setBroadcast(true);
                    String[] bcasts = new String[]{"255.255.255.255", "192.168.80.255"};
                    for (int attempt = 0; attempt < 3; attempt++) {
                        for (String ip : bcasts) {
                            java.net.InetAddress addr = java.net.InetAddress.getByName(ip);
                            socket.send(new java.net.DatagramPacket(packet, packet.length, addr, 9));
                        }
                        Thread.sleep(120);
                    }
                } catch (Exception ignored) {}
            }).start();
            return true;
        }

        @JavascriptInterface
        public void syncBackgroundService(String wsUrl, String token, boolean enabled) {
            if (!enabled || wsUrl == null || wsUrl.isEmpty() || token == null || token.isEmpty()) {
                return;
            }
            String httpBase = wsUrl
                .replaceFirst("^wss://", "https://")
                .replaceFirst("^ws://", "http://")
                .replaceFirst("/ws/client.*$", "");

            Intent serviceIntent = new Intent(MainActivity.this, DeckAlertService.class);
            serviceIntent.putExtra(DeckAlertService.EXTRA_HTTP_BASE, httpBase);
            serviceIntent.putExtra(DeckAlertService.EXTRA_TOKEN, token);

            try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    startForegroundService(serviceIntent);
                } else {
                    startService(serviceIntent);
                }
            } catch (Exception ignored) {
                // Background start restriction on some OEMs
            }
        }

        @JavascriptInterface
        public void syncRelayBackgroundService(String relayUrl, String relayToken, boolean enabled) {
            Intent serviceIntent = new Intent(MainActivity.this, DeckAlertService.class);
            serviceIntent.putExtra(DeckAlertService.EXTRA_RELAY_BASE, enabled && relayUrl != null ? relayUrl : "");
            serviceIntent.putExtra(DeckAlertService.EXTRA_RELAY_TOKEN, enabled && relayToken != null ? relayToken : "");

            if (!enabled && (relayUrl == null || relayUrl.isEmpty())) {
                try {
                    startService(serviceIntent);
                } catch (Exception ignored) {}
                return;
            }

            try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    startForegroundService(serviceIntent);
                } else {
                    startService(serviceIntent);
                }
            } catch (Exception ignored) {
                // Background start restriction on some OEMs
            }
        }
    }
}
