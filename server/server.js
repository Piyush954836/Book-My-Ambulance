const express = require("express");
const http = require("http");
const cors = require("cors");
const helmet = require("helmet");
const { rateLimit } = require("express-rate-limit");
const dotenv = require("dotenv");
const db = require("./config/db");
const { runMigrations } = require("./db/migrate");
const { initRealtime } = require("./realtime");
const { startShiftScheduler } = require("./services/shiftScheduler");

// Route Imports
const authRoutes = require("./routes/authRoutes");
const staffRoutes = require("./routes/staffRoutes");
const resourceRoutes = require("./routes/resourceRoutes");
const doctorRoutes = require("./routes/doctorRoutes");
const incidentRoutes = require("./routes/incidentRoutes");
const activityRoutes = require("./routes/activityRoutes");
const hospitalRoutes = require("./routes/hospitalRoutes");
const dispatchRoutes = require("./routes/dispatchRoutes");
const fleetRoutes = require("./routes/fleetRoutes");
const driverRoutes = require("./routes/driverRoutes");
const publicRoutes = require("./routes/publicRoutes");

const dispatch = require("./services/dispatch");
// Load environment variables
dotenv.config();

const app = express();
const server = http.createServer(app);

const CLIENT_URL = new URL(process.env.CLIENT_URL || "http://localhost:3000").origin;
const USER_APP_URL = new URL(process.env.USER_APP_URL || "http://localhost:3001").origin;
const ALLOWED_ORIGINS = db.showcase ? [CLIENT_URL] : [...new Set([CLIENT_URL, USER_APP_URL])];

// 1. Middleware
if (db.showcase) app.set("trust proxy", 1);
app.use(helmet());
app.use(cors({ origin: ALLOWED_ORIGINS })); // The hospital portal and the citizen app
app.use(express.json());
app.use("/api", (req, res, next) => {
  res.set("Cache-Control", "no-store");
  next();
}); // Parses incoming JSON requests

// Generous general limit for all API traffic
const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 1500,
  standardHeaders: true,
  legacyHeaders: false,
});
// Vehicle trackers and the demo simulator report every second or so; they carry
// their own token and sit outside the per-IP limit meant for people.
// Vehicle positions are accepted only through authenticated driver sessions.

app.use("/api", apiLimiter);

// Tighter limit on auth endpoints to slow down credential brute-forcing
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 15,
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: "Too many attempts. Please try again later." },
});
app.use("/api/auth", authLimiter);

// 2. Socket.io Setup — authenticated connections, one room per hospital (see realtime.js)
initRealtime(server, CLIENT_URL);

// 3. API Routes
app.use("/api/operations", require("./routes/operations"));
app.use("/api/auth", authRoutes);
app.use("/api/verification", require("./routes/verification").router);
app.post(
  "/api/recommend",
  require("./middleware/authMiddleware").verifyToken,
  require("./middleware/requireRole")("admin", "staff"),
  async (req, res) => {
    const {
      patient_lat: lat,
      patient_lng: lng,
      needs_icu: needsIcu,
      specialist_departments: specialistDepartments,
    } = req.body;
    if (
      !Number.isFinite(Number(lat)) ||
      !Number.isFinite(Number(lng)) ||
      !Array.isArray(specialistDepartments) ||
      !specialistDepartments.every((d) => typeof d === "string")
    )
      return res.status(400).json({ error: "Check location and departments" });
    const data = await require("./services/recommend").rankHospitals({
      lat,
      lng,
      needsIcu,
      specialistDepartments,
    });
    if (!data.options.length)
      return res
        .status(404)
        .json({
          error: "No verified receiving hospital in range. Contact dispatch.",
        });
    res.json(data);
  },
);
app.use("/api/staff", staffRoutes);
app.use("/api/resources", resourceRoutes);
app.use("/api/doctors", doctorRoutes);
app.use("/api/incidents", incidentRoutes);
app.use("/api/activity", activityRoutes);
app.use("/api/hospital", hospitalRoutes);
app.use("/api/dispatch", dispatchRoutes);
app.use("/api/fleet", fleetRoutes);
app.use("/api/driver", driverRoutes);
app.use("/api/public", require("./routes/publicExtras"));
app.use("/api/public", publicRoutes);

app.get(["/", "/health"], (req, res) => {
  res.send("Hospital Coordination API is running...");
});

// 4. Start the Server
// Creates/updates the schema (db/migrations) and verifies the pool before accepting traffic.
const PORT = process.env.PORT || 5000;

async function start() {
  try {
    await runMigrations();
    const [rows] = await db.query("SELECT 1 + 1 AS result");
    console.log("✅ MySQL connected. Test Result:", rows[0].result);

    // Free ambulances stranded by a crash and resume pending hospital requests.
    await dispatch.resumeOnStartup();
  } catch (err) {
    console.error("❌ Database setup failed:", err.message);
    process.exit(1); // Stop the server if DB is not reachable
  }

  server.listen(PORT, () => {
    console.log(`🚀 Server running on http://localhost:${PORT}`);
  });

  startShiftScheduler();
}

if (require.main === module) {
  if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32)
    throw Error("Set JWT_SECRET to at least 32 characters");
  start();
}
module.exports = { app, server };
