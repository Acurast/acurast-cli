import { Command, Option } from 'commander'
import { ApiPromise, WsProvider } from '@polkadot/api'
import { getBalance } from '@acurast/sdk/chain'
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
      'Show the free balance of the account the CLI signs with (browser login or ACURAST_MNEMONIC).'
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
        const balance = await getBalance(api, address).finally(() =>
          api.disconnect()
        )
        const symbol = getSymbolForNetwork(options.network)
        if (options.output === 'json') {
          console.log(
            JSON.stringify({
              address,
              network: options.network,
              balance,
              symbol,
            })
          )
        } else {
          console.log(
            `${address} holds ${balance} ${symbol} on ${options.network}`
          )
        }
      }
    )
}
