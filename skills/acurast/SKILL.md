---
name: acurast
description: Build, deploy and manage workloads on Acurast, the decentralized compute network made of smartphones, with the Acurast CLI or SDK. Use for any Acurast task - writing acurast.json, deploying a NodeJS job or a Linux (Shell/Cargo) container, exposing a service over the Acurast tunnel, estimating fees, reading results, cancelling deployments to get unused funds back, and choosing between ACU and USDC (x402) payment.
---

# Acurast

Acurast runs your code on real phones. A deployment is a script (or a Linux image) plus an
`acurast.json` that says when it runs, on how many phones and at what maximum price.
You pay in ACU (mainnet) or cACU (Canary, the test network, free from the faucet).

## Docs first, always

The live docs are the source of truth and change often. Fetch them instead of relying on memory:

- Index: https://docs.acurast.com/llms.txt (one line per page, read this first)
- Everything in one file: https://docs.acurast.com/llms-full.txt (about 500 KB, search it, do not read it whole)

Look up the page before you use a config field, CLI flag or runtime API. Never invent fields.

## Wallet rules

1. **Never read, print, copy or upload a mnemonic.** Not from `.env`, not from a wallet file,
   not into chat, code, commits or logs. You only ever need the address.
2. **Prefer browser signing.** `acurast login` opens the Acurast Hub, the user signs in with
   their own wallet, and every transaction (deploy, cancel, cleanup, env updates) then asks
   their wallet for approval. You never hold the key and every payment has a human approval.
   Run `acurast login` yourself only if the user can see the browser; otherwise ask them to.
   `acurast whoami` shows which address and signing mode are active.
3. **If the user wants you to hold a key**, it must be a dedicated wallet for you with a small
   balance they chose (the balance is your spending limit), stored as `ACURAST_MNEMONIC` in a
   git-ignored `.env`. Never their main wallet.
4. **Test on Canary first** (`"network": "canary"`, cACU from https://faucet.acurast.com,
   the user has to solve its CAPTCHA). Mainnet ACU has no faucet.
5. **Ask before spending.** Before any mainnet deploy, tell the user the maximum it can cost
   (`maxCostPerExecution` x executions x replicas) and wait for a yes.
6. No price talk: never present ACU as an investment or predict prices or returns.

## Workflow

Install: `npm install -g @acurast/cli`. Never answer interactive prompts; use the flags.
Exit code 0 means success, 1 means failure (the message is on stderr).

1. **Project:** `acurast new <name> --template nodejs` (or `cargo`, `blank`), then in that
   folder `acurast init --non-interactive --network canary --signing browser --duration 1m`.
   For repeated runs use `--interval 5min --executions 12` instead of `--duration`.
   Adjust `acurast.json` afterwards; fields: https://docs.acurast.com/developers/build/deployment-config/
   Examples to start from: https://docs.acurast.com/developers/examples/
2. **`.env`** (git-ignored) holds secrets your code needs. List each name in
   `includeEnvironmentVariables`; values are encrypted and only decrypted on the phone.
3. **Estimate:** `acurast estimate-fee -o json` gives the market price and how many phones match.
4. **Deploy:** `acurast deploy --non-interactive --output json --exit-early`. With a browser
   login the user approves the transaction in their wallet; tell them before you run it.
   Note the deployment id it prints.
5. **Get results.** Console output is not visible to you. Have the code POST its result to a
   URL you can read (a webhook, your own API, or an ntfy.sh topic) passed in as an env var.
6. **Clean up:** `acurast cancel <deployment-id> --network canary` or
   `acurast deployments --cleanup` returns unused locked funds. Do this for every
   deployment you no longer need.

## Runtimes

- **NodeJS** (default): one bundled JS file, fastest start, most phones. Env vars via
  `_STD_.env["NAME"]`. Docs: /developers/build/nodejs-runtime-environment/
- **Shell (Cargo)**: a Linux image running any language (Python, Go, Rust...).
  Needs `runtime`, `image` and `entrypoint`. Docs: /developers/build/cargo-runtime-environment/
- **Public URL**: the Acurast tunnel gives a deployment an HTTPS address without open ports.
  Docs: /developers/getting-started/quickstart-tunnel/. Protect every route except a health
  check; the URL is on the open internet.
- **LLMs**: /developers/build/llm-on-acurast/

## Wording

Code runs in an isolated runtime on the phone, secured by the phone's Trusted Execution
Environment (TEE), which attests the hardware and holds the keys. Do not say code runs
"inside the TEE" or "in an enclave".

## Paying in USDC instead (x402)

No ACU? The Deploy Agent accepts USDC on Base through x402:
https://docs.acurast.com/developers/tools/deploy-agent/. Payments settle on Base, so the
wallet also needs a little ETH on Base for gas, not only USDC.

## Fair use

No crypto mining, no proxying other people's traffic, no scraping against a site's terms,
no load tests against hosts you do not own.
