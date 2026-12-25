package com.ttms.driver;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;

/** The two calls the phone makes to our server by itself, with its own key. */
class SharingServer {

    static final int MAX_BATCH = 500;
    private static final int TIMEOUT_MS = 20000; // the free server needs a moment to wake up

    private final SharingStore store;

    SharingServer(SharingStore store) { this.store = store; }

    /** Sends the waiting points. True if the server said that a trip's sharing has ended. */
    boolean sendPoints() throws IOException {
        SharingStore.Batch batch;
        boolean ended = false;
        while ((batch = store.nextBatch(MAX_BATCH)) != null) {
            JSONObject body = new JSONObject();
            try {
                if (batch.key.startsWith("trip:")) body.put("trip_id", batch.key.substring(5));
                else body.put("request_id", batch.key);
                body.put("points", batch.points);
            } catch (JSONException e) {
                store.sent(batch);
                continue;
            }
            int status = call("POST", "/tracking/points", body, null);
            if (status >= 200 && status < 300) {
                store.sent(batch);
                store.note("sentAt", System.currentTimeMillis());
            } else if (status == 403 || status == 404 || status == 409) {
                store.dropTrip(batch.key); // finished, cancelled, or given to another driver
                ended = true;
            } else if (status == 400) {
                store.sent(batch); // the same points would be refused for ever
            } else {
                break; // 401: the driver must open the app. Anything else: try again later
            }
        }
        return ended;
    }

    /** Loads the driver's trips again. False if the server couldn't be asked. */
    boolean loadTrips() throws IOException {
        JSONObject[] answer = new JSONObject[1];
        int status = call("GET", "/tracking/my-schedule", null, answer);
        if (status == 403) { store.setTrips(new JSONArray()); return true; }
        if (status != 200 || answer[0] == null || !answer[0].optBoolean("success")) return false;
        store.setTrips(answer[0].optJSONArray("trips") == null ? new JSONArray() : answer[0].optJSONArray("trips"));
        JSONObject renewed = answer[0].optJSONObject("phone_key");
        if (renewed != null && !renewed.optString("key").isEmpty()) store.setPhoneKey(renewed.optString("key"));
        return true;
    }

    private int call(String method, String path, JSONObject body, JSONObject[] answer) throws IOException {
        String key = store.phoneKey();
        HttpURLConnection http = (HttpURLConnection) new URL(store.apiBase() + path).openConnection();
        try {
            http.setRequestMethod(method);
            http.setConnectTimeout(TIMEOUT_MS);
            http.setReadTimeout(TIMEOUT_MS);
            http.setUseCaches(false);
            http.setRequestProperty("Authorization", "Bearer " + key);
            http.setRequestProperty("User-Agent", "TTMSDriverApp");
            if (body != null) {
                byte[] bytes = body.toString().getBytes(StandardCharsets.UTF_8);
                http.setDoOutput(true);
                http.setRequestProperty("Content-Type", "application/json");
                http.setFixedLengthStreamingMode(bytes.length);
                try (OutputStream out = http.getOutputStream()) { out.write(bytes); }
            }
            int status = http.getResponseCode();
            String text = read(status < 400 ? http.getInputStream() : http.getErrorStream());
            if (answer != null) {
                try { answer[0] = new JSONObject(text); } catch (JSONException ignored) { }
            }
            // Only for the key this call used: the page may have saved a new one meanwhile
            if (key != null && key.equals(store.phoneKey())) store.setRefused(status == 401);
            return status;
        } finally {
            http.disconnect();
        }
    }

    private static String read(InputStream in) throws IOException {
        if (in == null) return "";
        try (InputStream from = in) {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] part = new byte[8192];
            int n;
            while ((n = from.read(part)) > 0) out.write(part, 0, n);
            return out.toString("UTF-8");
        }
    }
}
