import { Keyring } from '@polkadot/keyring'
import { cryptoWaitReady, encodeAddress } from '@polkadot/util-crypto'
import { vpsPreflight } from '../src/util/vpsPreflight.js'

const option = (value?: unknown) => ({
  isNone: value === undefined,
  isSome: value !== undefined,
  unwrap: () => value,
})

/** A chain whose name registry holds `zones` (suffix → id) and `owners` ("<zoneId>/<label>" → address). */
const fakeApi = (
  zones: Record<string, number> | null,
  owners: Record<string, string> = {}
) =>
  ({
    query: zones
      ? {
          acurastDomains: {
            zoneIdOf: async (suffix: string) => option(zones[suffix]),
            reservations: async (zoneId: number, label: string) => {
              const owner = owners[`${zoneId}/${label}`]
              return option(
                owner ? { owner: { toString: () => owner } } : undefined
              )
            },
          },
        }
      : {},
  }) as any

let me: string
let other: string

beforeAll(async () => {
  await cryptoWaitReady()
  const keyring = new Keyring({ type: 'sr25519' })
  me = keyring.addFromUri('//Alice').address
  other = keyring.addFromUri('//Bob').address
})

const base = {
  suffix: 'mainnet.acu.run',
  defaultSuffix: 'mainnet.acu.run',
  network: 'mainnet',
}

describe('vpsPreflight with --label', () => {
  test('fails when the network has no name registry', async () => {
    await expect(
      vpsPreflight({ ...base, api: fakeApi(null), address: me, label: 'myapp' })
    ).rejects.toThrow(/not available on mainnet/)
  })

  test('fails when the network zone is not registered yet', async () => {
    await expect(
      vpsPreflight({ ...base, api: fakeApi({}), address: me, label: 'myapp' })
    ).rejects.toThrow(/zone mainnet\.acu\.run is not registered on mainnet/)
  })

  test('fails with a suffix of your own', async () => {
    await expect(
      vpsPreflight({
        ...base,
        suffix: 'tunnel.example.com',
        api: fakeApi({ 'mainnet.acu.run': 0 }),
        address: me,
        label: 'myapp',
      })
    ).rejects.toThrow(/"tunnel\.example\.com" is not a zone/)
  })

  test('fails when the label is not claimed', async () => {
    await expect(
      vpsPreflight({
        ...base,
        api: fakeApi({ 'mainnet.acu.run': 0 }),
        address: me,
        label: 'myapp',
      })
    ).rejects.toThrow(/is not claimed/)
  })

  test('fails when another account owns the label', async () => {
    await expect(
      vpsPreflight({
        ...base,
        api: fakeApi({ 'mainnet.acu.run': 0 }, { '0/myapp': other }),
        address: me,
        label: 'myapp',
      })
    ).rejects.toThrow(/is owned by/)
  })

  test('passes when the deploying account owns the label, whatever the address prefix', async () => {
    await expect(
      vpsPreflight({
        ...base,
        api: fakeApi(
          { 'mainnet.acu.run': 0 },
          { '0/myapp': encodeAddress(me, 0) }
        ),
        address: me,
        label: 'myapp',
      })
    ).resolves.toBeUndefined()
  })
})

describe('vpsPreflight with --suffix', () => {
  test('the network zone needs no DNS check', async () => {
    await expect(
      vpsPreflight({ ...base, api: fakeApi(null), address: me })
    ).resolves.toBeUndefined()
  })

  test('another registry zone needs no DNS check', async () => {
    await expect(
      vpsPreflight({
        ...base,
        suffix: 'other.acu.run',
        api: fakeApi({ 'other.acu.run': 1 }),
        address: me,
      })
    ).resolves.toBeUndefined()
  })

  test('a suffix of your own without DNS records fails', async () => {
    // `.invalid` never resolves (RFC 6761).
    await expect(
      vpsPreflight({
        ...base,
        suffix: 'tunnel.example.invalid',
        api: fakeApi(null),
        address: me,
      })
    ).rejects.toThrow(/--suffix: the DNS of tunnel\.example\.invalid/)
  })
})
