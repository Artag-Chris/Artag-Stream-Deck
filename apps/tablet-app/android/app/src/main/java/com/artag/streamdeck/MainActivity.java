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

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        WindowCompat.setDecorFitsSystemWindows(getWindow(), true);
        DeckAlertService.ensureChannels(this);

        if (getBridge() != null && getBridge().getWebView() != null) {
            getBridge().getWebView().addJavascriptInterface(new NativeBridge(), "ArtagNative");
        }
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
    }
}
