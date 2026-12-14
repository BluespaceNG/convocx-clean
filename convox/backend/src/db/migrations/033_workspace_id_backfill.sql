-- 033: backfill workspace_id on account-scoped rows created before
-- registration provisioned a workspace (migration 030 fixed accounts/
-- users; these rows stayed NULL and became invisible once auth started
-- returning the real workspace id — e.g. audit conversations vanished
-- from the queue, legacy channels disappeared from Channels).
UPDATE conversations c SET workspace_id = a.workspace_id
FROM accounts a WHERE c.workspace_id IS NULL AND c.account_id = a.id AND a.workspace_id IS NOT NULL;
UPDATE channels c SET workspace_id = a.workspace_id
FROM accounts a WHERE c.workspace_id IS NULL AND c.account_id = a.id AND a.workspace_id IS NOT NULL;
UPDATE contacts c SET workspace_id = a.workspace_id
FROM accounts a WHERE c.workspace_id IS NULL AND c.account_id = a.id AND a.workspace_id IS NOT NULL;
UPDATE macros c SET workspace_id = a.workspace_id
FROM accounts a WHERE c.workspace_id IS NULL AND c.account_id = a.id AND a.workspace_id IS NOT NULL;
UPDATE campaigns c SET workspace_id = a.workspace_id
FROM accounts a WHERE c.workspace_id IS NULL AND c.account_id = a.id AND a.workspace_id IS NOT NULL;
UPDATE message_templates c SET workspace_id = a.workspace_id
FROM accounts a WHERE c.workspace_id IS NULL AND c.account_id = a.id AND a.workspace_id IS NOT NULL;
UPDATE outgoing_webhooks c SET workspace_id = a.workspace_id
FROM accounts a WHERE c.workspace_id IS NULL AND c.account_id = a.id AND a.workspace_id IS NOT NULL;
UPDATE csat_responses c SET workspace_id = a.workspace_id
FROM accounts a WHERE c.workspace_id IS NULL AND c.account_id = a.id AND a.workspace_id IS NOT NULL;
UPDATE api_tokens c SET workspace_id = a.workspace_id
FROM accounts a WHERE c.workspace_id IS NULL AND c.account_id = a.id AND a.workspace_id IS NOT NULL;
UPDATE knowledge_articles c SET workspace_id = a.workspace_id
FROM accounts a WHERE c.workspace_id IS NULL AND c.account_id = a.id AND a.workspace_id IS NOT NULL;
UPDATE messages m SET workspace_id = c.workspace_id
FROM conversations c WHERE m.workspace_id IS NULL AND m.conversation_id = c.id AND c.workspace_id IS NOT NULL;
