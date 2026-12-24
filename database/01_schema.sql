-- =====================================================================
--  Welcome to the World of Akash  |  Database schema
--  Target: MySQL 8.0.16+ (CHECK constraints are enforced from 8.0.16)
--  Engine: InnoDB   Charset: utf8mb4   Timestamps: UTC
-- =====================================================================

SET NAMES utf8mb4;
SET time_zone = '+00:00';   -- every timestamp below is stored in UTC

CREATE DATABASE IF NOT EXISTS world_of_akash
  CHARACTER SET utf8mb4
  COLLATE utf8mb4_0900_ai_ci;

USE world_of_akash;

-- >>> DEV-ONLY: removes old tables so the script can be re-run while testing.
-- `npm run db:init` skips this block automatically, so it can never wipe a real database.
-- If you run this file by hand in Workbench on a database with real data, DELETE this block first.
DROP VIEW  IF EXISTS v_public_posts;
DROP VIEW  IF EXISTS v_public_categories;
DROP TABLE IF EXISTS external_links;
DROP TABLE IF EXISTS post_media;
DROP TABLE IF EXISTS post_categories;
DROP TABLE IF EXISTS posts;
DROP TABLE IF EXISTS categories;
DROP TABLE IF EXISTS media_files;
DROP TABLE IF EXISTS site_settings;
DROP TABLE IF EXISTS admins;
-- <<< DEV-ONLY

-- ---------------------------------------------------------------------
-- A. admins  (exactly one row allowed)
-- ---------------------------------------------------------------------
-- singleton_guard is always 1 and is UNIQUE, so a second admin row is
-- rejected by the database itself, not just by application code.
CREATE TABLE admins (
  id              TINYINT UNSIGNED NOT NULL AUTO_INCREMENT,
  singleton_guard TINYINT UNSIGNED NOT NULL DEFAULT 1,
  username        VARCHAR(50)   NOT NULL,
  email           VARCHAR(255)  NOT NULL,
  password_hash   VARCHAR(255)  NOT NULL COMMENT 'bcrypt/argon2 hash only, never plaintext',
  created_at      DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at      DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  last_login      DATETIME      NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_admins_singleton (singleton_guard),
  UNIQUE KEY uq_admins_username (username),
  UNIQUE KEY uq_admins_email (email),
  CONSTRAINT chk_admins_singleton CHECK (singleton_guard = 1)
) ENGINE=InnoDB;

-- ---------------------------------------------------------------------
-- D. media_files  (created before categories/posts because they reference it)
-- ---------------------------------------------------------------------
-- Only metadata and the storage reference live here; the bytes live in
-- Google Drive. storage_provider + drive_file_id identify a file, so a
-- different provider can be added later without changing the schema.
-- No OAuth tokens are stored in this table (or anywhere in this database).
CREATE TABLE media_files (
  id               BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  drive_file_id    VARCHAR(255)    NOT NULL COMMENT 'Provider file ID (Google Drive file ID today)',
  file_name        VARCHAR(255)    NOT NULL,
  mime_type        VARCHAR(127)    NOT NULL,
  file_type        ENUM('IMAGE','VIDEO','PDF','AUDIO','OTHER') NOT NULL,
  file_size        BIGINT UNSIGNED NULL COMMENT 'bytes',
  description      VARCHAR(500)    NULL,
  storage_provider VARCHAR(32)     NOT NULL DEFAULT 'GOOGLE_DRIVE',
  created_at       DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at       DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_media_provider_file (storage_provider, drive_file_id),
  KEY idx_media_file_type (file_type)
) ENGINE=InnoDB;

-- ---------------------------------------------------------------------
-- B. categories
-- ---------------------------------------------------------------------
-- cover_media_id points at media_files instead of storing a raw URL/ID,
-- so the cover image follows the same storage rules as every other file.
CREATE TABLE categories (
  id            INT UNSIGNED    NOT NULL AUTO_INCREMENT,
  name          VARCHAR(100)    NOT NULL,
  slug          VARCHAR(120)    NOT NULL,
  description   VARCHAR(500)    NULL,
  cover_media_id BIGINT UNSIGNED NULL,
  display_order INT             NOT NULL DEFAULT 0,
  is_active     TINYINT(1)      NOT NULL DEFAULT 1,
  created_at    DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at    DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_categories_slug (slug),
  UNIQUE KEY uq_categories_name (name),
  KEY idx_categories_active_order (is_active, display_order),
  CONSTRAINT fk_categories_cover FOREIGN KEY (cover_media_id)
    REFERENCES media_files (id) ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT chk_categories_slug CHECK (slug REGEXP '^[a-z0-9]+(-[a-z0-9]+)*$')
) ENGINE=InnoDB;

