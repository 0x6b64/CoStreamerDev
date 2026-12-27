# Stream Narrator: reports each command, whether it worked and how long it took.
# Start a command with a space to keep it private.
if [[ -z "$NARRATOR_INTERNAL" && -o interactive ]]; then
  autoload -Uz add-zsh-hook
  zmodload zsh/datetime
  typeset -g _narrator_id="" _narrator_start=0
  typeset -g _narrator_home="${NARRATOR_HOME:-$HOME/.stream-narrator}"
  typeset -g _narrator_url="http://127.0.0.1:${NARRATOR_TRACKER_PORT:-47800}/v1/collect/shell"

  _narrator_preexec() {
    _narrator_id=""
    [[ "$1" == " "* ]] && return
    _narrator_id="$$-$EPOCHREALTIME"
    _narrator_start=$EPOCHREALTIME
    # The command goes through stdin so that it never shows in the process list.
    { print -rn -- "$1" | command curl -s -m 2 -H "@$_narrator_home/auth-header" \
        --data-urlencode "command@-" --data-urlencode "phase=start" --data-urlencode "id=$_narrator_id" \
        --data-urlencode "folder=${PWD:t}" "$_narrator_url" } >/dev/null 2>&1 &!
  }

  _narrator_precmd() {
    local code=$?
    [[ -z "$_narrator_id" ]] && return
    local -i ms=$(( (EPOCHREALTIME - _narrator_start) * 1000 ))
    local id=$_narrator_id
    _narrator_id=""
    # A short pause lets the start of a very fast command arrive first.
    { sleep 0.2; command curl -s -m 2 -H "@$_narrator_home/auth-header" \
        --data-urlencode "phase=end" --data-urlencode "id=$id" --data-urlencode "exit=$code" \
        --data-urlencode "ms=$ms" --data-urlencode "folder=${PWD:t}" "$_narrator_url" } >/dev/null 2>&1 &!
  }

  add-zsh-hook preexec _narrator_preexec
  add-zsh-hook precmd _narrator_precmd
fi
