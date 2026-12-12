ALTER TABLE "nova_agent" ADD COLUMN "executionHost" JSONB NOT NULL DEFAULT '{"kind":"cloud"}';
ALTER TABLE "agent_run" ADD COLUMN "attempt" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "nova_agent_routine_run" ADD COLUMN "attempt" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "nova_agent_routine_run" ADD COLUMN "cancellationAt" TIMESTAMP(3);
