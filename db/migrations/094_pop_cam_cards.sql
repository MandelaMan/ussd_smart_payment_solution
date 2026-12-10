-- CAM cards belong to a POP. One POP may have many CAM cards (serial numbers).

CREATE TABLE IF NOT EXISTS pop_cam_cards (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT,
  pop_id INT UNSIGNED NOT NULL,
  serial_number VARCHAR(64) NOT NULL,
  label VARCHAR(120) NULL,
  notes VARCHAR(500) NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uk_pop_cam_serial (serial_number),
  KEY idx_pop_cam_cards_pop (pop_id),
  CONSTRAINT fk_pop_cam_cards_pop
    FOREIGN KEY (pop_id) REFERENCES pops (id)
    ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;
