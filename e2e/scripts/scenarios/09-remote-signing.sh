#!/usr/bin/env bash
# Browser-wallet signing end to end on canary, with fake-wallet.mjs standing in for
# the Hub page + wallet. The CLI never sees a mnemonic here.
# Registers three small canary deployments and deregisters both right away (costs only
# transaction fees in cACU; unused locked funds are returned).
set -Eeuo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=../lib/assert.sh
source "$SCRIPT_DIR/../lib/assert.sh"

WORK_ROOT="${WORK_ROOT:?}"
FAKE_WALLET="$SCRIPT_DIR/../lib/fake-wallet.mjs"
export FAKE_WALLET_MNEMONIC="${ACURAST_E2E_MNEMONIC:?}"
unset ACURAST_MNEMONIC

SCENARIO_DIR="$WORK_ROOT/remote-signing"
rm -rf "$SCENARIO_DIR"
mkdir -p "$SCENARIO_DIR"
cd "$SCENARIO_DIR"

# Keep the last wallet command's output: it is captured in $(...), so without this a
# failing command (set -e) ends the scenario with no reason attached.
LAST_LOG="$SCENARIO_DIR/last-command.log"
wallet() { node "$FAKE_WALLET" acurast "$@" 2>&1 | tee "$LAST_LOG"; }
trap '[[ $BASHPID == $$ && -s "$LAST_LOG" ]] && { echo "--- output of the last wallet command ---"; cat "$LAST_LOG"; } >&2' ERR

echo 'console.log("acurast e2e")' > index.js
acurast init --non-interactive --name e2e-remote --network canary --signing browser --file index.js --duration 1m </dev/null >/dev/null
# Keep each lock small (0.005 cACU, about the market price) so the e2e wallet lasts.
node -e '
  const fs = require("fs"); const j = JSON.parse(fs.readFileSync("acurast.json"))
  j.projects["e2e-remote"].maxCostPerExecution = 5000000000; fs.writeFileSync("acurast.json", JSON.stringify(j, null, 2))
'

# Login pins this project to the wallet; signing mode must be remote.
OUT="$(wallet login --project --network canary 2>&1)"
assert_stdout_contains "$OUT" "Logged in as"
OUT="$(acurast whoami)"
assert_stdout_contains "$OUT" "Signing mode:   remote"

# Read-only commands only need the address.
acurast estimate-fee -o json >/dev/null

deploy_one() {
  local out id
  out="$(wallet deploy --non-interactive --exit-early 2>&1)"
  id="$(sed -n 's/.*Deployment registered (ID: \([0-9]*\)).*/\1/p' <<<"$out" | head -1)"
  if [[ -z "$id" || "$out" != *"Signing with your browser wallet"* || "$out" != *"[fake-wallet] signed"* ]]; then
    echo "$out" >&2
    echo "ASSERT FAIL: remote-signed deploy did not register" >&2
    exit 1
  fi
  echo "$id"
}

# cancel, signed by the wallet; status before and after
ID="$(deploy_one)"
acurast status "$ID" --network canary -o json | node -e '
  const s = JSON.parse(require("fs").readFileSync(0, "utf8"))
  if (!s.id.endsWith(":" + process.argv[1]) || s.replicas !== 1 || !["open", "matched", "assigned"].includes(s.state)) { console.error("ASSERT FAIL: status", JSON.stringify(s)); process.exit(1) }
' "$ID"
OUT="$(wallet cancel "$ID" --network canary 2>&1)"
assert_stdout_contains "$OUT" "You are signing: cancel deployment $ID on canary"
assert_stdout_contains "$OUT" "Deployment cancelled"
if acurast status "$ID" --network canary >/dev/null 2>&1; then
  echo "ASSERT FAIL: status must fail for a cancelled deployment" >&2
  exit 1
fi

# deployments <id> --cleanup, signed by the wallet
ID="$(deploy_one)"
OUT="$(wallet deployments "$ID" --cleanup --network canary 2>&1)"
assert_stdout_contains "$OUT" "[fake-wallet] signed"
assert_stdout_contains "$OUT" "Done"

# Mutable deployment: update script and transfer editor (to the same account), signed by the wallet
node -e '
  const fs = require("fs"); const j = JSON.parse(fs.readFileSync("acurast.json"))
  j.projects["e2e-remote"].mutability = "Mutable"; fs.writeFileSync("acurast.json", JSON.stringify(j, null, 2))
'
ID="$(deploy_one)"
ADDRESS="$(acurast whoami | sed -n 's/^Logged in as \(5[1-9A-HJ-NP-Za-km-z]*\).*/\1/p')"
FULL_ID="Acurast:$ADDRESS:$ID"
OUT="$(wallet deployments update script "$FULL_ID" ipfs://QmdTMQuj1Msf532bfFE3VWkQExBkAHJD7X6oBajg3EHEUg --network canary 2>&1)"
assert_stdout_contains "$OUT" "Script updated successfully"
OUT="$(wallet deployments update editor "$FULL_ID" "$ADDRESS" --network canary 2>&1)"
assert_stdout_contains "$OUT" "Editor permissions transferred successfully"
OUT="$(wallet cancel "$ID" --network canary 2>&1)"
assert_stdout_contains "$OUT" "Deployment cancelled"

# A rejection in the wallet fails the command with exit 1 and registers nothing.
set +e
OUT="$(FAKE_WALLET_REJECT=1 wallet deploy --non-interactive --exit-early 2>&1)"
CODE=$?
set -e
assert_exit "$CODE" 1 "deploy rejected in the wallet"
assert_stdout_contains "$OUT" "Deployment failed: Rejected by user"
if grep -q "Deployment registered" <<<"$OUT"; then
  echo "ASSERT FAIL: a rejected deploy must not register" >&2
  exit 1
fi

echo "OK: remote signing (login, estimate-fee, deploy, cancel, cleanup, update script/editor, rejection)"
