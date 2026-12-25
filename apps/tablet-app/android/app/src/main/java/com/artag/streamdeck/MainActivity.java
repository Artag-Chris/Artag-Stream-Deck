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
    private static final int REQ_BT_CONNECT = 4202;
    private static final int REQ_SHIZUKU = 4203;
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

    private static String safeSlug(String input) {
        if (input == null) return "dev";
        String s = input.toLowerCase().replaceAll("[^a-z0-9]+", "_").replaceAll("^_+|_+$", "");
        return s.length() > 48 ? s.substring(0, 48) : (s.isEmpty() ? "dev" : s);
    }

    private static String inferBtCategory(String name, android.bluetooth.BluetoothClass btClass) {
        String n = name == null ? "" : name.toLowerCase();
        if (n.contains("xbox") || n.contains("controller") || n.contains("gamepad")
            || n.contains("dualsense") || n.contains("dualshock") || n.contains("mando") || n.contains("8bitdo")) {
            return "gamepad";
        }
        if (n.contains("watch") || n.contains("reloj") || n.contains("smartwatch") || n.contains("band")
            || n.contains("amazfit") || n.contains("garmin") || n.contains("hf-8252") || n.contains("wear")) {
            return "watch";
        }
        if (n.contains("mouse") || n.contains("raton") || n.contains("ratón")) return "mouse";
        if (n.contains("keyboard") || n.contains("teclado")) return "keyboard";
        if (btClass != null) {
            int major = btClass.getMajorDeviceClass();
            if (major == android.bluetooth.BluetoothClass.Device.Major.WEARABLE) return "watch";
            if (major == android.bluetooth.BluetoothClass.Device.Major.AUDIO_VIDEO) return "audio";
            if (major == android.bluetooth.BluetoothClass.Device.Major.PHONE) return "phone";
            if (major == android.bluetooth.BluetoothClass.Device.Major.PERIPHERAL) {
                int dev = btClass.getDeviceClass();
                if ((dev & 0x0500) == 0x0500) return "other";
            }
        }
        if (n.contains("head") || n.contains("buds") || n.contains("airpod") || n.contains("audifono")
            || n.contains("speaker") || n.contains("bafle") || n.contains("jbl") || n.contains("sony")) {
            return "audio";
        }
        return "other";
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
        public String openBluetoothSettings() {
            try {
                Intent intent = new Intent(android.provider.Settings.ACTION_BLUETOOTH_SETTINGS);
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                runOnUiThread(() -> {
                    try {
                        startActivity(intent);
                    } catch (Exception ignored) {}
                });
                return "{\"ok\":true,\"message\":\"Ajustes de Bluetooth abiertos en la tablet\"}";
            } catch (Exception e) {
                return "{\"ok\":false,\"message\":\"No se pudieron abrir los Ajustes de Bluetooth\"}";
            }
        }

        @JavascriptInterface
        public String disconnectBluetoothDevice(String rawAddress) {
            return toggleBluetoothProfile(rawAddress, false);
        }

        @JavascriptInterface
        public String connectBluetoothDevice(String rawAddress) {
            return toggleBluetoothProfile(rawAddress, true);
        }

        @JavascriptInterface
        public String getShizukuStatus() {
            org.json.JSONObject obj = new org.json.JSONObject();
            try {
                boolean installed = false;
                try {
                    getPackageManager().getPackageInfo("moe.shizuku.privileged.api", 0);
                    installed = true;
                } catch (Exception ignored) {}
                boolean running = false;
                boolean authorized = false;
                try {
                    running = rikka.shizuku.Shizuku.pingBinder();
                    if (running) {
                        authorized = rikka.shizuku.Shizuku.checkSelfPermission() == PackageManager.PERMISSION_GRANTED;
                    }
                } catch (Exception ignored) {}
                obj.put("installed", installed);
                obj.put("running", running);
                obj.put("authorized", authorized);
            } catch (Exception ignored) {}
            return obj.toString();
        }

        @JavascriptInterface
        public void requestShizukuPermission() {
            try {
                if (rikka.shizuku.Shizuku.pingBinder()
                    && rikka.shizuku.Shizuku.checkSelfPermission() != PackageManager.PERMISSION_GRANTED) {
                    rikka.shizuku.Shizuku.requestPermission(REQ_SHIZUKU);
                }
            } catch (Exception ignored) {}
        }

        private boolean invokeViaShizuku(android.bluetooth.BluetoothProfile proxy, android.bluetooth.BluetoothDevice target, String methodName) {
            try {
                if (!rikka.shizuku.Shizuku.pingBinder()) return false;
                if (rikka.shizuku.Shizuku.checkSelfPermission() != PackageManager.PERMISSION_GRANTED) return false;

                // Unwrap the internal AIDL service binder inside BluetoothA2dp / BluetoothHeadset / BluetoothHidHost
                java.lang.reflect.Field fService = null;
                Class<?> c = proxy.getClass();
                while (c != null && fService == null) {
                    try {
                        fService = c.getDeclaredField("mService");
                    } catch (NoSuchFieldException ignored) {
                        c = c.getSuperclass();
                    }
                }
                if (fService == null) return false;
                fService.setAccessible(true);
                Object serviceObj = fService.get(proxy);
                if (serviceObj == null) return false;

                java.lang.reflect.Method asBinder = serviceObj.getClass().getMethod("asBinder");
                android.os.IBinder rawBinder = (android.os.IBinder) asBinder.invoke(serviceObj);
                if (rawBinder == null) return false;

                android.os.IBinder wrapped = new rikka.shizuku.ShizukuBinderWrapper(rawBinder);
                Class<?> stubClass = serviceObj.getClass().getDeclaringClass();
                if (stubClass == null) {
                    String name = serviceObj.getClass().getName();
                    int idx = name.indexOf("$Stub");
                    if (idx > 0) stubClass = Class.forName(name.substring(0, idx) + "$Stub");
                }
                if (stubClass == null) return false;
                java.lang.reflect.Method asInterface = stubClass.getMethod("asInterface", android.os.IBinder.class);
                Object privService = asInterface.invoke(null, wrapped);
                if (privService == null) return false;

                for (java.lang.reflect.Method m : privService.getClass().getMethods()) {
                    if (!m.getName().equals(methodName)) continue;
                    Class<?>[] params = m.getParameterTypes();
                    if (params.length == 1 && params[0] == android.bluetooth.BluetoothDevice.class) {
                        Object res = m.invoke(privService, target);
                        return res instanceof Boolean && (Boolean) res;
                    }
                    if (params.length == 2
                        && params[0] == android.bluetooth.BluetoothDevice.class
                        && Build.VERSION.SDK_INT >= Build.VERSION_CODES.S
                        && params[1].getName().equals("android.content.AttributionSource")) {
                        Object attr = getAttributionSource();
                        Object res = m.invoke(privService, target, attr);
                        return res instanceof Boolean && (Boolean) res;
                    }
                }
            } catch (Exception ignored) {}
            return false;
        }

        private String toggleBluetoothProfile(String rawAddress, boolean connect) {
            org.json.JSONObject out = new org.json.JSONObject();
            try {
                boolean hasBtPerm = Build.VERSION.SDK_INT < Build.VERSION_CODES.S
                    || ContextCompat.checkSelfPermission(MainActivity.this, Manifest.permission.BLUETOOTH_CONNECT)
                        == PackageManager.PERMISSION_GRANTED;
                if (!hasBtPerm) {
                    out.put("ok", false);
                    out.put("message", "Falta permiso Bluetooth en la tablet.");
                    return out.toString();
                }

                String clean = rawAddress == null ? "" : rawAddress.replaceAll("[^0-9a-fA-F]", "").toUpperCase();
                if (clean.length() != 12) {
                    out.put("ok", false);
                    out.put("message", "Falta dirección MAC Bluetooth válida.");
                    return out.toString();
                }
                StringBuilder macBuilder = new StringBuilder();
                for (int i = 0; i < 12; i += 2) {
                    if (i > 0) macBuilder.append(':');
                    macBuilder.append(clean.substring(i, i + 2));
                }
                String mac = macBuilder.toString();

                android.bluetooth.BluetoothManager bm =
                    (android.bluetooth.BluetoothManager) getSystemService(BLUETOOTH_SERVICE);
                android.bluetooth.BluetoothAdapter adapter = bm != null ? bm.getAdapter() : null;
                if (adapter == null || !adapter.isEnabled()) {
                    out.put("ok", false);
                    out.put("message", "Bluetooth está desactivado en la tablet.");
                    return out.toString();
                }

                final android.bluetooth.BluetoothDevice target = adapter.getRemoteDevice(mac);
                // Profiles: A2DP (2), HEADSET (1), HID_HOST (4)
                final int[] profiles = new int[]{
                    android.bluetooth.BluetoothProfile.A2DP,
                    android.bluetooth.BluetoothProfile.HEADSET,
                    4
                };
                final java.util.concurrent.atomic.AtomicInteger attempted = new java.util.concurrent.atomic.AtomicInteger(0);
                final java.util.concurrent.atomic.AtomicInteger succeeded = new java.util.concurrent.atomic.AtomicInteger(0);
                final java.util.concurrent.CountDownLatch latch = new java.util.concurrent.CountDownLatch(profiles.length);
                final String methodName = connect ? "connect" : "disconnect";

                for (final int profileId : profiles) {
                    boolean requested = false;
                    try {
                        requested = adapter.getProfileProxy(MainActivity.this, new android.bluetooth.BluetoothProfile.ServiceListener() {
                            @Override
                            public void onServiceConnected(int profile, android.bluetooth.BluetoothProfile proxy) {
                                try {
                                    attempted.incrementAndGet();
                                    boolean done = false;
                                    // Strategy 1: Shizuku privileged binder (works on Android 14/15 with BLUETOOTH_PRIVILEGED)
                                    if (invokeViaShizuku(proxy, target, methodName)) {
                                        done = true;
                                    }
                                    // Strategy 2: Direct hidden profile proxy (Android <= 13 / OEMs allowing it)
                                    if (!done) {
                                        java.lang.reflect.Method m = proxy.getClass().getMethod(methodName, android.bluetooth.BluetoothDevice.class);
                                        Object res = m.invoke(proxy, target);
                                        done = res instanceof Boolean && (Boolean) res;
                                    }
                                    if (done) {
                                        succeeded.incrementAndGet();
                                    }
                                } catch (Exception ignored) {
                                } finally {
                                    try {
                                        adapter.closeProfileProxy(profile, proxy);
                                    } catch (Exception ignored) {}
                                    latch.countDown();
                                }
                            }

                            @Override
                            public void onServiceDisconnected(int profile) {
                                latch.countDown();
                            }
                        }, profileId);
                    } catch (Exception ignored) {}
                    if (!requested) latch.countDown();
                }

                latch.await(2800, java.util.concurrent.TimeUnit.MILLISECONDS);
                boolean ok = succeeded.get() > 0;
                String strategy = ok ? "profile_proxy" : "";

                // Strategy 2 (Android 14/15 compatible, public API): RFCOMM/SPP wake-up for Classic BT audio
                if (!ok && connect) {
                    try {
                        java.util.UUID sppUuid = java.util.UUID.fromString("00001101-0000-1000-8000-00805F9B34FB");
                        android.bluetooth.BluetoothSocket sock = target.createRfcommSocketToServiceRecord(sppUuid);
                        try {
                            adapter.cancelDiscovery();
                        } catch (Exception ignored) {}
                        try {
                            sock.connect();
                            Thread.sleep(600);
                        } catch (Exception ignored) {
                        } finally {
                            try {
                                sock.close();
                            } catch (Exception ignored) {}
                        }
                        try {
                            java.lang.reflect.Method mConn = target.getClass().getMethod("isConnected");
                            Object res = mConn.invoke(target);
                            if (res instanceof Boolean && (Boolean) res) {
                                ok = true;
                                strategy = "rfcomm_spp";
                            }
                        } catch (Exception ignored) {}
                    } catch (Exception ignored) {}
                }

                out.put("ok", ok);
                out.put("strategy", strategy);
                out.put("attempted", attempted.get());
                out.put("succeeded", succeeded.get());
                if (ok) {
                    out.put("message", connect
                        ? ("rfcomm_spp".equals(strategy)
                            ? "Dispositivo conectado vía RFCOMM/SPP en la tablet."
                            : "Conexión iniciada en la tablet.")
                        : "Dispositivo desconectado de la tablet.");
                } else {
                    boolean shizukuRunning = false;
                    boolean shizukuAuth = false;
                    try {
                        shizukuRunning = rikka.shizuku.Shizuku.pingBinder();
                        if (shizukuRunning) {
                            shizukuAuth = rikka.shizuku.Shizuku.checkSelfPermission() == PackageManager.PERMISSION_GRANTED;
                            if (!shizukuAuth) {
                                rikka.shizuku.Shizuku.requestPermission(REQ_SHIZUKU);
                            }
                        }
                    } catch (Exception ignored) {}
                    if (!shizukuRunning) {
                        out.put("message", "Para conectar/desconectar en silencio en Android 15, instala y activa Shizuku en la tablet.");
                    } else if (!shizukuAuth) {
                        out.put("message", "Autoriza el permiso de Shizuku que acaba de aparecer en la tablet y reintenta.");
                    } else {
                        out.put("message", connect
                            ? "Android 15 restringió la reconexión silenciosa. Se abrirán los Ajustes Bluetooth."
                            : "Android 15 restringió la desconexión silenciosa. Se abrirán los Ajustes Bluetooth.");
                    }
                }
                return out.toString();
            } catch (Exception e) {
                try {
                    out.put("ok", false);
                    out.put("message", "Error Bluetooth: " + e.getMessage());
                } catch (Exception ignored) {}
                return out.toString();
            }
        }

        @JavascriptInterface
        public void requestBluetoothPermission() {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                if (ContextCompat.checkSelfPermission(MainActivity.this, Manifest.permission.BLUETOOTH_CONNECT)
                    != PackageManager.PERMISSION_GRANTED) {
                    runOnUiThread(() -> ActivityCompat.requestPermissions(
                        MainActivity.this,
                        new String[]{Manifest.permission.BLUETOOTH_CONNECT},
                        REQ_BT_CONNECT
                    ));
                }
            }
        }

        @JavascriptInterface
        public String getLocalDevicesReport() {
            try {
                org.json.JSONObject host = new org.json.JSONObject();
                String androidId = android.provider.Settings.Secure.getString(
                    getContentResolver(),
                    android.provider.Settings.Secure.ANDROID_ID
                );
                String safeId = (androidId != null && !androidId.trim().isEmpty())
                    ? androidId.trim().replaceAll("[^a-zA-Z0-9]", "").toLowerCase()
                    : "default";
                String hostId = "android_" + safeId;
                String model = Build.MODEL != null ? Build.MODEL.trim() : "Android";
                String manu = Build.MANUFACTURER != null ? Build.MANUFACTURER.trim() : "";
                String hostName = (!manu.isEmpty() && !model.toLowerCase().startsWith(manu.toLowerCase()))
                    ? (manu + " " + model)
                    : model;

                host.put("id", hostId);
                host.put("name", hostName);
                int screenLayout = getResources().getConfiguration().screenLayout
                    & android.content.res.Configuration.SCREENLAYOUT_SIZE_MASK;
                boolean isTablet = screenLayout >= android.content.res.Configuration.SCREENLAYOUT_SIZE_LARGE;
                host.put("kind", isTablet ? "tablet" : "phone");

                // Host battery
                Intent battIntent = registerReceiver(null, new android.content.IntentFilter(Intent.ACTION_BATTERY_CHANGED));
                if (battIntent != null) {
                    int level = battIntent.getIntExtra(android.os.BatteryManager.EXTRA_LEVEL, -1);
                    int scale = battIntent.getIntExtra(android.os.BatteryManager.EXTRA_SCALE, 100);
                    int status = battIntent.getIntExtra(android.os.BatteryManager.EXTRA_STATUS, -1);
                    if (level >= 0 && scale > 0) {
                        host.put("batteryPercent", Math.round((level * 100f) / scale));
                    }
                    boolean charging = status == android.os.BatteryManager.BATTERY_STATUS_CHARGING
                        || status == android.os.BatteryManager.BATTERY_STATUS_FULL;
                    host.put("charging", charging);
                }

                java.util.LinkedHashMap<String, org.json.JSONObject> merged = new java.util.LinkedHashMap<>();

                // 1. External Input Devices (Xbox controller, gamepads, keyboards, mice)
                android.hardware.input.InputManager im =
                    (android.hardware.input.InputManager) getSystemService(INPUT_SERVICE);
                if (im != null) {
                    for (int devId : im.getInputDeviceIds()) {
                        android.view.InputDevice dev = im.getInputDevice(devId);
                        if (dev == null || dev.isVirtual()) continue;
                        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q && !dev.isExternal()) continue;

                        int sources = dev.getSources();
                        String category = null;
                        if ((sources & android.view.InputDevice.SOURCE_GAMEPAD) == android.view.InputDevice.SOURCE_GAMEPAD
                            || (sources & android.view.InputDevice.SOURCE_JOYSTICK) == android.view.InputDevice.SOURCE_JOYSTICK) {
                            category = "gamepad";
                        } else if ((sources & android.view.InputDevice.SOURCE_MOUSE) == android.view.InputDevice.SOURCE_MOUSE) {
                            category = "mouse";
                        } else if ((sources & android.view.InputDevice.SOURCE_KEYBOARD) == android.view.InputDevice.SOURCE_KEYBOARD) {
                            category = "keyboard";
                        }
                        if (category == null) continue;

                        String name = dev.getName() != null ? dev.getName().trim() : "";
                        if (name.isEmpty()) continue;

                        Integer battPct = null;
                        String battStatus = null;
                        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                            try {
                                android.hardware.BatteryState bs = dev.getBatteryState();
                                if (bs != null && bs.isPresent()) {
                                    float cap = bs.getCapacity();
                                    if (!Float.isNaN(cap) && cap >= 0f && cap <= 1f) {
                                        battPct = Math.round(cap * 100f);
                                    }
                                    if (bs.getStatus() == android.hardware.BatteryState.STATUS_CHARGING) {
                                        battStatus = "charging";
                                    }
                                }
                            } catch (Exception ignored) {}
                        }

                        String key = name.toLowerCase();
                        org.json.JSONObject item = new org.json.JSONObject();
                        item.put("id", hostId + "_in_" + safeSlug(name));
                        item.put("name", name);
                        item.put("category", category);
                        item.put("transport", "bluetooth");
                        item.put("connected", true);
                        item.put("source", "android_input");
                        if (dev.getVendorId() > 0) item.put("vid", String.format("%04X", dev.getVendorId()));
                        if (dev.getProductId() > 0) item.put("pid", String.format("%04X", dev.getProductId()));
                        if (battPct != null) item.put("batteryPercent", battPct);
                        if (battStatus != null) item.put("batteryStatus", battStatus);
                        merged.put(key, item);
                    }
                }

                // 2. Paired & connected Bluetooth devices
                boolean hasBtPerm = Build.VERSION.SDK_INT < Build.VERSION_CODES.S
                    || ContextCompat.checkSelfPermission(MainActivity.this, Manifest.permission.BLUETOOTH_CONNECT)
                        == PackageManager.PERMISSION_GRANTED;
                if (hasBtPerm) {
                    android.bluetooth.BluetoothManager bm =
                        (android.bluetooth.BluetoothManager) getSystemService(BLUETOOTH_SERVICE);
                    android.bluetooth.BluetoothAdapter adapter = bm != null ? bm.getAdapter() : null;
                    if (adapter != null && adapter.isEnabled()) {
                        // Gather truly connected addresses using public APIs (Android 15 safe)
                        final java.util.Set<String> connectedAddrs = java.util.Collections.synchronizedSet(new java.util.HashSet<>());
                        try {
                            java.util.List<android.bluetooth.BluetoothDevice> gattConnected =
                                bm.getConnectedDevices(android.bluetooth.BluetoothProfile.GATT);
                            if (gattConnected != null) {
                                for (android.bluetooth.BluetoothDevice gd : gattConnected) {
                                    if (gd != null && gd.getAddress() != null) {
                                        connectedAddrs.add(gd.getAddress().toUpperCase());
                                    }
                                }
                            }
                        } catch (Exception ignored) {}

                        // Check public profile proxy connected devices for A2DP (2) and HEADSET (1)
                        final int[] publicProfiles = new int[]{
                            android.bluetooth.BluetoothProfile.A2DP,
                            android.bluetooth.BluetoothProfile.HEADSET
                        };
                        final java.util.concurrent.CountDownLatch connLatch =
                            new java.util.concurrent.CountDownLatch(publicProfiles.length);
                        for (final int pid : publicProfiles) {
                            boolean req = false;
                            try {
                                req = adapter.getProfileProxy(MainActivity.this, new android.bluetooth.BluetoothProfile.ServiceListener() {
                                    @Override
                                    public void onServiceConnected(int profile, android.bluetooth.BluetoothProfile proxy) {
                                        try {
                                            java.util.List<android.bluetooth.BluetoothDevice> list = proxy.getConnectedDevices();
                                            if (list != null) {
                                                for (android.bluetooth.BluetoothDevice d : list) {
                                                    if (d != null && d.getAddress() != null) {
                                                        connectedAddrs.add(d.getAddress().toUpperCase());
                                                    }
                                                }
                                            }
                                        } catch (Exception ignored) {
                                        } finally {
                                            try {
                                                adapter.closeProfileProxy(profile, proxy);
                                            } catch (Exception ignored) {}
                                            connLatch.countDown();
                                        }
                                    }

                                    @Override
                                    public void onServiceDisconnected(int profile) {
                                        connLatch.countDown();
                                    }
                                }, pid);
                            } catch (Exception ignored) {}
                            if (!req) connLatch.countDown();
                        }
                        try {
                            connLatch.await(1500, java.util.concurrent.TimeUnit.MILLISECONDS);
                        } catch (Exception ignored) {}

                        java.util.Set<android.bluetooth.BluetoothDevice> bonded = adapter.getBondedDevices();
                        if (bonded != null) {
                            for (android.bluetooth.BluetoothDevice bt : bonded) {
                                String addrUpper = bt.getAddress() != null ? bt.getAddress().toUpperCase() : "";
                                boolean connected = connectedAddrs.contains(addrUpper);
                                if (!connected) {
                                    try {
                                        java.lang.reflect.Method mConn = bt.getClass().getMethod("isConnected");
                                        Object res = mConn.invoke(bt);
                                        connected = res instanceof Boolean && (Boolean) res;
                                    } catch (Exception ignored) {}
                                }

                                Integer battPct = null;
                                try {
                                    java.lang.reflect.Method mBatt = bt.getClass().getMethod("getBatteryLevel");
                                    Object res = mBatt.invoke(bt);
                                    if (res instanceof Integer) {
                                        int lvl = (Integer) res;
                                        if (lvl >= 0 && lvl <= 100) battPct = lvl;
                                    }
                                } catch (Exception ignored) {}

                                String name = null;
                                try {
                                    name = bt.getName();
                                } catch (Exception ignored) {}
                                if (name == null || name.trim().isEmpty()) {
                                    name = bt.getAddress();
                                }
                                name = name.trim();
                                String key = name.toLowerCase();

                                if (merged.containsKey(key)) {
                                    org.json.JSONObject existing = merged.get(key);
                                    if (existing != null && !existing.has("batteryPercent") && battPct != null) {
                                        existing.put("batteryPercent", battPct);
                                        existing.put("source", "android_bt");
                                    }
                                    if (existing != null && !existing.has("address") && !addrUpper.isEmpty()) {
                                        existing.put("address", addrUpper.replace(":", ""));
                                    }
                                    continue;
                                }

                                String category = inferBtCategory(name, bt.getBluetoothClass());
                                String transport = bt.getType() == android.bluetooth.BluetoothDevice.DEVICE_TYPE_LE
                                    ? "ble" : "bluetooth";

                                org.json.JSONObject item = new org.json.JSONObject();
                                item.put("id", hostId + "_bt_" + safeSlug(bt.getAddress()));
                                item.put("name", name);
                                item.put("category", category);
                                item.put("transport", transport);
                                item.put("connected", connected);
                                item.put("source", "android_bt");
                                item.put("address", addrUpper.replace(":", ""));
                                if (battPct != null) item.put("batteryPercent", battPct);
                                merged.put(key, item);
                            }
                        }
                    }
                }

                // 3. Direct USB OTG devices (not hubs)
                android.hardware.usb.UsbManager um =
                    (android.hardware.usb.UsbManager) getSystemService(USB_SERVICE);
                if (um != null) {
                    java.util.HashMap<String, android.hardware.usb.UsbDevice> usbList = um.getDeviceList();
                    if (usbList != null) {
                        for (android.hardware.usb.UsbDevice u : usbList.values()) {
                            if (u.getDeviceClass() == 9) continue; // USB hub
                            String name = u.getProductName();
                            if (name == null || name.trim().isEmpty()) {
                                name = "USB " + String.format("%04X:%04X", u.getVendorId(), u.getProductId());
                            }
                            name = name.trim();
                            String key = name.toLowerCase();
                            if (merged.containsKey(key)) continue;

                            String category = "other";
                            if (u.getDeviceClass() == 8) category = "storage";
                            else if (u.getDeviceClass() == 1) category = "audio";
                            else if (name.toLowerCase().contains("keyboard")) category = "keyboard";
                            else if (name.toLowerCase().contains("mouse")) category = "mouse";

                            org.json.JSONObject item = new org.json.JSONObject();
                            item.put("id", hostId + "_usb_" + String.format("%04x_%04x", u.getVendorId(), u.getProductId()));
                            item.put("name", name);
                            item.put("category", category);
                            item.put("transport", "usb");
                            item.put("connected", true);
                            item.put("source", "android_usb");
                            item.put("vid", String.format("%04X", u.getVendorId()));
                            item.put("pid", String.format("%04X", u.getProductId()));
                            item.put("hasStorage", category.equals("storage"));
                            merged.put(key, item);
                        }
                    }
                }

                org.json.JSONArray arr = new org.json.JSONArray();
                for (org.json.JSONObject obj : merged.values()) {
                    arr.put(obj);
                }
                host.put("peripherals", arr);
                return host.toString();
            } catch (Exception e) {
                return "";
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
