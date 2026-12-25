package com.ttms.driver;

import android.Manifest;
import android.annotation.SuppressLint;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.PowerManager;
import android.provider.Settings;

import androidx.core.app.NotificationManagerCompat;
import androidx.core.content.ContextCompat;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

/**
 * TTMS driver app helper: reports the phone's setup for background trip tracking and
 * opens the right settings screens (location, notifications, battery, autostart).
 */
@CapacitorPlugin(
    name = "TtmsDevice",
    permissions = {
        @Permission(alias = "location", strings = { Manifest.permission.ACCESS_COARSE_LOCATION, Manifest.permission.ACCESS_FINE_LOCATION }),
        @Permission(alias = "notifications", strings = { "android.permission.POST_NOTIFICATIONS" })
    }
)
public class TtmsDevicePlugin extends Plugin {

    private boolean granted(String permission) {
        return ContextCompat.checkSelfPermission(getContext(), permission) == PackageManager.PERMISSION_GRANTED;
    }

    private boolean backgroundLocationGranted() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return granted(Manifest.permission.ACCESS_FINE_LOCATION);
        return granted(Manifest.permission.ACCESS_BACKGROUND_LOCATION);
    }

    private boolean ignoringBatteryOptimizations() {
        PowerManager pm = (PowerManager) getContext().getSystemService(Context.POWER_SERVICE);
        return pm != null && pm.isIgnoringBatteryOptimizations(getContext().getPackageName());
    }

    @PluginMethod
    public void status(PluginCall call) {
        boolean location = granted(Manifest.permission.ACCESS_FINE_LOCATION);
        boolean background = backgroundLocationGranted();
        boolean notifications = NotificationManagerCompat.from(getContext()).areNotificationsEnabled();
        boolean battery = ignoringBatteryOptimizations();

        JSArray missing = new JSArray();
        if (!location) missing.put("location");
        if (!background) missing.put("backgroundLocation");
        if (!notifications) missing.put("notifications");
        if (!battery) missing.put("battery");

        JSObject ret = new JSObject();
        ret.put("location", location ? "granted" : (getPermissionState("location") == PermissionState.DENIED ? "denied" : "prompt"));
        ret.put("backgroundLocation", background);
        ret.put("notifications", notifications);
        ret.put("ignoringBatteryOptimizations", battery);
        ret.put("missing", missing);
        ret.put("locationEnabled", TripLocationService.gpsOn(getContext()));
        ret.put("manufacturer", Build.MANUFACTURER);
        ret.put("model", Build.MODEL);
        ret.put("androidVersion", Build.VERSION.RELEASE);
        try {
            PackageInfo info = getContext().getPackageManager().getPackageInfo(getContext().getPackageName(), 0);
            ret.put("appVersion", info.versionName);
            ret.put("appBuild", Build.VERSION.SDK_INT >= Build.VERSION_CODES.P ? info.getLongVersionCode() : info.versionCode);
        } catch (Exception ignored) { }
        call.resolve(ret);
    }

    @PluginMethod
    public void requestLocation(PluginCall call) {
        if (granted(Manifest.permission.ACCESS_FINE_LOCATION)) { status(call); return; }
        if (getPermissionState("location") == PermissionState.DENIED) { openAppDetails(); call.resolve(); return; }
        requestPermissionForAlias("location", call, "afterPermission");
    }

    @PluginMethod
    public void requestNotifications(PluginCall call) {
        if (NotificationManagerCompat.from(getContext()).areNotificationsEnabled()) { status(call); return; }
        if (Build.VERSION.SDK_INT >= 33 && getPermissionState("notifications") != PermissionState.DENIED) {
            requestPermissionForAlias("notifications", call, "afterPermission");
            return;
        }
        Intent intent = new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS)
            .putExtra(Settings.EXTRA_APP_PACKAGE, getContext().getPackageName());
        start(intent);
        call.resolve();
    }

    @PermissionCallback
    private void afterPermission(PluginCall call) {
        status(call);
    }

    /** Android only lets "Allow all the time" be chosen on the app's settings screen. */
    @PluginMethod
    public void requestBackgroundLocation(PluginCall call) {
        openAppDetails();
        call.resolve();
    }

    @SuppressLint("BatteryLife")
    @PluginMethod
    public void requestIgnoreBatteryOptimizations(PluginCall call) {
        if (!ignoringBatteryOptimizations()) {
            Intent ask = new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS)
                .setData(Uri.parse("package:" + getContext().getPackageName()));
            if (!start(ask)) start(new Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS));
        }
        call.resolve();
    }

    /** Phone brands put "Autostart" in different places: try each known screen. */
    @PluginMethod
    public void openAutostartSettings(PluginCall call) {
        String[][] screens = {
            { "com.miui.securitycenter", "com.miui.permcenter.autostart.AutoStartManagementActivity" },
            { "com.letv.android.letvsafe", "com.letv.android.letvsafe.AutobootManageActivity" },
            { "com.huawei.systemmanager", "com.huawei.systemmanager.startupmgr.ui.StartupNormalAppListActivity" },
            { "com.huawei.systemmanager", "com.huawei.systemmanager.optimize.process.ProtectActivity" },
            { "com.coloros.safecenter", "com.coloros.safecenter.permission.startup.StartupAppListActivity" },
            { "com.coloros.safecenter", "com.coloros.safecenter.startupapp.StartupAppListActivity" },
            { "com.oppo.safe", "com.oppo.safe.permission.startup.StartupAppListActivity" },
            { "com.iqoo.secure", "com.iqoo.secure.ui.phoneoptimize.AddWhiteListActivity" },
            { "com.iqoo.secure", "com.iqoo.secure.ui.phoneoptimize.BgStartUpManager" },
            { "com.vivo.permissionmanager", "com.vivo.permissionmanager.activity.BgStartUpManagerActivity" },
            { "com.asus.mobilemanager", "com.asus.mobilemanager.entry.FunctionActivity" },
            { "com.oneplus.security", "com.oneplus.security.chainlaunch.view.ChainLaunchAppListActivity" },
            { "com.samsung.android.lool", "com.samsung.android.sm.ui.battery.BatteryActivity" },
        };
        for (String[] screen : screens) {
            Intent intent = new Intent().setComponent(new ComponentName(screen[0], screen[1]));
            if (start(intent)) { call.resolve(); return; }
        }
        openAppDetails();
        call.resolve();
    }

    // ── Location sharing, done by Android itself (TripLocationService) ──────

    /** Takes over the driver's trips, and the key to send their locations with. */
    @PluginMethod
    public void shareTrips(PluginCall call) {
        JSArray trips = call.getArray("trips");
        String user = call.getString("user");
        String key = call.getString("phoneKey");
        String apiBase = call.getString("apiBase");
        if (trips == null || user == null || key == null || apiBase == null) {
            call.reject("user, phoneKey, apiBase and trips are required");
            return;
        }
        SharingStore store = SharingStore.get(getContext());
        store.setAccess(user, apiBase, key);
        store.setTrips(trips);
        TripSharing.sync(getContext());
        sharingState(call);
    }

    /** The driver signed out, or someone else signed in: stop, and keep nothing. */
    @PluginMethod
    public void stopSharing(PluginCall call) {
        SharingStore.get(getContext()).clear();
        TripSharing.sync(getContext());
        call.resolve();
    }

    @PluginMethod
    public void sharingState(PluginCall call) {
        SharingStore store = SharingStore.get(getContext());
        JSObject ret = new JSObject();
        ret.put("refused", store.refused());
        ret.put("running", TripLocationService.running);
        ret.put("gpsOn", TripLocationService.gpsOn(getContext()));
        ret.put("fixAt", store.noted("fixAt"));
        ret.put("sentAt", store.noted("sentAt"));
        ret.put("waiting", store.waiting());
        call.resolve(ret);
    }

    @PluginMethod
    public void openLocationSettings(PluginCall call) {
        start(new Intent(Settings.ACTION_LOCATION_SOURCE_SETTINGS));
        call.resolve();
    }

    /** Opens a web address in the phone's browser (the app itself can't download APK updates). */
    @PluginMethod
    public void openInBrowser(PluginCall call) {
        String url = call.getString("url");
        if (url == null || !(url.startsWith("https://") || url.startsWith("http://"))) {
            call.reject("A web address is required");
            return;
        }
        if (start(new Intent(Intent.ACTION_VIEW, Uri.parse(url)))) call.resolve();
        else call.reject("No browser found");
    }

    @PluginMethod
    public void openAppSettings(PluginCall call) {
        openAppDetails();
        call.resolve();
    }

    private void openAppDetails() {
        start(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS)
            .setData(Uri.parse("package:" + getContext().getPackageName())));
    }

    private boolean start(Intent intent) {
        try {
            // Android 11+ hides other apps' screens from lookups, so just try to open it
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            return true;
        } catch (Exception e) {
            return false;
        }
    }
}
