package com.ttms.driver;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.NotificationManager;
import android.app.Service;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.PackageManager;
import android.content.pm.ServiceInfo;
import android.location.Location;
import android.location.LocationManager;
import android.net.ConnectivityManager;
import android.net.Network;
import android.os.Build;
import android.os.Handler;
import android.os.HandlerThread;
import android.os.IBinder;
import android.os.PowerManager;
import android.os.SystemClock;
import android.util.Log;

import androidx.core.app.ServiceCompat;
import androidx.core.content.ContextCompat;
import androidx.core.location.LocationManagerCompat;

import com.google.android.gms.location.FusedLocationProviderClient;
import com.google.android.gms.location.LocationCallback;
import com.google.android.gms.location.LocationRequest;
import com.google.android.gms.location.LocationResult;
import com.google.android.gms.location.LocationServices;
import com.google.android.gms.location.Priority;

import org.json.JSONException;
import org.json.JSONObject;

/**
 * Shares the car's location during a trip from Android itself, not from the page, so it goes on
 * while the phone is locked, another app is open, or TTMS was swiped away. It keeps the phone
 * awake for the trip, saves each point on the phone, and sends them every few seconds.
 *
 * All work happens on one thread of its own, so nothing here needs locking.
 */
public class TripLocationService extends Service {

    static final long WATCHDOG_MS = 10 * 60 * 1000;

    private static final int NOTICE = 28352;
    private static final long SEND_EVERY_MS = 15 * 1000;
    private static final long TICK_MS = 15 * 1000;
    private static final long TRIPS_EVERY_MS = 2 * 60 * 1000;
    private static final long NO_GPS_AFTER_MS = 60 * 1000;     // no position for this long: tell the driver, ask again
    private static final long OLD_FIX_MS = 2 * 60 * 1000;
    private static final long AWAKE_MS = 5 * 60 * 1000;        // renewed all the time, ends by itself if we crash
    private static final float MIN_MOVE_M = 10;                // save a point each time the car has moved this far
    private static final long STILL_EVERY_MS = 30 * 1000;      // ...and now and then while it stands still

    static volatile boolean running = false;

    private SharingStore store;
    private SharingServer server;
    private HandlerThread thread;
    private Handler worker;
    private PowerManager.WakeLock awake;
    private FusedLocationProviderClient gps;
    private LocationCallback listener;

    private SharingStore.Trip trip;      // the trip being shared
    private Location lastSaved;
    private long lastSavedAt;
    private long lastFix;                // these four in time since the phone started, which never jumps
    private long lastSend;
    private long lastTrips;
    private long lastWatchdog;
    private volatile boolean finished;   // ending on purpose
    private String shownText = "";

    static boolean canUseLocation(Context context) {
        // Not "approximate": that would show the car up to 2 km from where it is
        return ContextCompat.checkSelfPermission(context, Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED;
    }

    static boolean gpsOn(Context context) {
        LocationManager m = (LocationManager) context.getSystemService(Context.LOCATION_SERVICE);
        return m != null && LocationManagerCompat.isLocationEnabled(m);
    }

    @Override
    public IBinder onBind(Intent intent) { return null; }

    @Override
    public void onCreate() {
        super.onCreate();
        store = SharingStore.get(this);
        server = new SharingServer(store);
        gps = LocationServices.getFusedLocationProviderClient(this);
        thread = new HandlerThread("ttms-sharing");
        thread.start();
        worker = new Handler(thread.getLooper());
        PowerManager power = (PowerManager) getSystemService(Context.POWER_SERVICE);
        awake = power.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "TTMS:trip-location");
        awake.setReferenceCounted(false);
        // The GPS switch and the internet: act at once when they change
        ContextCompat.registerReceiver(this, gpsSwitch, new IntentFilter(LocationManager.MODE_CHANGED_ACTION), ContextCompat.RECEIVER_NOT_EXPORTED);
        ConnectivityManager net = (ConnectivityManager) getSystemService(Context.CONNECTIVITY_SERVICE);
        if (net != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) net.registerDefaultNetworkCallback(internet);
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        // Android closes the app if this doesn't follow within seconds, even when there is nothing to share
        if (!showNotification(getString(R.string.sharing_text))) {
            finished = true;
            TripSharing.askToOpen(this);
            TripSharing.wakeAt(this, System.currentTimeMillis() + 60 * 1000); // an alarm may start it again
            stopSelf();
            return START_NOT_STICKY;
        }
        running = true;
        finished = false;
        TripSharing.clearNotices(this);
        worker.post(() -> { startGps(); tick(); });
        return START_STICKY; // started again if Android needs the memory for a moment
    }

    private boolean showNotification(String text) {
        shownText = text;
        try {
            ServiceCompat.startForeground(this, NOTICE,
                TripSharing.notification(this, getString(R.string.sharing_title), text, true),
                Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q ? ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION : 0);
            return true;
        } catch (RuntimeException e) {
            Log.w(TripSharing.TAG, "Android refused the location service", e); // permission taken away
            return false;
        }
    }

    // ── The work, every few seconds and at each position ───────────────────

    private final Runnable tickAgain = this::tick;

