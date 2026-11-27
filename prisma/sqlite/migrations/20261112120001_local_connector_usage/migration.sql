-- Local change (fuentes-extra): what Claude did through the connector, for the Usage screen.
CREATE TABLE "ConnectorUsage" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tool" TEXT NOT NULL,
    "count" INTEGER NOT NULL DEFAULT 1,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX "ConnectorUsage_createdAt_idx" ON "ConnectorUsage"("createdAt");
