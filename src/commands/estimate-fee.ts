import { Command, Option } from 'commander'
import { loadAcurastConfig } from '@acurast/sdk/deploy'

import {
  formatConfigError,
  validateCliConfig,
} from '../util/validateCliConfig.js'
import { consoleOutput } from '../util/console-output.js'
import { filelogger } from '../util/fileLogger.js'
import * as ora from '../util/ora.js'
import { fetchAndDisplayPricing } from '../util/fetchAndDisplayPricing.js'
import { getAccountAddress } from '../util/signer.js'

export const addCommandEstimateFee = (program: Command) => {
  program
    .command('estimate-fee [project]')
    .description('Estimate the fees for the specified project deployment.')
    .addOption(
      new Option(
        '-o, --output <format>',
        'Output a json with the estimation or human-readable text.'
      )
        .choices(['text', 'json'])
        .default('text')
    )
    .action(async (project: string, options: { output: 'text' | 'json' }) => {
      const log = consoleOutput(options.output)

      const config = loadAcurastConfig({ project })

      if (!config) {
        throw new Error('No project found')
      }

      const configResult = validateCliConfig(config)

      if (!configResult.success) {
        filelogger.error(
          `Config is invalid ${JSON.stringify(configResult.error)}`
        )
        throw new Error(
          `Project config is invalid:\n${formatConfigError(configResult.error)}`
        )
      }

      if (options.output === 'text') {
        log('')
        log(`Estimating fees for project "${config.projectName}"`)
        log('')
      }

      const address = await getAccountAddress()
      const spinner = ora.default('Fetching market pricing data...')

      await fetchAndDisplayPricing(config, address, options, spinner)
    })
}
