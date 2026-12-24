package org.bma.driver;

import android.Manifest;
import android.app.*;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.*;
import android.text.InputType;
import android.view.*;
import android.widget.*;
import java.util.concurrent.*;
import org.json.*;

public final class DriverActivity extends Activity {
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private final Handler main = new Handler(Looper.getMainLooper());
    // Process only. No tokens, credentials or patient information are written to disk.
    private static String token;
    private LinearLayout panel;
    private TextView message;
    private boolean busy;
    private String previous;
    private JSONObject data;
    private final Runnable redraw = new Runnable() {
        public void run() {
            JSONObject fresh = ShiftService.shift;
            if (!busy && token != null && fresh != null && fresh != data) {
                data = fresh;
                render();
            }
            if (!busy && !ShiftService.status.equals(previous)) {
                previous = ShiftService.status;
                message.setText(previous);
            }
            main.postDelayed(this, 1000);
        }
    };

    public void onCreate(Bundle saved) {
        super.onCreate(saved);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        ScrollView scroll = new ScrollView(this);
        scroll.setOnApplyWindowInsetsListener((view, insets) -> {
            view.setPadding(36, insets.getSystemWindowInsetTop()+40, 36, insets.getSystemWindowInsetBottom()+40);
            return insets;
        });
        panel = new LinearLayout(this);
        panel.setOrientation(LinearLayout.VERTICAL);
        scroll.addView(panel);
        setContentView(scroll);
        if (token == null) login();
        else { header(); request("driver/me", null); }
    }
    public void onResume() { super.onResume(); main.post(redraw); }
    public void onPause() { main.removeCallbacks(redraw); super.onPause(); }
    public void onDestroy() { worker.shutdownNow(); super.onDestroy(); }

