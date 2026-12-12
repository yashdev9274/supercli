ALTER TABLE "nova_agent_routine_run"
  ADD COLUMN "claimToken" TEXT,
  ADD COLUMN "startedAt" TIMESTAMP(3),
  ADD COLUMN "leaseExpiresAt" TIMESTAMP(3);

CREATE INDEX "nova_agent_routine_run_status_leaseExpiresAt_idx"
  ON "nova_agent_routine_run"("status", "leaseExpiresAt");

ALTER TABLE "agent_session" ADD COLUMN "providerSessionBindings" JSONB;

ALTER TABLE "agent_run" ADD COLUMN "executionLeaseExpiresAt" TIMESTAMP(3);
CREATE INDEX "agent_run_status_executionLeaseExpiresAt_idx"
  ON "agent_run"("status", "executionLeaseExpiresAt");

-- The legacy slot has no provider discriminator. Do not guess which vendor
-- owns its native thread ID. Rebuild provider context from canonical history.
-- Keep file-workspace bindings independent from provider runtime state.
UPDATE "agent_session"
SET "localWorkspaceBinding" = NULLIF("localWorkspaceBinding" - 'providerSession', '{}'::jsonb)
WHERE "localWorkspaceBinding" ? 'providerSession';
