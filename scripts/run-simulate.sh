#!/usr/bin/env bash
#
# Parc Fermé — traffic simulator launcher.
#
# Wraps `npm run simulate` for the live demo site: sets the base URL, prompts
# for the admin password without tripping shell history expansion, preflights
# the target, and tees the run to a timestamped log.
#
# Run with no arguments for an interactive menu, or pass a preset name.
#
#   ./scripts/run-simulate.sh                 # menu
#   ./scripts/run-simulate.sh attack          # every abuse persona at once
#   ./scripts/run-simulate.sh browse --users 12 --duration 300
#   ./scripts/run-simulate.sh attack --dry-run
#
set -euo pipefail

REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$REPO"

LIVE_URL="https://parcferme.fastlylab.com"
BASE="${API_URL:-$LIVE_URL}"
LOG_DIR="$REPO/run-logs"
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
${BOLD}Parc Fermé traffic simulator launcher${RST}

  ./scripts/run-simulate.sh [preset] [extra simulate flags...]

${BOLD}Presets${RST}
  browse      Shoppers + admin only — CDN caching, API discovery, clean baseline
  attack      Every abuse persona at once — the full security demo
  carding     Payment + gift-card carding (CC-VAL / GC-VAL templated rules)
  velocity    Search flood, order-ID enumeration, promo brute-force (rate limits)
  waf         Review spam + contact-form injection (XSS / SQLi signals)
  bots        Drop-sniping bot + scraper against the client challenge
  soak        Long low-rate run (30 min) for dashboards and cache-hit ratio

${BOLD}Options${RST}
  --base URL      Target base URL (default \$API_URL, else the live site)
  --local         Shorthand for --base http://localhost:4000
  --dry-run       Print the command that would run, then exit
  -h, --help      This message

