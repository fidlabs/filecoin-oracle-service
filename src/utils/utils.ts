export async function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export const FILECOIN_EPOCH_DURATION_SECONDS = 30n;

/**
 * Approximates the wall-clock time of an epoch relative to the current
 * epoch, so no chain-specific genesis timestamp is needed.
 */
export function epochToApproximateDate(epoch: bigint, currentEpoch: bigint) {
  const epochsAgo = currentEpoch - epoch;
  const secondsAgo = epochsAgo * FILECOIN_EPOCH_DURATION_SECONDS;

  return new Date(Date.now() - Number(secondsAgo) * 1000);
}
