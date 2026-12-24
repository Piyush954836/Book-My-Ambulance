const GPS_STALE_MINUTES = Number(process.env.GPS_STALE_MINUTES) || 2;
function dispatchableAmbulances(alias = "a") {
  return {
    sql: `${alias}.status='available' AND ${alias}.is_active AND ${alias}.verified_at IS NOT NULL
 AND ${alias}.latitude IS NOT NULL AND ${alias}.longitude IS NOT NULL
 AND ${alias}.location_source='gps' AND ${alias}.location_updated_at >= ?
 AND EXISTS (SELECT 1 FROM users driver JOIN hospitals owner ON owner.id=driver.hospital_id
 WHERE driver.id=${alias}.current_driver_id AND driver.ambulance_id=${alias}.id AND driver.role='driver'
 AND driver.hospital_id=${alias}.hospital_id AND driver.is_active AND driver.verified_at IS NOT NULL AND owner.verified_at IS NOT NULL)`,
    params: [new Date(Date.now() - GPS_STALE_MINUTES * 60000)],
  };
}
module.exports = { dispatchableAmbulances, GPS_STALE_MINUTES };