    private TextView text(String caption) {
        TextView view = new TextView(this);
        view.setTextSize(18);
        view.setText(caption);
        view.setPadding(8, 16, 8, 16);
        panel.addView(view);
        return view;
    }
    private void button(String title, Runnable action) {
        Button b = new Button(this);
        b.setText(title);
        b.setOnClickListener(v -> { if (!busy) action.run(); });
        panel.addView(b);
    }
    private void header() {
        panel.removeAllViews();
        text("BMA   /   Driver").setTextSize(26);
        message = text(ShiftService.status);
    }
    private void login() {
        header();
        EditText email = new EditText(this), password = new EditText(this);
        email.setHint("Driver email");
        password.setHint("Password");
        password.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_PASSWORD);
        panel.addView(email);
        panel.addView(password);
        button("Sign in", () -> {
            try {
                request("auth/login", new JSONObject().put("email", email.getText().toString().trim())
                    .put("password", password.getText().toString()));
                password.setText("");
            } catch (JSONException e) { message.setText("Check credentials."); }
        });
        text("Complete verification and first password setup in the hospital portal.");
    }

    private void request(String path, JSONObject body) {
        busy = true;
        message.setText("Checking with dispatch…");
        worker.execute(() -> {
            try {
                JSONObject result = Api.call(this, path, token, body);
                if (path.equals("auth/login")) {
                    JSONObject user = result.getJSONObject("user");
                    if (!"driver".equals(user.getString("role")) || user.optBoolean("must_change_password"))
                        throw new Api.Failure(403, "Use a verified driver account with a permanent password.");
                    token = result.getString("token");
                }
                JSONObject state = path.equals("driver/me") ? result : Api.call(this, "driver/me", token, null);
                main.post(() -> {
                    busy = false;
                    if (isDestroyed()) return;
                    data = state;
                    ShiftService.shift = null;
                    render();
                    if (!state.optBoolean("on_shift")) stopService(new Intent(this, ShiftService.class));
                    else if (path.equals("driver/shift") && hasPermissions() && hasWindowFocus()) startSharing();
                    if (path.endsWith("/assist")) message.setText("Assistance request sent. Contact dispatch directly if urgent.");
                });
            } catch (Exception e) {
                main.post(() -> {
                    busy = false;
                    if (isDestroyed()) return;
                    if (e instanceof Api.Failure && (((Api.Failure)e).code == 401 || ((Api.Failure)e).code == 403)) {
                        stopService(new Intent(this, ShiftService.class));
                        token = null;
                        login();
                    }
                    String detail = e instanceof Api.Failure ? e.getMessage() : "Connection lost. Refresh to verify the outcome.";
                    message.setText(detail);
                    Toast.makeText(this, detail, Toast.LENGTH_LONG).show();
                });
            }
        });
    }
    private boolean hasPermissions() {
        return checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED
            && (Build.VERSION.SDK_INT < 33 || checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED);
    }
    private void activate() {
        if (!hasPermissions()) {
            String[] perms = { Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION, Manifest.permission.POST_NOTIFICATIONS };
            requestPermissions(Build.VERSION.SDK_INT >= 33 ? perms : java.util.Arrays.copyOf(perms, 2), 1);
        } else if (data.optBoolean("on_shift")) startSharing();
        else request("driver/shift", json("on_shift", true));
    }
    public void onRequestPermissionsResult(int code, String[] permissions, int[] results) {
        super.onRequestPermissionsResult(code, permissions, results);
        if (hasPermissions()) activate();
        else message.setText("Allow precise location and notifications, then retry.");
    }
    private void startSharing() {
        try {
            startForegroundService(new Intent(this, ShiftService.class).putExtra("token", token));
        } catch (SecurityException | IllegalStateException e) {
            message.setText("Unable to start tracking. Check permissions and resume sharing.");
        }
    }
    private JSONObject json(String key, Object value) {
        try { return new JSONObject().put(key, value); } catch (JSONException e) { throw new IllegalStateException(e); }
    }
    private void confirm(String title, String path) {
        new AlertDialog.Builder(this).setMessage(title + "?").setNegativeButton("Back", null)
            .setPositiveButton("Confirm", (dlg, which) -> request(path, new JSONObject())).show();
    }
    private void render() {
        header();
        JSONObject a = data.optJSONObject("ambulance"), job = data.optJSONObject("job");
        if (a != null) text(a.optString("vehicle_number"));
        boolean on = data.optBoolean("on_shift");
        text(on ? "On shift · Location shared until shift ends" : "Starting a shift shares location, including when the screen is locked.");
        if (!on || !ShiftService.running) button(on ? "Resume sharing" : "Start shift", this::activate);
        if (job != null) {
            String base = "driver/jobs/" + job.optInt("id") + "/";
            text("Job #" + job.optInt("id") + " · " + job.optString("status"));
            boolean pickup = job.isNull("picked_up_at"), accepted = !job.isNull("accepted_at");
            if (pickup || accepted) {
                String dest = pickup ? "patient_" : "hospital_";
                text(pickup ? job.optString("pickup_address") : job.optString("hospital_name"));
                String coords = job.optDouble(dest+"lat") + "," + job.optDouble(dest+"lng");
                button("Directions", () -> {
                    try { startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse("geo:" + coords + "?q=" + coords))); }
                    catch (android.content.ActivityNotFoundException e) { message.setText(coords); }
                });
            } else text("Awaiting hospital acceptance. Contact dispatch.");
            if (pickup) button("Confirm pickup", () -> confirm("Patient picked up", base + "picked-up"));
            else if ("picked_up".equals(job.optString("status"))) button("Confirm arrival", () -> confirm("Arrived at receiving hospital", base + "arrived"));
            button("Request dispatch assistance", () -> {
                EditText note = new EditText(this);
                new AlertDialog.Builder(this).setTitle("Reason for assistance").setView(note)
                    .setNegativeButton("Back", null).setPositiveButton("Send", (d,i) -> request(base+"assist", json("reason", note.getText().toString()))).show();
            });
        } else if (on) {
            JSONArray offers = data.optJSONArray("offers");
            for (int i=0; offers!=null && i<offers.length(); i++) {
                JSONObject offer = offers.optJSONObject(i);
                String base = "driver/offers/" + offer.optInt("offer_id") + "/";
                text("Pickup · " + offer.optDouble("distance_km") + " km");
                button("Accept", () -> request(base+"accept", new JSONObject()));
                button("Decline", () -> request(base+"decline", new JSONObject()));
            }
            button("End shift", () -> request("driver/shift", json("on_shift", false)));
        }
        button("Refresh", () -> request("driver/me", null));
        button("Sign out and stop GPS", () -> {
            stopService(new Intent(this, ShiftService.class));
            token = null;
            data = null;
            ShiftService.shift = null;
            login();
        });
    }
}
