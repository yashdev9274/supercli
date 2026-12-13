CREATE TABLE "nova_creation_request" (
  "id" TEXT NOT NULL,
  "ownerUserId" TEXT NOT NULL,
  "operation" TEXT NOT NULL,
  "requestId" TEXT NOT NULL,
  "fingerprint" TEXT NOT NULL,
  "resourceId" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "nova_creation_request_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "nova_creation_request_ownerUserId_fkey" FOREIGN KEY ("ownerUserId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "nova_creation_request_ownerUserId_operation_requestId_key" ON "nova_creation_request"("ownerUserId", "operation", "requestId");
