-- =====================================================================
--  Sample data for TESTING ONLY. Drive file IDs below are fake.
--  Run after 01_schema.sql.
-- =====================================================================
SET NAMES utf8mb4;
SET time_zone = '+00:00';
USE world_of_akash;

-- Admin: the hash is a placeholder. Generate a real one in Node with
-- bcrypt (e.g. bcrypt.hash(password, 12)) and replace it before real use.
INSERT INTO admins (username, email, password_hash) VALUES
('akash', 'akash@example.com', '$2b$12$PLACEHOLDER_REPLACE_WITH_REAL_BCRYPT_HASH_FROM_NODE');

-- Media (metadata only; fake Drive IDs)
INSERT INTO media_files (drive_file_id, file_name, mime_type, file_type, file_size, description) VALUES
('1AbCdEfG_sunrise_photo_0001', 'sunrise.jpg',        'image/jpeg',      'IMAGE', 2480112,  'Sunrise by the river'),
('1AbCdEfG_streets_photo_0002', 'old-streets.jpg',    'image/jpeg',      'IMAGE', 3120450,  'Old city streets'),
('1AbCdEfG_monsoon_photo_0003', 'monsoon.jpg',        'image/jpeg',      'IMAGE', 1985000,  'First monsoon rain'),
('1AbCdEfG_trip_video_000004',  'train-journey.mp4',  'video/mp4',       'VIDEO', 148230991,'A train journey'),
('1AbCdEfG_notes_pdf_0000005',  'travel-notes.pdf',   'application/pdf', 'PDF',   842311,   'Travel notes, 2026'),
('1AbCdEfG_thumb_link_000006',  'link-thumb.png',     'image/png',       'IMAGE', 90210,    'Thumbnail for external link'),
('1AbCdEfG_cover_quotes_0007',  'quotes-cover.jpg',   'image/jpeg',      'IMAGE', 760300,   'Cover for the Quotes category');

-- Categories
INSERT INTO categories (name, slug, description, cover_media_id, display_order) VALUES
('Images',    'images',    'Photographs and illustrations',   1, 1),
('Videos',    'videos',    'Moving moments',                  NULL, 2),
('Stories',   'stories',   'Thoughts, stories and opinions',  NULL, 3),
('Quotes',    'quotes',    'Original and favourite quotes',   7, 4),
('Documents', 'documents', 'PDF documents',                   NULL, 5),
('Links',     'links',     'Interesting places on the web',   NULL, 6),
('Travel',    'travel',    'Everything from the road',        NULL, 7);

-- Posts
INSERT INTO posts (title, slug, content_type, excerpt, content, thumbnail_media_id, status, is_featured, display_order, published_at) VALUES
('Rivers and Mornings',   'rivers-and-mornings',   'IMAGE',         'A small gallery of early light.',        NULL, 1, 'PUBLISHED', 1, 1, '2026-11-02 06:30:00'),
('The Slow Train',        'the-slow-train',        'VIDEO',         'Eight minutes on a window seat.',        NULL, 2, 'PUBLISHED', 1, 1, '2026-11-10 09:00:00'),
('Why I Started Writing', 'why-i-started-writing', 'STORY',         'The first post in this little world.',   '# Why I Started Writing\n\nIt began with a notebook...', 3, 'PUBLISHED', 1, 1, '2026-11-15 12:00:00'),
('Notes From the Road',   'notes-from-the-road',   'STORY',         'Three cities, many small lessons.',      '# Notes From the Road\n\nThe first city taught me patience...', NULL, 'PUBLISHED', 0, 2, '2026-12-01 18:30:00'),
('On Small Beginnings',   'on-small-beginnings',   'QUOTE',         'Akash',                                  'Every large thing began as a small, stubborn attempt.', NULL, 'PUBLISHED', 1, 1, '2026-11-20 08:00:00'),
('On Patience',           'on-patience',           'QUOTE',         'Akash',                                  'Patience is just hope that has learned to wait.', NULL, 'PUBLISHED', 0, 2, '2026-11-22 08:00:00'),
('Travel Notes 2026',     'travel-notes-2026',     'PDF',           'A downloadable PDF of my travel notes.', NULL, NULL, 'PUBLISHED', 1, 1, '2026-12-05 10:00:00'),
('A Map of the Night Sky','a-map-of-the-night-sky','EXTERNAL_LINK', 'An interactive star map I keep going back to.', NULL, 6, 'PUBLISHED', 0, 1, '2026-12-10 20:00:00'),
('Unfinished Thoughts',   'unfinished-thoughts',   'STORY',         'Still being written.',                   'Draft body...', NULL, 'DRAFT', 0, 0, NULL),
('An Old Experiment',     'an-old-experiment',     'STORY',         'Moved out of the main listings.',        'Archived body...', NULL, 'ARCHIVED', 0, 0, '2026-01-15 10:00:00'),
('Coming Next Month',     'coming-next-month',     'STORY',         'Scheduled for the future.',              'Scheduled body...', NULL, 'PUBLISHED', 0, 0, '2027-02-01 10:00:00');

-- Post <-> category links
INSERT INTO post_categories (post_id, category_id) VALUES
(1, 1), (1, 7),     -- Rivers and Mornings: Images, Travel
(2, 2), (2, 7),     -- The Slow Train: Videos, Travel
(3, 3),             -- Why I Started Writing: Stories
(4, 3), (4, 7),     -- Notes From the Road: Stories, Travel
(5, 4), (6, 4),     -- Quotes
(7, 5), (7, 7),     -- Travel Notes PDF: Documents, Travel
(8, 6),             -- Star map link: Links
(9, 3), (10, 3), (11, 3);

-- Post <-> media links (gallery order matters)
INSERT INTO post_media (post_id, media_id, display_order) VALUES
(1, 1, 1), (1, 2, 2), (1, 3, 3),   -- gallery of 3 photos
(2, 4, 1),                         -- the video
(7, 5, 1);                         -- the PDF

-- External link details
INSERT INTO external_links (post_id, destination_url, link_title, link_description, thumbnail_media_id) VALUES
(8, 'https://stellarium-web.org', 'Stellarium Web', 'A free online planetarium.', 6);

-- Site settings
INSERT INTO site_settings (setting_key, setting_value) VALUES
('site_title',               'Welcome to the World of Akash'),
('homepage_welcome_text',    'Welcome to the World of Akash'),
('homepage_carousel_count',  '6'),
('homepage_latest_stories',  '3'),
('homepage_latest_videos',   '4'),
('homepage_featured_quotes', '3'),
('homepage_featured_docs',   '3');
