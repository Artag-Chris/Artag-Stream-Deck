package com.artag.streamdeck;

import android.annotation.SuppressLint;
import android.content.Context;
import android.hardware.camera2.CameraAccessException;
import android.hardware.camera2.CameraCaptureSession;
import android.hardware.camera2.CameraCharacteristics;
import android.hardware.camera2.CameraDevice;
import android.hardware.camera2.CameraManager;
import android.hardware.camera2.CaptureRequest;
import android.media.MediaCodec;
import android.media.MediaCodecInfo;
import android.media.MediaFormat;
import android.os.Handler;
import android.os.HandlerThread;
import android.util.Range;
import android.view.Surface;
import androidx.annotation.NonNull;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.ByteBuffer;
import java.util.Collections;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicLong;
import org.json.JSONObject;

/**
 * Fase 2.1b: Zero-copy Camera2 -> MediaCodec (video/avc H.264) -> HTTP chunked Annex-B streamer.
 * Runs off the WebView completely for smooth 1080p@30 / 4K@24-30 with hardware encoding.
 */
public class H264HardwareEncoder {
    private final Context context;
    private final AtomicBoolean running = new AtomicBoolean(false);
    private final AtomicLong bytesSent = new AtomicLong(0);
    private final AtomicLong framesSent = new AtomicLong(0);

    private HandlerThread cameraThread;
    private Handler cameraHandler;
    private Thread encoderThread;

    private CameraDevice cameraDevice;
    private CameraCaptureSession captureSession;
    private MediaCodec codec;
    private Surface inputSurface;
    private HttpURLConnection connection;
    private OutputStream outputStream;

    private volatile String lastError = "";
    private volatile String currentUrl = "";
    private volatile int currentWidth = 0;
    private volatile int currentHeight = 0;
    private volatile int currentFps = 0;
    private volatile int currentBitrate = 0;
    private volatile String currentFacing = "environment";
    private volatile boolean torchEnabled = false;
    private volatile byte[] lastSpsPps = null;

    public H264HardwareEncoder(Context context) {
        this.context = context.getApplicationContext();
    }

    public boolean isRunning() {
        return running.get();
    }

    public String getStatusJson() {
        JSONObject obj = new JSONObject();
        try {
            obj.put("running", running.get());
            obj.put("facing", currentFacing);
            obj.put("width", currentWidth);
            obj.put("height", currentHeight);
            obj.put("fps", currentFps);
            obj.put("bitrateBps", currentBitrate);
            obj.put("framesSent", framesSent.get());
            obj.put("bytesSent", bytesSent.get());
            obj.put("torch", torchEnabled);
            obj.put("lastError", lastError);
            obj.put("pushUrl", currentUrl);
        } catch (Exception ignored) {
            // ignore
        }
        return obj.toString();
    }

    @SuppressLint("MissingPermission")
    public synchronized String start(
        String pushUrl,
        String facing,
        int width,
        int height,
        int fps,
        int bitrateBps
    ) {
        stop();
        lastError = "";
        bytesSent.set(0);
        framesSent.set(0);
        lastSpsPps = null;

        if (pushUrl == null || pushUrl.trim().isEmpty()) {
            lastError = "pushUrl requerido";
            return errorJson(lastError);
        }

        currentUrl = pushUrl.trim();
        currentFacing = "user".equalsIgnoreCase(facing) ? "user" : "environment";
        currentWidth = Math.max(320, Math.min(3840, width > 0 ? width : 1280));
        currentHeight = Math.max(240, Math.min(2160, height > 0 ? height : 720));
        currentFps = Math.max(15, Math.min(60, fps > 0 ? fps : 30));
        currentBitrate = Math.max(500_000, Math.min(30_000_000, bitrateBps > 0 ? bitrateBps : 5_000_000));
        running.set(true);

        try {
            MediaFormat format = MediaFormat.createVideoFormat(
                MediaFormat.MIMETYPE_VIDEO_AVC,
                currentWidth,
                currentHeight
            );
            format.setInteger(MediaFormat.KEY_COLOR_FORMAT, MediaCodecInfo.CodecCapabilities.COLOR_FormatSurface);
            format.setInteger(MediaFormat.KEY_BIT_RATE, currentBitrate);
            format.setInteger(MediaFormat.KEY_FRAME_RATE, currentFps);
            format.setInteger(MediaFormat.KEY_I_FRAME_INTERVAL, 1);
            format.setInteger(MediaFormat.KEY_BITRATE_MODE, MediaCodecInfo.EncoderCapabilities.BITRATE_MODE_CBR);

            codec = MediaCodec.createEncoderByType(MediaFormat.MIMETYPE_VIDEO_AVC);
            codec.configure(format, null, null, MediaCodec.CONFIGURE_FLAG_ENCODE);
            inputSurface = codec.createInputSurface();
            codec.start();
        } catch (Exception e) {
            lastError = "Error configurando MediaCodec H.264: " + (e.getMessage() != null ? e.getMessage() : e.toString());
            stop();
            return errorJson(lastError);
        }

        cameraThread = new HandlerThread("ObsCamH264Camera");
        cameraThread.start();
        cameraHandler = new Handler(cameraThread.getLooper());

        encoderThread = new Thread(this::drainEncoderLoop, "ObsCamH264Drain");
        encoderThread.start();

        openCamera();
        return okJson("Iniciando stream H.264 nativo");
    }

