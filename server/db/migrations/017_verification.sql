CREATE TABLE verification_files (
 subject_type ENUM('hospitals','users','doctors','ambulances') NOT NULL,
 subject_id INT NOT NULL,
 revision INT UNSIGNED NOT NULL DEFAULT 1,
 state ENUM('pending','approved','rejected') NOT NULL DEFAULT 'pending',
 evidence MEDIUMBLOB,
 mime VARCHAR(16),
 reason VARCHAR(255),
 approval_ref VARCHAR(48) UNIQUE,
 submitted_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
 decided_at DATETIME,
 PRIMARY KEY(subject_type,subject_id)
);
