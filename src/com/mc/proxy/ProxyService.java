package com.mc.proxy;

import android.app.Notification;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import android.os.IBinder;

/** 前台服务：保证退出界面后 Node 代理继续运行。兼容 API 21+（用反射适配 8.0 通知渠道）。 */
public class ProxyService extends Service {

    public static final String ACTION_START = "com.mc.proxy.START";
    public static final String ACTION_STOP = "com.mc.proxy.STOP";
    private static final String CHANNEL = "mcloud_proxy";
    private static final int ANDROID_O = 26;

    @Override
    public void onCreate() {
        super.onCreate();
        Core.init(this);
        if (Build.VERSION.SDK_INT >= ANDROID_O) createChannelCompat();
    }

    private void createChannelCompat() {
        try {
            Class<?> nc = Class.forName("android.app.NotificationChannel");
            Object channel = nc.getConstructor(String.class, CharSequence.class, int.class)
                    .newInstance(CHANNEL, "王靖博网关", 2); // IMPORTANCE_LOW
            NotificationManager nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
            nm.getClass().getMethod("createNotificationChannel", nc).invoke(nm, channel);
        } catch (Exception ignored) {
        }
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        String action = intent == null ? ACTION_START : intent.getAction();
        if (ACTION_STOP.equals(action)) {
            Core.stop();
            stopForeground(true);
            stopSelf();
        } else {
            Core.start();
            startForeground(1001, notification());
        }
        return START_STICKY;
    }

    private Notification notification() {
        Intent open = new Intent(this, MainActivity.class);
        int flags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= 23) flags |= PendingIntent.FLAG_IMMUTABLE;
        PendingIntent pi = PendingIntent.getActivity(this, 0, open, flags);
        Intent stop = new Intent(this, StopReceiver.class);
        PendingIntent sp = PendingIntent.getBroadcast(this, 0, stop, flags);

        Notification.Builder b = null;
        if (Build.VERSION.SDK_INT >= ANDROID_O) {
            try {
                b = (Notification.Builder) Notification.Builder.class
                        .getConstructor(Context.class, String.class).newInstance(this, CHANNEL);
            } catch (Exception ignored) {
            }
        }
        if (b == null) b = new Notification.Builder(this);
        b.setSmallIcon(android.R.drawable.stat_sys_upload_done)
                .setContentTitle("王靖博网关运行中")
                .setContentText("OpenAI 兼容代理已启动 · 点击管理")
                .setContentIntent(pi)
                .setOngoing(true)
                .addAction(android.R.drawable.ic_delete, "停止", sp);
        return b.build();
    }

    @Override
    public IBinder onBind(Intent intent) { return null; }

    public static void start(Context c) {
        Intent i = new Intent(c, ProxyService.class);
        i.setAction(ACTION_START);
        if (Build.VERSION.SDK_INT >= ANDROID_O) {
            try {
                Context.class.getMethod("startForegroundService", Intent.class).invoke(c, i);
                return;
            } catch (Exception ignored) {
            }
        }
        c.startService(i);
    }

    public static void stop(Context c) {
        Intent i = new Intent(c, ProxyService.class);
        i.setAction(ACTION_STOP);
        c.startService(i);
    }

    public static class StopReceiver extends BroadcastReceiver {
        @Override
        public void onReceive(Context context, Intent intent) {
            Core.init(context);
            Core.stop();
            stop(context);
        }
    }
}
