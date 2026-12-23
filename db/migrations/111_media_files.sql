-- Files uploaded by admins for reuse, including images in customer emails.

CREATE TABLE IF NOT EXISTS media_files (
  id INT AUTO_INCREMENT PRIMARY KEY,
  stored_name VARCHAR(180) NOT NULL,
  original_name VARCHAR(255) NOT NULL,
  mime VARCHAR(80) NOT NULL,
  kind ENUM('image', 'file') NOT NULL,
  folder VARCHAR(40) NOT NULL,
  size_bytes INT NOT NULL,
  uploaded_by INT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_media_folder_stored (folder, stored_name),
  KEY idx_media_created (created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
