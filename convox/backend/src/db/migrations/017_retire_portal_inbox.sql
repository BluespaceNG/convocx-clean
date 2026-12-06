-- LEGAL 2026-12-06: external inbox provider removed (CON-legal).
-- The channels.portal_inbox_id column is RETIRED: backend code no longer
-- reads or writes it (always NULL for new rows). The column itself is kept
-- for now so the pre-cutover production build (which still references it)
-- keeps running. A follow-up migration after the prod cutover will
-- DROP COLUMN portal_inbox_id (and legacy chatwoot_inbox_id where present).
SELECT 1;
