import { Command, Option } from 'commander'
import { ApiPromise, WsProvider } from '@polkadot/api'
import { getAcknowledgedProcessors } from '@acurast/sdk/chain'
import {
  CLI_NETWORKS,
  getRpcForNetwork,
  getSymbolForNetwork,
  type CliNetwork,
} from '../config.js'
import { getAccountAddress } from '../util/signer.js'
import { readDeploymentFile } from '../util/readDeploymentFile.js'

/** `123` (a deployment of this account) or `Acurast:<owner>:123`. */
const parseId = async (
  arg: string
): Promise<{ owner: string; number: number }> => {
  const parts = arg.split(':')
  const number = Number(parts[parts.length - 1])
  if (!Number.isInteger(number) || number <= 0) {
    throw new Error(
      `Invalid deployment id "${arg}". Use the number (e.g. 381262) or "Acurast:<owner>:<number>".`
    )
  }
  if (parts.length === 3 && parts[0] === 'Acurast') {
    return { owner: parts[1], number }
  }
  if (parts.length !== 1) {
    throw new Error(
      `Invalid deployment id "${arg}". Use the number or "Acurast:<owner>:<number>".`
    )
  }
  return { owner: await getAccountAddress(), number }
}

export const addCommandStatus = (program: Command) => {
  program
    .command('status')
    .description(
      'Show where a deployment stands on chain: matched, acknowledged by phones, executions reported, budget left.'
    )
    .argument(
      '<deployment-id>',
      'Deployment number, or "Acurast:<owner>:<number>"'
    )
    .addOption(
      new Option(
        '-n, --network <network>',
        'Network (default: from the local deployment file, else mainnet)'
      ).choices(CLI_NETWORKS as unknown as string[])
    )
    .addOption(
      new Option('-o, --output <format>', 'Output format')
        .choices(['text', 'json'])
        .default('text')
    )
    .action(
      async (
        arg: string,
        options: { network?: CliNetwork; output: 'text' | 'json' }
      ) => {
        const { owner, number } = await parseId(arg)
        const network: CliNetwork =
          options.network ??
          (readDeploymentFile(number)?.config.network as CliNetwork) ??
          'mainnet'
        const api = await ApiPromise.create({
          provider: new WsProvider(getRpcForNetwork(network)),
          noInitWarn: true,
        })
        try {
          const origin = { Acurast: owner }
          // The CLI ships no type augmentation for Acurast's pallets, so read JSON.
          const reg = (
            await api.query.acurast.storedJobRegistration(origin, number)
          ).toJSON() as {
            schedule: { startTime: number; endTime: number }
            extra: { requirements: { slots: number } }
          } | null
          if (!reg) {
            throw new Error(
              `Deployment ${number} of ${owner} not found on ${network}: it ended and was cleaned up, was cancelled, or belongs to another network.`
            )
          }
          const jobStatus = (
            await api.query.acurastMarketplace.storedJobStatus(origin, number)
          ).toJSON() as string | { assigned?: number } | null
          const budget = (
            await api.query.acurastMarketplace.jobBudgets([origin, number])
          ).toString()
          const processors = await getAcknowledgedProcessors(api, [
            { acurast: owner },
            number,
          ] as never)

          const { startTime, endTime } = reg.schedule
          const now = Date.now()
          // The enum arrives as a string ("Open") or an object ({ open: null }, { assigned: 1 }).
          const state = (
            jobStatus && typeof jobStatus === 'object'
              ? Object.keys(jobStatus)[0]
              : String(jobStatus ?? 'unknown')
          ).toLowerCase()
          const result = {
            id: `Acurast:${owner}:${number}`,
            network,
            state,
            replicas: reg.extra.requirements.slots,
            // The chain clears per-phone records once a job ends but keeps the count.
            acknowledged:
              typeof jobStatus === 'object' && jobStatus?.assigned !== undefined
                ? jobStatus.assigned
                : processors.filter((p) => p.assignment.acknowledged).length,
            phase:
              now < startTime
                ? 'not started'
                : now < endTime
                  ? 'running'
                  : 'ended',
            startTime: new Date(startTime).toISOString(),
            endTime: new Date(endTime).toISOString(),
            processors: processors.map((p) => ({
              address: p.processor,
              acknowledged: p.assignment.acknowledged,
              executionsReported: p.assignment.sla.met.toNumber(),
              executionsTotal: p.assignment.sla.total.toNumber(),
            })),
            budgetLeft: Number(BigInt(budget)) / 1e12,
            symbol: getSymbolForNetwork(network),
            hub: `https://hub.acurast.com/job-detail/acurast-${owner}-${number}`,
          }

          if (options.output === 'json') {
            console.log(JSON.stringify(result))
            return
          }
          console.log(`Deployment ${result.id} on ${network}`)
          console.log(
            `State:    ${state} (${result.acknowledged} of ${result.replicas} phones acknowledged)`
          )
          console.log(
            `Schedule: ${result.phase}, ${result.startTime} to ${result.endTime}`
          )
          for (const p of result.processors) {
            console.log(
              `Phone:    ${p.address}, ${p.acknowledged ? 'acknowledged' : 'not acknowledged'}, ${p.executionsReported} of ${p.executionsTotal} executions reported`
            )
          }
          console.log(
            `Budget:   ${result.budgetLeft} ${result.symbol} still locked (cancel returns what is unused)`
          )
          if (
            result.phase !== 'not started' &&
            result.processors.length === 0
          ) {
            console.log(
              'Note:     a phone that finished its executions is removed from this list. A locked budget below the amount at deploy time means executions were paid.'
            )
          }
          console.log(`Hub:      ${result.hub}`)
        } finally {
          await api.disconnect()
        }
      }
    )
}
