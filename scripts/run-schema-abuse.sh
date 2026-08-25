#!/usr/bin/env bash
#
# Parc Fermé — API schema-enforcement test launcher.
#
# Wraps `npm run schema-abuse` for the live demo site: checks the committed spec
# is up to date before deriving cases from it, handles the browser JWT needed to
# reach the authenticated surface, always writes machine-readable JSON for log
# correlation, and tees the run to a timestamped log.
#
# Run with no arguments for an interactive menu, or pass a preset name.
#
#   ./scripts/run-schema-abuse.sh              # menu
#   ./scripts/run-schema-abuse.sh quick        # one pass, every case
#   ./scripts/run-schema-abuse.sh bulk         # 20 passes
#   ./scripts/run-schema-abuse.sh list         # print the cases, send nothing
#
set -euo pipefail

REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$REPO"

LIVE_URL="https://parcferme.fastlylab.com"
BASE="${API_URL:-$LIVE_URL}"
LOG_DIR="$REPO/run-logs"
TOKEN_FILE="$REPO/.pf-token"        # gitignored; optional convenience
SPEC_JSON="$REPO/server/openapi.json"
SPEC_TS="$REPO/server/src/openapi.ts"
DRY_RUN=0
PRESET=""
EXTRA=()

# ----------------------------- output helpers -----------------------------

if [ -t 1 ]; then
  BOLD=$'\033[1m'; DIM=$'\033[2m'; RED=$'\033[31m'; GRN=$'\033[32m'
  YEL=$'\033[33m'; CYN=$'\033[36m'; RST=$'\033[0m'
else
  BOLD=""; DIM=""; RED=""; GRN=""; YEL=""; CYN=""; RST=""
fi
info () { printf '%s\n' "  $*"; }
warn () { printf '%s\n' "${YEL}  ! $*${RST}" >&2; }
die  () { printf '%s\n' "${RED}  x $*${RST}" >&2; exit 1; }

usage () {
  cat <<USAGE
${BOLD}Parc Fermé API schema-enforcement test launcher${RST}

  ./scripts/run-schema-abuse.sh [preset] [extra flags...]

${BOLD}Presets${RST}
  quick       One pass over every case (~258 requests) — the standard check
  contract    Every case EXCEPT the ones with deliberately unparseable bodies.
              Use this when the WAF's generic JSON signals ("input is not JSON
              at offset 0", "malformed data") are firing first and masking
              whether the schema validator is doing anything.
  bulk        20 passes — volume for dashboards and rate-based rules
  list        Print every case and the rule it breaks; sends nothing
  schema      Only the schema-rule violations (enum, format, range, type, required)
  structural  Only structural violations (undocumented paths/methods, bad
              Content-Type, malformed and oversized bodies)
  strict      Only the unknown-property / unknown-parameter cases, which need
              the validator's strict mode to fail at all

${BOLD}Options${RST}
  --base URL      Target base URL (default \$API_URL, else the live site)
  --local         Shorthand for --base http://localhost:4000 (origin only, no edge)
  --token JWT     Customer JWT for the authenticated surface
  --admin-token JWT
  --dry-run       Print the command that would run, then exit
  -h, --help      This message

Any other flags pass straight through: --repeat N, --concurrency N, --delay MS,
--only A,B, --skip A,B, --no-baseline, --verbose.

${BOLD}Reading the result${RST}
  The origin validates with Zod too, so a 4xx alone proves nothing — the harness
  reports who answered each request. Only 'edge-blocked' means enforcement
  worked. 'edge-gated' means the conforming control request to that endpoint was
  blocked too, so a blanket gate (bot management / ATO) is responsible, not a
  schema rule. 'origin-unrelated' means the request died on auth or a missing
  record and never reached validation — untested, not missed.

${BOLD}Authenticated endpoints${RST}
  This is a plain HTTP client and cannot solve the Fastly client challenge, so it
  cannot log in where Bot Management gates POST /api/auth/login. Log in through
  the browser, copy the JWT out of localStorage, and either pass --token, set
  PF_TOKEN, or drop it in .pf-token (gitignored) for this script to pick up.
  Without it those endpoints are reported as untested rather than counted.

  Target: ${BASE}
USAGE
}

# ----------------------------- argument parsing -----------------------------

TOKEN_ARG=""
ADMIN_TOKEN_ARG=""
while [ $# -gt 0 ]; do
  case "$1" in
    -h|--help)      usage; exit 0 ;;
    --dry-run)      DRY_RUN=1; shift ;;
    --local)        BASE="http://localhost:4000"; shift ;;
    --base)         [ $# -ge 2 ] || die "--base needs a URL"; BASE="$2"; shift 2 ;;
    --token)        [ $# -ge 2 ] || die "--token needs a JWT"; TOKEN_ARG="$2"; shift 2 ;;
    --admin-token)  [ $# -ge 2 ] || die "--admin-token needs a JWT"; ADMIN_TOKEN_ARG="$2"; shift 2 ;;
    quick|contract|bulk|list|schema|structural|strict)
                    PRESET="$1"; shift ;;
    *)              EXTRA+=("$1"); shift ;;
  esac
