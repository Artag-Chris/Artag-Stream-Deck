package com.artag.streamdeck;

import android.Manifest;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.hardware.camera2.CameraCharacteristics;
import android.hardware.camera2.CameraManager;
import android.hardware.camera2.params.StreamConfigurationMap;
import android.media.MediaCodecInfo;
import android.media.MediaCodecList;
import android.media.MediaFormat;
import android.os.Build;
import android.util.Size;
import androidx.core.content.ContextCompat;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Fase 2.1 native bridge for CameraX / Camera2 + hardware MediaCodec H.264.
 * Reports device camera & hardware AVC encoder capabilities to the Deck UI.
 */
public class NativeObsCamBridge {
    private final Context context;

    public NativeObsCamBridge(Context context) {
        this.context = context.getApplicationContext();
    }

    public String startH264Stream(String pushUrl, String facing, int width, int height, int fps, int bitrateBps) {
        if (!hasCameraPermission()) {
            return "{\"ok\":false,\"error\":\"Permiso CAMERA no concedido\"}";
        }
        try {
            Intent intent = new Intent(context, ObsCamService.class);
            intent.setAction(ObsCamService.ACTION_START);
            intent.putExtra(ObsCamService.EXTRA_PUSH_URL, pushUrl);
            intent.putExtra(ObsCamService.EXTRA_FACING, facing);
            intent.putExtra(ObsCamService.EXTRA_WIDTH, width);
            intent.putExtra(ObsCamService.EXTRA_HEIGHT, height);
            intent.putExtra(ObsCamService.EXTRA_FPS, fps);
            intent.putExtra(ObsCamService.EXTRA_BITRATE, bitrateBps);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                context.startForegroundService(intent);
            } else {
                context.startService(intent);
            }
            return "{\"ok\":true,\"message\":\"ObsCamService iniciado\"}";
        } catch (Exception e) {
            return "{\"ok\":false,\"error\":\"" + String.valueOf(e.getMessage()).replace("\"", "'") + "\"}";
        }
    }

    public void stopH264Stream() {
        try {
            Intent intent = new Intent(context, ObsCamService.class);
            intent.setAction(ObsCamService.ACTION_STOP);
            context.startService(intent);
        } catch (Exception ignored) {
            // ignore
        }
    }

    public String getH264StatusJson() {
        return ObsCamService.getStatusJsonStatic();
    }

    public void setTorch(boolean enabled) {
        ObsCamService.setTorchStatic(enabled);
    }

    public boolean hasCameraPermission() {
        return ContextCompat.checkSelfPermission(context, Manifest.permission.CAMERA)
            == PackageManager.PERMISSION_GRANTED;
    }

    public String getCapabilitiesJson() {
        JSONObject root = new JSONObject();
        try {
            root.put("ok", true);
            root.put("sdkInt", Build.VERSION.SDK_INT);
            root.put("hasCameraPermission", hasCameraPermission());
            root.put("hardwareH264Encoders", listHardwareAvcEncoders());
            root.put("cameras", listCameras());
        } catch (Exception e) {
            try {
                root.put("ok", false);
                root.put("error", e.getMessage() != null ? e.getMessage() : "capabilities_error");
            } catch (Exception ignored) {
                // ignore
            }
        }
        return root.toString();
    }

    private JSONArray listHardwareAvcEncoders() {
        JSONArray out = new JSONArray();
        try {
            MediaCodecList list = new MediaCodecList(MediaCodecList.REGULAR_CODECS);
            for (MediaCodecInfo info : list.getCodecInfos()) {
                if (!info.isEncoder()) continue;
                String name = info.getName();
                boolean supportsAvc = false;
                for (String type : info.getSupportedTypes()) {
                    if (MediaFormat.MIMETYPE_VIDEO_AVC.equalsIgnoreCase(type)) {
                        supportsAvc = true;
                        break;
                    }
                }
                if (!supportsAvc) continue;
                boolean isHardware;
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    isHardware = info.isHardwareAccelerated();
                } else {
                    String lower = name.toLowerCase();
                    isHardware = !lower.startsWith("omx.google.") && !lower.startsWith("c2.android.");
                }
                if (!isHardware) continue;

                JSONObject enc = new JSONObject();
                enc.put("name", name);
                try {
                    MediaCodecInfo.VideoCapabilities vcaps =
                        info.getCapabilitiesForType(MediaFormat.MIMETYPE_VIDEO_AVC).getVideoCapabilities();
                    if (vcaps != null) {
                        enc.put("supports720p30", vcaps.areSizeAndRateSupported(1280, 720, 30));
                        enc.put("supports1080p30", vcaps.areSizeAndRateSupported(1920, 1080, 30));
                        enc.put("supports4k24", vcaps.areSizeAndRateSupported(3840, 2160, 24));
                        enc.put("supports4k30", vcaps.areSizeAndRateSupported(3840, 2160, 30));
                    }
                } catch (Exception ignored) {
                    // ignore per-codec capability query failure
                }
                out.put(enc);
            }
        } catch (Exception ignored) {
            // ignore
        }
        return out;
    }

    private JSONArray listCameras() {
        JSONArray out = new JSONArray();
        try {
            CameraManager cm = (CameraManager) context.getSystemService(Context.CAMERA_SERVICE);
            if (cm == null) return out;
            for (String camId : cm.getCameraIdList()) {
                CameraCharacteristics ch = cm.getCameraCharacteristics(camId);
                Integer lensFacing = ch.get(CameraCharacteristics.LENS_FACING);
                String facing = "unknown";
                if (lensFacing != null) {
                    if (lensFacing == CameraCharacteristics.LENS_FACING_BACK) facing = "environment";
                    else if (lensFacing == CameraCharacteristics.LENS_FACING_FRONT) facing = "user";
                    else if (lensFacing == CameraCharacteristics.LENS_FACING_EXTERNAL) facing = "external";
                }
                Boolean hasFlash = ch.get(CameraCharacteristics.FLASH_INFO_AVAILABLE);

                int maxW = 0;
                int maxH = 0;
                StreamConfigurationMap map = ch.get(CameraCharacteristics.SCALER_STREAM_CONFIGURATION_MAP);
                if (map != null) {
                    Size[] sizes = map.getOutputSizes(android.graphics.SurfaceTexture.class);
                    if (sizes != null) {
                        for (Size s : sizes) {
                            if ((long) s.getWidth() * s.getHeight() > (long) maxW * maxH) {
                                maxW = s.getWidth();
                                maxH = s.getHeight();
                            }
                        }
                    }
                }

                JSONObject item = new JSONObject();
                item.put("id", camId);
                item.put("facing", facing);
                item.put("hasFlash", Boolean.TRUE.equals(hasFlash));
                item.put("maxVideoWidth", maxW);
                item.put("maxVideoHeight", maxH);
                out.put(item);
            }
        } catch (Exception ignored) {
            // ignore
        }
        return out;
    }
}
