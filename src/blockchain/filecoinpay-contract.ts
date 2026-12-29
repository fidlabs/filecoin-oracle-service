import { Address, erc20Abi } from "viem";
import { ContractName } from "../../prisma/generated/client";
import { SERVICE_CONFIG } from "../config/env";
import { baseLogger } from "../utils/logger";
import { OnChainTransactionResult } from "../utils/types";
import { FILECOIN_PAY_CONTRACT_ABI } from "./abis/filecoinpay-abi";
import {
  getRpcClient,
  getWalletClient,
  waitForTransactionReceiptWithRetry,
} from "./blockchain-client";
import { WalletAccountRole } from "./blockchain-client";

const childLogger = baseLogger.child(
  { avengers: "assemble" },
  { msgPrefix: "[FilecoinPay Contract] " },
);

export async function settleRailOnFilecoinPayContract(
  railId: bigint,
): Promise<OnChainTransactionResult> {
  childLogger.info(`Settling rail id ${railId}...`);

  const rpcClient = getRpcClient();
  const walletClient = getWalletClient(WalletAccountRole.FILECOIN_PAY_ROLE);

  const functionName = "settleRail";
  childLogger.info(`${functionName}: Simulating request...`);

  const settlementEpoch = await rpcClient.getBlockNumber();
  const filecoinPayContractAddress =
    SERVICE_CONFIG.FILECOIN_PAY_CONTRACT_ADDRESS as Address;

  const { request } = await rpcClient.simulateContract({
    address: filecoinPayContractAddress,
    abi: FILECOIN_PAY_CONTRACT_ABI,
    functionName: functionName,
    args: [railId, settlementEpoch],
    account: walletClient.account,
  });

  childLogger.info(`${functionName}: Sending transaction...`);

  const txHash = await walletClient.writeContract(request);

  childLogger.info(
    `${functionName}: Transaction sent: ${txHash}, waiting for confirmation...`,
  );

  const receipt = await waitForTransactionReceiptWithRetry(txHash);

  childLogger.info(
    `${functionName}: Transaction executed in block ${receipt?.blockNumber}`,
  );

  return {
    success: true,
    contractName: ContractName.FilecoinPay,
    functionName,
    receipt,
  };
}

export async function getRailsFromFilecoinPayContract(railIds: bigint[]) {
  const filecoinPayContractAddress =
    SERVICE_CONFIG.FILECOIN_PAY_CONTRACT_ADDRESS as Address;

  const rails = await getRpcClient().multicall({
    allowFailure: false,
    contracts: railIds.map((railId) => ({
      address: filecoinPayContractAddress,
      abi: FILECOIN_PAY_CONTRACT_ABI,
      functionName: "getRail" as const,
      args: [railId] as const,
    })),
  });

  return rails.map((rail, index) => ({ railId: railIds[index], ...rail }));
}

export type FilecoinPayAccount = Awaited<
  ReturnType<typeof getPayerAccountsFromFilecoinPayContract>
>[number];

export async function getPayerAccountsFromFilecoinPayContract(
  payers: { token: Address; payer: Address }[],
) {
  const filecoinPayContractAddress =
    SERVICE_CONFIG.FILECOIN_PAY_CONTRACT_ADDRESS as Address;

  const results = await getRpcClient().multicall({
    allowFailure: false,
    contracts: payers.flatMap(({ token, payer }) => [
      {
        address: filecoinPayContractAddress,
        abi: FILECOIN_PAY_CONTRACT_ABI,
        functionName: "accounts" as const,
        args: [token, payer] as const,
      },
      { address: token, abi: erc20Abi, functionName: "decimals" as const },
      { address: token, abi: erc20Abi, functionName: "symbol" as const },
    ]),
  });

  return payers.map(({ token, payer }, index) => {
    const [funds, lockupCurrent, lockupRate, lockupLastSettledAt] = results[
      index * 3
    ] as readonly [bigint, bigint, bigint, bigint];

    return {
      token,
      payer,
      tokenDecimals: results[index * 3 + 1] as number,
      tokenSymbol: results[index * 3 + 2] as string,
      funds,
      lockupCurrent,
      lockupRate,
      lockupLastSettledAt,
    };
  });
}
