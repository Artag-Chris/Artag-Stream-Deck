package com.artag.streamdeck;

import android.Manifest;
import android.content.Intent;
import android.content.pm.ActivityInfo;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.os.Build;
import android.os.Bundle;
import android.graphics.Color;
import android.speech.RecognizerIntent;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import com.getcapacitor.BridgeActivity;
import java.util.ArrayList;
import java.util.List;
import org.json.JSONObject;

public class MainActivity extends BridgeActivity {
    private static final int REQ_POST_NOTIF = 4201;
    private static final int REQ_VOICE_INPUT = 4202;
    private static final int REQ_CAMERA = 4203;

    private ShareBridge shareBridge;
    private BluetoothBridge bluetoothBridge;
    private NativeObsCamBridge nativeObsCamBridge;

    private NativeObsCamBridge getNativeObsCamBridge() {
        if (nativeObsCamBridge == null) {
            nativeObsCamBridge = new NativeObsCamBridge(this);
        }
        return nativeObsCamBridge;
    }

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

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode == REQ_VOICE_INPUT && getBridge() != null && getBridge().getWebView() != null) {
            String spoken = "";
            String err = "";
            if (resultCode == RESULT_OK && data != null) {
                ArrayList<String> results = data.getStringArrayListExtra(RecognizerIntent.EXTRA_RESULTS);
                if (results != null && !results.isEmpty() && results.get(0) != null) {
                    spoken = results.get(0).trim();
                }
            } else if (resultCode != RESULT_CANCELED) {
                err = "No se pudo reconocer voz";
            }
            try {
                JSONObject payload = new JSONObject();
                payload.put("text", spoken);
                payload.put("error", err);
                final String js = "window.dispatchEvent(new CustomEvent('artag-voice-result',{detail:" + payload.toString() + "}));";
                getBridge().getWebView().post(() -> getBridge().getWebView().evaluateJavascript(js, null));
            } catch (Exception ignored) {
                // ignore json serialization error
            }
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
        public void setKeepScreenOn(boolean keepOn) {
            runOnUiThread(() -> {
                WindowInsetsControllerCompat insetsController =
                    WindowCompat.getInsetsController(getWindow(), getWindow().getDecorView());
                if (keepOn) {
                    getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                    WindowCompat.setDecorFitsSystemWindows(getWindow(), false);
                    getWindow().setStatusBarColor(Color.BLACK);
                    getWindow().setNavigationBarColor(Color.BLACK);
                    getWindow().getDecorView().setBackgroundColor(Color.BLACK);
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                        WindowManager.LayoutParams lp = getWindow().getAttributes();
                        lp.layoutInDisplayCutoutMode =
                            WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
                        getWindow().setAttributes(lp);
                    }
                    if (insetsController != null) {
                        insetsController.setSystemBarsBehavior(
                            WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
                        );
                        insetsController.hide(WindowInsetsCompat.Type.systemBars());
                    }
                } else {
                    getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                    WindowCompat.setDecorFitsSystemWindows(getWindow(), true);
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                        WindowManager.LayoutParams lp = getWindow().getAttributes();
                        lp.layoutInDisplayCutoutMode =
                            WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_DEFAULT;
                        getWindow().setAttributes(lp);
                    }
                    if (insetsController != null) {
                        insetsController.show(WindowInsetsCompat.Type.systemBars());
                    }
                }
            });
        }

        @JavascriptInterface
        public void requestCameraPermission() {
            if (ContextCompat.checkSelfPermission(MainActivity.this, Manifest.permission.CAMERA)
                != PackageManager.PERMISSION_GRANTED) {
                runOnUiThread(() -> ActivityCompat.requestPermissions(
                    MainActivity.this,
                    new String[]{Manifest.permission.CAMERA},
                    REQ_CAMERA
                ));
            }
        }

        @JavascriptInterface
        public String getNativeCameraCapabilities() {
            return getNativeObsCamBridge().getCapabilitiesJson();
        }

        @JavascriptInterface
        public String startNativeH264Stream(String pushUrl, String facing, int width, int height, int fps, int bitrateBps) {
            return getNativeObsCamBridge().startH264Stream(pushUrl, facing, width, height, fps, bitrateBps);
        }

        @JavascriptInterface
        public void stopNativeH264Stream() {
            getNativeObsCamBridge().stopH264Stream();
        }

        @JavascriptInterface
        public String getNativeH264Status() {
            return getNativeObsCamBridge().getH264StatusJson();
        }

        @JavascriptInterface
        public void setNativeCameraTorch(boolean enabled) {
            getNativeObsCamBridge().setTorch(enabled);
        }

        @JavascriptInterface
        public boolean startVoiceRecognition() {
            try {
                Intent intent = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH);
                intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM);
                intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE, "es-CO");
                intent.putExtra(RecognizerIntent.EXTRA_PROMPT, "Habla tu prompt para el agente...");
                runOnUiThread(() -> startActivityForResult(intent, REQ_VOICE_INPUT));
                return true;
            } catch (Exception e) {
                return false;
            }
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
