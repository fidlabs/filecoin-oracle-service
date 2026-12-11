import { formatUnits } from "viem";
import {
  FilecoinPayAccount,
  getPayerAccountsFromFilecoinPayContract,
  getRailsFromFilecoinPayContract,
} from "../blockchain/filecoinpay-contract";
import { getRpcClient } from "../blockchain/blockchain-client";
import { getActiveDealsWithRailFromDb } from "./db/db-service";
import {
  epochToApproximateDate,
  FILECOIN_EPOCH_DURATION_SECONDS,
} from "../utils/utils";

const EPOCHS_PER_DAY = (24n * 60n * 60n) / FILECOIN_EPOCH_DURATION_SECONDS;

type PayerDeal = {
  onChainDealId: bigint;
  railId: bigint;
  serviceEndEpoch: bigint | null;
  minTimeBetweenSettlementsInEpochs: bigint | null;
};

// Same formula as FilecoinPayV1.getAccountInfoIfSettled.
function getFundedUntilEpoch(account: FilecoinPayAccount) {
  if (account.lockupRate === 0n) return null;

  return (
    account.lockupLastSettledAt +
    (account.funds - account.lockupCurrent) / account.lockupRate
  );
}

/**
 * Tokens the payer must deposit so the account lockup is covered up to `epoch`,
 * which lets FilecoinPay settle the payer's rails up to that epoch.
 * Assumes the account lockup rate stays constant until `epoch`.
 */
function getMissingFundsUntilEpoch(account: FilecoinPayAccount, epoch: bigint) {
  const requiredFunds =
    epoch > account.lockupLastSettledAt
      ? account.lockupCurrent +
        account.lockupRate * (epoch - account.lockupLastSettledAt)
      : account.lockupCurrent;

  return requiredFunds > account.funds ? requiredFunds - account.funds : 0n;
}

// Payments the rail still has to make from its settled epoch until the deal's service end.
function getRemainingCostUntilEpoch(
  rail: { paymentRate: bigint; settledUpTo: bigint },
  serviceEndEpoch: bigint | null,
) {
  if (!serviceEndEpoch || serviceEndEpoch <= rail.settledUpTo) return 0n;

  return rail.paymentRate * (serviceEndEpoch - rail.settledUpTo);
}

function formatEpoch(epoch: bigint | null, currentEpoch: bigint) {
  return epoch === null ? null : epochToApproximateDate(epoch, currentEpoch);
}

export async function getDealPayerFunding(deal: PayerDeal) {
  const [[rail], currentEpoch] = await Promise.all([
    getRailsFromFilecoinPayContract([deal.railId]),
    getRpcClient().getBlockNumber(),
  ]);
  const [account] = await getPayerAccountsFromFilecoinPayContract([
    { token: rail.token, payer: rail.from },
  ]);
  const format = (amount: bigint) => formatUnits(amount, account.tokenDecimals);

  const fundedUntilEpoch = getFundedUntilEpoch(account);
  const nextSettlementEpoch =
    rail.settledUpTo + (deal.minTimeBetweenSettlementsInEpochs ?? 0n);

  return {
    onChainDealId: deal.onChainDealId,
    railId: deal.railId,
    payer: rail.from,
    token: rail.token,
    tokenSymbol: account.tokenSymbol,
    currentEpoch,
    fundedUntilEpoch,
    fundedUntil: formatEpoch(fundedUntilEpoch, currentEpoch),
    lockupPerDay: format(account.lockupRate * EPOCHS_PER_DAY),
    nextSettlementEpoch,
    nextSettlementAt: formatEpoch(nextSettlementEpoch, currentEpoch),
    payerMissingFundsForNextSettlement: format(
      getMissingFundsUntilEpoch(account, nextSettlementEpoch),
    ),
    dealEndEpoch: deal.serviceEndEpoch,
    dealEndAt: formatEpoch(deal.serviceEndEpoch, currentEpoch),
    remainingCostUntilDealEnd: format(
      getRemainingCostUntilEpoch(rail, deal.serviceEndEpoch),
    ),
  };
}

/**
 * Funding summary of all payers of active deals, grouped by FilecoinPay
 * account (token + payer), since FilecoinPay locks funds per account.
 */
