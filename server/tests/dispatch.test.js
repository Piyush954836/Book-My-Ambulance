const assert = require("node:assert/strict");
const { randomBytes, randomUUID } = require("node:crypto");
const test = require("node:test");
const mysql = require("mysql2/promise");
const request = require("supertest");

// The harness owns a random schema on a loopback-only test server. Never
// consume application DB credentials or run migrations on the configured DB.
async function isolatedDatabase(t) {
  const database = "bma_integration_" + randomBytes(12).toString("hex");
  Object.assign(process.env, {
    DB_HOST: "127.0.0.1",
    DB_PORT: process.env.TEST_DB_PORT || "34326",
    DB_USER: process.env.TEST_DB_USER || "root",
    DB_PASSWORD: process.env.TEST_DB_PASSWORD || "",
    DB_NAME: database,
    DB_SSL: "false",
    JWT_SECRET: randomBytes(32).toString("hex"),
    MAPBOX_TOKEN: "",
    ROUTING_PROVIDER: "none",
    NODE_ENV: "test",
  });
  const db = require("../config/db");
  const { database: target, ...credentials } = db.connectionOptions;
  assert.equal(target, database);
  assert.equal(credentials.host, "127.0.0.1");
  const conn = await mysql.createConnection(credentials);
  let created = false;
  t.after(async () => {
    try {
      await db.end();
      if (created) await conn.query("DROP DATABASE ??", [database]);
    } finally {
      await conn.end();
    }
  });
  await conn.query("CREATE DATABASE ??", [database]);
  created = true;
  // Simulate a Render restart after TiDB committed the column but not its unique key.
  const bootstrap = await mysql.createConnection({
    ...db.connectionOptions,
    multipleStatements: true,
  });
  try {
    const read = (name) =>
      require("node:fs").readFileSync(
        require("node:path").join(__dirname, "../db/migrations", name),
        "utf8",
      );
    await bootstrap.query(read("001_initial_schema.sql"));
    const { applyTiDB } = require("../db/tidb");
    const executed = [];
    await assert.rejects(
      applyTiDB(
        {
          query(sql, params) {
            if (sql.startsWith("ALTER TABLE users ADD UNIQUE KEY")) {
              throw new Error("Simulated interruption before unique index");
            }
            if (sql.startsWith("ALTER TABLE users ADD COLUMN")) executed.push(sql);
            return bootstrap.query(sql, params);
          },
        },
        read("005_staff_roster_activity.sql"),
      ),
      /Simulated interruption/,
    );
    assert.deepEqual(executed, [
      "ALTER TABLE users ADD COLUMN doctor_id INT NULL AFTER department_id",
    ]);
    const { runMigrations } = require("../db/migrate");
    await runMigrations({ dialect: "tidb" });
    await runMigrations({ dialect: "tidb" });
    const [unique] = await bootstrap.query(
      "SHOW INDEX FROM users WHERE Key_name='uq_users_doctor'",
    );
    assert.equal(unique.length, 1);
    assert.equal(unique[0].Non_unique, 0);
    assert.equal(unique[0].Column_name, "doctor_id");
    const [active] = await bootstrap.query(
      "SHOW INDEX FROM incidents WHERE Key_name='one_request_per_device'",
    );
    assert.equal(active.length, 2);
    assert.equal(active[0].Non_unique, 0);
  } finally {
    await bootstrap.end();
  }
  return db;
}