    @SuppressLint("MissingPermission")
    private void openCamera() {
        try {
            CameraManager cm = (CameraManager) context.getSystemService(Context.CAMERA_SERVICE);
            if (cm == null) {
                lastError = "CameraManager no disponible";
                stop();
                return;
            }
            String chosenId = findCameraId(cm, currentFacing);
            if (chosenId == null) {
                lastError = "No se encontró cámara " + currentFacing;
                stop();
                return;
            }
            cm.openCamera(chosenId, new CameraDevice.StateCallback() {
                @Override
                public void onOpened(@NonNull CameraDevice camera) {
                    cameraDevice = camera;
                    if (!running.get()) {
                        camera.close();
                        cameraDevice = null;
                        return;
                    }
                    startCaptureSession(camera);
                }

                @Override
                public void onDisconnected(@NonNull CameraDevice camera) {
                    lastError = "Cámara desconectada";
                    stop();
                }

                @Override
                public void onError(@NonNull CameraDevice camera, int error) {
                    lastError = "Error Camera2 código " + error;
                    stop();
                }
            }, cameraHandler);
        } catch (Exception e) {
            lastError = "Error abriendo cámara: " + (e.getMessage() != null ? e.getMessage() : e.toString());
            stop();
        }
    }

    private String findCameraId(CameraManager cm, String facing) throws CameraAccessException {
        int want = "user".equals(facing)
            ? CameraCharacteristics.LENS_FACING_FRONT
            : CameraCharacteristics.LENS_FACING_BACK;
        String fallback = null;
        for (String id : cm.getCameraIdList()) {
            if (fallback == null) fallback = id;
            CameraCharacteristics ch = cm.getCameraCharacteristics(id);
            Integer lens = ch.get(CameraCharacteristics.LENS_FACING);
            if (lens != null && lens == want) return id;
        }
        return fallback;
    }

    private void startCaptureSession(CameraDevice camera) {
        try {
            final CaptureRequest.Builder req = camera.createCaptureRequest(CameraDevice.TEMPLATE_RECORD);
            req.addTarget(inputSurface);
            req.set(CaptureRequest.CONTROL_MODE, CaptureRequest.CONTROL_MODE_AUTO);
            req.set(CaptureRequest.CONTROL_AF_MODE, CaptureRequest.CONTROL_AF_MODE_CONTINUOUS_VIDEO);
            req.set(CaptureRequest.CONTROL_AE_TARGET_FPS_RANGE, new Range<>(Math.min(currentFps, 24), currentFps));
            if (torchEnabled && "environment".equals(currentFacing)) {
                req.set(CaptureRequest.FLASH_MODE, CaptureRequest.FLASH_MODE_TORCH);
            }

            camera.createCaptureSession(
                Collections.singletonList(inputSurface),
                new CameraCaptureSession.StateCallback() {
                    @Override
                    public void onConfigured(@NonNull CameraCaptureSession session) {
                        if (!running.get()) {
                            session.close();
                            return;
                        }
                        captureSession = session;
                        try {
                            session.setRepeatingRequest(req.build(), null, cameraHandler);
                        } catch (Exception e) {
                            lastError = "Error en repeatingRequest: " + e.getMessage();
                            stop();
                        }
                    }

                    @Override
                    public void onConfigureFailed(@NonNull CameraCaptureSession session) {
                        lastError = "Falló configuración CameraCaptureSession";
                        stop();
                    }
                },
                cameraHandler
            );
        } catch (Exception e) {
            lastError = "Error creando sesión de captura: " + e.getMessage();
            stop();
        }
    }