done

# ----------------------------- interactive menu -----------------------------

if [ -z "$PRESET" ]; then
  printf '%s\n' ""
  printf '%s\n' "${BOLD}  Parc Fermé API schema-enforcement tests${RST} ${DIM}→ ${BASE}${RST}"
  printf '%s\n' ""
  printf '%s\n' "    1) quick       One pass over every case (~258 requests)"
  printf '%s\n' "    2) contract    Every case except unparseable bodies — use when the WAF's"
  printf '%s\n' "                   generic JSON signals are masking the schema validator"
  printf '%s\n' "    3) bulk        20 passes — volume for dashboards"
  printf '%s\n' "    4) list        Print the cases, send nothing"
  printf '%s\n' "    5) schema      Only schema-rule violations (enum/format/range/type/required)"
  printf '%s\n' "    6) structural  Only undocumented paths/methods, bad Content-Type, bad bodies"
  printf '%s\n' "    7) strict      Only unknown-property / unknown-parameter cases"
  printf '%s\n' ""
  printf '%s' "  Choose [1-7], or q to quit: "
  read -r choice
  case "$choice" in
    1) PRESET="quick"  ;; 2) PRESET="contract"   ;; 3) PRESET="bulk"   ;;
    4) PRESET="list"   ;; 5) PRESET="schema"     ;; 6) PRESET="structural" ;;
    7) PRESET="strict" ;;
    q|Q|"") info "Nothing to do."; exit 0 ;;
    *) die "Not a valid choice: $choice" ;;
  esac
  printf '%s\n' ""
fi

# ----------------------------- preset → flags -----------------------------

SCHEMA_CLASSES="enum,format,range,type-wrong,required-missing,length"
STRUCTURAL_CLASSES="undocumented-path,undocumented-method,content-type,malformed-body,oversized-body"
STRICT_CLASSES="unknown-property,unknown-param"
WAF_OWNED_CLASSES="malformed-body,oversized-body"

WANT_JSON=1
case "$PRESET" in
  quick)
    FLAGS=()
    DESC="one pass over every case" ;;
  contract)
    # Unparseable and oversized bodies fire a WAF's generic JSON signals before
    # any schema validator runs, so their blocks say nothing about the contract.
    FLAGS=(--skip "$WAF_OWNED_CLASSES")
    DESC="every case except unparseable bodies — isolates the contract from WAF JSON signals" ;;
  bulk)
    FLAGS=(--repeat 20)
    DESC="20 passes — volume for dashboards and rate-based rules" ;;
  list)
    FLAGS=(--list)
    WANT_JSON=0
    DESC="print the case list, send nothing" ;;
  schema)
    FLAGS=(--only "$SCHEMA_CLASSES")
    DESC="schema-rule violations only" ;;
  structural)
    FLAGS=(--only "$STRUCTURAL_CLASSES")
    DESC="structural violations only" ;;
  strict)
    FLAGS=(--only "$STRICT_CLASSES")
    DESC="unknown property/parameter cases only (needs validator strict mode)" ;;
  *)
    die "Unknown preset: $PRESET" ;;
esac

# ----------------------------- preflight -----------------------------

command -v node >/dev/null 2>&1 || die "node is not on PATH."
[ -f "$SPEC_JSON" ] || die "Missing $SPEC_JSON — regenerate it with: npm run spec"

# Cases are derived from the committed JSON, so a stale export silently tests
# the wrong contract. This is the single most likely way to get a confusing run.
if [ -f "$SPEC_TS" ] && [ "$SPEC_TS" -nt "$SPEC_JSON" ]; then
  warn "server/src/openapi.ts is newer than server/openapi.json."
  warn "The committed spec is stale — run 'npm run spec' first, or cases will be"
  warn "derived from an out-of-date contract (and your uploaded spec may differ too)."
  printf '%s' "  Continue anyway? [y/N] "
  read -r yn
  case "$yn" in y|Y|yes|YES) ;; *) die "Aborted. Run: npm run spec" ;; esac
fi

if [ "$PRESET" != "list" ] && [ "$DRY_RUN" -eq 0 ]; then
  info "${DIM}Checking ${BASE}/api/health …${RST}"
  if ! curl -fsS --max-time 10 "${BASE}/api/health" >/dev/null 2>&1; then
    warn "Cannot reach ${BASE}/api/health."
    if printf '%s' "$BASE" | grep -q 'localhost'; then
      warn "Start the API first: npm run dev"
    fi
    die "Aborting — the target is not answering."
  fi
  # Schema enforcement runs at the edge; a target that is not behind Fastly can
  # only ever report the origin's own Zod validation.
  if ! curl -fsSI --max-time 10 "${BASE}/api/health" 2>/dev/null | grep -qi '^x-served-by:'; then
    warn "No X-Served-By on ${BASE} — this target is not behind Fastly."
    warn "Schema enforcement runs at the edge, so this run tests the origin only."
  fi
fi

# ----------------------------- token -----------------------------

