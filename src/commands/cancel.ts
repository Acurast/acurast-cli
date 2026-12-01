import { Command, Option } from 'commander'

import { AcurastService } from '@acurast/sdk/chain'

import { getRpcForNetwork, type CliNetwork } from '../config.js'
import { readDeploymentFile } from '../util/readDeploymentFile.js'
import * as ora from '../util/ora.js'
import { getCommandSigner } from '../util/signer.js'

export const addCommandCancel = (program: Command) => {
  program
    .command('cancel')
    .description(
      'Cancel (deregister) a deployment on-chain and return any unused locked funds.'
    )
    .argument('<deployment-id>', 'Numeric local job / deployment ID')
    .addOption(
      new Option(
        '-n, --network <network>',
        'Network to use (mainnet, canary, or devnet)'
      )
        .choices(['mainnet', 'canary', 'devnet'])
        .default('mainnet')
    )
    .action(
      async (
        deploymentIdArg: string,
        options: { network: CliNetwork }
      ) => {
        const deploymentId = Number(deploymentIdArg)

        if (!deploymentId || isNaN(deploymentId)) {
          throw new Error('Please provide a valid numeric deployment ID')
        }

        const network =
          readDeploymentFile(deploymentId)?.config.network || options.network

        const { wallet, cleanup } = await getCommandSigner(
          `cancel deployment ${deploymentId} on ${network}`
        )

        const spinner = ora.default(
          `Cancelling deployment ${deploymentId} on ${network}...`
        )
        spinner.start()

        const acurast = new AcurastService(getRpcForNetwork(network))
        try {
          const hash = await acurast.deregisterJob(wallet, deploymentId)
          spinner.succeed('Deployment cancelled')
          console.log('Transaction ID:', hash.toString())
        } catch (error: any) {
          spinner.fail(
            `Failed to cancel deployment: ${error?.message ?? error}`
          )
        } finally {
          cleanup()
          await acurast.disconnect()
        }
      }
    )
}
