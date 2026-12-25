package com.artag.streamdeck;

import android.Manifest;
import android.app.Activity;
import android.bluetooth.BluetoothAdapter;
import android.bluetooth.BluetoothClass;
import android.bluetooth.BluetoothDevice;
import android.bluetooth.BluetoothManager;
import android.bluetooth.BluetoothProfile;
import android.bluetooth.BluetoothSocket;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.PackageManager;
import android.content.res.Configuration;
import android.hardware.BatteryState;
import android.hardware.input.InputManager;
import android.hardware.usb.UsbDevice;
import android.hardware.usb.UsbManager;
import android.os.BatteryManager;
import android.os.Build;
import android.os.IBinder;
import android.provider.Settings;
import android.view.InputDevice;
import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;
import java.lang.reflect.Field;
import java.lang.reflect.Method;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import org.json.JSONArray;
import org.json.JSONObject;
import rikka.shizuku.Shizuku;
import rikka.shizuku.ShizukuBinderWrapper;

final class BluetoothBridge {
    static final int REQ_BT_CONNECT = 4202;
    static final int REQ_SHIZUKU = 4203;
    private static final UUID SPP_UUID = UUID.fromString("00001101-0000-1000-8000-00805F9B34FB");
    private static final int PROFILE_HID_HOST = 4;

    private final Activity activity;

    BluetoothBridge(Activity activity) {
        this.activity = activity;
    }