Any other flags are passed straight through to the simulator, so
\`./scripts/run-simulate.sh browse --users 12 --verbose\` works as expected.
Run \`npm run simulate -- --help\`-style flags: --users, --duration, --loops,
--delay, --verbose, --quiet, --no-admin, --no-scraper.

${BOLD}Admin password${RST}
  The admin persona needs credentials. Against the live (hardened) deploy the
  seeded demo password does not apply, so this script prompts for it and passes
  it via the environment — which also sidesteps the zsh/bash history-expansion
  problem with '!' in passwords. Set ADMIN_PASSWORD beforehand to skip the
  prompt, or answer empty to run without the admin persona.

  Target: ${BASE}
USAGE
}

# ----------------------------- argument parsing -----------------------------

while [ $# -gt 0 ]; do
  case "$1" in
    -h|--help)  usage; exit 0 ;;
    --dry-run)  DRY_RUN=1; shift ;;
    --local)    BASE="http://localhost:4000"; shift ;;
    --base)     [ $# -ge 2 ] || die "--base needs a URL"; BASE="$2"; shift 2 ;;
    browse|attack|carding|velocity|waf|bots|soak)
                PRESET="$1"; shift ;;
    *)          EXTRA+=("$1"); shift ;;
  esac
done

# ----------------------------- interactive menu -----------------------------

if [ -z "$PRESET" ]; then
  printf '%s\n' ""
  printf '%s\n' "${BOLD}  Parc Fermé traffic simulator${RST} ${DIM}→ ${BASE}${RST}"
  printf '%s\n' ""
  printf '%s\n' "    1) browse    Shoppers + admin — CDN caching, API discovery, clean baseline"
  printf '%s\n' "    2) attack    Every abuse persona at once — the full security demo"
  printf '%s\n' "    3) carding   Payment + gift-card carding (CC-VAL / GC-VAL)"
  printf '%s\n' "    4) velocity  Search flood, ID enumeration, promo brute-force"
  printf '%s\n' "    5) waf       Review spam + contact-form injection"
  printf '%s\n' "    6) bots      Drop-sniping bot + scraper vs the client challenge"
  printf '%s\n' "    7) soak      Long low-rate run (30 min) for dashboards"
  printf '%s\n' ""
  printf '%s' "  Choose [1-7], or q to quit: "
  read -r choice
  case "$choice" in
    1) PRESET="browse"   ;; 2) PRESET="attack"   ;; 3) PRESET="carding" ;;
    4) PRESET="velocity" ;; 5) PRESET="waf"      ;; 6) PRESET="bots"    ;;
    7) PRESET="soak"     ;;
    q|Q|"") info "Nothing to do."; exit 0 ;;
    *) die "Not a valid choice: $choice" ;;
  esac
  printf '%s\n' ""
fi

# ----------------------------- preset → flags -----------------------------

# bash 3.2 on macOS has no associative arrays, so: a case statement.
NEEDS_ADMIN=1
case "$PRESET" in
  browse)
    FLAGS=(--users 6 --duration 120)
    DESC="shoppers + admin, 2 minutes" ;;
  attack)
    FLAGS=(--users 6 --duration 180 --carding --giftcarding --promo --reviews --search --enumerate --contact --drop)
    DESC="every abuse persona, 3 minutes" ;;
  carding)
    FLAGS=(--users 3 --duration 120 --carding --giftcarding)
    DESC="payment + gift-card carding, 2 minutes" ;;
  velocity)
    FLAGS=(--users 3 --duration 120 --search --enumerate --promo)
    DESC="search flood + enumeration + promo brute-force, 2 minutes" ;;
  waf)
    FLAGS=(--users 3 --duration 120 --reviews --contact)
    DESC="review spam + contact injection, 2 minutes" ;;
  bots)
    FLAGS=(--users 2 --duration 120 --drop --no-admin)
    DESC="drop bot + scraper, 2 minutes"
    NEEDS_ADMIN=0 ;;
  soak)
    FLAGS=(--users 4 --duration 1800 --delay 2000-6000)
    DESC="low-rate soak, 30 minutes" ;;
  *)
    die "Unknown preset: $PRESET" ;;
esac

# ----------------------------- preflight -----------------------------

command -v node >/dev/null 2>&1 || die "node is not on PATH."
NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]')"
NODE_MINOR="$(node -p 'process.versions.node.split(".")[1]')"
if [ "$NODE_MAJOR" -lt 22 ] || { [ "$NODE_MAJOR" -eq 22 ] && [ "$NODE_MINOR" -lt 5 ]; }; then
  die "Node >= 22.5 required (found $(node -v)) — the DB layer uses node:sqlite."
fi

if [ "$DRY_RUN" -eq 0 ]; then
  info "${DIM}Checking ${BASE}/api/health …${RST}"
  if ! curl -fsS --max-time 10 "${BASE}/api/health" >/dev/null 2>&1; then
    warn "Cannot reach ${BASE}/api/health."
    if printf '%s' "$BASE" | grep -q 'localhost'; then
      warn "Start the API first: npm run dev"
    fi
    die "Aborting — the target is not answering."
  fi
fi

# ----------------------------- admin credentials -----------------------------

if [ "$NEEDS_ADMIN" -eq 1 ] && [ "$DRY_RUN" -eq 0 ]; then
  if [ -z "${ADMIN_PASSWORD:-}" ]; then
    printf '%s\n' "${DIM}  The admin persona needs a password. On the live deploy the seeded demo${RST}"
    printf '%s\n' "${DIM}  password does not apply. Leave empty to skip the admin persona.${RST}"
    printf '%s' "  Admin password for ${ADMIN_EMAIL:-admin@parcferme.dev}: "
    # -s keeps it off the screen; reading it here means the shell never sees
    # '!' and cannot history-expand it.
    read -rs ADMIN_PASSWORD || true
    printf '%s\n' ""
  fi
  if [ -z "${ADMIN_PASSWORD:-}" ]; then
    warn "No admin password — running with --no-admin."
    FLAGS+=(--no-admin)
  else
    export ADMIN_PASSWORD
    export ADMIN_EMAIL="${ADMIN_EMAIL:-admin@parcferme.dev}"
  fi
fi

# ----------------------------- run -----------------------------

# The simulator resolves flags with indexOf, so the first occurrence wins:
# user-supplied args go BEFORE the preset's, letting them override it.
CMD=(node scripts/simulate.mjs --base "$BASE")
if [ ${#EXTRA[@]} -gt 0 ]; then CMD+=(${EXTRA[@]+"${EXTRA[@]}"}); fi
CMD+=(${FLAGS[@]+"${FLAGS[@]}"})

if [ "$DRY_RUN" -eq 1 ]; then
  printf '%s\n' "${DIM}  Would run:${RST}"
  printf '%s\n' "    ${CMD[*]}"
  exit 0
fi

mkdir -p "$LOG_DIR"
STAMP="$(date +%Y%m%d-%H%M%S)"
LOG="$LOG_DIR/simulate-${PRESET}-${STAMP}.log"

printf '%s\n' ""
printf '%s\n' "${BOLD}  ${PRESET}${RST} ${DIM}— ${DESC}${RST}"
printf '%s\n' "${DIM}  target: ${BASE}${RST}"
printf '%s\n' "${DIM}  log:    ${LOG#$REPO/}${RST}"
printf '%s\n' "${DIM}  Ctrl-C stops early and still prints the coverage report.${RST}"
printf '%s\n' ""

# Ctrl-C should stop the simulator gracefully, not kill the tee pipeline first.
set +e
"${CMD[@]}" 2>&1 | tee "$LOG"
STATUS=${PIPESTATUS[0]}
set -e

printf '%s\n' ""
if [ "$STATUS" -eq 0 ]; then
  printf '%s\n' "${GRN}  Done.${RST} ${DIM}Full log: ${LOG#$REPO/}${RST}"
else
  printf '%s\n' "${YEL}  Simulator exited with status ${STATUS}.${RST} ${DIM}Log: ${LOG#$REPO/}${RST}"
fi
# Against an edge with Bot Management gating auth, the simulator's shoppers
# cannot log in — it is a Node HTTP client and never solves the client
# challenge. That silently halves endpoint coverage, so say so explicitly
# rather than leaving a thin coverage report to be misread as a bug.
if grep -qE 'POST /api/auth/(login|register) +[0-9]+ +.*40[36]' "$LOG" 2>/dev/null; then
  printf '%s\n' ""
  printf '%s\n' "${YEL}  ! Auth requests were blocked at the edge (403/406).${RST}"
  printf '%s\n' "${DIM}    Bot Management is gating login/register, and this simulator is a plain${RST}"
  printf '%s\n' "${DIM}    HTTP client that never solves the client challenge — so the authenticated${RST}"
  printf '%s\n' "${DIM}    surface (orders, payments, admin) went unexercised and coverage looks low.${RST}"
  printf '%s\n' "${DIM}    To exercise it, allowlist this source IP at the edge for the demo window,${RST}"
  printf '%s\n' "${DIM}    or run against the origin directly with --local.${RST}"
fi
printf '%s\n' ""
printf '%s\n' "${DIM}  Next: check Fastly — ngwaf_get_top_signals, ngwaf_get_top_paths,${RST}"
printf '%s\n' "${DIM}        api_security_list_discovered_apis, fastly_get_cache_summary.${RST}"
printf '%s\n' ""
exit "$STATUS"
