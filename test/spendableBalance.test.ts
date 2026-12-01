import { spendable } from '../src/util/spendableBalance.js'

const ACU = 10n ** 12n

describe('spendable', () => {
  it('is the free balance when nothing is frozen', () => {
    expect(spendable(5n * ACU, 0n, 0n)).toBe(5)
  })

  it('subtracts frozen funds (vesting, staking locks)', () => {
    expect(spendable(5n * ACU, 0n, 4n * ACU)).toBe(1)
  })

  it('lets reserved funds cover the freeze first', () => {
    expect(spendable(5n * ACU, 3n * ACU, 4n * ACU)).toBe(4)
  })

  it('never goes below zero', () => {
    expect(spendable(1n * ACU, 0n, 4n * ACU)).toBe(0)
  })

  it('keeps 6 decimals', () => {
    expect(spendable(42_424_123_456n, 0n, 0n)).toBe(0.042424)
  })
})
