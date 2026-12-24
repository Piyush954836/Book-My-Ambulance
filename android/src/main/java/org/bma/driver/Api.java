package org.bma.driver;

import android.content.Context;
import java.io.*;
import java.net.URL;
import javax.net.ssl.HttpsURLConnection;
import org.json.JSONObject;
import static java.nio.charset.StandardCharsets.UTF_8;

final class Api {
    static final class Failure extends IOException {
        final int code;
        Failure(int code, String message) { super(message); this.code = code; }
    }

    static JSONObject call(Context context, String path, String token, JSONObject body) throws Exception {
        String api = context.getString(R.string.api_origin);
        HttpsURLConnection c = (HttpsURLConnection) new URL(api + "/api/" + path).openConnection();
        try {
            c.setInstanceFollowRedirects(false);
            c.setConnectTimeout(5000);
            c.setReadTimeout(6500);
            c.setUseCaches(false);
            if (token != null) c.setRequestProperty("Authorization", "Bearer " + token);
            if (body != null) {
                c.setRequestMethod("POST");
                c.setDoOutput(true);
                c.setRequestProperty("Content-Type", "application/json");
                try (OutputStream out = c.getOutputStream()) { out.write(body.toString().getBytes(UTF_8)); }
            }
            int status = c.getResponseCode();
            boolean ok = status >= 200 && status < 300;
            InputStream stream = ok ? c.getInputStream() : c.getErrorStream();
            StringBuilder data = new StringBuilder();
            if (stream != null) try (BufferedReader reader = new BufferedReader(new InputStreamReader(stream, UTF_8))) {
                String line;
                while ((line = reader.readLine()) != null) data.append(line);
            }
            if (!ok) {
                String message = "Request failed (" + status + ")";
                try {
                    JSONObject error = new JSONObject(data.toString());
                    message = error.optString("error", error.optString("message", message));
                } catch (Exception ignored) {}
                throw new Failure(status, message);
            }
            return new JSONObject(data.toString());
        } finally { c.disconnect(); }
    }
}
