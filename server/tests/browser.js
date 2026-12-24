const { chromium } = require("playwright");
const { randomBytes } = require("crypto");
const assert = require("node:assert/strict");
const path = require("path");
const mysql = require("mysql2/promise");
const name = "bma_ui_" + randomBytes(8).toString("hex");
Object.assign(process.env, {
  DB_HOST: "127.0.0.1",
  DB_PORT: process.env.TEST_DB_PORT || "34326",
  DB_USER: process.env.TEST_DB_USER || "root",
  DB_PASSWORD: process.env.TEST_DB_PASSWORD || "",
  DB_NAME: name,
  JWT_SECRET: randomBytes(32).toString("hex"),
  DB_SSL: "false",
  ROUTING_PROVIDER: "none",
  CLIENT_URL: "http://localhost:13000",
  USER_APP_URL: "http://localhost:13001",
});
const db = require("../config/db");
async function run() {
  const admin = await mysql.createConnection({
    ...db.connectionOptions,
    database: undefined,
  });
  let browser, server, staff, caller;
  const errors = [];
  const fs = require("node:fs");
  const testDir = fs.mkdtempSync(
    path.join(require("node:os").tmpdir(), "bma-browser-"),
  );
  await admin.query("CREATE DATABASE ??", [name]);
  try {
    await require("../db/migrate").runMigrations();
    const password = randomBytes(16).toString("hex");
    await db.query(
      "INSERT INTO operators(email,role,password_hash) VALUES('desk@example.org','dispatcher',?)",
      [await require("bcryptjs").hash(password, 10)],
    );
    await db.query(
      "INSERT INTO hospitals(name,address,city,latitude,longitude,verified_at) VALUES('Test Center','Test Road','Kolkata',22.58,88.38,NOW())",
    );
    server = require("../server").server;
    await new Promise((ok, fail) =>
      server.once("error", fail).listen(15000, "localhost", ok),
    );
    process.env.VITE_API_URL = "http://localhost:15000";
    const start = async (folder, port) => {
      const root = path.resolve(__dirname, "../..", folder);
      const outDir = path.join(testDir, folder);
      const { build, preview } = await import(
        require("node:url").pathToFileURL(
          require.resolve("vite", { paths: [root] }),
        ).href
      );
      await build({ root, build: { outDir }, logLevel: "error" });
      return preview({
        root: outDir,
        configFile: false,
        build: { outDir: "." },
        preview: { host: "localhost", port, strictPort: true },
      });
    };
    staff = await start("client", 13000);
    caller = await start("user-app", 13001);
    browser = await chromium.launch({
      channel: process.env.BROWSER_CHANNEL || "chrome",
    });
    const p = await browser.newPage();
    p.setDefaultTimeout(30000);
    p.on("pageerror", (e) => errors.push(e.message));
    p.on("pageerror", (e) => console.error("Page error", e.message));
    p.on("response", (r) => {
      if (r.status() >= 400) console.log("HTTP", r.status(), r.url());
    });
    await p.goto("http://localhost:13000/operations");
    console.log(
      "Opened",
      p.url(),
      (await p.locator("body").innerText()).slice(0, 120),
    );
    await p.locator("input[type=email]").fill("desk@example.org");
    await p.locator("input[type=password]").fill(password);
    await p.getByRole("button", { name: "Sign in" }).click();
    await p.getByText("Telephone request", { exact: false }).first().waitFor();
    await p.locator("summary").first().click();
    for (const [k, v] of Object.entries({
      caller_phone: "9876543210",
      pickup_address: "North Gate",
      patient_lat: "22.57",
      patient_lng: "88.36",
      notes: "Test only",
    }))
      await p.locator("[name=" + k + "]").fill(v);
    await p.getByRole("button", { name: "Submit and dispatch" }).click();
    await p.getByText("No driver accepted", { exact: false }).first().waitFor();
    await p.getByRole("button", { name: "Sign out" }).click();
    await p.goto("http://localhost:13000");
    await p.locator("input[type=password]").first().waitFor();
    await db.query(
      "INSERT INTO operators(email,role,password_hash) VALUES('review@example.org','reviewer',?)",
      [await require("bcryptjs").hash(password, 4)],
    );
    const registration = await p.request.post(
      "http://localhost:15000/api/auth/register",
      {
        data: {
          email: "manager@example.org",
          password,
          name: "Manager",
          hospital_name: "Review Center",
          city: "Kolkata",
          address: "Clinic Road",
          latitude: 22.5,
          longitude: 88.3,
        },
      },
    );
    assert.equal(registration.status(), 201);
    await p.locator("#login-email").fill("manager@example.org");
    await p.locator("#login-password").fill(password);
    await p.getByRole("button", { name: "Sign in", exact: true }).click();
    const input = p.locator("input[type=file]").first();
    await input.waitFor();
    const sample = {
      name: "sample.png",
      mimeType: "image/png",
      buffer: await p.screenshot(),
    };
    await input.setInputFiles({
      name: "sample.png",
      mimeType: "image/png",
      buffer: await p.screenshot(),
    });
    await p.getByText("Under review", { exact: true }).waitFor();
    await input.setInputFiles(sample);
    await p.getByText(/All documents submitted/).waitFor();
    await p.goto("http://localhost:13000/operations");
    await p.locator("input[type=email]").fill("review@example.org");
    await p.locator("input[type=password]").fill(password);
    await p.getByRole("button", { name: "Sign in" }).click();
    await p.getByRole("button", { name: "View document" }).first().click();
    await p.getByRole("button", { name: "Approve", exact: true }).click();
    await p.getByRole("status").filter({ hasText: "BMA-" }).waitFor();
    console.log(
      "Chrome passed: restricted sign-in, proof upload, reviewer preview, approval and reference",
    );
    await p.getByRole("button", { name: "View document" }).click();
    await p.getByRole("button", { name: "Approve", exact: true }).click();
    await p.getByText(/No documents waiting/).waitFor();
    await p.goto("http://localhost:13000");
    await p.locator("#login-email").fill("manager@example.org");
    await p.locator("#login-password").fill(password);
    await p.getByRole("button", { name: "Sign in", exact: true }).click();
    await p
      .getByText("Staff & roster", { exact: true })
      .filter({ visible: true })
      .first()
      .click();
    await p.getByRole("button", { name: "Add staff", exact: true }).click();
    await p.locator("#add-staff-name").fill("Test Member");
    await p.locator("#add-staff-email").fill("member@example.org");
    await p.locator("#staff-proof").setInputFiles({
      name: "authorization.png",
      mimeType: "image/png",
      buffer: await p.screenshot(),
    });
    await p
      .getByRole("button", { name: "Create account", exact: true })
      .click();
    await p.getByText("Authorization document submitted for review.").waitFor();
    const [[document]] = await db.query(
      "SELECT v.state FROM verification_files v JOIN users u ON u.id=v.subject_id WHERE v.subject_type='users' AND u.email='member@example.org'",
    );
    assert.equal(document.state, "pending");
    console.log(
      "Chrome passed: admin created staff and submitted authorization for review",
    );
    const temporary = await p.locator("code").first().innerText();
    await p.getByRole("button", { name: "Done", exact: true }).click();
    await p.getByRole("button", { name: /Verification documents/ }).click();
    const reviewer = await browser.newPage();
    await reviewer.goto("http://localhost:13000/operations");
    await reviewer.locator("input[type=email]").fill("review@example.org");
    await reviewer.locator("input[type=password]").fill(password);
    await reviewer.getByRole("button", { name: "Sign in" }).click();
    await reviewer.getByText(/Test Member/).waitFor();
    await reviewer.getByRole("button", { name: "View document" }).click();
    await reviewer.getByRole("button", { name: "Request changes" }).click();
    await reviewer.locator("textarea").fill("Please send a clearer image");
    await reviewer.getByRole("button", { name: "Send feedback" }).click();
    await reviewer.getByText(/No documents waiting/).waitFor();
    await p
      .getByRole("button", { name: "Refresh", exact: true })
      .first()
      .click();
    const member = p.locator("article").filter({ hasText: "Test Member" });
    await member.getByText(/clearer image/).waitFor();
    await member.locator("input[type=file]").setInputFiles(sample);
    await member.getByText("Under review").waitFor();
    await reviewer.getByRole("button", { name: /Refresh reviews/ }).click();
    await reviewer.getByRole("button", { name: "View document" }).click();
    await reviewer
      .getByRole("button", { name: "Approve", exact: true })
      .click();
    await reviewer.getByText(/No documents waiting/).waitFor();
    const staffLogin = await p.request.post(
      "http://localhost:15000/api/auth/login",
      { data: { email: "member@example.org", password: temporary } },
    );
    assert.equal(staffLogin.status(), 200);
    console.log(
      "Chrome passed: staff feedback, replacement, approval and successful sign-in request",
    );
    await p.setViewportSize({ width: 390, height: 850 });
    await p.goto("http://localhost:13001");
    await p.locator("button").first().waitFor();
    assert.ok(
      await p.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      ),
    );
    assert.deepEqual(errors, []);
    console.log(
      "Chrome passed: dispatcher login, telephone request, failure alert, sign out, hospital login screen, mobile caller screen",
    );
  } finally {
    await browser?.close();
    await staff?.close();
    await caller?.close();
    server?.closeAllConnections();
    server?.close();
    fs.rmSync(testDir, { recursive: true, force: true });
    await db.end();
    await admin.query("DROP DATABASE ??", [name]);
    await admin.end();
  }
}
run()
  .then(() => process.exit(0))
  .catch((e) => {
    console.error(e);
    process.exit(1);
  });
