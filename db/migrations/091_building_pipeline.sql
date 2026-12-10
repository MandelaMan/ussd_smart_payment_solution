-- Building sales pipeline: find a site, work it through agreement, then onboard it.

CREATE TABLE IF NOT EXISTS building_leads (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT,
  name VARCHAR(200) NOT NULL,
  address VARCHAR(255) NULL,
  city VARCHAR(100) NULL,
  area VARCHAR(100) NULL,
  estimated_units INT UNSIGNED NULL,
  contact_name VARCHAR(200) NULL,
  contact_role VARCHAR(100) NULL,
  contact_phone VARCHAR(32) NULL,
  contact_email VARCHAR(191) NULL,
  source ENUM(
    'referral',
    'walk_by',
    'cold_outreach',
    'partner',
    'website',
    'existing_customer',
    'other'
  ) NOT NULL DEFAULT 'other',
  source_detail VARCHAR(200) NULL,
  stage ENUM(
    'new',
    'contacted',
    'qualified',
    'needs_assessment',
    'proposal_sent',
    'negotiation',
    'won',
    'installing',
    'active_client',
    'lost'
  ) NOT NULL DEFAULT 'new',
  priority ENUM('low', 'normal', 'high') NULL,
  score TINYINT UNSIGNED NULL,
  next_action VARCHAR(255) NULL,
  next_action_on DATE NULL,
  lost_reason VARCHAR(255) NULL,
  notes TEXT NULL,
  assigned_to BIGINT UNSIGNED NULL,
  pop_id INT UNSIGNED NULL,
  building_id INT UNSIGNED NULL,
  created_by BIGINT UNSIGNED NULL,
  stage_changed_at TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uk_building_leads_building (building_id),
  KEY idx_building_leads_stage (stage, updated_at),
  KEY idx_building_leads_assigned (assigned_to),
  KEY idx_building_leads_next_action (next_action_on),
  KEY idx_building_leads_source (source),
  CONSTRAINT fk_building_leads_assigned
    FOREIGN KEY (assigned_to) REFERENCES admin_users (id) ON DELETE SET NULL,
  CONSTRAINT fk_building_leads_pop
    FOREIGN KEY (pop_id) REFERENCES pops (id) ON DELETE SET NULL,
  CONSTRAINT fk_building_leads_building
    FOREIGN KEY (building_id) REFERENCES buildings (id) ON DELETE SET NULL,
  CONSTRAINT fk_building_leads_created_by
    FOREIGN KEY (created_by) REFERENCES admin_users (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS building_lead_events (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  building_lead_id INT UNSIGNED NOT NULL,
  event_type VARCHAR(32) NOT NULL,
  body TEXT NULL,
  from_stage VARCHAR(32) NULL,
  to_stage VARCHAR(32) NULL,
  actor_id BIGINT UNSIGNED NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_building_lead_events_lead (building_lead_id, created_at),
  CONSTRAINT fk_building_lead_events_lead
    FOREIGN KEY (building_lead_id) REFERENCES building_leads (id) ON DELETE CASCADE,
  CONSTRAINT fk_building_lead_events_actor
    FOREIGN KEY (actor_id) REFERENCES admin_users (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