test("ambulance dispatch integration with isolated MySQL", async (t) => {
  const db = await isolatedDatabase(t);
  const { app, server } = require("../server");
  t.after(() => server.close());
  const api = request(app);
  async function call(method, route, token, payload, status = 200) {
    const send = api[method]("/api" + route);
    if (token) send.auth(token, { type: "bearer" });
    if (payload) send.send(payload);
    const result = await send;
    assert.equal(
      result.status,
      status,
      method +
        " " +
        route +
        ": " +
        (result.body.error || result.body.message || result.status),
    );
    return result.body;
  }
  const post = (path, token, body, expected) =>
    call("post", path, token, body, expected);
  const get = (path, token, expected) =>
    call("get", path, token, null, expected);
  const one = async (sql, params = []) => (await db.query(sql, params))[0][0];
  async function operator(role) {
    const email = role + "@example.org";
    const password = randomUUID();
    const hash = await require("bcryptjs").hash(password, 4);
    await db.query(
      "INSERT INTO operators(role,email,password_hash) VALUES(?,?,?)",
      [role, email, hash],
    );
    return (await post("/operations/login", null, { email, password })).token;
  }
  const reviewer = await operator("reviewer");
  const desk = await operator("dispatcher");
  const proof = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aF2QAAAAASUVORK5CYII=",
    "base64",
  );
  const upload = (type, id, token, pending = false) =>
    api
      .post("/api/verification/" + type + "/" + id)
      .set(
        pending ? "X-Verification" : "Authorization",
        pending ? token : "Bearer " + token,
      )
      .type("image/png")
      .send(proof);
  const verify = (type, id, status, revision = 1) =>
    post(
      "/operations/reviews/" + type + "/" + id,
      reviewer,
      { decision: "approve", revision },
      status,
    );
  const adminCredentials = {
    email: "admin@example.org",
    password: "registration-test-password",
  };
  const origin = { lat: 22.57, lng: 88.36 };
  const hospital = {
    name: "Hospital manager",
    hospital_name: "Test Clinic",
    city: "Kolkata",
    address: "Test Road",
    latitude: 22.58,
    longitude: 88.38,
    ...adminCredentials,
  };
  await post("/auth/register", null, hospital, 201);
  const { id: adminId, hospital_id: hospitalId } = await one(
    "SELECT id,hospital_id FROM users WHERE email=?",
    [adminCredentials.email],
  );
  await t.test(
    "organization and staff approvals are both required",
    async () => {
      await post("/auth/login", null, adminCredentials, 403);
      await get("/operations/reviews", desk, 403);
      await get("/operations/queue", reviewer, 403);
      const { verificationToken } = await post(
        "/auth/login",
        null,
        adminCredentials,
        403,
      );
      await verify("users", adminId, 409);
      await upload("users", adminId, verificationToken, true).expect(200);
      await upload("hospitals", hospitalId, verificationToken, true).expect(
        200,
      );
      await upload("hospitals", hospitalId, verificationToken, true).expect(
        409,
      );
      const path = "/operations/reviews/hospitals/" + hospitalId;
      await get(path + "/1", desk, 403);
      await get(path + "/1", reviewer);
      await verify("users", adminId, 409);
      await verify("hospitals", hospitalId);
      await post("/auth/login", null, adminCredentials, 403);
      await verify("users", adminId);
      assert.equal((await get("/operations/history", reviewer)).length, 2);
    },
  );
  const admin = (await post("/auth/login", null, adminCredentials)).token;
  const { id: ambulance } = await post(
    "/fleet/ambulances",
    admin,
    { vehicle_number: "TEST-001", type: "basic" },
    201,
  );
  const email = "driver@example.org";
  const { data, temporary_password } = await post(
    "/fleet/drivers",
    admin,
    {
      name: "Test driver",
      phone: "9000000001",
      email,
      ambulance_id: ambulance,
    },
    201,
  );
  const driverCredentials = { email, password: temporary_password };
  await post("/auth/login", null, driverCredentials, 403);
  const restricted = (await post("/auth/login", null, driverCredentials, 403))
    .verificationToken;
  await upload("ambulances", ambulance, restricted, true).expect(403);
  await upload("users", data.id, restricted, true).expect(200);
  const reviewPath = "/operations/reviews/users/" + data.id;
  await post(reviewPath, reviewer, { decision: "reject", revision: 1 }, 400);
  await post(reviewPath, reviewer, {
    decision: "reject",
    revision: 1,
    reason: "Please resend a clear image",
  });
  await get(reviewPath + "/1", reviewer, 404);
  const status = await api
    .get("/api/verification")
    .set("X-Verification", restricted)
    .expect(200);
  assert.equal(status.body.length, 1);
  assert.match(status.body[0].reason, /resend/);
  await upload("users", data.id, admin).expect(200);
  await verify("users", data.id, 409);
  assert.match((await verify("users", data.id, 200, 2)).reference, /^BMA-/);
  await upload("ambulances", ambulance, admin).expect(200);
  const driver = (await post("/auth/login", null, driverCredentials)).token;
  const shift = (on_shift, status) =>
    post("/driver/shift", driver, { on_shift }, status);
  await t.test(
    "temporary password and unverified vehicle both block shifts",
    async () => {
      await shift(true, 403);
      await post("/auth/change-password", driver, {
        current_password: temporary_password,
        new_password: "test-driver-password",
      });
      await shift(true, 409);
      await verify("ambulances", ambulance);
      assert.equal((await shift(true)).on_shift, true);
      await post("/driver/location", driver, origin);
    },
  );
  const { id: bed } = await post(
    "/resources/init",
    admin,
    { name: "Beds", value: 1, capacity: 1, department: "Emergency" },
    201,
  );
  const session = async () =>
    (await post("/public/session", null, { device_id: randomUUID() })).token;
  const patient = await session(),
    other = await session();
  await t.test(
    "schedule requests require confirmation and remain private to the caller",
    async () => {
      const payload = {
        pickup_address: "Test Street",
        destination: "Test clinic",
        scheduled_at: new Date(Date.now() + 86400000).toISOString(),
        caller_phone: "9000000000",
      };
      const route = "/public/scheduled";
      const scheduled = await post(route, patient, payload, 201);
      await post(route, patient, payload, 409);
      const cancel = route + "/" + scheduled.id + "/cancel";
      await post(cancel, other, {}, 409);
      const queue = await get("/operations/queue", desk);
      assert.equal(queue.trips[0].id, scheduled.id);
      await post("/operations/scheduled/" + scheduled.id, desk, {
        status: "confirmed",
        reason: "test call",
      });
      assert.equal((await get(route, patient))[0].status, "confirmed");
      await post(cancel, patient, {});
      assert.equal((await get(route, patient))[0].status, "cancelled");
    },
  );
  const pickup = {
    patient_lat: 22.571,
    patient_lng: 88.361,
    caller_phone: "9000000000",
    relationship: "self",
    patient_name: "Test Patient",
  };
  const booking = await post("/public/requests", patient, pickup, 201);
  const incident = "/incidents/" + booking.id;
  const trip = "/driver/jobs/" + booking.id;
  const track = "/public/requests/" + booking.id;
  await t.test(
    "guest visibility, booking retries and access control",
    async () => {
      assert.equal(booking.hospital_name, null);
      await get(track, other, 404);
      await post("/public/requests", patient, pickup, 409);
      await post(incident + "/accept", driver, {}, 403);
      assert.equal(
        (await get("/public/me", patient)).active_request.id,
        booking.id,
      );
    },
  );
  await t.test(
    "family status excludes private details and access is revocable",
    async () => {
      const share = track + "/share";
      await post(share, other, {}, 404);
      const { token } = await post(share, patient, {});
      const family = await post("/public/family", null, { token });
      assert.equal(family.hospital_confirmed, 0);
      for (const key of [
        "patient_name",
        "caller_phone",
        "patient_lat",
        "patient_lng",
        "ambulance_lat",
        "ambulance_lng",
      ])
        assert.equal(key in family, false);
      await call("delete", share, patient, null, 204);
      await post("/public/family", null, { token }, 404);
    },
  );
  const { offers } = await get("/driver/me", driver);
  assert.equal(offers.length, 1);
  const accept = "/driver/offers/" + offers[0].offer_id + "/accept";
  await post(accept, driver, {});
  await t.test(
    "driver cannot double accept, end a busy shift, or skip pickup",
    async () => {
      await post(accept, driver, {}, 409);
      await shift(false, 409);
      await post(trip + "/arrived", driver, {}, 409);
      await post("/driver/location", driver, {
        lat: pickup.patient_lat,
        lng: pickup.patient_lng,
      });
      assert.equal((await get(track, patient)).picked_up_at, null);
    },
  );
  const confirmed = await post(incident + "/accept", admin, {});
  assert.equal(confirmed.incident.status, "accepted");
  await t.test(
    "acceptance holds one bed but cannot confirm handover",
    async () => {
      assert.equal(
        (await get(track, patient)).hospital_name,
        hospital.hospital_name,
      );
      assert.equal(
        (
          await one("SELECT current_count FROM hospital_resources WHERE id=?", [
            bed,
          ])
        ).current_count,
        0,
      );
      await post(incident + "/handover", admin, {}, 409);
    },
  );
  await t.test(
    "driver assistance reaches the desk and requires ownership to resolve",
    async () => {
      await post(trip + "/assist", driver, { reason: "Contact requested" });
      const item = (await get("/operations/queue", desk)).cases.find(
        (r) => r.id === booking.id,
      );
      assert.equal(item.escalation, "Contact requested");
      const url = "/operations/cases/" + booking.id;
      await post(url + "/resolve", desk, { reason: "test" }, 403);
      await post(url + "/claim", desk, {
        reason: "Assigned to test dispatcher",
      });
      await post(url + "/resolve", desk, { reason: "Crew contacted" });
    },
  );
  await post(trip + "/picked-up", driver, {});
  await post(
    "/operations/cases/" + booking.id + "/retry",
    desk,
    { ambulanceId: ambulance, reason: "Must block after pickup" },
    409,
  );
  await post(
    track + "/cancel",
    patient,
    { reason: "Cannot cancel in transit" },
    409,
  );
  await t.test(
    "GPS proximity is not arrival and cannot release a vehicle",
    async () => {
      await post("/driver/location", driver, {
        lat: hospital.latitude,
        lng: hospital.longitude,
      });
      assert.equal((await get(track, patient)).status, "picked_up");
      await post(incident + "/handover", admin, {}, 409);
      await post(trip + "/picked-up", driver, {}, 409);
    },
  );
  await post(trip + "/arrived", driver, {});
  await t.test(
    "only one receiving-staff handover commits, then the crew must resume availability explicitly",
    async () => {
      const responses = await Promise.all(
        [1, 2].map(() =>
          api
            .post("/api" + incident + "/handover")
            .auth(admin, { type: "bearer" })
            .send({}),
        ),
      );
      assert.deepEqual(responses.map((r) => r.status).sort(), [200, 409]);
      assert.equal(
        (
          await one("SELECT handed_over_by FROM incidents WHERE id=?", [
            booking.id,
          ])
        ).handed_over_by,
        adminId,
      );
      assert.equal(
        (
          await one("SELECT status FROM bed_holds WHERE incident_id=?", [
            booking.id,
          ])
        ).status,
        "used",
      );
      assert.equal((await get("/driver/me", driver)).on_shift, false);
      assert.equal((await get(track, patient)).status, "handed_over");
      await post(incident + "/close", admin, {});
    },
  );
  await t.test(
    "a stale vehicle is excluded and a failed dispatch remains visible",
    async () => {
      await shift(true);
      await db.query(
        "UPDATE ambulances SET location_updated_at=DATE_SUB(NOW(), INTERVAL 1 DAY) WHERE id=?",
        [ambulance],
      );
      const next = await post("/public/requests", other, pickup, 201);
      assert.equal(next.ambulance_search, "failed");
      assert.equal((await get("/driver/me", driver)).offers.length, 0);
      const ops = "/operations/cases/" + next.id;
      const retry = { reason: "Crew confirmed availability by phone" };
      await post(ops + "/retry", desk, retry, 403);
      await post(ops + "/claim", desk, { reason: "Escalation received" });
      await post("/driver/location", driver, origin);
      await post(ops + "/retry", desk, retry);
      const { offers } = await get("/driver/me", driver);
      assert.equal(offers.length, 1);
      await post(
        "/driver/offers/" + offers[0].offer_id + "/decline",
        driver,
        {},
      );
      assert.equal(
        (await get("/public/requests/" + next.id, other)).ambulance_search,
        "failed",
      );
      await post("/public/requests/" + next.id + "/cancel", other, {
        reason: "Test cancellation",
      });
    },
  );
  await t.test(
    "out-of-area requests remain visible until a dispatcher finds a hospital",
    async () => {
      const far = await post(
        "/public/requests",
        other,
        { ...pickup, patient_lat: 10, patient_lng: 77 },
        201,
      );
      assert.equal(far.status, "unplaced");
      assert.equal(far.hospital_name, null);
      const base = "/operations/cases/" + far.id;
      await post(base + "/claim", desk, { reason: "Called backup network" });
      await post(base + "/hospital", desk, {
        reason: "Contacted receiving desk",
        hospitalId,
      });
      assert.equal(
        (await get("/public/requests/" + far.id, other)).status,
        "requested",
      );
      await post("/public/requests/" + far.id + "/cancel", other, {
        reason: "Test ended",
      });
    },
  );
  await t.test(
    "telephone dispatch is recorded under the responsible operator",
    async () => {
      await post("/operations/calls", reviewer, pickup, 403);
      const manual = await post("/operations/calls", desk, pickup, 201);
      const queue = await get("/operations/queue", desk);
      assert.equal(
        queue.cases.find((row) => row.id === manual.id).dispatcher_id,
        queue.me,
      );
    },
  );
});
