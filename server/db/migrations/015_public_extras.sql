CREATE TABLE scheduled_trips (
    id INT AUTO_INCREMENT PRIMARY KEY,
    public_user_id INT NOT NULL,
    pickup_address VARCHAR(300) NOT NULL,
    destination VARCHAR(300) NOT NULL,
    caller_phone VARCHAR(20) NOT NULL,
    scheduled_at TIMESTAMP NOT NULL,
    notes VARCHAR(300) NOT NULL DEFAULT '',
    status ENUM('requested','confirmed','declined','cancelled','completed') NOT NULL DEFAULT 'requested',
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (public_user_id) REFERENCES public_users(id),
    UNIQUE KEY unique_trip_time(public_user_id,scheduled_at),
    INDEX dispatcher_schedule(status,scheduled_at)
);

CREATE TABLE family_links (
    incident_id INT PRIMARY KEY,
    token_hash BINARY(32) NOT NULL UNIQUE,
    expires_at TIMESTAMP NOT NULL,
    FOREIGN KEY (incident_id) REFERENCES incidents(id) ON DELETE CASCADE
);
