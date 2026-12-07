ALTER TABLE "nova_automation" ADD COLUMN "deletedAt" TIMESTAMP(3);

CREATE TABLE "nova_api_key" ("id" TEXT NOT NULL,"organizationId" TEXT NOT NULL,"membershipId" TEXT NOT NULL,"name" TEXT NOT NULL,"prefix" TEXT NOT NULL,"tokenHash" TEXT NOT NULL,"scopes" JSONB NOT NULL,"lastUsedAt" TIMESTAMP(3),"revokedAt" TIMESTAMP(3),"createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,CONSTRAINT "nova_api_key_pkey" PRIMARY KEY ("id"));
CREATE UNIQUE INDEX "nova_api_key_tokenHash_key" ON "nova_api_key"("tokenHash"); CREATE INDEX "nova_api_key_organizationId_idx" ON "nova_api_key"("organizationId"); CREATE INDEX "nova_api_key_membershipId_idx" ON "nova_api_key"("membershipId");
ALTER TABLE "nova_api_key" ADD CONSTRAINT "nova_api_key_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "nova_api_key" ADD CONSTRAINT "nova_api_key_membershipId_fkey" FOREIGN KEY ("membershipId") REFERENCES "organization_membership"("id") ON DELETE CASCADE ON UPDATE CASCADE;
