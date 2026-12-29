import { Prisma } from "../../../prisma/generated/client";
import { DealState } from "../../utils/types";
import { prismaClient } from "./db-client";
import { EvidenceResult } from "./deal-status.db";
import {
  porepMarkerDealSelect,
  PorepMarketDealDto,
} from "./dto/porep-market-deal.dto";

export async function getDealsByWhereFromDb(
  where: Prisma.porep_market_dealWhereInput,
): Promise<PorepMarketDealDto[]> {
  const deals = await prismaClient.porep_market_deal.findMany({
    where,
    select: porepMarkerDealSelect,
  });

  return deals;
}

// Includes overdue deals, so their evidence stays fresh until the settlement succeeds.
export function getDealsOneDayBeforeSettlementWhere(
  now = Date.now(),
): Prisma.porep_market_dealWhereInput {
  const twentyNineDaysAgo = new Date(now - 29 * 24 * 60 * 60 * 1000);

  return {
    OR: [
      {
        settlement_history: {
          some: {},
          none: {
            settlementAt: {
              gt: twentyNineDaysAgo,
            },
          },
        },
      },
      {
        settlement_history: {
          none: {},
        },
        activatePaymentAt: {
          not: null,
          lte: twentyNineDaysAgo,
        },
      },
    ],
  };
}

// PoRepMarket pays the final settlement only from evidence refreshed at most
// 8 days before service end, and rejects refreshes once the service has ended.
const EVIDENCE_REFRESH_GRACE_EPOCHS = 23_040n;

// Skips deals whose evidence is already valid for the final settlement, so each deal is refreshed once.
export async function getDealsToRefreshBeforeServiceEndWhere(
  currentEpoch: bigint,
): Promise<Prisma.porep_market_dealWhereInput> {
  const rows = await prismaClient.$queryRaw<{ onChainDealId: bigint }[]>`
    SELECT deal."onChainDealId"
    FROM "porep_market_deal" deal
    LEFT JOIN "porep_market_deal_evidence_status" evidence
      ON evidence."porepMarketDealId" = deal.id
      AND evidence.result = ${EvidenceResult.Active}::"EvidenceResult"
      AND evidence."lastEvidenceRefreshEpoch" >= deal."serviceEndEpoch" - ${EVIDENCE_REFRESH_GRACE_EPOCHS}::bigint
    WHERE deal.state = ${DealState.Active}::"DealState"
      AND deal."serviceEndEpoch" > ${currentEpoch}::bigint
      AND deal."serviceEndEpoch" <= ${currentEpoch + EVIDENCE_REFRESH_GRACE_EPOCHS}::bigint
      AND evidence.id IS NULL
  `;

  return { onChainDealId: { in: rows.map((row) => row.onChainDealId) } };
}

export async function getCompletedDealsToSettleFromDb() {
  const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);

  const deals = await prismaClient.porep_market_deal.findMany({
    where: {
      state: DealState.Active,
      isRailTerminated: false,
      isEvidenceComplete: true,
      OR: [
        {
          AND: [
            {
              settlement_history: {
                some: {},
              },
            },
            {
              settlement_history: {
                none: {
                  settlementAt: {
                    gt: thirtyDaysAgo,
                  },
                },
              },
            },
          ],
        },
        {
          AND: [
            {
              settlement_history: {
                none: {},
              },
            },
            {
              activatePaymentAt: {
                not: null,
                lte: thirtyDaysAgo,
              },
            },
          ],
        },
      ],
    },
    include: {
      settlement_history: {
        orderBy: {
          settlementAt: "desc",
        },
        take: 1,
      },
    },
  });

  return deals;
}

export async function getCompletedDealsToTerminateFromDb(blockNumber: bigint) {
  const deals = await prismaClient.porep_market_deal.findMany({
    where: {
      dealEndEpoch: {
        not: null,
        lte: blockNumber,
      },
      state: DealState.Active,
      isRailTerminated: false,
      dataCapAdapter: {
        is: {
          isAllocationsMatched: true, // IMPORTANT: only consider deals with matching allocation count between expected and actual to avoid setting wrong deal end epoch
        },
      },
    },
  });

  return deals ? deals : [];
}

export async function getDealsToFinalizeFromDb(currentEpoch: bigint) {
  return getDealsByWhereFromDb({
    state: DealState.Active,
    serviceEndEpoch: {
      not: null,
      lte: currentEpoch,
    },
  });
}

export async function getDealsToSetSliFromDb(): Promise<PorepMarketDealDto[]> {
  return await getDealsByWhereFromDb({
    state: DealState.Active,
    isEvidenceComplete: true,
    isRailTerminated: false,
    activatePaymentAt: {
      not: null,
    },
  });
}

export async function getDealsToSyncUrlFinderSliTargetsFromDb(): Promise<
  PorepMarketDealDto[]
> {
  return await getDealsByWhereFromDb({
    state: DealState.Active,
    urlFinderSliTargetTriggeredAt: null,
  });
}