    public void setTorch(boolean enabled) {
        torchEnabled = enabled;
        if (!running.get() || cameraDevice == null || captureSession == null || inputSurface == null) {
            return;
        }
        try {
            CaptureRequest.Builder req = cameraDevice.createCaptureRequest(CameraDevice.TEMPLATE_RECORD);
            req.addTarget(inputSurface);
            req.set(CaptureRequest.CONTROL_MODE, CaptureRequest.CONTROL_MODE_AUTO);
            req.set(CaptureRequest.CONTROL_AF_MODE, CaptureRequest.CONTROL_AF_MODE_CONTINUOUS_VIDEO);
            req.set(CaptureRequest.CONTROL_AE_TARGET_FPS_RANGE, new Range<>(Math.min(currentFps, 24), currentFps));
            req.set(
                CaptureRequest.FLASH_MODE,
                enabled && "environment".equals(currentFacing)
                    ? CaptureRequest.FLASH_MODE_TORCH
                    : CaptureRequest.FLASH_MODE_OFF
            );
            captureSession.setRepeatingRequest(req.build(), null, cameraHandler);
        } catch (Exception ignored) {
            // ignore
        }
    }

    private void openHttpPush() throws Exception {
        URL url = new URL(currentUrl);
        HttpURLConnection conn = (HttpURLConnection) url.openConnection();
        conn.setRequestMethod("POST");
        conn.setDoOutput(true);
        conn.setChunkedStreamingMode(0);
        conn.setConnectTimeout(6000);
        conn.setReadTimeout(0);
        conn.setRequestProperty("Content-Type", "video/h264");
        conn.setRequestProperty("Connection", "keep-alive");
        connection = conn;
        outputStream = conn.getOutputStream();
    }

    private void drainEncoderLoop() {
        MediaCodec.BufferInfo info = new MediaCodec.BufferInfo();
        try {
            openHttpPush();
        } catch (Exception e) {
            lastError = "Error conectando push H.264 al PC: " + (e.getMessage() != null ? e.getMessage() : e.toString());
            stopAsync();
            return;
        }

        while (running.get() && codec != null) {
            try {
                int outIndex = codec.dequeueOutputBuffer(info, 25_000);
                if (outIndex >= 0) {
                    ByteBuffer buf = codec.getOutputBuffer(outIndex);
                    if (buf != null && info.size > 0 && outputStream != null) {
                        buf.position(info.offset);
                        buf.limit(info.offset + info.size);
                        byte[] chunk = new byte[info.size];
                        buf.get(chunk);

                        if ((info.flags & MediaCodec.BUFFER_FLAG_CODEC_CONFIG) != 0) {
                            lastSpsPps = chunk;
                            outputStream.write(chunk);
                            outputStream.flush();
                            bytesSent.addAndGet(chunk.length);
                        } else {
                            if ((info.flags & MediaCodec.BUFFER_FLAG_KEY_FRAME) != 0 && lastSpsPps != null) {
                                outputStream.write(lastSpsPps);
                                bytesSent.addAndGet(lastSpsPps.length);
                            }
                            outputStream.write(chunk);
                            outputStream.flush();
                            bytesSent.addAndGet(chunk.length);
                            framesSent.incrementAndGet();
                        }
                    }
                    codec.releaseOutputBuffer(outIndex, false);
                }
            } catch (Exception e) {
                if (running.get()) {
                    lastError = "Error enviando H.264: " + (e.getMessage() != null ? e.getMessage() : e.toString());
                    stopAsync();
                }
                break;
            }
        }
    }

    private void stopAsync() {
        new Thread(this::stop, "ObsCamH264Stop").start();
    }

    public synchronized void stop() {
        if (!running.getAndSet(false) && codec == null && cameraDevice == null) {
            return;
        }
        try {
            if (captureSession != null) {
                captureSession.close();
                captureSession = null;
            }
        } catch (Exception ignored) {
        }
        try {
            if (cameraDevice != null) {
                cameraDevice.close();
                cameraDevice = null;
            }
        } catch (Exception ignored) {
        }
        try {
            if (outputStream != null) {
                outputStream.close();
                outputStream = null;
            }
        } catch (Exception ignored) {
        }
        try {
            if (connection != null) {
                connection.disconnect();
                connection = null;
            }
        } catch (Exception ignored) {
        }
        try {
            if (codec != null) {
                codec.stop();
                codec.release();
                codec = null;
            }
        } catch (Exception ignored) {
        }
        try {
            if (inputSurface != null) {
                inputSurface.release();
                inputSurface = null;
            }
        } catch (Exception ignored) {
        }
        if (cameraThread != null) {
            cameraThread.quitSafely();
            cameraThread = null;
            cameraHandler = null;
        }
        encoderThread = null;
    }

    private static String okJson(String message) {
        return "{\"ok\":true,\"message\":\"" + message.replace("\"", "'") + "\"}";
    }

    private static String errorJson(String error) {
        return "{\"ok\":false,\"error\":\"" + error.replace("\"", "'") + "\"}";
    }
}
