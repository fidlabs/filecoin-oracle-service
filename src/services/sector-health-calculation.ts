const EPOCHS_IN_MONTH = 86_400n;
const BASIS_POINTS = 10_000n;

export function getNextSettlementHealthWindow(
  deal: {
    serviceStartEpoch: bigint | null;
    lastSettledEpoch: bigint | null;
  },
  observationEpoch: bigint,
): { fromEpoch: bigint; toEpoch: bigint } | null {
  const serviceStart = deal.serviceStartEpoch ?? 0n;
  const lastSettled = deal.lastSettledEpoch ?? 0n;
  const fromEpoch = lastSettled > serviceStart ? lastSettled : serviceStart;
  const monthEnd = fromEpoch + EPOCHS_IN_MONTH;
  const toEpoch = observationEpoch < monthEnd ? observationEpoch : monthEnd;

  return toEpoch > fromEpoch ? { fromEpoch, toEpoch } : null;
}

export function computeSectorsHealthBps(
  samples: { totalSectors: number; activeSectors: number }[],
): number | null {
  let active = 0n;
  let total = 0n;

  for (const sample of samples) {
    if (
      sample.totalSectors <= 0 ||
      sample.activeSectors < 0 ||
      sample.activeSectors > sample.totalSectors
    ) {
      throw new Error(
        `Invalid health sample: ${sample.activeSectors}/${sample.totalSectors}`,
      );
    }
    active += BigInt(sample.activeSectors);
    total += BigInt(sample.totalSectors);
  }
  if (total === 0n) return null;
  return Number((active * BASIS_POINTS) / total);
}
