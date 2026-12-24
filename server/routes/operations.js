const router = require("express").Router();
const db = require("../config/db");
const dispatch = require("../services/dispatch");
const jwt = require("jsonwebtoken");
const bcrypt = require("bcryptjs");
const { randomUUID } = require("node:crypto");
const { publicRequest } = require("../middleware/schemas");
const { GPS_STALE_MINUTES } = require("../services/fleet");
const ensure = (ok, message, status = 409) => {
  if (!ok) throw new dispatch.DispatchError(status, message);
};
const query = async (sql, args = []) => (await db.query(sql, args))[0];
async function transaction(work) {
  const c = await db.getConnection();
  try {
    await c.beginTransaction();
    await work(c);
    await c.commit();
  } catch (e) {
    await c.rollback();
    throw e;
  } finally {
    c.release();
  }
}
function audit(c, req, action, id, reason) {
  return c.query(
    "INSERT INTO operator_events(operator_id,action,subject_id,reason) VALUES(?,?,?,?)",
    [req.operator.id, action, id, reason],
  );
}
router.post(
  "/login",
  require("express-rate-limit").rateLimit({ limit: 15, windowMs: 60000 }),
  async (req, res) => {
    const { email, password } = req.body || {};
    ensure(
      typeof email === "string" && typeof password === "string",
      "Enter email and password",
      400,
    );
    const [op] = await query(
      "SELECT * FROM operators WHERE email=? AND active=1",
      [email],
    );
    ensure(
      op && (await bcrypt.compare(password, op.password_hash)),
      "Invalid operator credentials",
      401,
    );
    res.json({
      role: op.role,
      token: jwt.sign({ operator: op.id }, process.env.JWT_SECRET, {
        audience: "operations",
        expiresIn: "8h",
      }),
    });
  },
);
router.use(async (req, res, next) => {
  let identity;
  try {
    identity = jwt.verify(
      req.get("authorization")?.split(" ")[1],
      process.env.JWT_SECRET,
      { audience: "operations" },
    );
  } catch {
    return res.status(401).json({ error: "Sign in to operations" });
  }
  const [op] = await query(
    "SELECT id,role FROM operators WHERE id=? AND active=1",
    [identity.operator],
  );
  ensure(op, "Account disabled", 403);
  req.operator = op;
  res.set("Cache-Control", "no-store");
  next();
});
const role = (name) => (req, res, next) => {
  ensure(req.operator.role === name, "Access denied", 403);
  next();
};
const reviewer = role("reviewer"),
  dispatcher = role("dispatcher");
