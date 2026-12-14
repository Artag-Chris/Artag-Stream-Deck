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
                Intent launch = getPackageManager().getLaunchIntentForPackage(packageName);
                if (launch == null) return false;
                launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                startActivity(launch);
                return true;
            } catch (Exception e) {
                return false;
            }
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
