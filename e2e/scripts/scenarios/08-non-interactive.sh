#!/usr/bin/env bash
# Scripts and AI agents: every prompt has a flag, and every failure exits 1.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=../lib/assert.sh
source "$SCRIPT_DIR/../lib/assert.sh"
# shellcheck source=../lib/run-cli.sh
source "$SCRIPT_DIR/../lib/run-cli.sh"

E2E_ROOT="${E2E_ROOT:?}"
WORK_ROOT="${WORK_ROOT:?}"
SCENARIO_DIR="$WORK_ROOT/non-interactive"
rm -rf "$SCENARIO_DIR"
mkdir -p "$SCENARIO_DIR"
cd "$SCENARIO_DIR"

# Runs a command that must fail; captures stdout and stderr separately.
expect_failure() {
  local label="$1"
  shift
  set +e
  "$@" >"$SCENARIO_DIR/out.txt" 2>"$SCENARIO_DIR/err.txt" </dev/null
  local code=$?
  set -e
  assert_exit "$code" 1 "$label"
}

# --- new --template: no picker, unknown template lists the real ones ---
setup_template_repo "$SCENARIO_DIR/template-repo" "$E2E_ROOT/fixtures/blank-template" nodejs
OUT="$(run_acurast new agent-app --template nodejs </dev/null 2>&1)"
assert_stdout_contains "$OUT" 'created successfully using the "nodejs" template'
assert_file "agent-app/package.json"

expect_failure "new --template nope" run_acurast new other-app --template nope
assert_file_contains "$SCENARIO_DIR/err.txt" 'Unknown template "nope". Available: nodejs'

# --- init --non-interactive: no prompts, no key on disk with --signing browser ---
cd "$SCENARIO_DIR/agent-app"
OUT="$(env -u ACURAST_MNEMONIC acurast init --non-interactive --network canary --signing browser --duration 2m </dev/null 2>&1)"
assert_stdout_contains "$OUT" 'Successfully created'
node -e '
  const c = Object.values(require("./acurast.json").projects)[0]
  const ok = c.network === "canary" && c.execution.type === "onetime" && c.execution.maxExecutionTimeInMs === 120000
  if (!ok) { console.error("ASSERT FAIL: unexpected acurast.json", JSON.stringify(c)); process.exit(1) }
'
if grep -q 'ACURAST_MNEMONIC=' .env; then
  echo "ASSERT FAIL: --signing browser must not write a mnemonic to .env" >&2
  exit 1
fi

# Interval flags
mkdir -p "$SCENARIO_DIR/interval" && cd "$SCENARIO_DIR/interval"
env -u ACURAST_MNEMONIC acurast init --non-interactive --name every5 --network canary --signing browser --interval 5min --executions 3 --file index.js </dev/null >/dev/null
node -e '
  const c = require("./acurast.json").projects.every5
  const ok = c.execution.type === "interval" && c.execution.intervalInMs === 300000 && c.execution.numberOfExecutions === 3 && c.fileUrl === "index.js"
  if (!ok) { console.error("ASSERT FAIL: unexpected interval config", JSON.stringify(c)); process.exit(1) }
'

# Flags go through the same validation as the prompts
mkdir -p "$SCENARIO_DIR/bad-flag" && cd "$SCENARIO_DIR/bad-flag"
expect_failure "init --duration 10s" acurast init --non-interactive --signing browser --duration 10s
assert_file_contains "$SCENARIO_DIR/err.txt" '--duration: Deployments must run for at least 1 minute'
expect_failure "init with project flags next to an existing acurast.json" bash -c 'cp "$1" . && acurast init --non-interactive --name other --signing browser' _ "$E2E_ROOT/fixtures/with-acurast-json/acurast.json"
assert_file_contains "$SCENARIO_DIR/err.txt" 'acurast.json already exists, so --name cannot be applied'
rm -f acurast.json
expect_failure "init --interval without --executions" acurast init --non-interactive --signing browser --interval 5min
assert_file_contains "$SCENARIO_DIR/err.txt" '--interval needs --executions'
expect_failure "init --duration with --interval" acurast init --non-interactive --signing browser --duration 2m --interval 5min --executions 3
assert_file_contains "$SCENARIO_DIR/err.txt" '--duration and --interval cannot be combined'

# --- invalid config: exit 1, readable field names, nothing but JSON on stdout ---
mkdir -p "$SCENARIO_DIR/bad-config" && cd "$SCENARIO_DIR/bad-config"
cp "$E2E_ROOT/fixtures/with-acurast-json/acurast.json" .
node -e '
  const fs = require("fs"); const j = JSON.parse(fs.readFileSync("acurast.json"))
  j.projects["e2e-existing"].execution.type = "bogus"; fs.writeFileSync("acurast.json", JSON.stringify(j))
'
expect_failure "estimate-fee with invalid config" run_acurast estimate-fee e2e-existing
assert_file_contains "$SCENARIO_DIR/err.txt" '- execution.type: Invalid literal value, expected "onetime"'

expect_failure "deploy -o json with invalid config" run_acurast deploy e2e-existing --non-interactive --output json
assert_file_contains "$SCENARIO_DIR/err.txt" 'Project config is invalid'
assert_file_contains "$SCENARIO_DIR/out.txt" '{"error":"Project config is invalid'
node -e '
  const lines = require("fs").readFileSync(process.argv[1], "utf8").split("\n").filter(Boolean)
  for (const l of lines) { try { JSON.parse(l) } catch { console.error("ASSERT FAIL: non-JSON on stdout: " + l); process.exit(1) } }
' "$SCENARIO_DIR/out.txt"

# --- a deployment that would lock more than the balance fails before signing ---
node -e '
  const fs = require("fs"); const j = JSON.parse(fs.readFileSync("acurast.json"))
  j.projects["e2e-existing"].execution.type = "onetime"; j.projects["e2e-existing"].maxCostPerExecution = 1e20
  fs.writeFileSync("acurast.json", JSON.stringify(j))
'
expect_failure "deploy that exceeds the balance" run_acurast deploy e2e-existing --non-interactive --dry-run
assert_file_contains "$SCENARIO_DIR/err.txt" 'Top up the account, or lower the maximum cost per execution'

# --- whoami names the address a local key signs with, without printing the key ---
OUT="$(run_acurast whoami)"
assert_stdout_contains "$OUT" "Signs as:     5"

# --- read-only commands for agents: JSON on stdout ---
json_only() {
  node -e '
    const lines = require("fs").readFileSync(0, "utf8").split("\n").filter(Boolean)
    if (!lines.length) { console.error("ASSERT FAIL: no output"); process.exit(1) }
    for (const l of lines) JSON.parse(l)
  '
}
run_acurast balance --network canary -o json 2>/dev/null | json_only
run_acurast balance --network canary -o json 2>/dev/null | grep -q '"spendable":' || { echo 'ASSERT FAIL: balance has no spendable field' >&2; exit 1; }
run_acurast deployments ls --network canary -o json 2>/dev/null | json_only
expect_failure "status of a deployment that does not exist" run_acurast status 999999999 --network canary
assert_file_contains "$SCENARIO_DIR/err.txt" 'not found on canary'
expect_failure "status with a malformed id" run_acurast status foo:bar
assert_file_contains "$SCENARIO_DIR/err.txt" 'Invalid deployment id'

# --- other handled errors exit 1 too ---
expect_failure "cancel with a bad id" run_acurast cancel abc
expect_failure "deployments without a deployment file" run_acurast deployments 123
expect_failure "update script with a bad id" run_acurast deployments update script foo ipfs://x

echo "OK: non-interactive flags and exit codes"
