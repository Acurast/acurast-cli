#! /usr/bin/env node

import fs from 'fs'
import path from 'path'

import { Command } from 'commander'
import { addCommandInit } from './commands/init.js'
import { addCommandDeploy } from './commands/deploy.js'
import { addCommandDeployVps } from './commands/deploy-vps.js'
import { addCommandLogin } from './commands/login.js'
import { addCommandLogout } from './commands/logout.js'
import { addCommandWhoami } from './commands/whoami.js'
import { addCommandOpen } from './commands/open.js'
import { addCommandLive } from './commands/live.js'
import { acurastColor } from './util.js'
import { fileURLToPath } from 'url'
import { dirname, join } from 'path'
import { addCommandDeployments } from './commands/deployments.js'
import { addCommandCancel } from './commands/cancel.js'
import { addCommandNew } from './commands/new.js'
import { addCommandEstimateFee } from './commands/estimate-fee.js'
import { addCommandDevtools } from './commands/devtools.js'
import { addCommandBalance } from './commands/balance.js'
import { addCommandStatus } from './commands/status.js'
import { ACURAST_CLI_VERSION_CHECK_URL } from './constants.js'
import { filelogger } from './util/fileLogger.js'
import { fetchDeviceVersions } from '@acurast/sdk/chain'

const __filename = fileURLToPath(import.meta.url)
const __dirname = dirname(__filename)

// Read package.json
const packagePath = join(__dirname, '..', 'package.json')
const packageJson = JSON.parse(fs.readFileSync(packagePath, 'utf-8'))

filelogger.debug(`--------------------------------`)
filelogger.debug(`CLI is running version ${packageJson.version}`)
filelogger.debug(`COMMAND: acurast ${process.argv.slice(2).join(' ')}`)

// Pre-rendered `figlet.textSync('Acurast CLI')` (Standard font), so figlet is not a runtime dependency.
const BANNER = [
  '     _                            _      ____ _     ___ ',
  '    / \\   ___ _   _ _ __ __ _ ___| |_   / ___| |   |_ _|',
  "   / _ \\ / __| | | | '__/ _` / __| __| | |   | |    | | ",
  '  / ___ \\ (__| |_| | | | (_| \\__ \\ |_  | |___| |___ | | ',
  ' /_/   \\_\\___|\\__,_|_|  \\__,_|___/\\__|  \\____|_____|___|',
  '                                                        ',
].join('\n')

const program = new Command()

program
  .name('acurast')
  .version(packageJson.version, '-v, --version')
  .description(packageJson.description)
  // Required so `deploy vps` can define flags that also exist on `deploy`
  // (e.g. --dry-run) without the parent consuming them.
  .enablePositionalOptions()

program.addHelpText(
  'after',
  `
Scripts and AI agents (no prompts, exit code 0 = success, 1 = failure, errors on stderr):
  acurast new my-app --template nodejs
  acurast init --non-interactive --network canary --signing browser --duration 1m
  acurast login                          browser wallet approves every transaction, no key on disk
  acurast balance --network canary -o json
  acurast estimate-fee -o json           market price and how many phones match
  acurast deploy --non-interactive --output json --exit-early
  acurast status <deployment-id> --network canary -o json   matched, acknowledged, executions, budget left
  acurast deployments ls --network canary -o json
  acurast cancel <deployment-id> --network canary    returns unused locked funds

Docs for LLMs: https://docs.acurast.com/llms.txt (index), https://docs.acurast.com/llms-full.txt (everything)`
)

addCommandDeployVps(addCommandDeploy(program))
addCommandInit(program)
addCommandDeployments(program)
addCommandCancel(program)
addCommandLive(program)
addCommandLogin(program)
addCommandLogout(program)
addCommandWhoami(program)
addCommandOpen(program)
addCommandNew(program)
addCommandEstimateFee(program)
addCommandDevtools(program)
addCommandBalance(program)
addCommandStatus(program)

if (!process.argv.slice(2).length) {
  console.log(acurastColor(BANNER))

  program.outputHelp()

  // TODO: Add info about each command
  // program.commands.forEach((command) => {
  //   console.log();
  //   console.log(`##### ${command.name()} #####`);
  //   console.log();
  //   command.outputHelp();
  // });

  process.exit(0) // If no command is provided, exit the process
}

// Check if there's a newer version available
const cliVersionCheck = fetch(ACURAST_CLI_VERSION_CHECK_URL)
  .then((response) => response.json())
  .then((remotePackage) => {
    const localVersion = packageJson.version
    const remoteVersion = remotePackage.version

    if (remoteVersion > localVersion) {
      filelogger.debug(
        `New version available. Local: ${localVersion}, Remote: ${remoteVersion}`
      )
      // stderr, so the notice never corrupts `--output json` on stdout.
      console.error(
        acurastColor(
          `\nA new version (v${remoteVersion}) is available! You are currently on version v${localVersion}\n` +
            'Update by running: npm install -g @acurast/cli\n'
        )
      )
    }
  })
  .catch(() => {
    // Silently fail if unable to check version
  })

// Refresh processor build-number → human-version map so `minProcessorVersions`
// in acurast.json can be resolved against the latest releases (SDK ships a
// stale bundled list).
const deviceVersionsRefresh = fetchDeviceVersions().catch((err) => {
  filelogger.debug(`Failed to refresh device versions: ${err}`)
})

// The `--output` format of the command that runs, so a failure in `-o json` mode
// is reported as JSON too.
let outputFormat: unknown
program.hook('preAction', (_program, actionCommand) => {
  outputFormat = actionCommand.opts().output
})

Promise.allSettled([cliVersionCheck, deviceVersionsRefresh]).finally(() => {
  // Every failure ends up here: message on stderr, exit code 1, so scripts and
  // AI agents can rely on the exit code instead of parsing the output.
  program.parseAsync(process.argv).catch((error: unknown) => {
    filelogger.error(`${error instanceof Error ? error.stack : error}`)
    const message = error instanceof Error ? error.message : String(error)
    console.error(message)
    // `-o json` prints one JSON object per line on stdout; end with the error
    // so a caller that only reads stdout sees why the command failed.
    if (outputFormat === 'json') console.log(JSON.stringify({ error: message }))
    process.exitCode = 1
  })
})
