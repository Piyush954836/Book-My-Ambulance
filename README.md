# Book My Ambulance

The migration branch runs a shared Node.js API backed by MySQL 8. The caller and hospital portals are separate React applications. Android drivers use the same API.

## One Vercel site and a separate Render API

Run `npm run demo:one` with the local prerequisites below and open http://localhost:3000.
Use **Create account** to open a sample hospital immediately, or **Book an ambulance** to try the guest flow.
Use fictional data only. The local database is discarded on shutdown.

For the hosted demo, use the `migration` branch and repository root on both services.

1. Keep the Render web service's database settings and JWT secret. Set Build Command to `npm ci --omit=dev` and Start Command to `npm run showcase`.
2. Import the repository once in Vercel. Leave Root Directory at the repository root. Set `VITE_API_URL` to the Render origin, such as `https://your-api.onrender.com`. The root `vercel.json` builds both apps and publishes `dist/showcase`.
3. On Render set `CLIENT_URL` to the Vercel production origin, such as `https://your-site.vercel.app`. Redeploy the API. Both apps share this origin for the demo. Omit paths such as `/api` and `/book` from both settings.

Share the Vercel URL. It opens the hospital portal at `/`, guest booking at `/book`, and the operator desk at `/operations`.
Showcase mode always uses the separate, persistent `bma_demo` database. If your database user cannot create it, create it first and grant that user access.
No seed is needed for signup. Operator and driver accounts are separate. The [three-service Render blueprint](deploy/README.md) is for the separate manual verification workflow.

## Run a local demonstration

Use Node 22.16+, npm, Chrome and MySQL Server 8.0. The demo starts a temporary MySQL instance bound to loopback on its own port. On Windows it looks under C:/Program Files/MySQL/MySQL Server 8.0/bin. Set MYSQLD_BIN to the full mysqld executable path for another installation.

```sh
npm ci
npm run demo
```

The terminal prints two temporary operator accounts. Use fictional data. Demo data is discarded on normal exit. Stop with Ctrl+C.

| Who | Local address | Action |
| --- | --- | --- |
| Hospital, doctor, driver | http://localhost:3000 | Register a hospital, then sign in after review |
| Reviewer | http://localhost:3000/operations | Record independent checks on hospitals, accounts, doctors and vehicles |
| Dispatcher | http://localhost:3000/operations | Handle calls, assign responsibility, retry searches, record interventions and confirm scheduled transport |
| Caller | http://localhost:3001 | Request help, track the trip, share milestones or schedule a callback |
| API | http://localhost:5000 | Health check at the root |

Use separate browser profiles for each role. To exercise a trip, register a hospital and use the reviewer account to approve the hospital first, then its administrator. Upload fictional JPEG or PNG images (up to 2 MB each) in the Documents step. Sign in again to view pending decisions or resubmit after rejection. Manage staff, doctor and vehicle documents under Staff & roster > Verification documents and review status. The hospital administrator can register staff, vehicles and drivers, associate a driver with a vehicle, and update capacity. The reviewer must approve new records. Complete the temporary password change and go on shift with fresh location permission. Use a caller pickup pin close to the driver and hospital. Driver and hospital respond independently. The driver confirms pickup and arrival. Receiving staff confirm handover. The driver explicitly starts another shift when available.

## Verification

`npm run verify` builds both portals, starts a disposable local MySQL server and runs the API and Chrome tests. Leave 13000, 13001 and 15000 available. For a separate loopback test service use `npm test` and `npm run test:browser` with TEST_DB_PORT, TEST_DB_USER and TEST_DB_PASSWORD. Each suite creates and drops its own random schema. BROWSER_CHANNEL defaults to chrome.

## Persistent development

Copy server/.env.example to server/.env. Set the database user, password, dedicated database, allowed origins and a random JWT_SECRET with at least 32 characters. For remote databases use DB_SSL=true with DB_SSL_CA as needed. For a local server using password authentication, DB_SERVER_PUBLIC_KEY can contain its trusted public PEM with escaped newlines. Use a fresh schema or backed-up staging copy. Never point the migration scripts at an unrelated database.

```sh
npm run db:migrate -w server
npm run dev
```

To provision named operations users, set OPERATOR_PASSWORD securely in your terminal environment for each invocation, then unset it. Use distinct credentials of at least 14 characters. Run these commands from server/ so the CLI reads that directory's .env file.

```sh
node operator.js reviewer review@example.org
node operator.js dispatcher desk@example.org
```

`npm run build` creates client/dist and user-app/dist. `npm start` starts only the API. Set VITE_API_URL at build time for both portals and configure the hospital portal to serve index.html for /operations. Keep one API process until scheduling and real-time events have shared coordination. See android/README.md for the driver app.

## Scope and data

No existing patient or staff records are imported automatically. Reconcile existing active trips and duplicate caller sessions before any cutover. Previously registered staff require independent verification.

Default ETA uses a local estimate. Set ROUTING_PROVIDER=osrm and a reviewed OSRM_URL or supply MAPBOX_TOKEN to enable external routing. Review coordinate sharing, map tiles, third-party directions and local emergency numbers before field use. Scheduled transport is a telephone coordination queue. Reviewers open each document and independently check its issuer and affiliation. Approval generates a reference. Rejection requires feedback visible in the portal. Images are stored in MySQL while pending and cleared on decision. Protect backups and set a retention policy for abandoned submissions before live use. There is no automatic credential validation or integration with a public emergency dispatch network.

See PILOT.md for operational checks and limitations.
