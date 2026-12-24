const express = require("express");
const { createHash, randomBytes } = require("node:crypto");
const { z } = require("zod");
const db = require("../config/db");
const { verifyPublicToken, normalisePhone } = require("../services/publicAuth");
const router = express.Router();
const validId = z.string().regex(/^[1-9]\d{0,9}$/);
const schedule = z.object({
  pickup_address: z.string().trim().min(3).max(300),
  destination: z.string().trim().min(3).max(300),
  scheduled_at: z.iso.datetime(),
  caller_phone: z.string().regex(/^(?:\+?91)?[6-9]\d{9}$/),
  notes: z.string().trim().max(300).optional().default(""),
});
router.use((req, res, next) => {
  res.set("Cache-Control", "private, no-store");
  next();
});
router.post("/scheduled", verifyPublicToken, async (req, res) => {
  const parsed = schedule.safeParse(req.body);
  if (!parsed.success)
    return res
      .status(400)
      .json({ error: "Check addresses, phone number and pickup time." });
  const { pickup_address, destination, scheduled_at, caller_phone, notes } =
    parsed.data;
  const when = new Date(scheduled_at);
  if (when <= new Date() || when.getTime() > Date.now() + 90 * 86400000)
    return res
      .status(400)
      .json({ error: "Choose a future pickup within 90 days." });
  try {
    const [record] = await db.query(
      "INSERT INTO scheduled_trips(public_user_id,pickup_address,destination,scheduled_at,caller_phone,notes) VALUES (?,?,?,?,?,?)",
      [
        req.publicUser.id,
        pickup_address,
        destination,
        when,
        normalisePhone(caller_phone),
        notes,
      ],
    );
    res.status(201).json({ id: record.insertId, status: "requested" });
  } catch (e) {
    if (e.code === "ER_DUP_ENTRY")
      return res
        .status(409)
        .json({ error: "A request already exists for this pickup time." });
    throw e;
  }
});
router.get("/scheduled", verifyPublicToken, async (req, res) => {
  const [rows] = await db.query(
    "SELECT id,pickup_address,destination,scheduled_at,status FROM scheduled_trips WHERE public_user_id=? ORDER BY scheduled_at DESC LIMIT 100",
    [req.publicUser.id],
  );
  res.json(rows);
});
router.post("/scheduled/:id/cancel", verifyPublicToken, async (req, res) => {
  if (!validId.safeParse(req.params.id).success) return res.sendStatus(404);
  const [r] = await db.query(
    "UPDATE scheduled_trips SET status='cancelled' WHERE id=? AND public_user_id=? AND status IN ('requested','confirmed') AND scheduled_at>NOW()",
    [req.params.id, req.publicUser.id],
  );
  if (!r.affectedRows)
    return res
      .status(409)
      .json({ error: "Unable to cancel this trip. Contact dispatch." });
  res.json({ status: "cancelled" });
});
const hash = (value) => createHash("sha256").update(value).digest();
const active =
  "i.status IN ('requested','accepted','picked_up','arrived','unplaced')";
router.post("/requests/:id/share", verifyPublicToken, async (req, res) => {
  if (!validId.safeParse(req.params.id).success) return res.sendStatus(404);
  const token = randomBytes(32).toString("hex");
  const expires = new Date(Date.now() + 3600000);
  const [r] = await db.query(
    `INSERT INTO family_links (incident_id,token_hash,expires_at)
 SELECT i.id,?,? FROM incidents i WHERE i.id=? AND i.public_user_id=? AND i.requester_relationship IN ('self','family') AND ${active}
 ON DUPLICATE KEY UPDATE token_hash=?, expires_at=?`,
    [
      hash(token),
      expires,
      req.params.id,
      req.publicUser.id,
      hash(token),
      expires,
    ],
  );
  if (!r.affectedRows)
    return res
      .status(404)
      .json({ error: "Only a current personal or family trip can be shared." });
  res.json({ token, expires });
});
router.delete("/requests/:id/share", verifyPublicToken, async (req, res) => {
  if (!validId.safeParse(req.params.id).success) return res.sendStatus(404);
  await db.query(
    "DELETE s FROM family_links s JOIN incidents i ON i.id=s.incident_id WHERE i.id=? AND i.public_user_id=?",
    [req.params.id, req.publicUser.id],
  );
  res.sendStatus(204);
});
// Tokens travel in the POST body, never the HTTP URL. No location or identity is shared.
router.post("/family", async (req, res) => {
  const token = req.body?.token;
  if (typeof token !== "string" || !/^[a-f0-9]{64}$/.test(token))
    return res.sendStatus(404);
  const [[row]] = await db.query(
    `SELECT i.ambulance_search,i.accepted_at IS NOT NULL AS hospital_confirmed,
 i.picked_up_at IS NOT NULL AS picked_up,i.arrived_at IS NOT NULL AS arrived,s.expires_at
 FROM family_links s JOIN incidents i ON i.id=s.incident_id
 WHERE s.token_hash=? AND s.expires_at>NOW() AND i.requester_relationship IN ('self','family') AND ${active}`,
    [hash(token)],
  );
  if (!row) return res.sendStatus(404);
  res.json(row);
});
module.exports = router;
