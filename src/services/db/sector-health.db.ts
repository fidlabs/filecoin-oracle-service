import {
  Prisma,
  DealState,
  EvidenceAdapterType,
  SectorHealthCheckState,
  SectorStatus,
} from "../../../prisma/generated/client";
import { prismaClient } from "./db-client";

export async function getSectorAdaptersToCheckHealthFromDb() {
  return prismaClient.sector_adapter.findMany({
    where: {
      deal: {
        state: DealState.Active,
        evidenceAdapterType: EvidenceAdapterType.Sector,
        isRailTerminated: false,
      },
      receipt: { is: { activated: true } },
    },
    include: {
      deal: {
        select: {
          onChainDealId: true,
          serviceStartEpoch: true,
          lastSettledEpoch: true,
        },
      },
      receipt: true,
      sectors: {
        orderBy: { sectorIndex: Prisma.SortOrder.asc },
      },
    },
  });
}

export type SectorHealthAdapter = Awaited<
  ReturnType<typeof getSectorAdaptersToCheckHealthFromDb>
>[number];

export async function createSectorHealthCheck(
  adapterId: string,
  totalSectors: number,
  observationEpoch: bigint,
) {
  return prismaClient.sector_adapter_health_check.create({
    data: { sectorAdapterId: adapterId, totalSectors, observationEpoch },
  });
}

export async function updateSectorHealthCheck(
  id: string,
  data: Prisma.sector_adapter_health_checkUpdateInput,
) {
  return prismaClient.sector_adapter_health_check.update({
    where: { id },
    data,
  });
}

export async function storeSectorHealthObservation(input: {
  checkId: string;
  sectorId: string;
  status: SectorStatus | null;
  error: string | null;
}) {
  await prismaClient.$transaction(async (tx) => {
    await tx.sector_adapter_sector_health_history.create({
      data: {
        sectorId: input.sectorId,
        checkId: input.checkId,
        observedStatus: input.status,
        error: input.error,
      },
    });
    await tx.sector_adapter_health_check.update({
      where: { id: input.checkId },
      data: {
        processedSectors: { increment: 1 },
        activeSectors: {
          increment: input.status === SectorStatus.Active ? 1 : 0,
        },
        unreadableSectors: { increment: input.status === null ? 1 : 0 },
      },
    });
  });
}

/**
 * Completed checks without unreadable sectors, taken after fromEpoch and no
 * later than toEpoch. A check with an unread sector could hide a fault.
 */
export async function getCompleteHealthChecksInWindow(
  adapterId: string,
  fromEpoch: bigint,
  toEpoch: bigint,
) {
  return prismaClient.sector_adapter_health_check.findMany({
    where: {
      sectorAdapterId: adapterId,
      state: SectorHealthCheckState.Completed,
      unreadableSectors: 0,
      observationEpoch: { gt: fromEpoch, lte: toEpoch },
    },
    select: { totalSectors: true, activeSectors: true },
  });
}

/**
 * Latest health check of the deal's sector adapter with the status it observed
 * for each sector (null when the sector could not be read).
 */
export async function getLatestSectorHealthCheckFromDb(onChainDealId: bigint) {
  return prismaClient.sector_adapter_health_check.findFirst({
    where: { sectorAdapter: { onChainDealId } },
    orderBy: { startedAt: Prisma.SortOrder.desc },
    select: {
      id: true,
      state: true,
      result: true,
      startedAt: true,
      finishedAt: true,
      observationEpoch: true,
      totalSectors: true,
      processedSectors: true,
      activeSectors: true,
      unreadableSectors: true,
      error: true,
      observations: {
        orderBy: { sector: { sectorIndex: Prisma.SortOrder.asc } },
        select: {
          observedStatus: true,
          error: true,
          sector: { select: { sectorNumber: true } },
        },
      },
    },
  });
}
