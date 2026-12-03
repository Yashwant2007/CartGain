-- Switch the default primary model to Claude Haiku 5.5 via the AICredits
-- OpenAI-compatible gateway. Existing rows that still carry the retired
-- OpenAI model ids must not be forwarded to the gateway.
ALTER TABLE "BargainConfig"
  ALTER COLUMN "aiModel" SET DEFAULT 'anthropic/claude-haiku-5.5';

UPDATE "BargainConfig"
SET "aiModel" = 'anthropic/claude-haiku-5.5'
WHERE "aiModel" IS NULL
   OR "aiModel" IN ('gpt-4o-mini', 'gpt-4o', 'gpt-4.1-mini', 'gpt-4.1');
