ALTER TABLE "agent_run" ADD COLUMN "progressSummary" TEXT,
  ADD COLUMN "waitingReason" TEXT, ADD COLUMN "nextAction" TEXT;
ALTER TABLE "nova_agent_routine" ADD COLUMN "missedSchedulePolicy" TEXT NOT NULL DEFAULT 'skip',
  ADD COLUMN "scheduleCursorAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;
CREATE TABLE "nova_agent_output" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "agentId" TEXT NOT NULL REFERENCES "nova_agent"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "ownerUserId" TEXT NOT NULL, "sessionId" TEXT NOT NULL, "taskId" TEXT NOT NULL,
  "source" TEXT NOT NULL, "destination" TEXT NOT NULL DEFAULT 'in_app',
  "chatRunId" TEXT UNIQUE REFERENCES "agent_run"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "routineRunId" TEXT UNIQUE REFERENCES "nova_agent_routine_run"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "deduplicationKey" TEXT NOT NULL, "title" TEXT NOT NULL, "body" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'pending', "attempt" INTEGER NOT NULL DEFAULT 0,
  "deliveredAt" TIMESTAMP(3), "readAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX "nova_agent_output_deduplicationKey_key" ON "nova_agent_output"("deduplicationKey");
CREATE INDEX "nova_agent_output_ownerUserId_agentId_status_createdAt_idx" ON "nova_agent_output"("ownerUserId", "agentId", "status", "createdAt");
