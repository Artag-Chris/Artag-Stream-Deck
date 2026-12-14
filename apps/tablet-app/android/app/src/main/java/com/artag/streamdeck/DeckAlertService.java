package com.artag.streamdeck;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.media.RingtoneManager;
import android.os.Build;
import android.os.IBinder;
import androidx.core.app.NotificationCompat;
import org.json.JSONObject;
import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;

public class DeckAlertService extends Service {
    public static final String CHANNEL_SERVICE = "artag_bg_service";
    public static final String CHANNEL_ALERTS = "artag_task_alerts";
    public static final String EXTRA_HTTP_BASE = "http_base";
    public static final String EXTRA_TOKEN = "token";

    private static final int FOREGROUND_ID = 1001;
    private ScheduledExecutorService scheduler;
    private volatile String httpBase = "";
    private volatile String token = "";
    private volatile String lastNotifId = "";
    private volatile String lastPromptId = "";
    private volatile String lastSteamDlId = "";

    public static void ensureChannels(Context ctx) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;

        NotificationChannel bg = new NotificationChannel(
            CHANNEL_SERVICE,
            "Conexión en segundo plano",
            NotificationManager.IMPORTANCE_LOW
        );
        bg.setDescription("Mantiene la escucha de tareas terminadas en tu PC");
        nm.createNotificationChannel(bg);

        NotificationChannel alerts = new NotificationChannel(
            CHANNEL_ALERTS,
            "Tareas terminadas (Antigravity)",
            NotificationManager.IMPORTANCE_HIGH
        );
        alerts.setDescription("Alertas con sonido y vibración cuando termina una tarea");
        alerts.enableVibration(true);
        alerts.setVibrationPattern(new long[]{0, 180, 100, 220});
        nm.createNotificationChannel(alerts);
    }

    public static void showTaskNotification(Context ctx, String title, String body) {
        ensureChannels(ctx);
        NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;

        Intent openIntent = new Intent(ctx, MainActivity.class);
        openIntent.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent pi = PendingIntent.getActivity(
            ctx,
            0,
            openIntent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        Notification notif = new NotificationCompat.Builder(ctx, CHANNEL_ALERTS)
            .setSmallIcon(R.mipmap.ic_launcher)
            .setContentTitle("✅ " + (title != null && !title.isEmpty() ? title : "Tarea terminada"))
            .setContentText(body != null && !body.isEmpty() ? body : "Toca para abrir Artag Stream Deck")
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setDefaults(NotificationCompat.DEFAULT_ALL)
            .setSound(RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION))
            .setAutoCancel(true)
            .setContentIntent(pi)
            .build();

        nm.notify((int) (System.currentTimeMillis() % 100000), notif);
    }

    @Override
    public void onCreate() {
        super.onCreate();
        ensureChannels(this);
        scheduler = Executors.newSingleThreadScheduledExecutor();
        scheduler.scheduleWithFixedDelay(this::pollServerForAlerts, 4, 4, TimeUnit.SECONDS);
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent != null) {
            String base = intent.getStringExtra(EXTRA_HTTP_BASE);
            String tok = intent.getStringExtra(EXTRA_TOKEN);
            if (base != null) this.httpBase = base;
            if (tok != null) this.token = tok;
        }

        Intent openIntent = new Intent(this, MainActivity.class);
        PendingIntent pi = PendingIntent.getActivity(
            this,
            0,
            openIntent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        Notification ongoing = new NotificationCompat.Builder(this, CHANNEL_SERVICE)
            .setSmallIcon(R.mipmap.ic_launcher)
            .setContentTitle("Artag Stream Deck")
            .setContentText("Escuchando alertas de Antigravity en segundo plano")
            .setOngoing(true)
            .setSilent(true)
            .setContentIntent(pi)
            .build();

        startForeground(FOREGROUND_ID, ongoing);
        return START_STICKY;
    }

    private void pollServerForAlerts() {
        String base = this.httpBase;
        String tok = this.token;
        if (base == null || base.isEmpty() || tok == null || tok.isEmpty()) return;

        HttpURLConnection conn = null;
        try {
            URL url = new URL(base + "/api/modules");
            conn = (HttpURLConnection) url.openConnection();
            conn.setRequestMethod("GET");
            conn.setConnectTimeout(4000);
            conn.setReadTimeout(4000);
            conn.setRequestProperty("Authorization", "Bearer " + tok);

            if (conn.getResponseCode() != 200) return;

            BufferedReader br = new BufferedReader(new InputStreamReader(conn.getInputStream()));
            StringBuilder sb = new StringBuilder();
            String line;
            while ((line = br.readLine()) != null) sb.append(line);
            br.close();

            JSONObject root = new JSONObject(sb.toString());
            JSONObject states = root.optJSONObject("states");
            if (states == null) return;

            JSONObject steam = states.optJSONObject("steam");
            if (steam != null) {
                JSONObject dlNotif = steam.optJSONObject("lastDownloadNotification");
                if (dlNotif != null) {
                    String dlId = dlNotif.optString("id", "");
                    if (!dlId.isEmpty()) {
                        if (lastSteamDlId.isEmpty()) {
                            lastSteamDlId = dlId;
                        } else if (!dlId.equals(lastSteamDlId)) {
                            lastSteamDlId = dlId;
                            String gameName = dlNotif.optString("gameName", "Juego de Steam");
                            showTaskNotification(
                                this,
                                "🎮 Descarga completada: " + gameName,
                                "Ya está instalado en Steam y listo para jugar."
                            );
                        }
                    }
                }
            }

            JSONObject ag = states.optJSONObject("antigravity");
            if (ag == null) return;

            JSONObject pending = ag.optJSONObject("pendingPrompt");
            if (pending != null) {
                String pId = pending.optString("id", "");
                if (!pId.isEmpty() && !pId.equals(lastPromptId)) {
                    lastPromptId = pId;
                    String pTitle = pending.optString("title", "Acción requerida en Antigravity");
                    String pDetail = pending.optString("detail", "Toca para elegir una opción");
                    showTaskNotification(this, "⚡ " + pTitle, pDetail);
                }
            }

            JSONObject notif = ag.optJSONObject("lastNotification");
            if (notif == null) return;

            String id = notif.optString("id", "");
            if (id.isEmpty()) return;

            if (lastNotifId.isEmpty()) {
                // Primera lectura: sincronizar sin disparar alerta vieja
                lastNotifId = id;
                return;
            }

            if (!id.equals(lastNotifId)) {
                lastNotifId = id;
                String title = notif.optString("title", "Tarea terminada");
                String summary = notif.optString("summary", "Antigravity finalizó tu tarea.");
                showTaskNotification(this, title, summary);
            }
        } catch (Exception ignored) {
            // PC offline o sin red temporalmente
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    @Override
    public void onDestroy() {
        if (scheduler != null) scheduler.shutdownNow();
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
