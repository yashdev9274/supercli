ALTER TABLE "nova_agent_memory_link"
  ADD COLUMN "content" TEXT, ADD COLUMN "deduplicationKey" TEXT,
  ADD COLUMN "attempt" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "failureCount" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "nextAttemptAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  ADD COLUMN "leaseToken" TEXT, ADD COLUMN "leaseExpiresAt" TIMESTAMP(3),
  ADD COLUMN "lastError" TEXT, ADD COLUMN "deletedAt" TIMESTAMP(3),
  ADD COLUMN "sourceRunId" TEXT REFERENCES "agent_run"("id") ON DELETE SET NULL ON UPDATE CASCADE;
-- Legacy failures do not contain recoverable content. Keep their receipts visible.
UPDATE "nova_agent_memory_link" SET "deletedAt" = "updatedAt" WHERE status = 'deleted';
UPDATE "nova_agent_memory_link" SET status = 'failed', "lastError" = 'Legacy indexing receipt has no retry payload; use its source conversation' WHERE status = 'queued';
UPDATE "nova_agent_memory_link" SET status = 'processing' WHERE status = 'indexed';
CREATE UNIQUE INDEX "nova_agent_memory_link_deduplicationKey_key" ON "nova_agent_memory_link"("deduplicationKey");
CREATE INDEX "nova_agent_memory_link_status_nextAttemptAt_idx" ON "nova_agent_memory_link"("status", "nextAttemptAt");
CREATE INDEX "nova_agent_memory_link_sourceRunId_idx" ON "nova_agent_memory_link"("sourceRunId");
ALTER TABLE "agent_run" ADD COLUMN "skillsPinnedAt" TIMESTAMP(3);
CREATE TABLE "nova_agent_skill" (
  "id" TEXT PRIMARY KEY, "agentId" TEXT NOT NULL REFERENCES "nova_agent"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "name" TEXT NOT NULL, "enabled" BOOLEAN NOT NULL DEFAULT true,
  "revision" INTEGER NOT NULL DEFAULT 1, "activeVersion" INTEGER NOT NULL DEFAULT 1,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL
);
CREATE UNIQUE INDEX "nova_agent_skill_agentId_name_key" ON "nova_agent_skill"("agentId", "name");
CREATE TABLE "nova_agent_skill_version" (
  "id" TEXT PRIMARY KEY, "skillId" TEXT NOT NULL REFERENCES "nova_agent_skill"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "version" INTEGER NOT NULL, "content" TEXT NOT NULL, "source" TEXT NOT NULL,
  "hash" TEXT NOT NULL, "requirements" JSONB NOT NULL, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX "nova_agent_skill_version_skillId_version_key" ON "nova_agent_skill_version"("skillId", "version");
CREATE TABLE "nova_agent_skill_pin" (
  "id" TEXT PRIMARY KEY, "runId" TEXT NOT NULL REFERENCES "agent_run"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "skillId" TEXT NOT NULL, "versionId" TEXT NOT NULL REFERENCES "nova_agent_skill_version"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "nova_agent_skill_pin_runId_skillId_key" ON "nova_agent_skill_pin"("runId", "skillId");
CREATE INDEX "nova_agent_skill_pin_versionId_idx" ON "nova_agent_skill_pin"("versionId");
CREATE TABLE "nova_agent_memory_suggestion" (
  "id" TEXT PRIMARY KEY, "agentId" TEXT NOT NULL REFERENCES "nova_agent"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "content" TEXT NOT NULL, "sourceSessionId" TEXT NOT NULL, "status" TEXT NOT NULL DEFAULT 'pending',
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "reviewedAt" TIMESTAMP(3)
);
CREATE INDEX "nova_agent_memory_suggestion_agentId_status_createdAt_idx" ON "nova_agent_memory_suggestion"("agentId", "status", "createdAt");
CREATE TABLE "nova_agent_memory_namespace_deletion" (
  "namespace" TEXT PRIMARY KEY, "ownerUserId" TEXT NOT NULL, "agentId" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'queued', "attempt" INTEGER NOT NULL DEFAULT 0,
  "nextAttemptAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "leaseToken" TEXT, "leaseExpiresAt" TIMESTAMP(3), "lastError" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "nova_agent_memory_namespace_deletion_status_nextAttemptAt_idx" ON "nova_agent_memory_namespace_deletion"("status", "nextAttemptAt");
CREATE FUNCTION nova_queue_agent_memory_erasure() RETURNS trigger LANGUAGE plpgsql SET search_path FROM CURRENT AS $$
BEGIN
  INSERT INTO nova_agent_memory_namespace_deletion (namespace, "ownerUserId", "agentId", "nextAttemptAt")
  VALUES ('user:' || OLD."ownerUserId" || ':agent:' || OLD.id, OLD."ownerUserId", OLD.id, CURRENT_TIMESTAMP + INTERVAL '3 minutes')
  ON CONFLICT (namespace) DO NOTHING;
  RETURN OLD;
END;
$$;
CREATE TRIGGER nova_agent_memory_erasure BEFORE DELETE ON nova_agent
FOR EACH ROW EXECUTE FUNCTION nova_queue_agent_memory_erasure();
