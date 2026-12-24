const express = require("express");
const jwt = require("jsonwebtoken");
const db = require("../config/db");
const { verifyToken } = require("../middleware/authMiddleware");
const router = express.Router();
const labels = {
  hospitals: "CONCAT(s.name,' / ',s.address)",
  users: "CONCAT(s.name,' / ',s.role,' / ',s.email)",
  doctors: "s.name",
  ambulances: "CONCAT(s.vehicle_number,' / ',s.type)",
};
function valid(type, id) {
  return Object.hasOwn(labels, type) && /^[1-9]\d{0,9}$/.test(id);
}
function issue(id) {
  return jwt.sign({ applicant: id }, process.env.JWT_SECRET, {
    audience: "verification",
    expiresIn: "30m",
  });
}
router.use(async (req, res, next) => {
  const token = req.get("X-Verification");
  if (!token) return verifyToken(req, res, next);
  let identity;
  try {
    identity = jwt.verify(token, process.env.JWT_SECRET, {
      audience: "verification",
    });
  } catch {
    return res
      .status(401)
      .json({ error: "Sign in again to continue verification." });
  }
  const [[user]] = await db.query(
    "SELECT id,hospital_id,role,doctor_id FROM users WHERE id=? AND is_active=1",
    [identity.applicant],
  );
  if (!user) return res.sendStatus(403);
  req.user = user;
  req.restricted = true;
  next();
});
// Use the same scope for listing and writing. Only signed-in admins manage the entire roster.
function scope(type, req) {
  const u = req.user;
  if (type === "hospitals")
    return u.role === "admin" ? ["s.id=?", u.hospital_id] : null;
  if (u.role === "admin" && !req.restricted)
    return ["s.hospital_id=?", u.hospital_id];
  if (type === "users") return ["s.id=?", u.id];
  if (type === "doctors" && u.doctor_id)
    return ["s.id=? AND s.hospital_id=?", u.doctor_id, u.hospital_id];
  return null;
}
async function list(req) {
  const items = [];
  for (const [type, label] of Object.entries(labels)) {
    const filter = req
      ? scope(type, req)
      : ["s.verified_at IS NULL AND v.state='pending'"];
    if (!filter) continue;
    const [where, ...args] = filter;
    const [rows] = await db.query(
      `SELECT s.id,${label} AS label,h.name AS organization,
 ${type === "users" ? "s.role" : "NULL"} AS accountRole,
 h.verified_at IS NOT NULL AS hospitalReady,
 IF(s.verified_at IS NOT NULL,'approved',COALESCE(v.state,'missing')) AS state,
 v.reason,v.approval_ref,v.revision,v.submitted_at
 FROM ${type} s JOIN hospitals h ON h.id=${type === "hospitals" ? "s.id" : "s.hospital_id"}
 LEFT JOIN verification_files v ON v.subject_type=? AND v.subject_id=s.id
 WHERE ${where} ORDER BY v.submitted_at,s.id`,
      [type, ...args],
    );
    items.push(...rows.map((r) => ({ ...r, type })));
  }
  return items;
}
router.get("/", async (req, res) => res.json(await list(req)));
router.post(
  "/:type/:id",
  express.raw({ type: ["image/png", "image/jpeg"], limit: "2mb" }),
  async (req, res) => {
    const { type, id } = req.params;
    if (!valid(type, id)) return res.sendStatus(400);
    const filter = scope(type, req);
    if (!filter) return res.sendStatus(403);
    const b = req.body;
    const png = req.is("image/png");
    if (
      !Buffer.isBuffer(b) ||
      b.length < 32 ||
      !(png
        ? b.subarray(0, 8).toString("hex") === "89504e470d0a1a0a" &&
          b.subarray(-8).toString("hex") === "49454e44ae426082"
        : b.subarray(0, 3).toString("hex") === "ffd8ff" &&
          b.subarray(-2).toString("hex") === "ffd9")
    )
      return res
        .status(400)
        .json({ error: "Choose a valid PNG or JPEG image." });
    const [where, ...args] = filter;
    const c = await db.getConnection();
    try {
      await c.beginTransaction();
      const [[subject]] = await c.query(
        `SELECT s.id FROM ${type} s WHERE s.id=? AND s.verified_at IS NULL AND ${where} FOR UPDATE`,
        [id, ...args],
      );
      if (!subject) {
        await c.rollback();
        return res.sendStatus(404);
      }
      const [[prev]] = await c.query(
        "SELECT state FROM verification_files WHERE subject_type=? AND subject_id=? FOR UPDATE",
        [type, id],
      );
      if (prev && prev.state !== "rejected") {
        await c.rollback();
        return res
          .status(409)
          .json({ error: "Already submitted. Refresh to check status." });
      }
      const mime = png ? "image/png" : "image/jpeg";
      if (prev)
        await c.query(
          "UPDATE verification_files SET state='pending',revision=revision+1,evidence=?,mime=?,reason=NULL,submitted_at=NOW(),decided_at=NULL WHERE subject_type=? AND subject_id=?",
          [b, mime, type, id],
        );
      else
        await c.query(
          "INSERT INTO verification_files(subject_type,subject_id,evidence,mime) VALUES(?,?,?,?)",
          [type, id, b, mime],
        );
      await c.commit();
      res.json({ ok: true });
    } catch (e) {
      await c.rollback();
      throw e;
    } finally {
      c.release();
    }
  },
);
router.use((err, req, res, next) => {
  if (err.status === 413)
    return res.status(413).json({ error: "Image must be 2 MB or smaller." });
  console.error("Verification error", err.code);
  res.status(500).json({ error: "Could not process verification." });
});
module.exports = { router, issue, list, valid };
