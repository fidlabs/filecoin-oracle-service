import {
  SectorHealthCheckResult,
  SectorHealthCheckState,
  SectorStatus,
} from "../../../prisma/generated/client";
import { setDealHealthOnOracleContract } from "../../blockchain/sli-oracle-contract";
import { SERVICE_CONFIG } from "../../config/env";
import {
  createSectorHealthCheck,
  getCompleteHealthChecksInWindow,
  getSectorAdaptersToCheckHealthFromDb,
  SectorHealthAdapter,
  storeSectorHealthObservation,
  updateSectorHealthCheck,
} from "../../services/db/sector-health.db";
import { storeOnChainTransactionToDb } from "../../services/db/transaction-log.db";
import { fetchChainHead } from "../../services/filecoin-api-service";
import {
  computeSectorsHealthBps,
  getNextSettlementHealthWindow,
} from "../../services/sector-health-calculation";
import { readSectorHealth } from "../../services/sector-health-service";
import { baseLogger } from "../../utils/logger";

const logger = baseLogger.child(
  { avengers: "assemble" },
  { msgPrefix: "[Sector Health Job] " },
);

let running = false;

// Wait before retrying a sector read: 5 s, 10 s, 15 s, ...
const RETRY_DELAY_STEP_MS = 5_000;

async function checkAdapterHealth(
  adapter: SectorHealthAdapter,
  attempts: number,
) {
  const receipt = adapter.receipt;

  // Never report Healthy from an empty or partially synchronized inventory.
  if (
    !receipt ||
    adapter.sectors.length === 0 ||
    receipt.sectorCount !== BigInt(adapter.sectors.length) ||
    adapter.sectors.some(
      (sector, index) => sector.sectorIndex !== BigInt(index),
    )
  ) {
    throw new Error(
      "Sector inventory is empty or incomplete; waiting for deal synchronization",
    );
  }

  // All sectors are read at this one tipset
  const snapshot = await fetchChainHead();
  const observationEpoch = BigInt(snapshot.Height);

  const check = await createSectorHealthCheck(
    adapter.id,
    adapter.sectors.length,
    observationEpoch,
  );

  logger.info(
    {
      onChainDealId: adapter.onChainDealId,
      checkId: check.id,
      providerActorId: receipt.providerActorId,
      totalSectors: adapter.sectors.length,
      observationEpoch,
    },
    `Deal ${adapter.onChainDealId}: checking ${adapter.sectors.length} sectors of provider f0${receipt.providerActorId} at epoch ${observationEpoch}`,
  );

  try {
    let failures = 0;
    let nonActive = 0;

    for (const sector of adapter.sectors) {
      let status: SectorStatus | null = null;
      let errorMessage: string | null = null;

      for (let attempt = 1; attempt <= attempts; attempt++) {
        try {
          status = await readSectorHealth(
            adapter.onChainDealId,
            receipt.providerActorId,
            sector.sectorNumber,
            snapshot,
          );

          errorMessage = null;
          break;
        } catch (error) {
          errorMessage = error instanceof Error ? error.message : String(error);

          if (attempt < attempts)
            await new Promise((resolve) =>
              setTimeout(resolve, RETRY_DELAY_STEP_MS * attempt),
            );
        }
      }

      await storeSectorHealthObservation({
        checkId: check.id,
        sectorId: sector.id,
        status,
        error: errorMessage,
      });

      if (status === null) failures++;
      else if (status !== SectorStatus.Active) nonActive++;

      const level = status === SectorStatus.Active ? "info" : "warn";

      logger[level](
        {
          onChainDealId: adapter.onChainDealId,
          sectorNumber: sector.sectorNumber,
          status,
          error: errorMessage,
        },
        `Deal ${adapter.onChainDealId}: sector ${sector.sectorNumber} is ${status ?? "unreadable"}`,
      );
    }

    await updateSectorHealthCheck(check.id, {
      state: SectorHealthCheckState.Completed,
      finishedAt: new Date(),
      result: nonActive
        ? SectorHealthCheckResult.Unhealthy
        : failures
          ? SectorHealthCheckResult.Unknown
          : SectorHealthCheckResult.Healthy,
    });

    logger.info(
      {
        onChainDealId: adapter.onChainDealId,
        checkId: check.id,
        observationEpoch,
        totalSectors: adapter.sectors.length,
        nonActive,
        unreadable: failures,
      },
      `Deal ${adapter.onChainDealId}: health check completed`,
    );

    return observationEpoch;
  } catch (error) {
    await updateSectorHealthCheck(check.id, {
      state: SectorHealthCheckState.Failed,
      result: SectorHealthCheckResult.Unknown,
      finishedAt: new Date(),
      error: error instanceof Error ? error.message : String(error),
    });

    throw error;
  }
}

async function reportDealHealth(
  adapter: SectorHealthAdapter,
  observationEpoch: bigint,
) {
  const onChainDealId = adapter.deal.onChainDealId;

  const window = getNextSettlementHealthWindow(adapter.deal, observationEpoch);

  if (!window) {
    logger.info(
      { onChainDealId, observationEpoch },
      `Deal ${onChainDealId}: settlement window has not started; skipping health report`,
    );
    return;
  }

  const samples = await getCompleteHealthChecksInWindow(
    adapter.id,
    window.fromEpoch,
    window.toEpoch,
  );

  const sectorsHealthBps = computeSectorsHealthBps(samples);

  if (sectorsHealthBps === null) {
    logger.warn(
      { onChainDealId, ...window },
      `Deal ${onChainDealId}: no complete health check in the settlement window; skipping health report`,
    );
    return;
  }

  logger.info(
    { onChainDealId, sectorsHealthBps, samples: samples.length, ...window },
    `Deal ${onChainDealId}: reporting health ${sectorsHealthBps} bps to SLIOracle`,
  );

  // temp disable to check stats on production
  const transactionResult = await setDealHealthOnOracleContract(
    onChainDealId,
    10_000,
  );

  await storeOnChainTransactionToDb(onChainDealId, transactionResult);
}

export async function sectorHealthJob() {
  if (running) {
    logger.info("Job already running, skipping overlapping invocation");
    return;
  }

  running = true;

  try {
    logger.info("Job started");
    const attempts = SERVICE_CONFIG.SECTOR_HEALTH_MAX_ATTEMPTS;

    const adapters = await getSectorAdaptersToCheckHealthFromDb();

    logger.info(
      { deals: adapters.map((adapter) => adapter.onChainDealId) },
      `Found ${adapters.length} Sector deals to check health`,
    );

    for (const adapter of adapters) {
      let observationEpoch: bigint;

      try {
        observationEpoch = await checkAdapterHealth(adapter, attempts);
      } catch (error) {
        logger.error(
          { error, onChainDealId: adapter.onChainDealId },
          `Deal ${adapter.onChainDealId}: health check failed`,
        );
        continue;
      }

      try {
        await reportDealHealth(adapter, observationEpoch);
      } catch (error) {
        logger.error(
          { error, onChainDealId: adapter.onChainDealId },
          `Deal ${adapter.onChainDealId}: health report failed`,
        );
      }
    }
  } catch (error) {
    logger.error({ error }, "Job failed");
    throw error;
  } finally {
    running = false;
    logger.info("Job finished");
  }
}
