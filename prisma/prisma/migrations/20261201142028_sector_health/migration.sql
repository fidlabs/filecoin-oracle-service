-- CreateEnum
CREATE TYPE "SectorHealthCheckState" AS ENUM ('Running', 'Completed', 'Failed');

-- CreateEnum
CREATE TYPE "SectorHealthCheckResult" AS ENUM ('Healthy', 'Unhealthy', 'Unknown');

-- CreateTable
CREATE TABLE "sector_adapter_health_check" (
    "id" UUID NOT NULL,
    "sectorAdapterId" UUID NOT NULL,
    "state" "SectorHealthCheckState" NOT NULL DEFAULT 'Running',
    "result" "SectorHealthCheckResult",
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMP(3),
    "observationEpoch" BIGINT,
    "totalSectors" INTEGER NOT NULL,
    "processedSectors" INTEGER NOT NULL DEFAULT 0,
    "activeSectors" INTEGER NOT NULL DEFAULT 0,
    "unreadableSectors" INTEGER NOT NULL DEFAULT 0,
    "error" TEXT,

    CONSTRAINT "sector_adapter_health_check_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sector_adapter_sector_health_history" (
    "id" UUID NOT NULL,
    "sectorId" UUID NOT NULL,
    "checkId" UUID NOT NULL,
    "observedStatus" "SectorStatus",
    "checkedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "error" TEXT,

    CONSTRAINT "sector_adapter_sector_health_history_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "sector_adapter_health_check_sectorAdapterId_startedAt_idx" ON "sector_adapter_health_check"("sectorAdapterId", "startedAt");

-- CreateIndex
CREATE UNIQUE INDEX "sector_adapter_sector_health_history_checkId_sectorId_key" ON "sector_adapter_sector_health_history"("checkId", "sectorId");

-- AddForeignKey
ALTER TABLE "sector_adapter_health_check" ADD CONSTRAINT "sector_adapter_health_check_sectorAdapterId_fkey" FOREIGN KEY ("sectorAdapterId") REFERENCES "sector_adapter"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sector_adapter_sector_health_history" ADD CONSTRAINT "sector_adapter_sector_health_history_sectorId_fkey" FOREIGN KEY ("sectorId") REFERENCES "sector_adapter_sector"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sector_adapter_sector_health_history" ADD CONSTRAINT "sector_adapter_sector_health_history_checkId_fkey" FOREIGN KEY ("checkId") REFERENCES "sector_adapter_health_check"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
