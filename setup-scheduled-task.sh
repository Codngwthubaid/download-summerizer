#!/usr/bin/env bash
# Installs a cron entry for Downloads Organizer on macOS/Linux.
# Usage:
#   ./setup-scheduled-task.sh install [days] [HH:MM]
#   ./setup-scheduled-task.sh remove
# Example:
#   ./setup-scheduled-task.sh install 7,15,22,30 09:00

set -euo pipefail

PROJECT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
MODE="${1:-install}"
DAYS="${2:-7,15,22,30}"
TIME="${3:-09:00}"
MARKER="# downloads-organizer"
NODE_BIN="$(command -v node || true)"

if [ -z "$NODE_BIN" ]; then
    echo "Node.js was not found. Install it from https://nodejs.org" >&2
    exit 1
fi

if [[ ! "$TIME" =~ ^([01]?[0-9]|2[0-3]):[0-5][0-9]$ ]]; then
    echo "Invalid time '$TIME'. Use 24-hour HH:MM, for example 09:00." >&2
    exit 1
fi

HOUR="${TIME%%:*}"
MINUTE="${TIME##*:}"
HOUR=$((10#$HOUR))
MINUTE=$((10#$MINUTE))

CURRENT="$(crontab -l 2>/dev/null || true)"
FILTERED="$(printf '%s\n' "$CURRENT" | grep -vF "$MARKER" || true)"

if [ "$MODE" = "remove" ]; then
    printf '%s\n' "$FILTERED" | crontab -
    echo "Removed the Downloads Organizer cron entry."
    exit 0
fi

if [[ ! "$DAYS" =~ ^[0-9]+(,[0-9]+)*$ ]]; then
    echo "Invalid day list '$DAYS'. Use comma-separated days, for example 7,15,22,30." >&2
    exit 1
fi

IFS=',' read -r -a DAY_VALUES <<< "$DAYS"
for DAY_VALUE in "${DAY_VALUES[@]}"; do
    DAY_NUMBER=$((10#$DAY_VALUE))
    if (( DAY_NUMBER < 1 || DAY_NUMBER > 31 )); then
        echo "Invalid day '$DAY_VALUE'. Days must be between 1 and 31." >&2
        exit 1
    fi
done

CRON_LINE="$MINUTE $HOUR $DAYS * * cd \"$PROJECT_DIR\" && \"$NODE_BIN\" main.js >> \"$PROJECT_DIR/logs/cron.log\" 2>&1 $MARKER"
mkdir -p "$PROJECT_DIR/logs"
{
    printf '%s\n' "$FILTERED"
    printf '%s\n' "$CRON_LINE"
} | awk 'NF' | crontab -

echo "Installed cron entry:"
echo "  $CRON_LINE"
echo ""
echo "View it with: crontab -l"
echo "Remove it with: $0 remove"
