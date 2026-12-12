ALTER TABLE "nova_agent" ADD COLUMN "capabilities" JSONB NOT NULL DEFAULT '{}';
CREATE TABLE "nova_agent_fact" (
  "id" TEXT NOT NULL,
  "agentId" TEXT NOT NULL,
  "content" TEXT NOT NULL,
  "essential" BOOLEAN NOT NULL DEFAULT false,
  "source" TEXT NOT NULL DEFAULT 'user',
  "sourceSessionId" TEXT,
  "revision" INTEGER NOT NULL DEFAULT 1,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "nova_agent_fact_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "nova_agent_fact_agentId_fkey" FOREIGN KEY ("agentId") REFERENCES "nova_agent"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "nova_agent_fact_agentId_createdAt_id_idx" ON "nova_agent_fact"("agentId", "createdAt", "id");
