-- =====================================================================
--  Migration: add the AUDIO post type (voice recordings, music, podcasts)
--  Run ONCE in MySQL Workbench on your EXISTING database.
--  Safe to run again, and it keeps all your posts.
--  (Fresh installs already get AUDIO from 01_schema.sql, so skip this there.)
-- =====================================================================
USE world_of_akash;

ALTER TABLE posts
  MODIFY COLUMN content_type
  ENUM('IMAGE','VIDEO','STORY','QUOTE','PDF','EXTERNAL_LINK','AUDIO') NOT NULL;

-- Check: the list should now end with 'AUDIO'
SHOW COLUMNS FROM posts LIKE 'content_type';
