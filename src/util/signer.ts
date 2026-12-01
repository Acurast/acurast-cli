import { walletFromMnemonic } from '@acurast/sdk/chain'
import type { AcurastSigner } from '@acurast/sdk/chain'
import { getEnv, getHubUrl } from '../config.js'
import {
  getSigningMode,
  getLoggedInAddress,
  getExpiredAuth,
  touchAuth,
  type SigningMode,
} from './authStore.js'
import { expiredSessionMessage } from './signingNotice.js'
import { filelogger } from './fileLogger.js'
import { startSignServer } from './cliServer.js'
import { RemoteSigner } from '../acurast/remoteSigner.js'
import type { DeploySummary } from '../acurast/deploySummary.js'

/**
 * Build the signer for a transaction. In `local` mode this is the
 * mnemonic-derived `KeyringPair` (default/fallback). In `remote` mode the
 * browser wallet signs: we start a local bridge server and return an injected
 * {@link RemoteSigner} bound to the address persisted by `acurast login`.
 * Call `cleanup` when done so the bridge server stops.
 */
export async function resolveSigner(
  mode: SigningMode,
  getSummary?: (callIndex: number) => DeploySummary | undefined,
  description?: string
): Promise<{
  wallet: AcurastSigner & { address: string }
  cleanup: () => void
}> {
  if (mode === 'remote') {
    const address = getLoggedInAddress()
    if (!address) {
      throw new Error(
        'Remote signing requires a logged-in address. Run `acurast login` first, or set ACURAST_MNEMONIC.'
      )
    }
    const signServer = await startSignServer(getHubUrl())
    let closed = false
    const cleanup = (): void => {
      if (closed) return
      closed = true
      try {
        signServer.close()
      } catch {
        // ignore
      }
    }
    // `process.exit()` bypasses try/finally, so guarantee the server is closed
    // on normal exit and on Ctrl-C / termination.
    process.once('exit', cleanup)
    process.once('SIGINT', () => {
      cleanup()
      process.exit(130)
    })
    process.once('SIGTERM', () => {
      cleanup()
      process.exit(143)
    })

    const signer = new RemoteSigner({
      bridgeUrl: signServer.bridgeUrl,
      requestSignature: signServer.requestSignature,
      getSummary:
        getSummary && ((_payload, callIndex) => getSummary(callIndex)),
      onOpen: (_id, url) => {
        console.log(
          '\nOpening your browser to sign the transaction with your wallet...'
        )
        // The Hub page only describes deploys; say here what the wallet is asked to sign.
        if (description) console.log(`You are signing: ${description}`)
        console.log(`If it does not open automatically, visit:\n  ${url}\n`)
      },
    })
    touchAuth()
    return { wallet: { address, signer }, cleanup }
  }
  return {
    wallet: await walletFromMnemonic(getEnv('ACURAST_MNEMONIC'), {
      name: 'AcurastCli',
    }),
    cleanup: () => {},
  }
}

/** Fail with "your login expired" instead of "ACURAST_MNEMONIC is not defined" when that is the real cause. */
export const assertSessionUsable = (mode: SigningMode): void => {
  if (mode === 'local' && !process.env.ACURAST_MNEMONIC) {
    const expired = getExpiredAuth()
    if (!expired) return
    filelogger.warn(
      `Login expired (${expired.scope}), last logged in at ${expired.record.loggedInAt}`
    )
    throw new Error(expiredSessionMessage(expired))
  }
}

/** Signer for commands other than deploy (cancel, cleanup, env updates): browser wallet when logged in, else the mnemonic. */
export const getCommandSigner = async (description: string) => {
  const mode = getSigningMode()
  assertSessionUsable(mode)
  return resolveSigner(mode, undefined, description)
}

/** The account address, for read-only commands. Never starts the signing bridge. */
export const getAccountAddress = async (): Promise<string> => {
  const mode = getSigningMode()
  assertSessionUsable(mode)
  if (mode === 'remote') return getLoggedInAddress()!
  const wallet = await walletFromMnemonic(getEnv('ACURAST_MNEMONIC'), {
    name: 'AcurastCli',
  })
  return wallet.address
}