export async function getPayersFundingSummary() {
  const deals = await getActiveDealsWithRailFromDb();

  const [rails, currentEpoch] = await Promise.all([
    getRailsFromFilecoinPayContract(deals.map((deal) => deal.railId)),
    getRpcClient().getBlockNumber(),
  ]);

  const payerGroups = new Map<
    string,
    {
      token: (typeof rails)[number]["token"];
      payer: (typeof rails)[number]["from"];
      dealIds: bigint[];
      dealSettlements: {
        onChainDealId: bigint;
        railId: bigint;
        nextSettlementEpoch: bigint;
      }[];
      remainingCost: bigint;
      // Epoch the account must be funded until so every rail passes its next settlement.
      nextSettlementsEpoch: bigint;
      dealsEndEpoch: bigint;
    }
  >();

  deals.forEach((deal, index) => {
    const rail = rails[index];
    const key = `${rail.token}-${rail.from}`.toLowerCase();
    const group = payerGroups.get(key) ?? {
      token: rail.token,
      payer: rail.from,
      dealIds: [],
      dealSettlements: [],
      remainingCost: 0n,
      nextSettlementsEpoch: 0n,
      dealsEndEpoch: 0n,
    };

    const nextSettlementEpoch =
      rail.settledUpTo + (deal.minTimeBetweenSettlementsInEpochs ?? 0n);

    group.dealIds.push(deal.onChainDealId);
    group.dealSettlements.push({
      onChainDealId: deal.onChainDealId,
      railId: deal.railId,
      nextSettlementEpoch,
    });
    group.remainingCost += getRemainingCostUntilEpoch(
      rail,
      deal.serviceEndEpoch,
    );
    if (nextSettlementEpoch > group.nextSettlementsEpoch) {
      group.nextSettlementsEpoch = nextSettlementEpoch;
    }
    if (deal.serviceEndEpoch && deal.serviceEndEpoch > group.dealsEndEpoch) {
      group.dealsEndEpoch = deal.serviceEndEpoch;
    }
    payerGroups.set(key, group);
  });

  const groups = [...payerGroups.values()];
  const accounts = await getPayerAccountsFromFilecoinPayContract(groups);

  const totalsByToken = new Map<
    string,
    {
      token: string;
      tokenSymbol: string;
      tokenDecimals: number;
      missingFundsUntilNow: bigint;
      missingFundsForNextSettlements: bigint;
      missingFundsUntilDealsEnd: bigint;
    }
  >();

  const payers = groups.map((group, index) => {
    const account = accounts[index];
    const format = (amount: bigint) =>
      formatUnits(amount, account.tokenDecimals);

    const fundedUntilEpoch = getFundedUntilEpoch(account);
    // Lockup arrears: tokens needed to cover the account up to the current epoch.
    const missingFundsUntilNow = getMissingFundsUntilEpoch(
      account,
      currentEpoch,
    );
    const missingFundsForNextSettlements = getMissingFundsUntilEpoch(
      account,
      group.nextSettlementsEpoch,
    );
    // Deals whose next settlement the payer's account does not cover, so it reverts with SettlementTooEarly.
    const underfundedDeals = group.dealSettlements
      .filter(
        ({ nextSettlementEpoch }) =>
          fundedUntilEpoch !== null && fundedUntilEpoch < nextSettlementEpoch,
      )
      .map(({ onChainDealId, railId, nextSettlementEpoch }) => ({
        onChainDealId,
        railId,
        nextSettlementEpoch,
        nextSettlementAt: formatEpoch(nextSettlementEpoch, currentEpoch),
        // Already due, so the settlement is blocked by missing funds right now.
        isSettlementBlocked: nextSettlementEpoch <= currentEpoch,
        missingFundsForNextSettlement: format(
          getMissingFundsUntilEpoch(account, nextSettlementEpoch),
        ),
      }));
    // Assumes the payer's funds in FilecoinPay are used only for these deals.
    const missingFundsUntilDealsEnd =
      group.remainingCost > account.funds
        ? group.remainingCost - account.funds
        : 0n;

    const tokenKey = group.token.toLowerCase();
    const totals = totalsByToken.get(tokenKey) ?? {
      token: group.token,
      tokenSymbol: account.tokenSymbol,
      tokenDecimals: account.tokenDecimals,
      missingFundsUntilNow: 0n,
      missingFundsForNextSettlements: 0n,
      missingFundsUntilDealsEnd: 0n,
    };
    totals.missingFundsUntilNow += missingFundsUntilNow;
    totals.missingFundsForNextSettlements += missingFundsForNextSettlements;
    totals.missingFundsUntilDealsEnd += missingFundsUntilDealsEnd;
    totalsByToken.set(tokenKey, totals);

    return {
      payer: group.payer,
      token: group.token,
      tokenSymbol: account.tokenSymbol,
      onChainDealIds: group.dealIds,
      funds: format(account.funds),
      fundedUntilEpoch,
      fundedUntil: formatEpoch(fundedUntilEpoch, currentEpoch),
      lockupPerDay: format(account.lockupRate * EPOCHS_PER_DAY),
      missingFundsUntilNow: format(missingFundsUntilNow),
      nextSettlementsEpoch: group.nextSettlementsEpoch,
      nextSettlementsAt: formatEpoch(group.nextSettlementsEpoch, currentEpoch),
      missingFundsForNextSettlements: format(missingFundsForNextSettlements),
      underfundedDeals,
      dealsEndEpoch: group.dealsEndEpoch,
      dealsEndAt: formatEpoch(group.dealsEndEpoch, currentEpoch),
      remainingCostUntilDealsEnd: format(group.remainingCost),
      missingFundsUntilDealsEnd: format(missingFundsUntilDealsEnd),
    };
  });

  return {
    currentEpoch,
    totalsByToken: [...totalsByToken.values()].map((totals) => {
      const format = (amount: bigint) =>
        formatUnits(amount, totals.tokenDecimals);

      return {
        token: totals.token,
        tokenSymbol: totals.tokenSymbol,
        missingFundsUntilNow: format(totals.missingFundsUntilNow),
        missingFundsForNextSettlements: format(
          totals.missingFundsForNextSettlements,
        ),
        missingFundsUntilDealsEnd: format(totals.missingFundsUntilDealsEnd),
      };
    }),
    payers,
  };
}
