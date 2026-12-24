-- Allow ambulance dispatch to start even without a nearby receiving hospital.
ALTER TABLE incidents MODIFY hospital_id INT NULL;
-- A second tab must not claim a second crew for the same active caller.
ALTER TABLE incidents ADD active_public_request TINYINT
 GENERATED ALWAYS AS (IF(status IN ('requested','accepted','picked_up','arrived','unplaced'),1,NULL)) STORED,
 ADD UNIQUE KEY one_request_per_device(public_user_id, active_public_request);
