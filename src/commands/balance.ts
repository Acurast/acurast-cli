import { Command, Option } from 'commander'
import { ApiPromise, WsProvider } from '@polkadot/api'
import { getBalance } from '@acurast/sdk/chain'
import { getSpendableBalance } from '../util/spendableBalance.js'
import {
  CLI_NETWORKS,
  getRpcForNetwork,
  getSymbolForNetwork,
  type CliNetwork,
} from '../config.js'
import { getAccountAddress } from '../util/signer.js'

export const addCommandBalance = (program: Command) => {
  program
    .command('balance')
    .description(
      'Show the balance of the account the CLI signs with (browser login or ACURAST_MNEMONIC) and how much of it is spendable.'
    )
    .addOption(
      new Option('-n, --network <network>', 'Network to check')
        .choices(CLI_NETWORKS as unknown as string[])
        .default('mainnet')
    )
    .addOption(
      new Option('-o, --output <format>', 'Output format')
        .choices(['text', 'json'])
        .default('text')
    )
    .action(
      async (options: { network: CliNetwork; output: 'text' | 'json' }) => {
        const address = await getAccountAddress()
        const api = await ApiPromise.create({
          provider: new WsProvider(getRpcForNetwork(options.network)),
          noInitWarn: true,
        })
        const [balance, spendable] = await Promise.all([
          getBalance(api, address),
          getSpendableBalance(api, address),
        ]).finally(() => api.disconnect())
        const symbol = getSymbolForNetwork(options.network)
        if (options.output === 'json') {
          console.log(
            JSON.stringify({
              address,
              network: options.network,
              balance,
              spendable,
              symbol,
            })
          )
        } else {
          console.log(
            `${address} holds ${balance} ${symbol} on ${options.network}` +
              (spendable < balance
                ? ` (${spendable} ${symbol} spendable, the rest is frozen)`
                : '')
          )
        }
      }
    )
}