    void requestBluetoothPermission() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            if (ContextCompat.checkSelfPermission(activity, Manifest.permission.BLUETOOTH_CONNECT)
                != PackageManager.PERMISSION_GRANTED) {
                activity.runOnUiThread(() -> ActivityCompat.requestPermissions(
                    activity,
                    new String[]{Manifest.permission.BLUETOOTH_CONNECT},
                    REQ_BT_CONNECT
                ));
            }
        }
    }

    String openBluetoothSettings() {
        try {
            Intent intent = new Intent(Settings.ACTION_BLUETOOTH_SETTINGS);
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            activity.runOnUiThread(() -> {
                try {
                    activity.startActivity(intent);
                } catch (Exception ignored) {}
            });
            return "{\"ok\":true,\"message\":\"Ajustes de Bluetooth abiertos\"}";
        } catch (Exception e) {
            return "{\"ok\":false,\"message\":\"No se pudieron abrir los Ajustes de Bluetooth\"}";
        }
    }

    String getShizukuStatus() {
        JSONObject obj = new JSONObject();
        try {
            boolean installed = false;
            try {
                activity.getPackageManager().getPackageInfo("moe.shizuku.privileged.api", 0);
                installed = true;
            } catch (Exception ignored) {}
            boolean running = false;
            boolean authorized = false;
            try {
                running = Shizuku.pingBinder();
                if (running) {
                    authorized = Shizuku.checkSelfPermission() == PackageManager.PERMISSION_GRANTED;
                }
            } catch (Exception ignored) {}
            obj.put("installed", installed);
            obj.put("running", running);
            obj.put("authorized", authorized);
        } catch (Exception ignored) {}
        return obj.toString();
    }

    void requestShizukuPermission() {
        try {
            if (Shizuku.pingBinder()
                && Shizuku.checkSelfPermission() != PackageManager.PERMISSION_GRANTED) {
                Shizuku.requestPermission(REQ_SHIZUKU);
            }
        } catch (Exception ignored) {}
    }

    String disconnectBluetoothDevice(String rawAddress) {
        return toggleBluetoothProfile(rawAddress, false);
    }

    String connectBluetoothDevice(String rawAddress) {
        return toggleBluetoothProfile(rawAddress, true);
    }

    String getLocalDevicesReport() {
        try {
            JSONObject host = new JSONObject();
            String androidId = Settings.Secure.getString(
                activity.getContentResolver(),
                Settings.Secure.ANDROID_ID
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
            int screenLayout = activity.getResources().getConfiguration().screenLayout
                & Configuration.SCREENLAYOUT_SIZE_MASK;
            boolean isTablet = screenLayout >= Configuration.SCREENLAYOUT_SIZE_LARGE;
            host.put("kind", isTablet ? "tablet" : "phone");

            Intent battIntent = activity.registerReceiver(null, new IntentFilter(Intent.ACTION_BATTERY_CHANGED));
            if (battIntent != null) {
                int level = battIntent.getIntExtra(BatteryManager.EXTRA_LEVEL, -1);
                int scale = battIntent.getIntExtra(BatteryManager.EXTRA_SCALE, 100);
                int status = battIntent.getIntExtra(BatteryManager.EXTRA_STATUS, -1);
                if (level >= 0 && scale > 0) {
                    host.put("batteryPercent", Math.round((level * 100f) / scale));
                }
                boolean charging = status == BatteryManager.BATTERY_STATUS_CHARGING
                    || status == BatteryManager.BATTERY_STATUS_FULL;
                host.put("charging", charging);
            }

            LinkedHashMap<String, JSONObject> merged = new LinkedHashMap<>();
            collectInputDevices(hostId, merged);
            collectBluetoothDevices(hostId, merged);
            collectUsbDevices(hostId, merged);

            JSONArray arr = new JSONArray();
            for (JSONObject obj : merged.values()) {
                arr.put(obj);
            }
            host.put("peripherals", arr);
            return host.toString();
        } catch (Exception e) {
            return "";
        }
    }

    private void collectInputDevices(String hostId, LinkedHashMap<String, JSONObject> merged) throws Exception {
        InputManager im = (InputManager) activity.getSystemService(Context.INPUT_SERVICE);
        if (im == null) return;
        for (int devId : im.getInputDeviceIds()) {
            InputDevice dev = im.getInputDevice(devId);
            if (dev == null || dev.isVirtual()) continue;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q && !dev.isExternal()) continue;

            int sources = dev.getSources();
            String category = null;
            if ((sources & InputDevice.SOURCE_GAMEPAD) == InputDevice.SOURCE_GAMEPAD
                || (sources & InputDevice.SOURCE_JOYSTICK) == InputDevice.SOURCE_JOYSTICK) {
                category = "gamepad";
            } else if ((sources & InputDevice.SOURCE_MOUSE) == InputDevice.SOURCE_MOUSE) {
                category = "mouse";
            } else if ((sources & InputDevice.SOURCE_KEYBOARD) == InputDevice.SOURCE_KEYBOARD) {
                category = "keyboard";
            }
            if (category == null) continue;

            String name = dev.getName() != null ? dev.getName().trim() : "";
            if (name.isEmpty()) continue;

            Integer battPct = null;
            String battStatus = null;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                try {
                    BatteryState bs = dev.getBatteryState();
                    if (bs != null && bs.isPresent()) {
                        float cap = bs.getCapacity();
                        if (!Float.isNaN(cap) && cap >= 0f && cap <= 1f) {
                            battPct = Math.round(cap * 100f);
                        }
                        if (bs.getStatus() == BatteryState.STATUS_CHARGING) {
                            battStatus = "charging";
                        }
                    }
                } catch (Exception ignored) {}
            }

            JSONObject item = new JSONObject();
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
            merged.put(name.toLowerCase(), item);
        }
    }

    private void collectBluetoothDevices(String hostId, LinkedHashMap<String, JSONObject> merged) throws Exception {
        if (!hasBluetoothConnectPermission()) return;
        BluetoothManager bm = (BluetoothManager) activity.getSystemService(Context.BLUETOOTH_SERVICE);
        BluetoothAdapter adapter = bm != null ? bm.getAdapter() : null;
        if (adapter == null || !adapter.isEnabled()) return;

        final Set<String> connectedAddrs = Collections.synchronizedSet(new HashSet<>());
        try {
            List<BluetoothDevice> gattConnected = bm.getConnectedDevices(BluetoothProfile.GATT);
            if (gattConnected != null) {
                for (BluetoothDevice gd : gattConnected) {
                    if (gd != null && gd.getAddress() != null) {
                        connectedAddrs.add(gd.getAddress().toUpperCase());
                    }
                }
            }
        } catch (Exception ignored) {}

        final int[] publicProfiles = new int[]{BluetoothProfile.A2DP, BluetoothProfile.HEADSET};
        final CountDownLatch connLatch = new CountDownLatch(publicProfiles.length);
        for (final int pid : publicProfiles) {
            boolean req = false;
            try {
                req = adapter.getProfileProxy(activity, new BluetoothProfile.ServiceListener() {
                    @Override
                    public void onServiceConnected(int profile, BluetoothProfile proxy) {
                        try {
                            List<BluetoothDevice> list = proxy.getConnectedDevices();
                            if (list != null) {
                                for (BluetoothDevice d : list) {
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
            connLatch.await(1500, TimeUnit.MILLISECONDS);
        } catch (Exception ignored) {}

        Set<BluetoothDevice> bonded = adapter.getBondedDevices();
        if (bonded == null) return;
        for (BluetoothDevice bt : bonded) {
            String addrUpper = bt.getAddress() != null ? bt.getAddress().toUpperCase() : "";
            boolean connected = connectedAddrs.contains(addrUpper);
            if (!connected) {
                try {
                    Method mConn = bt.getClass().getMethod("isConnected");
                    Object res = mConn.invoke(bt);
                    connected = res instanceof Boolean && (Boolean) res;
                } catch (Exception ignored) {}
            }

            Integer battPct = null;
            try {
                Method mBatt = bt.getClass().getMethod("getBatteryLevel");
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
                JSONObject existing = merged.get(key);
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
            String transport = bt.getType() == BluetoothDevice.DEVICE_TYPE_LE ? "ble" : "bluetooth";

            JSONObject item = new JSONObject();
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

    private void collectUsbDevices(String hostId, LinkedHashMap<String, JSONObject> merged) throws Exception {
        UsbManager um = (UsbManager) activity.getSystemService(Context.USB_SERVICE);
        if (um == null) return;
        HashMap<String, UsbDevice> usbList = um.getDeviceList();
        if (usbList == null) return;
        for (UsbDevice u : usbList.values()) {
            if (u.getDeviceClass() == 9) continue;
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

            JSONObject item = new JSONObject();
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

    private boolean invokeViaShizuku(BluetoothProfile proxy, BluetoothDevice target, String methodName) {
        try {
            if (!Shizuku.pingBinder()) return false;
            if (Shizuku.checkSelfPermission() != PackageManager.PERMISSION_GRANTED) return false;

            Field fService = null;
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

            Method asBinder = serviceObj.getClass().getMethod("asBinder");
            IBinder rawBinder = (IBinder) asBinder.invoke(serviceObj);
            if (rawBinder == null) return false;

            IBinder wrapped = new ShizukuBinderWrapper(rawBinder);
            Class<?> stubClass = serviceObj.getClass().getDeclaringClass();
            if (stubClass == null) {
                String name = serviceObj.getClass().getName();
                int idx = name.indexOf("$Stub");
                if (idx > 0) stubClass = Class.forName(name.substring(0, idx) + "$Stub");
            }
            if (stubClass == null) return false;
            Method asInterface = stubClass.getMethod("asInterface", IBinder.class);
            Object privService = asInterface.invoke(null, wrapped);
            if (privService == null) return false;

            for (Method m : privService.getClass().getMethods()) {
                if (!m.getName().equals(methodName)) continue;
                Class<?>[] params = m.getParameterTypes();
                if (params.length == 1 && params[0] == BluetoothDevice.class) {
                    Object res = m.invoke(privService, target);
                    return res instanceof Boolean && (Boolean) res;
                }
                if (params.length == 2
                    && params[0] == BluetoothDevice.class
                    && Build.VERSION.SDK_INT >= Build.VERSION_CODES.S
                    && params[1].getName().equals("android.content.AttributionSource")) {
                    Object res = m.invoke(privService, target, activity.getAttributionSource());
                    return res instanceof Boolean && (Boolean) res;
                }
            }
        } catch (Exception ignored) {}
        return false;
    }

    private String toggleBluetoothProfile(String rawAddress, boolean connect) {
        JSONObject out = new JSONObject();
        try {
            if (!hasBluetoothConnectPermission()) {
                out.put("ok", false);
                out.put("message", "Falta permiso Bluetooth en este equipo.");
                return out.toString();
            }

            String clean = rawAddress == null ? "" : rawAddress.replaceAll("[^0-9a-fA-F]", "").toUpperCase();
            if (clean.length() != 12) {
                out.put("ok", false);
                out.put("message", "Falta direccion MAC Bluetooth valida.");
                return out.toString();
            }
            StringBuilder macBuilder = new StringBuilder();
            for (int i = 0; i < 12; i += 2) {
                if (i > 0) macBuilder.append(':');
                macBuilder.append(clean.substring(i, i + 2));
            }

            BluetoothManager bm = (BluetoothManager) activity.getSystemService(Context.BLUETOOTH_SERVICE);
            BluetoothAdapter adapter = bm != null ? bm.getAdapter() : null;
            if (adapter == null || !adapter.isEnabled()) {
                out.put("ok", false);
                out.put("message", "Bluetooth esta desactivado.");
                return out.toString();
            }

            final BluetoothDevice target = adapter.getRemoteDevice(macBuilder.toString());
            final int[] profiles = new int[]{BluetoothProfile.A2DP, BluetoothProfile.HEADSET, PROFILE_HID_HOST};
            final AtomicInteger attempted = new AtomicInteger(0);
            final AtomicInteger succeeded = new AtomicInteger(0);
            final CountDownLatch latch = new CountDownLatch(profiles.length);
            final String methodName = connect ? "connect" : "disconnect";

            for (final int profileId : profiles) {
                boolean requested = false;
                try {
                    requested = adapter.getProfileProxy(activity, new BluetoothProfile.ServiceListener() {
                        @Override
                        public void onServiceConnected(int profile, BluetoothProfile proxy) {
                            try {
                                attempted.incrementAndGet();
                                boolean done = invokeViaShizuku(proxy, target, methodName);
                                if (!done) {
                                    Method m = proxy.getClass().getMethod(methodName, BluetoothDevice.class);
                                    Object res = m.invoke(proxy, target);
                                    done = res instanceof Boolean && (Boolean) res;
                                }
                                if (done) succeeded.incrementAndGet();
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

            latch.await(2800, TimeUnit.MILLISECONDS);
            boolean ok = succeeded.get() > 0;
            String strategy = ok ? "profile_proxy" : "";

            if (!ok && connect) {
                try {
                    BluetoothSocket sock = target.createRfcommSocketToServiceRecord(SPP_UUID);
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
                        Method mConn = target.getClass().getMethod("isConnected");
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
                    ? ("rfcomm_spp".equals(strategy) ? "Conectado via RFCOMM/SPP." : "Conexion iniciada.")
                    : "Dispositivo desconectado.");
            } else {
                boolean shizukuRunning = false;
                boolean shizukuAuth = false;
                try {
                    shizukuRunning = Shizuku.pingBinder();
                    if (shizukuRunning) {
                        shizukuAuth = Shizuku.checkSelfPermission() == PackageManager.PERMISSION_GRANTED;
                        if (!shizukuAuth) Shizuku.requestPermission(REQ_SHIZUKU);
                    }
                } catch (Exception ignored) {}
                if (!shizukuRunning) {
                    out.put("message", "Para control silencioso en Android 15, instala y activa Shizuku.");
                } else if (!shizukuAuth) {
                    out.put("message", "Autoriza el permiso de Shizuku y reintenta.");
                } else {
                    out.put("message", connect
                        ? "Android 15 restringio la reconexion silenciosa. Se abriran los Ajustes Bluetooth."
                        : "Android 15 restringio la desconexion silenciosa. Se abriran los Ajustes Bluetooth.");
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

    private boolean hasBluetoothConnectPermission() {
        return Build.VERSION.SDK_INT < Build.VERSION_CODES.S
            || ContextCompat.checkSelfPermission(activity, Manifest.permission.BLUETOOTH_CONNECT)
                == PackageManager.PERMISSION_GRANTED;
    }

    private static String safeSlug(String input) {
        if (input == null) return "dev";
        String s = input.toLowerCase().replaceAll("[^a-z0-9]+", "_").replaceAll("^_+|_+$", "");
        return s.length() > 48 ? s.substring(0, 48) : (s.isEmpty() ? "dev" : s);
    }

    private static String inferBtCategory(String name, BluetoothClass btClass) {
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
            if (major == BluetoothClass.Device.Major.WEARABLE) return "watch";
            if (major == BluetoothClass.Device.Major.AUDIO_VIDEO) return "audio";
            if (major == BluetoothClass.Device.Major.PHONE) return "phone";
            if (major == BluetoothClass.Device.Major.PERIPHERAL) {
                if ((btClass.getDeviceClass() & 0x0500) == 0x0500) return "other";
            }
        }
        if (n.contains("head") || n.contains("buds") || n.contains("airpod") || n.contains("audifono")
            || n.contains("speaker") || n.contains("bafle") || n.contains("jbl") || n.contains("sony")) {
            return "audio";
        }
        return "other";
    }
}
