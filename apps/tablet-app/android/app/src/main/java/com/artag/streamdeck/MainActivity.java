package com.artag.streamdeck;

import android.Manifest;
import android.content.Intent;
import android.content.pm.ActivityInfo;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.os.Build;
import android.os.Bundle;
import android.webkit.JavascriptInterface;
import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;
import androidx.core.view.WindowCompat;
import com.getcapacitor.BridgeActivity;
import java.util.List;

public class MainActivity extends BridgeActivity {
    private static final int REQ_POST_NOTIF = 4201;

    private ShareBridge shareBridge;
    private BluetoothBridge bluetoothBridge;

    private ShareBridge getShareBridge() {
        if (shareBridge == null) {
            shareBridge = new ShareBridge(this);
        }
        return shareBridge;
    }

    private BluetoothBridge getBluetoothBridge() {
        if (bluetoothBridge == null) {
            bluetoothBridge = new BluetoothBridge(this);
        }
        return bluetoothBridge;
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        shareBridge = getShareBridge();
        bluetoothBridge = getBluetoothBridge();
        super.onCreate(savedInstanceState);
        WindowCompat.setDecorFitsSystemWindows(getWindow(), true);
        DeckAlertService.ensureChannels(this);
        getShareBridge().captureShareIntent(getIntent());

        if (getBridge() != null && getBridge().getWebView() != null) {
            getBridge().getWebView().addJavascriptInterface(new NativeBridge(), "ArtagNative");
        }
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        if (getShareBridge().captureShareIntent(intent) && getBridge() != null && getBridge().getWebView() != null) {
            getBridge().getWebView().post(() ->
                getBridge().getWebView().evaluateJavascript(
                    "window.dispatchEvent(new CustomEvent('artag-shared-intent'));", null
                )
            );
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
        public void requestBluetoothPermission() {
            bluetoothBridge.requestBluetoothPermission();
        }

        @JavascriptInterface
        public String openBluetoothSettings() {
            return bluetoothBridge.openBluetoothSettings();
        }

        @JavascriptInterface
        public String getShizukuStatus() {
            return bluetoothBridge.getShizukuStatus();
        }

        @JavascriptInterface
        public void requestShizukuPermission() {
            bluetoothBridge.requestShizukuPermission();
        }

        @JavascriptInterface
        public String disconnectBluetoothDevice(String rawAddress) {
            return bluetoothBridge.disconnectBluetoothDevice(rawAddress);
        }

        @JavascriptInterface
        public String connectBluetoothDevice(String rawAddress) {
            return bluetoothBridge.connectBluetoothDevice(rawAddress);
        }

        @JavascriptInterface
        public String getLocalDevicesReport() {
            return bluetoothBridge.getLocalDevicesReport();
        }

        @JavascriptInterface
        public String consumeSharedIntent() {
            return shareBridge.consumeSharedIntent();
        }

        @JavascriptInterface
        public String getPendingSharedFile() {
            return shareBridge.getPendingSharedFile();
        }

        @JavascriptInterface
        public String readPendingSharedFileChunk(int offset, int length) {
            return shareBridge.readPendingSharedFileChunk(offset, length);
        }

        @JavascriptInterface
        public void clearPendingSharedFile() {
            shareBridge.clearPendingSharedFile();
        }

        @JavascriptInterface
        public boolean shareText(String title, String text) {
            return shareBridge.shareText(title, text);
        }

        @JavascriptInterface
        public boolean openExternalUrl(String url) {
            return shareBridge.openExternalUrl(url);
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
                    List<ResolveInfo> acts = pm.queryIntentActivities(query, 0);
                    if (acts != null && !acts.isEmpty()) {
                        ActivityInfo ai = acts.get(0).activityInfo;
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
            return WolHelper.sendLocalWol(mac);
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
            } catch (Exception ignored) {}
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
            } catch (Exception ignored) {}
        }
    }
}
