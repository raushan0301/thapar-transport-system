package com.ttms.driver;

import android.app.AlarmManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.graphics.Color;
import android.os.Build;
import android.util.Log;

import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.content.ContextCompat;

/**
 * Decides when the location service must run, and wakes the phone for it: at the time a
 * trip's sharing starts, after a restart, and shortly after a phone has closed the app.
 */
class TripSharing {

    static final String TAG = "TtmsSharing";
    // The app has one notification category, shared with the trip reminders
    static final String CHANNEL = "com.equimaps.capacitor_background_geolocation";
    private static final int TAP_NOTICE = 28353;
    private static final int ALARM = 28354;

    /** Starts the service if a trip's location should be shared now, and sets the next alarm. */
    static void sync(Context context) {
        SharingStore store = SharingStore.get(context);
        long now = System.currentTimeMillis();
        boolean open = store.ready() && store.openTrip(now) != null;
        if (open) start(context);
        else if (TripLocationService.running) context.startService(new Intent(context, TripLocationService.class)); // ends itself
        // While sharing the service moves this alarm on itself, so it only rings if the service has died
        wakeAt(context, open ? now + TripLocationService.WATCHDOG_MS : store.ready() ? store.nextOpening(now) : 0);
    }

    private static void start(Context context) {
        if (!TripLocationService.canUseLocation(context)) { askToOpen(context); return; }
        try {
            ContextCompat.startForegroundService(context, new Intent(context, TripLocationService.class));
        } catch (RuntimeException e) {
            // Android 12+ refuses this for an app that is not left out of battery saving
            Log.w(TAG, "Could not start sharing in the background", e);
            askToOpen(context);
        }
    }

    /** One alarm for the whole app. 0 cancels it. */
    static void wakeAt(Context context, long at) {
        AlarmManager alarms = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
        if (alarms == null) return;
        PendingIntent ring = PendingIntent.getBroadcast(context, ALARM,
            new Intent(context, TripAlarmReceiver.class).setAction("com.ttms.driver.WAKE"),
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        if (at <= 0) { alarms.cancel(ring); return; }
        boolean exact = Build.VERSION.SDK_INT < Build.VERSION_CODES.S || alarms.canScheduleExactAlarms();
        try {
            if (exact) alarms.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, ring);
            else alarms.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, ring);
        } catch (SecurityException e) {
            alarms.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, ring);
        }
    }

    // ── Notifications ──────────────────────────────────────────────────────

    static Notification notification(Context context, String title, String text, boolean ongoing) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationManager manager = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
            NotificationChannel channel = new NotificationChannel(CHANNEL,
                context.getString(R.string.capacitor_background_geolocation_notification_channel_name), NotificationManager.IMPORTANCE_DEFAULT);
            channel.setSound(null, null);
            channel.enableVibration(false);
            channel.enableLights(false);
            manager.createNotificationChannel(channel); // already there: only the name is updated
        }
        PendingIntent open = PendingIntent.getActivity(context, 0,
            new Intent(context, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP),
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        return new NotificationCompat.Builder(context, CHANNEL)
            .setSmallIcon(R.drawable.ic_tracking)
            .setColor(Color.parseColor("#1e3a8a"))
            .setContentTitle(title)
            .setContentText(text)
            .setStyle(new NotificationCompat.BigTextStyle().bigText(text))
            .setContentIntent(open)
            .setOngoing(ongoing)
            .setAutoCancel(!ongoing)
            .setOnlyAlertOnce(true)
            .setPriority(NotificationCompat.PRIORITY_DEFAULT)
            .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
            .build();
    }

    /** The phone won't let sharing start by itself: one tap does it. */
    static void askToOpen(Context context) {
        show(context, TAP_NOTICE, "Your trip needs your location", "Tap to open TTMS and start sharing your location.");
    }

    static void show(Context context, int id, String title, String text) {
        try {
            NotificationManagerCompat.from(context).notify(id, notification(context, title, text, false));
        } catch (SecurityException ignored) { /* notifications are off */ }
    }

    static void clearNotices(Context context) {
        NotificationManagerCompat.from(context).cancel(TAP_NOTICE);
    }
}