if [ -z "$TOKEN_ARG" ] && [ -n "${PF_TOKEN:-}" ]; then
  TOKEN_ARG="$PF_TOKEN"
fi
if [ -z "$TOKEN_ARG" ] && [ -f "$TOKEN_FILE" ]; then
  TOKEN_ARG="$(tr -d '[:space:]' < "$TOKEN_FILE")"
  [ -n "$TOKEN_ARG" ] && info "${DIM}Using the JWT from .pf-token${RST}"
fi
if [ -z "$TOKEN_ARG" ] && [ "$PRESET" != "list" ] && [ "$DRY_RUN" -eq 0 ]; then
  printf '%s\n' "${DIM}  No JWT supplied — authenticated endpoints will report as UNTESTED.${RST}"
  printf '%s\n' "${DIM}  To include them: log in at ${BASE}, copy the token from localStorage,${RST}"
  printf '%s\n' "${DIM}  and save it to .pf-token (gitignored) or pass --token.${RST}"
  printf '%s\n' ""
fi

[ -n "$TOKEN_ARG" ]       && FLAGS+=(--token "$TOKEN_ARG")
[ -n "$ADMIN_TOKEN_ARG" ] && FLAGS+=(--admin-token "$ADMIN_TOKEN_ARG")

# ----------------------------- run -----------------------------

STAMP="$(date +%Y%m%d-%H%M%S)"
JSON_OUT="$LOG_DIR/schema-abuse-${PRESET}-${STAMP}.json"
LOG="$LOG_DIR/schema-abuse-${PRESET}-${STAMP}.log"

# The harness resolves flags with indexOf, so the first occurrence wins:
# user-supplied args go BEFORE the preset's, letting them override it.
CMD=(node scripts/schema-abuse.mjs --base "$BASE")
if [ ${#EXTRA[@]} -gt 0 ]; then CMD+=(${EXTRA[@]+"${EXTRA[@]}"}); fi
CMD+=(${FLAGS[@]+"${FLAGS[@]}"})
if [ "$WANT_JSON" -eq 1 ]; then CMD+=(--json "$JSON_OUT"); fi

if [ "$DRY_RUN" -eq 1 ]; then
  printf '%s\n' "${DIM}  Would run:${RST}"
  # Mask the JWT rather than printing it back to the terminal.
  printf '%s\n' "    $(printf '%s ' "${CMD[@]}" | sed 's/\(--token \)[^ ]*/\1<jwt>/g; s/\(--admin-token \)[^ ]*/\1<jwt>/g')"
  exit 0
fi

mkdir -p "$LOG_DIR"

printf '%s\n' ""
printf '%s\n' "${BOLD}  ${PRESET}${RST} ${DIM}— ${DESC}${RST}"
printf '%s\n' "${DIM}  target: ${BASE}${RST}"
if [ "$WANT_JSON" -eq 1 ]; then
  printf '%s\n' "${DIM}  json:   ${JSON_OUT#$REPO/}${RST}"
fi
printf '%s\n' ""

set +e
"${CMD[@]}" 2>&1 | tee "$LOG"
STATUS=${PIPESTATUS[0]}
set -e

if [ "$PRESET" = "list" ]; then exit "$STATUS"; fi

printf '%s\n' ""
if [ "$STATUS" -ne 0 ]; then
  printf '%s\n' "${YEL}  Harness exited with status ${STATUS}.${RST} ${DIM}Log: ${LOG#$REPO/}${RST}"
  exit "$STATUS"
fi

# A one-line verdict summary straight from the JSON, so the headline survives
# scrollback without re-reading the table.
if [ "$WANT_JSON" -eq 1 ] && [ -f "$JSON_OUT" ]; then
  node -e '
    const fs = require("fs");
    const { results } = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
    const violations = results.filter((r) => r.cls !== "baseline" && !r.strictOnly);
    const n = (v) => violations.filter((r) => r.verdict === v).length;
    const conclusive = n("edge-blocked") + n("origin-validation") + n("origin-accepted");
    const pct = conclusive ? Math.round((n("edge-blocked") / conclusive) * 100) : 0;
    console.log(`  Verdict: ${n("edge-blocked")}/${conclusive} conclusive violations blocked at the edge (${pct}%).`);
    if (n("origin-validation")) console.log(`           ${n("origin-validation")} reached the origin and were caught by Zod — the edge missed those.`);
    if (n("origin-accepted"))   console.log(`           ${n("origin-accepted")} were accepted outright.`);
    if (n("edge-gated"))        console.log(`           ${n("edge-gated")} inconclusive (blanket edge gate on that endpoint).`);
    if (n("origin-unrelated"))  console.log(`           ${n("origin-unrelated")} never reached validation (401/404) — pass --token to test those.`);
  ' "$JSON_OUT" || true
fi

printf '%s\n' ""
printf '%s\n' "${GRN}  Done.${RST} ${DIM}Log: ${LOG#$REPO/}  JSON: ${JSON_OUT#$REPO/}${RST}"
printf '%s\n' "${DIM}  Correlate in Fastly with ngwaf_list_requests / ngwaf_get_top_signals.${RST}"
printf '%s\n' ""
