const db = require("../config/db");
// Return operational facts for human review. Do not depend on an external model.
async function rankHospitals({
  lat,
  lng,
  needsIcu,
  specialistDepartments = [],
}) {
  const radius = Number(process.env.HOSPITAL_RADIUS_KM) || 50;
  const [rows] = await db.query(
    `SELECT h.id,h.name,h.address,h.city,h.phone,
 ST_Distance_Sphere(POINT(h.longitude,h.latitude),POINT(?,?))/1000 AS distance_km,
 COALESCE(SUM(IF(t.name='Beds',r.current_count,0)),0) AS beds_available,
 COALESCE(SUM(IF(t.name='ICU',r.current_count,0)),0) AS icu_available,
 (SELECT COUNT(*) FROM doctors doc JOIN departments d ON d.id=doc.department_id WHERE doc.hospital_id=h.id AND doc.verified_at IS NOT NULL AND doc.status='on_duty' AND d.name IN (?)) AS specialist_doctors,
 (SELECT COUNT(*) FROM doctors doc JOIN departments d ON d.id=doc.department_id WHERE doc.hospital_id=h.id AND doc.verified_at IS NOT NULL AND doc.status='on_duty' AND d.name IN ('Emergency','Trauma')) AS emergency_doctors
 FROM hospitals h LEFT JOIN hospital_resources r ON r.hospital_id=h.id LEFT JOIN resource_types t ON t.id=r.resource_type_id
 WHERE h.verified_at IS NOT NULL GROUP BY h.id HAVING distance_km<=?
 ORDER BY distance_km LIMIT 40`,
    [
      lng,
      lat,
      specialistDepartments.length ? specialistDepartments : ["Emergency"],
      radius,
    ],
  );
  const options = rows.map((r) => ({
    ...r,
    distance_km: Number(r.distance_km.toFixed(2)),
    flags: {
      no_beds: !Number(r.beds_available),
      icu_unavailable: !!needsIcu && !Number(r.icu_available),
    },
  }));
  const score = (r) =>
    Number(needsIcu ? r.icu_available : r.beds_available) > 0 ? 1 : 0;
  options.sort(
    (a, b) =>
      score(b) - score(a) ||
      Number(!!b.specialist_doctors) - Number(!!a.specialist_doctors) ||
      a.distance_km - b.distance_km,
  );
  return { options, radius_km: radius, ambulance: null };
}
module.exports = { rankHospitals };
