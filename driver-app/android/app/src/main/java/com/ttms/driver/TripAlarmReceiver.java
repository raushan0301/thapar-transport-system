package com.ttms.driver;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** Rings when a trip's sharing starts, after the phone restarts, and after an app update. */
public class TripAlarmReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        TripSharing.sync(context);
    }
}
