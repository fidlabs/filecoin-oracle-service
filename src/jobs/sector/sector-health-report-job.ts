import { setDealHealthOnOracleContract } from "../../blockchain/sli-oracle-contract";
import {
  getCompleteHealthChecksInWindow,
  getSectorAdaptersToCheckHealthFromDb,
  SectorHealthAdapter,
} from "../../services/db/sector-health.db";
import { storeOnChainTransactionToDb } from "../../services/db/transaction-log.db";
import { fetchChainHead } from "../../services/filecoin-api-service";
import {
  computeSectorsHealthBps,
  getNextSettlementHealthWindow,
} from "../../services/sector-health-calculation";
import { baseLogger } from "../../utils/logger";

const logger = baseLogger.child(
  { avengers: "assemble" },
  { msgPrefix: "[Sector Health Report Job] " },
);

let running = false;

async function reportDealHealth(
  adapter: SectorHealthAdapter,
  reportEpoch: bigint,
) {
  const onChainDealId = adapter.deal.onChainDealId;

  const window = getNextSettlementHealthWindow(adapter.deal, reportEpoch);

  if (!window) {
    logger.info(
      { onChainDealId, reportEpoch },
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

export async function sectorHealthReportJob() {
  if (running) {
    logger.info("Job already running, skipping overlapping invocation");
    return;
  }

  running = true;

  try {
    logger.info("Job started");

    const adapters = await getSectorAdaptersToCheckHealthFromDb();

    logger.info(
      { deals: adapters.map((adapter) => adapter.onChainDealId) },
      `Found ${adapters.length} Sector deals to report health`,
    );

    if (adapters.length === 0) return;

    const reportEpoch = BigInt((await fetchChainHead()).Height);

    for (const adapter of adapters) {
      try {
        await reportDealHealth(adapter, reportEpoch);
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