const verification = require("./verification");
router.get("/reviews", reviewer, async (req, res) =>
  res.json(await verification.list()),
);
router.get("/reviews/:type/:id/:revision", reviewer, async (req, res) => {
  const { type, id, revision } = req.params;
  ensure(
    verification.valid(type, id) && /^[1-9]\d*$/.test(revision),
    "Invalid review",
    400,
  );
  const [file] = await query(
    "SELECT mime,evidence FROM verification_files WHERE subject_type=? AND subject_id=? AND revision=? AND state='pending'",
    [type, id, revision],
  );
  ensure(file, "Document unavailable. Refresh the queue.", 404);
  res.type(file.mime).send(file.evidence);
});
router.post("/reviews/:type/:id", reviewer, async (req, res) => {
  const { type, id } = req.params;
  const { decision, revision, reason } = req.body || {};
  ensure(
    verification.valid(type, id) &&
      ["approve", "reject"].includes(decision) &&
      Number.isSafeInteger(revision),
    "Invalid decision",
    400,
  );
  const approve = decision === "approve";
  if (!approve)
    ensure(
      typeof reason === "string" &&
        reason.trim().length >= 5 &&
        reason.trim().length <= 255,
      "Explain what to correct in 5 to 255 characters.",
      400,
    );
  const reference = approve ? "BMA-" + randomUUID() : null;
  await transaction(async (c) => {
    const [[subject]] = await c.query(
      "SELECT id FROM " +
        type +
        " WHERE id=? AND verified_at IS NULL FOR UPDATE",
      [id],
    );
    ensure(subject, "Profile no longer pending.");
    const [result] = await c.query(
      "UPDATE verification_files SET state=?,reason=?,approval_ref=?,decided_at=NOW(),evidence=NULL,mime=NULL WHERE subject_type=? AND subject_id=? AND state='pending' AND revision=?",
      [
        approve ? "approved" : "rejected",
        approve ? null : reason.trim(),
        reference,
        type,
        id,
        revision,
      ],
    );
    ensure(
      result.affectedRows,
      "Document missing or changed. Refresh the queue.",
    );
    if (approve) {
      const [r] = await c.query(
        "UPDATE " +
          type +
          " SET verified_at=NOW() WHERE id=?" +
          (type === "hospitals"
            ? ""
            : " AND hospital_id IN (SELECT id FROM hospitals WHERE verified_at IS NOT NULL)"),
        [id],
      );
      ensure(r.affectedRows, "Approve the hospital first.");
    }
    await audit(
      c,
      req,
      (approve ? "verified." : "rejected.") + type,
      id,
      reference || reason.trim(),
    );
  });
  res.json({ ok: true, reference });
});
router.get("/queue", dispatcher, async (req, res) => {
  const cases = await query(
    `SELECT i.id,i.status,i.dispatched_at,i.ambulance_search,i.ambulance_id,i.accepted_at,i.picked_up_at,i.needs_icu,i.escalation,i.caller_phone,i.pickup_address,i.patient_lat,i.patient_lng,i.complaint,i.severity,i.dispatcher_id,o.email AS owner,
 IF(i.accepted_at,h.name,NULL) AS destination,a.contact,a.vehicle_number,a.location_updated_at,
 (a.id IS NOT NULL AND (a.location_updated_at IS NULL OR a.location_updated_at<?)) AS stale,
 (i.assigned_at < NOW()-INTERVAL 10 MINUTE AND i.picked_up_at IS NULL AND i.ambulance_id IS NOT NULL) AS pickup_delay,
 (SELECT COUNT(*) FROM bed_holds b WHERE b.incident_id=i.id AND b.status='held') AS holds
 FROM incidents i LEFT JOIN operators o ON o.id=i.dispatcher_id LEFT JOIN hospitals h ON h.id=i.hospital_id LEFT JOIN ambulances a ON a.id=i.ambulance_id
 WHERE i.status IN ('requested','unplaced','accepted','picked_up','arrived')
 ORDER BY i.escalation IS NOT NULL DESC,i.ambulance_search='failed' DESC,i.dispatched_at`,
    [new Date(Date.now() - GPS_STALE_MINUTES * 60000)],
  );
  const hospitals = await query(
    "SELECT id,name,city,phone FROM hospitals WHERE verified_at IS NOT NULL",
  );
  const trips = await query(
    "SELECT id,pickup_address,destination,scheduled_at,caller_phone,notes,status FROM scheduled_trips WHERE status IN ('requested','confirmed') ORDER BY scheduled_at",
  );
  const [metrics] =
    await query(`SELECT COUNT(*) AS total, COUNT(handed_over_at) AS handovers,COUNT(cancelled_at) AS cancellations,
    COUNT(IF(ambulance_search='failed',1,NULL)) AS failures,
    ROUND(AVG(TIMESTAMPDIFF(SECOND,dispatched_at,assigned_at))) AS assignment,
    ROUND(AVG(TIMESTAMPDIFF(SECOND,dispatched_at,accepted_at))) AS acceptance
    FROM incidents WHERE dispatched_at>=NOW()-INTERVAL 24 HOUR`);
  res.json({ cases, hospitals, trips, metrics, me: req.operator.id });
});
router.post("/scheduled/:id", dispatcher, async (req, res) => {
  const { status, reason } = req.body;
  ensure(
    ["confirmed", "declined", "completed"].includes(status) &&
      typeof reason === "string" &&
      reason.trim().length >= 3 &&
      reason.length <= 255,
    "Record phone confirmation or reason",
    400,
  );
  await transaction(async (c) => {
    const [r] = await c.query(
      "UPDATE scheduled_trips SET status=? WHERE id=? AND status=?",
      [
        status,
        req.params.id,
        status === "completed" ? "confirmed" : "requested",
      ],
    );
    ensure(r.affectedRows, "Schedule already changed");
    await audit(c, req, "scheduled." + status, req.params.id, reason);
  });
  res.json({ ok: true });
});
router.post("/calls", dispatcher, async (req, res) => {
  const data = publicRequest.safeParse(req.body);
  ensure(
    data.success,
    "Enter valid contact, pickup coordinates and request details",
    400,
  );
  const user = await query(
    "INSERT INTO public_users(device_id,phone) VALUES(?,?)",
    [randomUUID(), data.data.caller_phone],
  );
  const incident = await dispatch.createPublicIncident(
    { id: user.insertId },
    data.data,
  );
  await query("UPDATE incidents SET dispatcher_id=? WHERE id=?", [
    req.operator.id,
    incident.id,
  ]);
  await audit(db, req, "call", incident.id, "Telephone request");
  res.status(201).json(incident);
});
router.post("/cases/:id/:action", dispatcher, async (req, res) => {
  const { id, action } = req.params;
  const { reason, hospitalId, ambulanceId } = req.body || {};
  ensure(
    typeof reason === "string" &&
      reason.trim().length >= 3 &&
      reason.length <= 255,
    "Enter a reason or call reference",
    400,
  );
  let oldDriver;
  await transaction(async (c) => {
    const [[row]] = await c.query(
      "SELECT * FROM incidents WHERE id=? AND status IN ('requested','unplaced','accepted','picked_up','arrived') FOR UPDATE",
      [id],
    );
    ensure(row, "Trip no longer active");
    if (action === "claim") {
      await c.query("UPDATE incidents SET dispatcher_id=? WHERE id=?", [
        req.operator.id,
        id,
      ]);
    } else {
      ensure(
        row.dispatcher_id === req.operator.id,
        "Take responsibility for this case first",
        403,
      );
      if (action === "retry") {
        ensure(
          !row.picked_up_at &&
            Number(ambulanceId || 0) === Number(row.ambulance_id || 0) &&
            (row.ambulance_id || row.ambulance_search === "failed"),
          "Trip changed or pickup already confirmed",
        );
        if (row.ambulance_id) {
          const [[a]] = await c.query(
            "SELECT current_driver_id FROM ambulances WHERE id=? FOR UPDATE",
            [row.ambulance_id],
          );
          oldDriver = a.current_driver_id;
          await c.query(
            "UPDATE ambulances SET status='offline', current_driver_id=NULL WHERE id=?",
            [row.ambulance_id],
          );
        }
        await c.query(
          "UPDATE incidents SET ambulance_id=NULL,assigned_at=NULL, ambulance_search='searching',escalation=NULL WHERE id=?",
          [id],
        );
        await c.query(
          "UPDATE ambulance_offers SET status='cancelled' WHERE incident_id=? AND status IN ('pending','accepted')",
          [id],
        );
      } else if (action === "hospital") {
        ensure(
          row.status === "unplaced" && Number.isSafeInteger(hospitalId),
          "Select a receiving hospital",
        );
        const [[h]] = await c.query(
          "SELECT id FROM hospitals WHERE id=? AND verified_at IS NOT NULL",
          [hospitalId],
        );
        ensure(h, "Hospital not verified");
        const [[asked]] = await c.query(
          "SELECT id FROM incident_requests WHERE hospital_id=? AND incident_id=?",
          [hospitalId, id],
        );
        ensure(!asked, "Already contacted. Select another hospital.");
        await c.query(
          "INSERT INTO incident_requests(incident_id,hospital_id,rank_order) SELECT ?,?,COALESCE(MAX(rank_order),0)+1 FROM incident_requests WHERE incident_id=?",
          [id, hospitalId, id],
        );
        await c.query(
          "UPDATE incidents SET status='requested',hospital_id=? WHERE id=?",
          [hospitalId, id],
        );
      } else if (action === "resolve") {
        await c.query("UPDATE incidents SET escalation=NULL WHERE id=?", [id]);
      } else ensure(action === "note", "Unknown action", 400);
    }
    await audit(c, req, action, id, reason);
  });
  if (action === "retry") {
    if (oldDriver)
      require("../realtime").emitToUser(oldDriver, "incident_updated", {
        id: Number(id),
        status: "cancelled",
      });
    await dispatch.offerAmbulance(Number(id), true);
  }
  if (action === "hospital") await dispatch.askAll(Number(id));
  res.json({ ok: true });
});
router.get("/history", async (req, res) =>
  res.json(
    await query(
      "SELECT action,subject_id,reason,created_at FROM operator_events WHERE operator_id=? ORDER BY id DESC LIMIT 30",
      [req.operator.id],
    ),
  ),
);
router.use((err, req, res, next) => {
  if (!err.status) console.error("Operations error", err.code);
  res.status(err.status || 500).json({
    error: err.status
      ? err.message
      : "Operation failed. Refresh before retrying.",
  });
});
module.exports = router;
