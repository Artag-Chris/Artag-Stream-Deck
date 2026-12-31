package com.artag.streamdeck;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.IBinder;
import android.os.PowerManager;
import androidx.annotation.Nullable;
import androidx.core.app.NotificationCompat;

/**
 * Foreground Service keeping the native Camera2 + MediaCodec H.264 stream alive
 * even when the screen is off or the app is in the background.
 */
public class ObsCamService extends Service {
    public static final String CHANNEL_ID = "artag_obs_cam";
    private static final int NOTIFICATION_ID = 4301;

    public static final String ACTION_START = "com.artag.streamdeck.OBSCAM_START";
    public static final String ACTION_STOP = "com.artag.streamdeck.OBSCAM_STOP";
    public static final String ACTION_TORCH = "com.artag.streamdeck.OBSCAM_TORCH";

    public static final String EXTRA_PUSH_URL = "pushUrl";
    public static final String EXTRA_FACING = "facing";
    public static final String EXTRA_WIDTH = "width";
    public static final String EXTRA_HEIGHT = "height";
    public static final String EXTRA_FPS = "fps";
    public static final String EXTRA_BITRATE = "bitrateBps";
    public static final String EXTRA_TORCH = "torch";

    private static H264HardwareEncoder sharedEncoder;
    private PowerManager.WakeLock wakeLock;

    private static synchronized H264HardwareEncoder getEncoder(Context context) {
        if (sharedEncoder == null) {
            sharedEncoder = new H264HardwareEncoder(context.getApplicationContext());
        }
        return sharedEncoder;
    }

    public static synchronized String getStatusJsonStatic() {
        if (sharedEncoder == null) {
            return "{\"running\":false,\"framesSent\":0,\"bytesSent\":0}";
        }
        return sharedEncoder.getStatusJson();
    }

    public static synchronized void setTorchStatic(boolean enabled) {
        if (sharedEncoder != null) {
            sharedEncoder.setTorch(enabled);
        }
    }

    public static void ensureChannel(Context context) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationManager nm = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm == null) return;
            NotificationChannel ch = new NotificationChannel(
                CHANNEL_ID,
                "Cámara OBS Nativa (H.264)",
                NotificationManager.IMPORTANCE_LOW
            );
            ch.setDescription("Mantiene la transmisión H.264 activa con pantalla apagada");
            ch.setShowBadge(false);
            nm.createNotificationChannel(ch);
        }
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent == null) {
            return START_NOT_STICKY;
        }
        String action = intent.getAction();
        if (ACTION_STOP.equals(action)) {
            stopStreaming();
            stopSelf();
            return START_NOT_STICKY;
        }
        if (ACTION_TORCH.equals(action)) {
            boolean enabled = intent.getBooleanExtra(EXTRA_TORCH, false);
            getEncoder(this).setTorch(enabled);
            return START_STICKY;
        }
        if (ACTION_START.equals(action)) {
            ensureChannel(this);
            String pushUrl = intent.getStringExtra(EXTRA_PUSH_URL);
            String facing = intent.getStringExtra(EXTRA_FACING);
            int width = intent.getIntExtra(EXTRA_WIDTH, 1280);
            int height = intent.getIntExtra(EXTRA_HEIGHT, 720);
            int fps = intent.getIntExtra(EXTRA_FPS, 24);
            int bitrateBps = intent.getIntExtra(EXTRA_BITRATE, 4_000_000);

            String label = width + "×" + height + " @ " + fps + " fps";
            Notification notif = buildNotification(label);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                startForeground(
                    NOTIFICATION_ID,
                    notif,
                    ServiceInfo.FOREGROUND_SERVICE_TYPE_CAMERA
                );
            } else {
                startForeground(NOTIFICATION_ID, notif);
            }
            acquireWakeLock();
            getEncoder(this).start(pushUrl, facing, width, height, fps, bitrateBps);
        }
        return START_STICKY;
    }

    private Notification buildNotification(String subtitle) {
        Intent openIntent = new Intent(this, MainActivity.class);
        openIntent.addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        int piFlags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            piFlags |= PendingIntent.FLAG_IMMUTABLE;
        }
        PendingIntent contentIntent = PendingIntent.getActivity(this, 0, openIntent, piFlags);

        Intent stopIntent = new Intent(this, ObsCamService.class);
        stopIntent.setAction(ACTION_STOP);
        PendingIntent stopPending = PendingIntent.getService(this, 1, stopIntent, piFlags);

        return new NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(android.R.drawable.presence_video_online)
            .setContentTitle("Artag Cámara OBS activa (H.264)")
            .setContentText(subtitle + " • sigue activa con pantalla apagada")
            .setOngoing(true)
            .setContentIntent(contentIntent)
            .addAction(android.R.drawable.ic_menu_close_clear_cancel, "Detener", stopPending)
            .build();
    }

    private void acquireWakeLock() {
        try {
            if (wakeLock == null) {
                PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
                if (pm != null) {
                    wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "ArtagStreamDeck:ObsCam");
                    wakeLock.setReferenceCounted(false);
                }
            }
            if (wakeLock != null && !wakeLock.isHeld()) {
                wakeLock.acquire(6 * 60 * 60 * 1000L); // up to 6h safety cap
            }
        } catch (Exception ignored) {
            // ignore
        }
    }

    private void releaseWakeLock() {
        try {
            if (wakeLock != null && wakeLock.isHeld()) {
                wakeLock.release();
            }
        } catch (Exception ignored) {
            // ignore
        }
    }

    private void stopStreaming() {
        if (sharedEncoder != null) {
            sharedEncoder.stop();
        }
        releaseWakeLock();
        stopForeground(STOP_FOREGROUND_REMOVE);
    }

    @Override
    public void onDestroy() {
        stopStreaming();
        super.onDestroy();
    }

    @Nullable
    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
