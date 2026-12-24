# BMA Driver for Android

Standalone Android app for the Node / MySQL dispatch system in ../server. It uses the same driver identity and booking records as the staff portal.

## Build

Use Android Studio with JDK 17, Gradle 8.9 and Android SDK 35. Open this directory as the project. Set the Gradle property bmaApi to your API's HTTPS origin without a trailing slash or /api. The default example.invalid is intentionally unreachable.

    gradle -PbmaApi=https://api.your-domain.example assembleDebug

Use Android 9 or newer. Install the debug APK from build/outputs/apk/debug on a test device. No signing key or credential is included.

## Shift workflow

1. Complete driver account verification, temporary password reset and vehicle assignment through the staff portal. Sign in on the phone. Use one device per shift.
2. Tap Start shift and grant precise location and notifications. After starting, the foreground service posts recent fixes while the screen is locked. Keep its persistent notification visible.
3. Open an offer and accept or decline. Use Directions for navigation. Record physical pickup and arrival explicitly. The receiving hospital confirms handover. Start a new shift only when ready.
4. Request dispatch assistance with a short reason. An acknowledgement means the server received the request. Use the agreed direct phone fallback during a connection failure or urgent escalation.
5. End shift before signing out. Signing out stops local GPS but does not cancel a booking or end a server shift. To recover from process termination, sign in and tap Resume sharing.

## Boundaries and device checks

The token and latest fix remain in process memory. The app rejects stale, inaccurate and mock fixes. It polls for changes about every five seconds while the service is active. Notifications are local, subject to device permissions, connectivity and OS power management. It does not replay location history or trip actions on reconnect. Refresh before retrying a timed-out action.

Before a pilot, test revoked permissions, loss of GPS, offline recovery, driver reassignment, locked screen, battery saver, process termination, session expiry and receiving-staff confirmation with an isolated server and real test handsets. Verify stale positioning alerts with the dispatcher. No physical device or APK installation was available during development.
