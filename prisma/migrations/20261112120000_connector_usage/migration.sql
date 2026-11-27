-- Local change: what Claude did through the connector, for the Usage screen
CREATE TABLE "ConnectorUsage" (
    "id" TEXT NOT NULL,
    "tool" TEXT NOT NULL,
    "count" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ConnectorUsage_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "ConnectorUsage_createdAt_idx" ON "ConnectorUsage"("createdAt");