-- ---------------------------------------------------------------------
-- C. posts  (every content type lives here)
-- ---------------------------------------------------------------------
-- QUOTE posts: content = the quotation text, excerpt = attribution/source.
-- STORY posts: content = the article body.
-- IMAGE/VIDEO/PDF/AUDIO posts: files attached through post_media.
-- EXTERNAL_LINK posts: details live in external_links.
-- A post is public only when status = 'PUBLISHED' AND published_at <= now (UTC).
CREATE TABLE posts (
  id                 BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  title              VARCHAR(255)    NOT NULL,
  slug               VARCHAR(255)    NOT NULL,
  content_type       ENUM('IMAGE','VIDEO','STORY','QUOTE','PDF','EXTERNAL_LINK','AUDIO') NOT NULL,
  excerpt            VARCHAR(500)    NULL,
  content            LONGTEXT        NULL,
  thumbnail_media_id BIGINT UNSIGNED NULL,
  status             ENUM('DRAFT','PUBLISHED','ARCHIVED') NOT NULL DEFAULT 'DRAFT',
  is_featured        TINYINT(1)      NOT NULL DEFAULT 0,
  display_order      INT             NOT NULL DEFAULT 0,
  published_at       DATETIME        NULL,
  created_at         DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at         DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_posts_slug (slug),
  KEY idx_posts_status_published (status, published_at),
  KEY idx_posts_type_status_published (content_type, status, published_at),
  KEY idx_posts_featured (is_featured, status, display_order),
  KEY idx_posts_thumbnail (thumbnail_media_id),
  CONSTRAINT fk_posts_thumbnail FOREIGN KEY (thumbnail_media_id)
    REFERENCES media_files (id) ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT chk_posts_slug CHECK (slug REGEXP '^[a-z0-9]+(-[a-z0-9]+)*$'),
  CONSTRAINT chk_posts_published_date CHECK (status <> 'PUBLISHED' OR published_at IS NOT NULL)
) ENGINE=InnoDB;

-- ---------------------------------------------------------------------
-- E. post_categories  (many-to-many)
-- ---------------------------------------------------------------------
-- Removing a post or a category removes only the link rows, never the
-- other side. Posts are never deleted because a category was deleted.
CREATE TABLE post_categories (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  post_id     BIGINT UNSIGNED NOT NULL,
  category_id INT UNSIGNED    NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_post_category (post_id, category_id),
  KEY idx_pc_category_post (category_id, post_id),
  CONSTRAINT fk_pc_post FOREIGN KEY (post_id)
    REFERENCES posts (id) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT fk_pc_category FOREIGN KEY (category_id)
    REFERENCES categories (id) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB;

-- ---------------------------------------------------------------------
-- F. post_media  (galleries and attachments)
-- ---------------------------------------------------------------------
-- Deleting a post removes its links, but a media record that is still
-- attached to any post cannot be deleted (RESTRICT). This protects shared
-- media. Neither action ever touches the file in Google Drive.
CREATE TABLE post_media (
  id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  post_id       BIGINT UNSIGNED NOT NULL,
  media_id      BIGINT UNSIGNED NOT NULL,
  display_order INT             NOT NULL DEFAULT 0,
  created_at    DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_post_media (post_id, media_id),
  KEY idx_pm_post_order (post_id, display_order),
  KEY idx_pm_media (media_id),
  CONSTRAINT fk_pm_post FOREIGN KEY (post_id)
    REFERENCES posts (id) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT fk_pm_media FOREIGN KEY (media_id)
    REFERENCES media_files (id) ON DELETE RESTRICT ON UPDATE CASCADE
) ENGINE=InnoDB;

-- ---------------------------------------------------------------------
-- G. external_links  (one link per post)
-- ---------------------------------------------------------------------
CREATE TABLE external_links (
  id                 BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  post_id            BIGINT UNSIGNED NOT NULL,
  destination_url    VARCHAR(2048)   NOT NULL,
  link_title         VARCHAR(255)    NOT NULL,
  link_description   VARCHAR(500)    NULL,
  thumbnail_media_id BIGINT UNSIGNED NULL,
  created_at         DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at         DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_external_links_post (post_id),
  KEY idx_el_thumbnail (thumbnail_media_id),
  CONSTRAINT fk_el_post FOREIGN KEY (post_id)
    REFERENCES posts (id) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT fk_el_thumbnail FOREIGN KEY (thumbnail_media_id)
    REFERENCES media_files (id) ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT chk_el_url CHECK (destination_url LIKE 'http://%' OR destination_url LIKE 'https://%')
) ENGINE=InnoDB;

-- ---------------------------------------------------------------------
-- H. site_settings  (key/value, editable from the admin dashboard)
-- ---------------------------------------------------------------------
CREATE TABLE site_settings (
  id            INT UNSIGNED NOT NULL AUTO_INCREMENT,
  setting_key   VARCHAR(100) NOT NULL,
  setting_value TEXT         NULL,
  updated_at    DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_site_settings_key (setting_key)
) ENGINE=InnoDB;

-- ---------------------------------------------------------------------
-- Views: the ONLY thing public API queries should read from.
-- They hide drafts, archived posts, scheduled (future-dated) posts and
-- inactive categories in one place, so the rule cannot be forgotten.
-- ---------------------------------------------------------------------
CREATE VIEW v_public_posts AS
SELECT p.id, p.title, p.slug, p.content_type, p.excerpt, p.content,
       p.thumbnail_media_id, p.is_featured, p.display_order,
       p.published_at, p.created_at, p.updated_at
FROM posts p
WHERE p.status = 'PUBLISHED'
  AND p.published_at <= UTC_TIMESTAMP();

CREATE VIEW v_public_categories AS
SELECT c.id, c.name, c.slug, c.description, c.cover_media_id, c.display_order
FROM categories c
WHERE c.is_active = 1;

CREATE TABLE IF NOT EXISTS post_likes (
  slug  VARCHAR(255) PRIMARY KEY,
  total INT NOT NULL DEFAULT 0
) DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS comments (
  id         INT AUTO_INCREMENT PRIMARY KEY,
  slug       VARCHAR(255) NOT NULL,
  name       VARCHAR(40)  NOT NULL DEFAULT '',
  body       VARCHAR(500) NOT NULL,
  created_at TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX (slug)
) DEFAULT CHARSET=utf8mb4;
