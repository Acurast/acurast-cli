#!/usr/bin/env node
// Stands in for the Acurast Hub + browser wallet so remote signing (`acurast login`
// and every transaction signed after it) can be tested without a person.
//
//   FAKE_WALLET_MNEMONIC=... node fake-wallet.mjs acurast cancel 123 --network canary
//
// Runs the command, watches its output for the login and sign URLs the CLI prints,
// and answers them exactly like the Hub does: login -> GET /callback with the signed
// challenge; sign -> GET /payload, sign it, POST /result. The CLI process never gets
// the mnemonic. FAKE_WALLET_REJECT=1 answers every sign request with a rejection.
import { spawn } from 'node:child_process'
import { mkdtempSync, writeFileSync, chmodSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ApiPromise, WsProvider } from '@polkadot/api'
import { Keyring } from '@polkadot/keyring'
import { cryptoWaitReady } from '@polkadot/util-crypto'
import { hexToU8a, stringToU8a, u8aToHex, u8aWrapBytes } from '@polkadot/util'

const mnemonic = process.env.FAKE_WALLET_MNEMONIC
const rpc = process.env.FAKE_WALLET_RPC ?? 'wss://public-rpc.canary.acurast.com'
const reject = process.env.FAKE_WALLET_REJECT === '1'
const [cmd, ...args] = process.argv.slice(2)
if (!mnemonic || !cmd) {
  console.error(
    'usage: FAKE_WALLET_MNEMONIC=... fake-wallet.mjs <command> [args...]'
  )
  process.exit(2)
}

await cryptoWaitReady()
const pair = new Keyring({ type: 'sr25519', ss58Format: 42 }).addFromMnemonic(
  mnemonic
)
let api // connected lazily: only extrinsic payloads need the chain registry

// No-op `open`/`xdg-open` first on PATH, so no real browser tab opens on a dev machine.
const shimDir = mkdtempSync(join(tmpdir(), 'fake-wallet-'))
for (const name of ['open', 'xdg-open']) {
  writeFileSync(join(shimDir, name), '#!/bin/sh\nexit 0\n')
  chmodSync(join(shimDir, name), 0o755)
}
const env = { ...process.env, PATH: `${shimDir}:${process.env.PATH}` }
delete env.ACURAST_MNEMONIC
delete env.FAKE_WALLET_MNEMONIC

const signPayload = async (payload) => {
  if (payload.method) {
    api ??= await ApiPromise.create({
      provider: new WsProvider(rpc),
      noInitWarn: true,
    })
    const ext = api.registry.createType('ExtrinsicPayload', payload, {
      version: payload.version,
    })
    return ext.sign(pair).signature
  }
  // Raw bytes: wrapped and untyped, as polkadot-js extensions return it from signRaw.
  return u8aToHex(pair.sign(u8aWrapBytes(hexToU8a(payload.data))))
}

const handleSign = async (url) => {
  const query = new URL(url).search
  const res = await fetch(new URL(`/payload${query}`, url))
  const { payload } = await res.json()
  const body = reject
    ? { error: 'Rejected by user' }
    : { signature: await signPayload(payload) }
  await fetch(new URL(`/result${query}`, url), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
  console.error(
    `[fake-wallet] ${reject ? 'rejected' : 'signed'} request from ${pair.address}`
  )
}

const handleLogin = async (url) => {
  const p = new URL(url).searchParams
  const signature = u8aToHex(
    pair.sign(u8aWrapBytes(stringToU8a(p.get('challenge'))))
  )
  const callback = new URL(`http://localhost:${p.get('port')}/callback`)
  callback.search = new URLSearchParams({
    address: pair.address,
    signature,
    signatureType: 'sr25519',
    token: p.get('token'),
  }).toString()
  await fetch(callback)
  console.error(`[fake-wallet] login signed as ${pair.address}`)
}

const seen = new Set()
let pending = Promise.resolve()
const watch = (stream, out) => {
  let buffer = ''
  stream.on('data', (chunk) => {
    out.write(chunk)
    buffer += chunk.toString()
    // Only complete lines: a chunk can end in the middle of a URL.
    const end = buffer.lastIndexOf('\n') + 1
    const lines = buffer.slice(0, end)
    buffer = buffer.slice(end)
    for (const [url] of lines.matchAll(
      /https?:\/\/\S+\/(?:sign|cli-login)\?\S+/g
    )) {
      if (seen.has(url)) continue
      seen.add(url)
      const handler = url.includes('/cli-login?') ? handleLogin : handleSign
      pending = pending
        .then(() => handler(url))
        .catch((e) => {
          console.error(`[fake-wallet] ${e.message}`)
          process.exitCode = 3
        })
    }
  })
}

const child = spawn(cmd, args, { env, stdio: ['inherit', 'pipe', 'pipe'] })
watch(child.stdout, process.stdout)
watch(child.stderr, process.stderr)
child.on('close', async (code) => {
  await pending
  await api?.disconnect()
  process.exit(process.exitCode ?? code ?? 1)
})
