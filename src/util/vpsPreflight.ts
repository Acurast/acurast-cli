import type { ApiPromise } from '@polkadot/api'
import { u8aEq } from '@polkadot/util'
import { decodeAddress } from '@polkadot/util-crypto'
import { checkSuffixDns } from '@acurast/vps'

export interface VpsPreflightInput {
  api: ApiPromise
  /** SS58 address of the deploying account. */
  address: string
  /** Picked name, already lowercased. */
  label?: string
  /** Suffix the VPS is served under. */
  suffix: string
  /** Default suffix of the network (its `acu.run` zone). */
  defaultSuffix: string
  network: string
}

/**
 * Checks, before anything is paid, that the relay will accept the tunnel:
 * - with a label: the suffix is a zone of the on-chain name registry, and the
 *   deploying account owns the label in it;
 * - with a suffix of your own: its DNS records match the deploying account.
 *
 * Without these the deployment runs, and is paid for, without being
 * reachable. Throws an error that says what to fix.
 */
export async function vpsPreflight(input: VpsPreflightInput): Promise<void> {
  const { api, address, label, suffix, defaultSuffix, network } = input
  const domains = api.query.acurastDomains

  if (label !== undefined) {
    if (!domains) {
      throw new Error(
        `--label: picked names are not available on ${network} yet (the name registry is not part of its runtime).`
      )
    }
    const zoneId = await domains.zoneIdOf(suffix)
    if ((zoneId as any).isNone) {
      throw new Error(
        suffix === defaultSuffix
          ? `--label: the zone ${suffix} is not registered on ${network} yet, so it has no picked names.`
          : `--label: "${suffix}" is not a zone of the name registry, so it has no picked names. Use the zone of the network (${defaultSuffix}), or drop --label: a suffix of your own serves <clientId>.${suffix}.`
      )
    }
    const reservation = await domains.reservations(
      (zoneId as any).unwrap(),
      label
    )
    if ((reservation as any).isNone) {
      throw new Error(
        `--label: "${label}.${suffix}" is not claimed. Claim "${label}" in the zone ${suffix} with ${address} first.`
      )
    }
    const owner = (reservation as any).unwrap().owner.toString()
    if (!u8aEq(decodeAddress(owner), decodeAddress(address))) {
      throw new Error(
        `--label: "${label}.${suffix}" is owned by ${owner}, not by the deploying account ${address}.`
      )
    }
    return
  }

  if (suffix === defaultSuffix) {
    return
  }
  // A registry zone needs no DNS records of yours.
  if (domains && ((await domains.zoneIdOf(suffix)) as any).isSome) {
    return
  }
  const check = await checkSuffixDns(suffix, decodeAddress(address))
  if (!check.ok) {
    throw new Error(
      [
        `--suffix: the DNS of ${suffix} is not set up for ${address}, so the relay would refuse the tunnel:`,
        ...check.problems.map((problem) => `  - ${problem}`),
        'See https://docs.acurast.com/developers/getting-started/quickstart-tunnel for the records.',
      ].join('\n')
    )
  }
}
