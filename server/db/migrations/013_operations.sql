ALTER TABLE hospitals ADD verified_at DATETIME NULL;
ALTER TABLE users ADD verified_at DATETIME NULL;
ALTER TABLE ambulances ADD verified_at DATETIME NULL;
ALTER TABLE doctors ADD verified_at DATETIME NULL;
ALTER TABLE incidents ADD dispatcher_id INT NULL, ADD assigned_at DATETIME NULL,
 ADD handed_over_by INT NULL, ADD escalation VARCHAR(255) NULL;
CREATE TABLE operators (
 id INT PRIMARY KEY AUTO_INCREMENT, email VARCHAR(180) UNIQUE NOT NULL,
 password_hash VARCHAR(255) NOT NULL, role ENUM('reviewer','dispatcher') NOT NULL,
 active BOOLEAN NOT NULL DEFAULT TRUE
);
CREATE TABLE operator_events (
 id INT PRIMARY KEY AUTO_INCREMENT, operator_id INT NOT NULL, action VARCHAR(60) NOT NULL,
 subject_id INT NOT NULL, reason VARCHAR(255) NOT NULL, created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
 FOREIGN KEY (operator_id) REFERENCES operators(id)
);
CREATE INDEX incident_queue ON incidents(status,dispatched_at);
CREATE INDEX ambulance_fresh ON ambulances(status,location_updated_at);
