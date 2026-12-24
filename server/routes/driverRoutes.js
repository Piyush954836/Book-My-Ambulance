const express = require("express");
const router = express.Router();
const c = require("../controllers/driverController");
const { verifyToken } = require("../middleware/authMiddleware");
const requireRole = require("../middleware/requireRole");
const validate = require("../middleware/validate");
const schemas = require("../middleware/schemas");

// The driver's phone app
router.use(verifyToken, requireRole("driver"));

router.get("/me", c.getMe);
router.post("/shift", validate(schemas.driverShift), c.setShift);
router.post("/location", validate(schemas.driverLocation), c.updateLocation);
router.post("/offers/:id/accept", c.acceptOffer);
router.post("/offers/:id/decline", c.declineOffer);
router.get("/jobs/:id/route", c.jobRoute);
router.post("/jobs/:id/picked-up", c.markStep("picked_up"));
router.post("/jobs/:id/arrived", c.markStep("arrived"));

router.post("/jobs/:id/assist", async (req, res) => {
  const reason = req.body?.reason;
  if (
    typeof reason !== "string" ||
    reason.trim().length < 3 ||
    reason.length > 200
  )
    return res.status(400).json({ error: "Describe the issue" });
  const [r] = await require("../config/db").query(
    "UPDATE incidents i JOIN ambulances a ON a.id=i.ambulance_id SET i.escalation=? WHERE i.id=? AND a.current_driver_id=? AND i.status IN ('requested','unplaced','accepted','picked_up','arrived')",
    [reason.trim(), req.params.id, req.user.id],
  );
  if (!r.affectedRows)
    return res.status(409).json({ error: "Check active job" });
  res.json({ ok: true });
});
module.exports = router;
