---
name: acurast
description: Deploys and manages workloads on Acurast, the decentralized compute network made of smartphones, with the Acurast CLI. Covers acurast.json, NodeJS jobs, Linux (Shell/Cargo) containers, public services over the Acurast tunnel, fee estimates, results, and cancelling deployments to get unused funds back. Use when the user mentions Acurast, ACU or cACU, acurast.json, the Acurast CLI or SDK, or running code on phones.
compatibility: Needs Node.js 22.13+ and npm, plus network access to docs.acurast.com, the Acurast RPC nodes and IPFS. Browser-wallet signing needs a user who can open a browser.
---

# Acurast

Acurast runs code on real phones. A deployment is a script (or a Linux image) plus an
`acurast.json` that says when it runs, on how many phones and at what maximum price.
It is paid in ACU on mainnet, or in cACU on Canary, the free test network.

## Docs first

The live docs are the source of truth and change often. Fetch before using a config field,
CLI flag or runtime API, and never invent fields:

- https://docs.acurast.com/llms.txt: one line per page, read this first
- https://docs.acurast.com/llms-full.txt: all docs in one file (about 500 KB), search it, do not read it whole

## Wallet rules

1. **Never read, print, copy or upload a mnemonic**: not from `.env`, a wallet file or anywhere
   else, and never into chat, code, commits or logs. The CLI reads `.env` itself; you only
   need the address (`acurast whoami`).
2. **Prefer browser signing.** After `acurast login` the user approves every transaction
   (deploy, cancel, cleanup, env updates) in their own wallet, and no key is on disk.
   The CLI prints `You are signing: ...` before each prompt; relay that line to the user.
   Run `acurast login` only if the user can see the browser; otherwise ask them to run it.
3. **If you must hold a key**, it is a dedicated wallet with a small balance the user chose
   (the balance is the spending limit), as `ACURAST_MNEMONIC` in a git-ignored `.env`.
   Never the user's main wallet. The CLI reads `.env` from the folder it runs in: if the key
   sits elsewhere, `mv` that file into the project instead of copying it, so it exists once.
4. **Know who signs.** A project login (`acurast login --project`) wins over a mnemonic in
   `.env`, which wins over a global login. Run `acurast whoami` before any transaction; it
   prints `Signs as: <address>` and whether the browser wallet or the local key signs.
5. **Canary first** (`--network canary`, cACU from https://faucet.acurast.com; the faucet
   has a CAPTCHA, so the user claims it). Mainnet ACU has no faucet.
6. **Ask before spending on mainnet**: state the maximum cost
   (`maxCostPerExecution` x executions x `numberOfReplicas`; the config value is in
   units of 10^-12 ACU, so 10000000000 is 0.01 ACU) and wait for a yes.
7. Never present ACU as an investment or predict prices or returns.

## Workflow

Install with `npm install -g @acurast/cli`. If the CLI rejects a flag or command below as
unknown, it is outdated: run `npm install -g @acurast/cli@latest`. Never answer
interactive prompts: every command below has flags. Exit code 0 means success, 1 means failure, with the reason on stderr.

1. **Create:** `acurast new <name> --template nodejs` (or `cargo`, `blank`), then in that folder
   `acurast init --non-interactive --network canary --signing browser --duration 1m`.
   Repeated runs: `--interval 5min --executions 12` instead of `--duration`.
   Then adjust `acurast.json` (fields: https://docs.acurast.com/developers/build/deployment-config/,
   examples: https://docs.acurast.com/developers/examples/).
2. **Secrets** go in `.env` (git-ignored). List each name in `includeEnvironmentVariables`;
   values are encrypted and only decrypted on the phone. Never put secrets in code: the
   bundle is public on IPFS.
3. **Results:** console output is not visible to you. Pass a URL in an env var (a webhook,
   your own API, or an ntfy.sh topic) and have the code POST its result there.
   A NodeJS job reads env vars from `_STD_.env["NAME"]`; `process.env` is empty there
   (Shell and Cargo deployments use normal environment variables).
4. **Check:** `acurast balance --network canary` and `acurast estimate-fee -o json`. `init`
   writes a generous default price, so set `maxCostPerExecution` close to the suggested price it reports (keep enough phones
   matching). Then `acurast deploy --non-interactive --dry-run`, which also fails if the
   deployment could lock more than the spendable balance. Transaction fees (register, env vars,
   cancel) come on top of the lock, so keep a margin above it. On exit 1, fix what stderr names and run
   it again. Only continue when both pass.
5. **Deploy:** on mainnet, stop here unless the user has said yes to the stated maximum
   cost in this conversation. No answer is not a yes: report the cost and the command
   you would run, and do not run it. Then
   `acurast deploy --non-interactive --output json --exit-early`. With browser
   signing, tell the user a wallet prompt is coming first. Keep the deployment id it prints.
6. **Verify:** `acurast status <id> --network <network> -o json` shows the state, how many
   phones acknowledged it and the budget still locked. A phone that finished its executions
   drops off the list, and the locked budget falls when executions are paid. After the
   start time, read the result URL; budget paid but no result means your code failed to POST.
7. **Clean up:** `acurast cancel <id> --network <network>` (or `acurast deployments --cleanup`)
   returns unused locked funds. Do it for every deployment that is no longer needed.

## Runtimes

- **NodeJS** (default): one bundled JS file, fastest start, most phones. Env vars via
  `_STD_.env["NAME"]`. Docs: /developers/build/nodejs-runtime-environment/
- **Shell (Cargo)**: a Linux image for any language. Needs `runtime`, `image`, `entrypoint`.
  Docs: /developers/build/cargo-runtime-environment/
- **Public HTTPS URL** via the Acurast tunnel, no open ports: /developers/getting-started/quickstart-tunnel/.
  Protect every route except a health check; the URL is on the open internet.
- **LLMs on phones**: /developers/build/llm-on-acurast/

When describing Acurast in code comments or docs: code runs in an isolated runtime secured
by the phone's Trusted Execution Environment (TEE), which attests the hardware and holds the
keys. It does not run "inside the TEE" or "in an enclave".

## Paying in USDC instead (x402)

Only when there is no ACU: the Deploy Agent accepts USDC on Base through x402,
https://docs.acurast.com/developers/tools/deploy-agent/. The wallet also needs a little ETH
on Base for gas.

## Fair use

No crypto mining, no proxying other people's traffic, no scraping against a site's terms,
no load tests against hosts you do not own.
