package com.ttms.driver;

import android.content.ContentValues;
import android.content.Context;
import android.content.SharedPreferences;
import android.database.Cursor;
import android.database.sqlite.SQLiteDatabase;
import android.database.sqlite.SQLiteOpenHelper;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Date;
import java.util.List;
import java.util.Locale;
import java.util.TimeZone;

/**
 * What location sharing needs to work without the page: the driver's trips, the phone's key,
 * and the points still to be sent. Kept on the phone, so it survives a restart.
 */
class SharingStore extends SQLiteOpenHelper {

    /** A trip and when its location is shared. The key is a request id, or "trip:<id>" for a shared trip. */
    static class Trip {
        String key;
        String number;
        boolean started;
        long opensAt;
        long startBy;

        /** Started trips are shared until they are finished, others only while they may still start. */
        boolean isOpen(long now) {
            return started || (opensAt > 0 && now >= opensAt && (startBy == 0 || now <= startBy));
        }
    }

    static class Batch {
        String key;
        long lastId;
        JSONArray points = new JSONArray();
    }

    private static final int MAX_POINTS = 20000; // about 5 hours of driving without internet
    private static SharingStore instance;
    private final SharedPreferences prefs;

    static synchronized SharingStore get(Context context) {
        if (instance == null) instance = new SharingStore(context.getApplicationContext());
        return instance;
    }

    private SharingStore(Context context) {
        super(context, "ttms-sharing.db", null, 1);
        prefs = context.getSharedPreferences("ttms-sharing", Context.MODE_PRIVATE);
    }

    @Override
    public void onCreate(SQLiteDatabase db) {
        db.execSQL("CREATE TABLE points (id INTEGER PRIMARY KEY AUTOINCREMENT, trip TEXT NOT NULL, body TEXT NOT NULL)");
    }

    @Override
    public void onUpgrade(SQLiteDatabase db, int oldVersion, int newVersion) { }

    // ── The phone's key and trips ──────────────────────────────────────────

    String apiBase() { return prefs.getString("apiBase", null); }
    String phoneKey() { return prefs.getString("phoneKey", null); }
    boolean ready() { return apiBase() != null && phoneKey() != null; }

    /** Whose phone this is now. Someone else's trips and points don't stay behind. */
    void setAccess(String user, String apiBase, String phoneKey) {
        if (!user.equals(prefs.getString("user", user))) clear();
        prefs.edit().putString("user", user).putString("apiBase", apiBase).putString("phoneKey", phoneKey).putBoolean("refused", false).apply();
    }

    void setPhoneKey(String phoneKey) { prefs.edit().putString("phoneKey", phoneKey).apply(); }

    /** The server no longer accepts the key: the driver must open the app. */
    boolean refused() { return prefs.getBoolean("refused", false); }
    void setRefused(boolean refused) { prefs.edit().putBoolean("refused", refused).apply(); }

    void setTrips(JSONArray trips) { prefs.edit().putString("trips", trips.toString()).apply(); }

    List<Trip> trips() {
        List<Trip> list = new ArrayList<>();
        try {
            JSONArray all = new JSONArray(prefs.getString("trips", "[]"));
            for (int i = 0; i < all.length(); i++) {
                JSONObject o = all.getJSONObject(i);
                Trip t = new Trip();
                t.key = o.optString("trip_id", "").isEmpty() || o.isNull("trip_id") ? o.optString("request_id", "") : "trip:" + o.getString("trip_id");
                if (t.key.isEmpty()) continue;
                t.number = o.optString("request_number", "");
                t.started = "in_progress".equals(o.optString("current_status"));
                t.opensAt = parseTime(o.optString("opens_at", ""));
                t.startBy = parseTime(o.optString("start_by", ""));
                list.add(t);
            }
        } catch (JSONException ignored) { }
        return list;
    }

    /** The trip to share now: a started one first, else the one that opened first. */
    Trip openTrip(long now) {
        Trip best = null;
        for (Trip t : trips()) {
            if (!t.isOpen(now)) continue;
            if (best == null || (t.started && !best.started) || (t.started == best.started && t.opensAt < best.opensAt)) best = t;
        }
        return best;
    }

    /** When the next trip's sharing starts, or 0. */
    long nextOpening(long now) {
        long next = 0;
        for (Trip t : trips()) {
            if (!t.started && t.opensAt > now && (next == 0 || t.opensAt < next)) next = t.opensAt;
        }
        return next;
    }

    // ── What is happening, for the page ────────────────────────────────────

    void note(String name, long value) { prefs.edit().putLong(name, value).apply(); }
    long noted(String name) { return prefs.getLong(name, 0); }

    /** The driver signed out: nothing of theirs stays behind. */
    void clear() {
        prefs.edit().clear().apply();
        getWritableDatabase().delete("points", null, null);
    }

    // ── Points waiting to be sent ──────────────────────────────────────────

    void addPoint(String trip, JSONObject point) {
        SQLiteDatabase db = getWritableDatabase();
        ContentValues row = new ContentValues();
        row.put("trip", trip);
        row.put("body", point.toString());
        long id = db.insert("points", null, row);
        // Without internet for hours: the oldest points make room
        if (id > MAX_POINTS && id % 500 == 0) db.delete("points", "id <= ?", new String[] { String.valueOf(id - MAX_POINTS) });
    }

    int waiting() {
        try (Cursor c = getReadableDatabase().rawQuery("SELECT COUNT(*) FROM points", null)) {
            return c.moveToFirst() ? c.getInt(0) : 0;
        }
    }

    /** The oldest waiting points, all of one trip, or null when there are none. */
    Batch nextBatch(int max) {
        Batch batch = null;
        String sql = "SELECT id, trip, body FROM points WHERE trip = (SELECT trip FROM points ORDER BY id LIMIT 1) ORDER BY id LIMIT " + max;
        try (Cursor c = getReadableDatabase().rawQuery(sql, null)) {
            while (c.moveToNext()) {
                if (batch == null) { batch = new Batch(); batch.key = c.getString(1); }
                batch.lastId = c.getLong(0);
                try { batch.points.put(new JSONObject(c.getString(2))); } catch (JSONException ignored) { }
            }
        }
        return batch;
    }

    void sent(Batch batch) {
        getWritableDatabase().delete("points", "trip = ? AND id <= ?", new String[] { batch.key, String.valueOf(batch.lastId) });
    }

    void dropTrip(String trip) {
        getWritableDatabase().delete("points", "trip = ?", new String[] { trip });
    }

    // ── Times as the server writes them (2026-12-25T13:00:00.000Z) ─────────

    private static SimpleDateFormat format() {
        SimpleDateFormat f = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US);
        f.setTimeZone(TimeZone.getTimeZone("UTC"));
        return f;
    }

    static String writeTime(long at) { return format().format(new Date(at)); }

    static long parseTime(String text) {
        if (text == null || text.isEmpty() || "null".equals(text)) return 0;
        try {
            Date d = format().parse(text);
            return d == null ? 0 : d.getTime();
        } catch (Exception e) {
            return 0;
        }
    }
}