    private void tick() {
        worker.removeCallbacks(tickAgain);
        if (finished) return;
        awake.acquire(AWAKE_MS);
        long now = SystemClock.elapsedRealtime();

        if (lastTrips == 0 || now - lastTrips >= TRIPS_EVERY_MS) {
            lastTrips = now;
            try { server.loadTrips(); } catch (Exception e) { Log.d(TripSharing.TAG, "Trips not loaded: " + e); }
        }
        SharingStore.Trip open = store.ready() ? store.openTrip(System.currentTimeMillis()) : null;
        if (open == null) { send(); finish(); return; }
        if (trip == null || !trip.key.equals(open.key)) lastSaved = null; // a new trip: show the car straight away
        trip = open;

        if (now - lastWatchdog >= WATCHDOG_MS / 2) {
            lastWatchdog = now;
            TripSharing.wakeAt(this, System.currentTimeMillis() + WATCHDOG_MS);
        }
        if (now - lastFix >= NO_GPS_AFTER_MS) startGps(); // some phones drop the request: ask again
        if (now - lastSend >= SEND_EVERY_MS) send();
        describe();
        worker.postDelayed(tickAgain, TICK_MS);
    }

    @SuppressLint("MissingPermission")
    private void startGps() {
        if (listener != null) gps.removeLocationUpdates(listener);
        lastFix = SystemClock.elapsedRealtime(); // counted from this request
        if (!canUseLocation(this)) return;
        listener = new LocationCallback() {
            @Override
            public void onLocationResult(LocationResult result) {
                for (Location l : result.getLocations()) onPosition(l);
            }
        };
        LocationRequest request = new LocationRequest.Builder(Priority.PRIORITY_HIGH_ACCURACY, 2000)
            .setMinUpdateIntervalMillis(1000)
            .setMaxUpdateDelayMillis(0) // one by one, not saved up while the phone sleeps
            .setWaitForAccurateLocation(false)
            .build();
        try {
            gps.requestLocationUpdates(request, listener, thread.getLooper());
        } catch (SecurityException e) {
            Log.w(TripSharing.TAG, "Location permission is off", e);
        }
    }

    private void onPosition(Location l) {
        if (finished || trip == null) return;
        lastFix = SystemClock.elapsedRealtime();
        if (lastFix - l.getElapsedRealtimeNanos() / 1000000 > OLD_FIX_MS) return; // where the car was earlier
        store.note("fixAt", System.currentTimeMillis());
        boolean first = lastSaved == null;
        if (!first && lastFix - lastSavedAt < STILL_EVERY_MS && l.distanceTo(lastSaved) < MIN_MOVE_M) return;
        lastSaved = l;
        lastSavedAt = lastFix;
        JSONObject p = new JSONObject();
        try {
            p.put("lat", l.getLatitude());
            p.put("lng", l.getLongitude());
            if (l.hasAccuracy()) p.put("accuracy", l.getAccuracy());
            if (l.hasSpeed()) p.put("speed", l.getSpeed());
            if (l.hasBearing()) p.put("heading", l.getBearing());
            p.put("recorded_at", SharingStore.writeTime(l.getTime()));
        } catch (JSONException e) {
            return;
        }
        store.addPoint(trip.key, p);
        if (first || lastFix - lastSend >= SEND_EVERY_MS) send();
    }

    private void send() {
        lastSend = SystemClock.elapsedRealtime();
        if (!store.ready()) return;
        try {
            if (server.sendPoints() && !finished) { // that trip is over: load the trips again now
                lastTrips = 0;
                worker.post(tickAgain);
            }
        } catch (Exception e) {
            Log.d(TripSharing.TAG, "Not sent, will try again: " + e); // no internet: the points wait
        }
        if (!finished) describe();
    }

    /** The notification says so when the driver has to do something. */
    private void describe() {
        String text;
        if (!canUseLocation(this)) text = getString(R.string.sharing_no_permission);
        else if (!gpsOn(this)) text = getString(R.string.sharing_gps_off);
        else if (store.refused()) text = getString(R.string.sharing_open_app);
        else text = getString(R.string.sharing_text);
        if (text.equals(shownText)) return;
        shownText = text;
        NotificationManager m = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (m != null) m.notify(NOTICE, TripSharing.notification(this, getString(R.string.sharing_title), text, true));
    }

    private final BroadcastReceiver gpsSwitch = new BroadcastReceiver() {
        @Override
        public void onReceive(Context context, Intent intent) {
            worker.post(() -> {
                if (finished) return;
                if (gpsOn(TripLocationService.this)) startGps();
                describe();
            });
        }
    };

    private final ConnectivityManager.NetworkCallback internet = new ConnectivityManager.NetworkCallback() {
        @Override
        public void onAvailable(Network network) {
            worker.post(() -> { if (!finished && trip != null) send(); });
        }
    };

    // ── The end ────────────────────────────────────────────────────────────

    /** The trip is over: stop, and set the alarm for the next one. */
    private void finish() {
        finished = true;
        running = false;
        if (listener != null) { gps.removeLocationUpdates(listener); listener = null; }
        TripSharing.wakeAt(this, store.ready() ? store.nextOpening(System.currentTimeMillis()) : 0);
        ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE);
        stopSelf();
    }

    /** Swiped away from the recent apps. Some phones then close the service too: come back in a moment. */
    @Override
    public void onTaskRemoved(Intent rootIntent) {
        if (!finished) TripSharing.wakeAt(this, System.currentTimeMillis() + 5000);
        lastWatchdog = 0;
        super.onTaskRemoved(rootIntent);
    }

    @Override
    public void onDestroy() {
        running = false;
        if (!finished) TripSharing.wakeAt(this, System.currentTimeMillis() + 5000);
        if (listener != null) gps.removeLocationUpdates(listener);
        try { unregisterReceiver(gpsSwitch); } catch (IllegalArgumentException ignored) { }
        ConnectivityManager net = (ConnectivityManager) getSystemService(Context.CONNECTIVITY_SERVICE);
        if (net != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
            try { net.unregisterNetworkCallback(internet); } catch (IllegalArgumentException ignored) { }
        }
        thread.quitSafely();
        if (awake.isHeld()) awake.release();
        super.onDestroy();
    }
}
