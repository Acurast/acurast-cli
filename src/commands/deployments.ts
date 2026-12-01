import { Command, Option } from 'commander'
import { ApiPromise, WsProvider } from '@polkadot/api'

import {
  AcurastService,
  getBalance,
  setEnvVars,
  getAcknowledgedProcessors,
  getDefaultQueue,
} from '@acurast/sdk/chain'
import type { Job, EnvVar } from '@acurast/sdk/types'
import { stringToHex } from '@polkadot/util'

import {
  getIndexerConfigForNetwork,
  getProjectEnvVars,
  getRpcForNetwork,
  getSymbolForNetwork,
  type CliNetwork,
} from '../config.js'
import { filelogger } from '../util/fileLogger.js'
import * as ora from '../util/ora.js'
import { ACURAST_DEPLOYMENTS_PATH } from '../constants.js'
import { LocalStorage } from '../util/LocalStorage.js'
import { getAccountAddress, getCommandSigner } from '../util/signer.js'
import { readDeploymentFile } from '../util/readDeploymentFile.js'

export const addCommandDeployments = (program: Command) => {
  program
    .command('deployments')
    .description('Manage deployments')
    .argument('[arg]', 'Deployment ID or command (ls/list)')
    .addOption(
      new Option(
        '-e, --update-env-vars',
        'Load the environment variables of a deployment and update them.'
      )
    )
    .addOption(
      new Option(
        '-c, --cleanup',
        'Remove old, finished deployments. This will return any unused funds locked in the deployment back to the user.'
      )
    )
    .addOption(
      new Option(
        '-n, --network <network>',
        'Network to use (mainnet, canary, or devnet)'
      )
        .choices(['mainnet', 'canary', 'devnet'])
        .default('mainnet')
    )
    .addOption(
      new Option(
        '-o, --output <format>',
        'Output format for listing and viewing'
      )
        .choices(['text', 'json'])
        .default('text')
    )
    .action(
      async (
        arg: string,
        options: {
          updateEnvVars?: boolean
          cleanup?: boolean
          network: CliNetwork
          output: 'text' | 'json'
        }
      ) => {
        if (arg === 'ls' || arg === 'list') {
          const address = await getAccountAddress()
          const spinner = ora.default('Loading deployments...')
          spinner.start()

          const indexerConfig = getIndexerConfigForNetwork(options.network)

          let data: {
            result?: {
              items: {
                data: [{ Acurast: string }, number]
                block_time: string
              }[]
            }
            error?: { message: string }
          }

          try {
            const response = await fetch(indexerConfig.url, {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                'API-Key': indexerConfig.apiKey,
              },
              body: JSON.stringify({
                jsonrpc: '2.0',
                method: 'getEvents',
                params: {
                  pallet: 'Acurast',
                  variant: 'JobRegistrationStoredV2',
                  account_id: address,
                  sort_order: 'desc',
                },
                id: 1,
              }),
            })

            data = (await response.json()) as typeof data
          } catch (err: any) {
            spinner.stop()
            throw new Error(`Failed to fetch deployments: ${err.message}`)
          }

          spinner.stop()

          if (data.error) {
            throw new Error(`Error fetching deployments: ${data.error.message}`)
          }

          const items = data.result?.items || []

          if (options.output === 'json') {
            console.log(
              JSON.stringify(
                items.map((item) => ({
                  id: Number(item.data[1]),
                  registered: item.block_time,
                }))
              )
            )
          } else if (items.length === 0) {
            console.log('No deployments found')
          } else {
            console.log('You have the following deployments:')

            items.forEach((item) => {
              const jobId = item.data[1]
              const blockTime = new Date(item.block_time).toLocaleDateString()
              console.log(`${jobId} (registered ${blockTime})`)
            })
          }

          return
        }

        const deploymentId = Number(arg)

        if (options.cleanup) {
          const network = ((deploymentId &&
            readDeploymentFile(deploymentId)?.config.network) ||
            options.network) as CliNetwork
          const rpcForCleanup = getRpcForNetwork(network)
          filelogger.info(`Connecting to ${network} RPC: ${rpcForCleanup}`)
          const acurast = new AcurastService(rpcForCleanup)
          const { wallet, cleanup } = await getCommandSigner(
            deploymentId
              ? `clean up deployment ${deploymentId} on ${network}`
              : `clean up ended deployments on ${network} (one signature each)`
          )

          try {
            if (deploymentId) {
              const spinner = ora.default(
                `Cleaning up deployment ${deploymentId}...`
              )
              spinner.start()

              await acurast.deregisterJob(wallet, deploymentId)

              spinner.stop()
              console.log(`Done`)
            } else {
              const spinner = ora.default(`Cleaning up old deployments...`)
              spinner.start()
              const jobs = await acurast.getAllJobs()

              const now = Date.now()

              const filteredJobs = jobs
                .filter((job) => job.id[0].acurast === wallet.address)
                .filter((job) => job.registration.schedule.endTime < now)
                .sort((a, b) => a.id[1] - b.id[1])

              spinner.stop()
              console.log(
                `Found ${filteredJobs.length} deployments to clean up`
              )

              const rpcEndpoint = getRpcForNetwork(network)
              filelogger.info(`Connecting to ${network} RPC: ${rpcEndpoint}`)
              const wsProvider = new WsProvider(rpcEndpoint)
              const api = await ApiPromise.create({
                provider: wsProvider,
                noInitWarn: true,
              })

              let balanceBefore = await getBalance(api, wallet.address)

              for (const job of filteredJobs) {
                spinner.start(`Cleaning up deployment ${job.id[1]}...`)
                await acurast.deregisterJob(wallet, job.id[1])
                const balanceNew = await getBalance(api, wallet.address)
                const diff = balanceNew - balanceBefore
                const symbol = getSymbolForNetwork(network)
                spinner.succeed(
                  `Deployment ${job.id[1]} cleaned up${diff > 0 ? `. ${symbol} regained: ${diff}` : ``}`
                )
                balanceBefore = balanceNew
              }

              await api.disconnect()

              spinner.stop()
            }
          } finally {
            cleanup()
            await acurast.disconnect()
          }
          return
        }

        if (!deploymentId || isNaN(deploymentId)) {
          throw new Error('Please provide a deployment ID')
        }

        const deploymentFileData = readDeploymentFile(deploymentId)

        if (!deploymentFileData) {
          throw new Error(
            `Could not find deployment file for ${deploymentId} in ${ACURAST_DEPLOYMENTS_PATH}. Run the command in the folder you deployed from.`
          )
        }

        const network = deploymentFileData.config.network as CliNetwork
        const rpcEndpoint = getRpcForNetwork(network)
        filelogger.info(`Connecting to ${network} RPC: ${rpcEndpoint}`)

        const job: Job & { envVars?: EnvVar[] } = {
          id: deploymentFileData.deploymentId!,
          registration: deploymentFileData.registration,
        }

        if (options.updateEnvVars) {
          const envVars = getProjectEnvVars(deploymentFileData.config)
          job.envVars = envVars

          const spinner = ora.default(
            `Setting environment variables for deployment ${deploymentId}...`
          )
          spinner.start()

          if (!job.envVars || job.envVars.length === 0) {
            throw new Error('No environment variables found for deployment')
          }

          const startTime = deploymentFileData.registration?.schedule?.startTime
          const abortIfPastStartMs =
            startTime && startTime > Date.now() ? startTime - 60_000 : undefined

          const { wallet, cleanup } = await getCommandSigner(
            `set environment variables for deployment ${deploymentId} on ${network}`
          )
          const { hash } = await setEnvVars(job, {
            wallet,
            rpcEndpoint,
            keyStore: new LocalStorage(),
            abortIfPastStartMs,
          }).finally(cleanup)

          spinner.succeed(`${job.envVars?.length} environment variables set`)

          console.log('Transaction ID:', hash)
        } else {
          const hub = job.id
            ? `https://hub.acurast.com/job-detail/acurast-${job.id[0].acurast}-${deploymentId}`
            : undefined
          if (options.output === 'text') {
            if (hub) {
              console.log('Click here to open the deployment in your browser:')
              console.log(hub)
            }
            console.log('Deployment:', job)
          }

          const acurast = new AcurastService(rpcEndpoint)
          await acurast.connect()

          if (!acurast.api) {
            throw new Error('API not connected')
          }

          const assignments = await getAcknowledgedProcessors(
            acurast.api,
            job.id
          )

          if (options.output === 'json') {
            console.log(JSON.stringify({ hub, deployment: job, assignments }))
          } else {
            console.log('Assignments:', JSON.stringify(assignments, null, 2))
          }

          await acurast.disconnect()

          return
        }
      }
    )

  const deploymentsCommand = program.commands.find(
    (c) => c.name() === 'deployments'
  )!

  const updateCommand = deploymentsCommand
    .command('update')
    .description('Update deployment properties')

  const parseDeploymentId = (
    deploymentId: string
  ): { origin: 'Acurast'; address: string; number: number } => {
    const parts = deploymentId.split(':')
    if (parts.length !== 3) {
      throw new Error(
        'Invalid deployment ID format. Expected format: "origin:address:number" (e.g., "Acurast:5CiPPseXPECbkjWCa6MnjNokrgYjMqmKndv2rSnekmSK2DjL:123456")'
      )
    }
    const [origin, address, numberStr] = parts
    const number = Number(numberStr)
    if (isNaN(number)) {
      throw new Error(
        'Invalid deployment number. Please provide a valid number.'
      )
    }
    if (origin !== 'Acurast') {
      throw new Error('Invalid origin. Currently only "Acurast" is supported.')
    }
    if (!address.match(/^5[a-km-zA-HJ-NP-Z1-9]{47}$/)) {
      throw new Error(
        'Invalid address format. Please provide a valid AccountId32 address.'
      )
    }
    return { origin, address, number }
  }

  updateCommand
    .command('script')
    .description('Update the script of a mutable deployment')
    .argument(
      '<deployment-id>',
      'The deployment/job ID in format "origin:address:number" (e.g., "Acurast:5CiPPseXPECbkjWCa6MnjNokrgYjMqmKndv2rSnekmSK2DjL:123456")'
    )
    .argument(
      '<script-ipfs>',
      'IPFS hash of the new script (e.g., "ipfs://QmNewScriptHash")'
    )
    .addOption(
      new Option(
        '-n, --network <network>',
        'Network to use (mainnet, canary, or devnet)'
      )
        .choices(['mainnet', 'canary', 'devnet'])
        .default('mainnet')
    )
    .addOption(new Option('--dry-run', 'Preview the update without applying'))
    .action(
      async (
        deploymentId: string,
        scriptIpfs: string,
        options: { dryRun?: boolean; network: CliNetwork }
      ) => {
        const parsed = parseDeploymentId(deploymentId)

        if (!scriptIpfs.startsWith('ipfs://')) {
          throw new Error(
            'Invalid script format. Please provide an IPFS hash starting with "ipfs://"'
          )
        }

        if (options.dryRun) {
          console.log(
            `[DRY RUN] Would update script for deployment [${parsed.origin}, ${parsed.address}, ${parsed.number}] with: ${scriptIpfs}`
          )
          return
        }

        const { wallet, cleanup } = await getCommandSigner(
          `set the script of deployment ${deploymentId} on ${options.network} to ${scriptIpfs}`
        )

        const rpcForUpdate = getRpcForNetwork(options.network)
        filelogger.info(`Connecting to ${options.network} RPC: ${rpcForUpdate}`)
        const acurast = new AcurastService(rpcForUpdate)
        const spinner = ora.default(
          `Updating script for deployment [${parsed.origin}, ${parsed.address}, ${parsed.number}]...`
        )
        spinner.start()

        try {
          await acurast.connect()
          if (!acurast.api) {
            throw new Error('API not connected')
          }
          // shortcut: SDK editScript strips `ipfs://` and the chain rejects that (InvalidScriptValue), so the CLI sends the extrinsic itself; switch back to editScript once acurast-typescript-sdk!68 is released.
          const txHash = (
            await getDefaultQueue(acurast.api, wallet).enqueue(
              acurast.api.tx.acurastMarketplace.editScript(
                [{ acurast: parsed.address }, parsed.number],
                stringToHex(scriptIpfs)
              )
            )
          ).toString()
          spinner.succeed(`Script updated successfully`)
          console.log('Transaction ID:', txHash)
        } catch (error) {
          spinner.fail(`Failed to update script: ${error}`)
        } finally {
          cleanup()
          await acurast.disconnect()
        }
      }
    )

  updateCommand
    .command('editor')
    .description('Transfer editor permissions for a mutable deployment')
    .argument(
      '<deployment-id>',
      'The deployment/job ID in format "origin:address:number" (e.g., "Acurast:5CiPPseXPECbkjWCa6MnjNokrgYjMqmKndv2rSnekmSK2DjL:123456")'
    )
    .argument(
      '<new-editor-address>',
      'The AccountId32 address of the new editor'
    )
    .addOption(
      new Option(
        '-n, --network <network>',
        'Network to use (mainnet, canary, or devnet)'
      )
        .choices(['mainnet', 'canary', 'devnet'])
        .default('mainnet')
    )
    .addOption(
      new Option('--dry-run', 'Preview the transfer without executing')
    )
    .action(
      async (
        deploymentId: string,
        newEditorAddress: string,
        options: { dryRun?: boolean; network: CliNetwork }
      ) => {
        const parsed = parseDeploymentId(deploymentId)

        if (!newEditorAddress.match(/^5[a-km-zA-HJ-NP-Z1-9]{47}$/)) {
          throw new Error(
            'Invalid editor address. Please provide a valid AccountId32 address.'
          )
        }

        if (options.dryRun) {
          console.log(
            `[DRY RUN] Would transfer editor permissions for deployment [${parsed.origin}, ${parsed.address}, ${parsed.number}] to: ${newEditorAddress}`
          )
          return
        }

        const { wallet, cleanup } = await getCommandSigner(
          `hand editor rights of deployment ${deploymentId} on ${options.network} to ${newEditorAddress}`
        )

        const rpcForUpdate = getRpcForNetwork(options.network)
        filelogger.info(`Connecting to ${options.network} RPC: ${rpcForUpdate}`)
        const acurast = new AcurastService(rpcForUpdate)
        const spinner = ora.default(
          `Transferring editor permissions for deployment [${parsed.origin}, ${parsed.address}, ${parsed.number}]...`
        )
        spinner.start()

        try {
          await acurast.connect()
          if (!acurast.api) {
            throw new Error('API not connected')
          }
          // shortcut: SDK transferEditor passes `{ Some: address }`, which polkadot.js cannot encode, so the CLI sends the extrinsic itself; switch back to transferEditor once acurast-typescript-sdk!68 is released.
          const txHash = (
            await getDefaultQueue(acurast.api, wallet).enqueue(
              acurast.api.tx.acurastMarketplace.transferEditor(
                [{ acurast: parsed.address }, parsed.number],
                newEditorAddress
              )
            )
          ).toString()
          spinner.succeed(`Editor permissions transferred successfully`)
          console.log('Transaction ID:', txHash)
        } catch (error) {
          spinner.fail(`Failed to transfer editor permissions: ${error}`)
        } finally {
          cleanup()
          await acurast.disconnect()
        }
      }
    )
}
