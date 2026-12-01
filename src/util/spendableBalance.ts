import type { ApiPromise } from '@polkadot/api'

/**
 * What an account can actually spend, in whole tokens: frozen funds (vesting,
 * staking locks) count as "free" on chain but cannot pay for a deployment.
 * Frozen applies to free + reserved together, hence the subtraction.
 */
export const spendable = (
  free: bigint,
  reserved: bigint,
  frozen: bigint
): number => {
  const locked = frozen > reserved ? frozen - reserved : 0n
  const usable = free > locked ? free - locked : 0n
  return Number(usable / 10n ** 6n) / 10 ** 6 // 6 decimals precision, like the SDK's getBalance
}

export const getSpendableBalance = async (
  api: ApiPromise,
  address: string
): Promise<number> => {
  const { data } = (await api.query.system.account(address)) as unknown as {
    data: Record<'free' | 'reserved' | 'frozen', { toString(): string }>
  }
  return spendable(
    BigInt(data.free.toString()),
    BigInt(data.reserved.toString()),
    BigInt(data.frozen.toString())
  )
}
