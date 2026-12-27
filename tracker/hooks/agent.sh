#!/bin/sh
# Stream Narrator: tells the tracker when a coding agent gets a task and when it stops.
# Always succeeds, so it can never block the agent.
if [ -z "$NARRATOR_INTERNAL" ]; then
  dir="${NARRATOR_HOME:-$HOME/.stream-narrator}"
  pids=""; tty=""; p=$PPID; n=0
  while [ -n "$p" ] && [ "$p" -gt 1 ] && [ $n -lt 12 ]; do
    pids="$pids$p,"
    t=$(ps -o tty= -p "$p" 2>/dev/null | tr -d ' ')
    case "$t" in ''|'?'|'??') ;; *) [ -z "$tty" ] && tty=$t ;; esac
    p=$(ps -o ppid= -p "$p" 2>/dev/null | tr -d ' ')
    n=$((n + 1))
  done
  curl -s -m 2 -H "@$dir/auth-header" -H 'Content-Type: application/json' -H "X-Tty: $tty" -H "X-Pids: $pids" \
    --data-binary @- "http://127.0.0.1:${NARRATOR_TRACKER_PORT:-47800}/v1/collect/agent/$1" >/dev/null 2>&1
fi
echo '{}'
exit 0
