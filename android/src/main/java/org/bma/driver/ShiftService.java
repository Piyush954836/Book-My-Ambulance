package org.bma.driver;

import android.app.*;
import android.content.Intent;
import android.location.*;
import android.os.*;
import java.util.concurrent.*;
import org.json.*;

public final class ShiftService extends Service implements LocationListener {
    private static final int STATE = 1, OFFER = 2, STOPPED = 3;
    static volatile boolean running;
    static volatile String status = "Tracking stopped";
    static volatile JSONObject shift;
    private final ScheduledExecutorService worker = Executors.newSingleThreadScheduledExecutor();
    private volatile Location latest;
    private volatile boolean closed;
    private LocationManager gps;
    private NotificationManager messages;
    private long sentFix, previousOffer;
    private String token;

    public IBinder onBind(Intent i) { return null; }

    public void onCreate() {
        super.onCreate();
        gps = getSystemService(LocationManager.class);
        messages = getSystemService(NotificationManager.class);
        messages.cancel(STOPPED);
        messages.createNotificationChannel(new NotificationChannel("tracking", "Shift tracking", NotificationManager.IMPORTANCE_LOW));
        messages.createNotificationChannel(new NotificationChannel("offers", "Incoming jobs", NotificationManager.IMPORTANCE_HIGH));
        status = "Checking shift and location";
        startForeground(STATE, notice(status, false));
    }

    private Notification notice(String text, boolean urgent) {
        PendingIntent open = PendingIntent.getActivity(this, 0,
            new Intent(this, DriverActivity.class).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP),
            PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        return new Notification.Builder(this, urgent ? "offers" : "tracking")
            .setSmallIcon(android.R.drawable.ic_menu_mylocation)
            .setContentTitle(urgent ? "BMA · Driver alert" : "BMA · Shift tracking")
            .setContentText(text).setContentIntent(open).setOngoing(!urgent)
            .setOnlyAlertOnce(!urgent).setVisibility(Notification.VISIBILITY_PRIVATE).build();
    }

    public int onStartCommand(Intent intent, int flags, int id) {
        if (running) return START_NOT_STICKY;
        token = intent.getStringExtra("token");
        if (token == null) { stopSelf(); return START_NOT_STICKY; }
        try {
            gps.requestLocationUpdates(LocationManager.GPS_PROVIDER, 4500, 0, this);
            if (gps.getAllProviders().contains(LocationManager.NETWORK_PROVIDER))
                gps.requestLocationUpdates(LocationManager.NETWORK_PROVIDER, 5000, 0, this);
            running = true;
            worker.scheduleWithFixedDelay(this::sync, 0, 5, TimeUnit.SECONDS);
        } catch (SecurityException | IllegalArgumentException e) {
            status = "Tracking stopped. Check location permissions.";
            stopSelf();
        }
        return START_NOT_STICKY;
    }

    public void onLocationChanged(Location point) {
        if (point.hasAccuracy() && point.getAccuracy() <= 100 && !point.isFromMockProvider())
            latest = point;
    }
    public void onStatusChanged(String provider, int status, Bundle extras) {}
    public void onProviderEnabled(String provider) {}
    public void onProviderDisabled(String provider) { latest = null; }

    private void update(String text) {
        if (!closed && !text.equals(status)) {
            status = text;
            messages.notify(STATE, notice(text, false));
        }
    }

    private void sync() {
        try {
            JSONObject data = Api.call(this, "driver/me", token, null);
            if (closed) return;
            shift = data;
            if (!data.getBoolean("on_shift")) {
                status = "Shift ended";
                stopSelf();
                return;
            }
            JSONArray offers = data.getJSONArray("offers");
            if (offers.length() == 0) messages.cancel(OFFER);
            else {
                long id = offers.getJSONObject(0).getLong("offer_id");
                if (id != previousOffer) {
                    previousOffer = id;
                    messages.notify(OFFER, notice("Open BMA to review this request", true));
                }
            }
            Location point = latest;
            if (point == null || SystemClock.elapsedRealtimeNanos() - point.getElapsedRealtimeNanos() > 15000000000L) {
                update("No fresh GPS. Check location settings.");
                return;
            }
            if (sentFix == point.getElapsedRealtimeNanos()) return;
            Api.call(this, "driver/location", token, new JSONObject()
                .put("lat", point.getLatitude()).put("lng", point.getLongitude()).put("accuracy", point.getAccuracy()));
            sentFix = point.getElapsedRealtimeNanos();
            update("Location shared while on shift");
        } catch (Api.Failure e) {
            if (e.code == 401 || e.code == 403 || e.code == 409) {
                status = "Tracking stopped. Check shift or sign in again.";
                messages.notify(STOPPED, notice(status, true));
                stopSelf();
            } else update("Server unavailable. Retrying.");
        } catch (Exception e) {
            update("Connection lost. Retrying. Contact dispatch.");
        }
    }

    public void onDestroy() {
        closed = true;
        running = false;
        worker.shutdownNow();
        gps.removeUpdates(this);
        messages.cancel(OFFER);
        shift = null;
        super.onDestroy();
    }
}
