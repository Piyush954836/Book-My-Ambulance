// One local, disposable MySQL 8 instance. Never reads the production database config.
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const net = require("node:net");
const { execFileSync, spawn } = require("node:child_process");
const { randomBytes } = require("node:crypto");
const { once } = require("node:events");
const sleep = require("node:timers/promises").setTimeout;
const bin =
  process.env.MYSQLD_BIN ||
  (process.platform === "win32"
    ? "C:/Program Files/MySQL/MySQL Server 8.0/bin/mysqld.exe"
    : "mysqld");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "bma-demo-"));
const dir = path.join(tmp, "data");
const password = randomBytes(24).toString("hex");
let mysql,
  connection,
  stopping = false;
const portals = [];
let stopSweep = () => {};
async function stop(code) {
  if (stopping) return;
  stopping = true;
  stopSweep();
  await Promise.allSettled(portals.map((p) => p.close()));
  if (mysql?.pid && mysql.exitCode === null) {
    const exit = once(mysql, "exit");
    try {
      await connection.query("SHUTDOWN");
    } catch {
      mysql.kill();
    }
    await Promise.race([exit, sleep(8000)]);
  }
  if (!mysql?.pid || mysql.exitCode !== null)
    fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 3 });
  process.exit(code);
}
const alternate = process.argv.includes("--alternate");
const staffPort = alternate ? 3100 : 3000;
const callerPort = alternate ? 3101 : 3001;
const apiPort = alternate ? 5100 : 5000;
const local = (port) => "http://localhost:" + port;
async function demo() {
  const socket = net.createServer();
  socket.listen(0, "127.0.0.1");
  await once(socket, "listening");
  const port = socket.address().port;
  socket.close();
  await once(socket, "close");
  const args = ["--no-defaults", "--datadir=" + dir];
  console.log("Preparing temporary MySQL. Use fictional information only.");
  execFileSync(bin, [...args, "--initialize-insecure"], {
    windowsHide: true,
    timeout: 90000,
  });
  const init = path.join(tmp, "init.sql");
  fs.writeFileSync(
    init,
    "ALTER USER 'root'@'localhost' IDENTIFIED BY '" + password + "';\n",
    { mode: 0o600 },
  );
  mysql = spawn(
    bin,
    [
      ...args,
      "--console",
      "--init-file=" + init,
      "--bind-address=127.0.0.1",
      "--mysqlx=OFF",
      "--port=" + port,
    ],
    { windowsHide: true, stdio: "inherit" },
  );
  mysql.on("exit", () => {
    if (!stopping) stop(1);
  });
  Object.assign(process.env, {
    DB_USER: "root",
    DB_HOST: "127.0.0.1",
    DB_PORT: String(port),
    DB_PASSWORD: password,
    DB_SERVER_PUBLIC_KEY: fs.readFileSync(
      path.join(dir, "public_key.pem"),
      "utf8",
    ),
    MAPBOX_TOKEN: "",
    DB_NAME: "bma_demo",
    DB_SSL: "false",
    JWT_SECRET: randomBytes(32).toString("hex"),
    ROUTING_PROVIDER: "none",
    CLIENT_URL: local(staffPort),
    VITE_API_URL: local(apiPort),
    USER_APP_URL: local(callerPort),
    NODE_ENV: "development",
  });
  for (let i = 0; i < 60 && !connection; i++) {
    try {
      connection = await require("mysql2/promise").createConnection({
        user: "root",
        host: "127.0.0.1",
        port,
        serverPublicKey: process.env.DB_SERVER_PUBLIC_KEY,
        password,
      });
    } catch (err) {
      if (i === 8) console.error(err.code, err.message);
      await sleep(500);
    }
  }
  if (!connection) throw Error("Temporary MySQL did not start");
  if (process.argv.includes("--verify")) {
    Object.assign(process.env, {
      TEST_DB_PORT: String(port),
      TEST_DB_USER: "root",
      TEST_DB_PASSWORD: password,
    });
    for (const args of [
      ["--test", "server/tests/dispatch.test.js"],
      ["server/tests/browser.js"],
    ]) {
      execFileSync(process.execPath, args, {
        stdio: "inherit",
        windowsHide: true,
      });
    }
    return stop(0);
  }
  await require("./db/migrate").runMigrations();
  const db = require("./config/db");
  const credentials = [];
  for (const role of ["reviewer", "dispatcher"]) {
    const secret = randomBytes(15).toString("hex");
    await db.query(
      "INSERT INTO operators(email,role,password_hash) VALUES(?,?,?)",
      [role + "@example.org", role, await require("bcryptjs").hash(secret, 10)],
    );
    credentials.push(role + "@example.org  " + secret);
  }
  const { server } = require("./server");
  stopSweep = await require("./services/dispatch").resumeOnStartup();
  require("./services/shiftScheduler").startShiftScheduler();
  server.listen(apiPort, "localhost");
  await once(server, "listening");
  if (db.showcase) {
    // Build with the local API origin and serve the same static files and routes as Vercel.
    execFileSync(process.execPath, [process.env.npm_execpath, "run", "build:showcase"], {
      windowsHide: true,
      stdio: "inherit",
    });
    const express = require("express");
    const site = express();
    const config = require("../vercel.json");
    const root = path.resolve(__dirname, "..", config.outputDirectory);
    for (const { source, destination } of config.rewrites) {
      site.get(source, (req, res) => res.sendFile(path.join(root, destination)));
    }
    site.use(express.static(root));
    const frontend = site.listen(staffPort, "localhost");
    await once(frontend, "listening");
    portals.push(frontend);
    console.log("Demo " + local(staffPort));
    if (process.argv.includes("--check")) {
      await require("./tests/showcase")(local(staffPort), local(apiPort));
      return stop(0);
    }
    console.log("Temporary operator logins\n" + credentials.join("\n"));
    return;
  }
  const { createRequire } = require("node:module");
  const { pathToFileURL } = require("node:url");
  const { createServer } = await import(
    pathToFileURL(
      createRequire(path.resolve(__dirname, "../client/package.json")).resolve(
        "vite",
      ),
    ).href
  );
  for (const [folder, port] of [
    ["client", staffPort],
    ["user-app", callerPort],
  ]) {
    const portal = await createServer({
      root: path.resolve(__dirname, "..", folder),
      cacheDir: path.join(tmp, folder),
      server: { port, strictPort: true, host: "localhost" },
    });
    portals.push(portal);
    await portal.listen();
  }
  console.log(
    "Caller " +
      local(callerPort) +
      " | Staff " +
      local(staffPort) +
      " | Operations " +
      local(staffPort) +
      "/operations",
  );
  if (!process.argv.includes("--smoke"))
    console.log("Temporary operator logins\n" + credentials.join("\n"));
  if (process.argv.includes("--smoke")) {
    for (const url of [
      local(staffPort) + "/operations",
      local(callerPort),
      local(apiPort) + "/api/public/config",
    ])
      if (!(await fetch(url)).ok) throw Error("Unavailable " + url);
    console.log("Demo endpoints ready");
    await stop(0);
  }
}
for (const signal of ["SIGINT", "SIGTERM"]) process.once(signal, () => stop(0));
demo().catch((err) => {
  console.error(err.message);
  stop(1);
});
