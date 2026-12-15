#!/bin/sh
# Installs or updates xrnwal-sync on a home server reached over ssh (Termux with runit and
# Tailscale Funnel), next to the other sync services. Safe to run again: an update swaps in the
# program and the laptop page (web/) together, writes its run script again, restarts it and leaves
# the data alone.
#
#     server/deploy.sh [ssh-host]      (default: homeserver)
#
# Port 5237, Funnel path /xrnwal, data in ~/xrnwal-sync/data, login from the shared
# ~/.config/xrn-sync/users. The page goes with the program on purpose: copying only the .py of a
# server with web/ left xrnloop's page three fixes behind on 2026-11-11.
set -eu

HOST=${1:-homeserver}
HERE=$(cd "$(dirname "$0")" && pwd)
REPO=$(cd "$HERE/.." && pwd)
PORT=5237

echo "Testing the server code first..."
# test_deploy.py runs this script itself, so it isn't one of them.
if ! (cd "$REPO" && PYTHONDONTWRITEBYTECODE=1 python3 -m unittest server/test_xrnwal_sync.py >/dev/null 2>&1); then
    echo "The server tests failed, so nothing was changed. Run them for details:" >&2
    echo "    python3 -m unittest server/test_xrnwal_sync.py" >&2
    exit 1
fi

# The page ships once web/ has one; its tests and browser suite stay on the laptop.
PAGE=
if [ -f "$REPO/web/index.html" ]; then
    PAGE=web
    if ! (cd "$REPO" && node --test web/test/*.test.mjs >/dev/null 2>&1); then
        echo "The page's tests failed, so nothing was changed. Run them for details:" >&2
        echo "    node --test web/test/*.test.mjs" >&2
        exit 1
    fi
fi

# What it did, said again at the end.
did=""
# Shows the phone's lines as they come back and keeps them for the end.
report() {
    if [ -n "$1" ]; then
        printf '%s\n' "$1" | sed 's/^/  /'
        did="$did$1
"
    fi
}

echo "Checking $HOST..."
ssh "$HOST" '
    GUARD=$HOME/.local/bin/sv-guard
    if [ ! -x "$GUARD" ]; then
        echo "$GUARD is missing, and the run script calls it before it starts the program, so nothing" >&2
        echo "was changed. Put it there with phone/install-sv-guard from the home-server repo, then run this again." >&2
        exit 1
    fi
'

echo "Copying it to $HOST..."
# shellcheck disable=SC2086  # PAGE is empty or one name
tar czf - --exclude=__pycache__ --exclude=web/test --exclude=web/e2e \
    -C "$HERE" xrnwal-sync.py ${PAGE:+-C "$REPO"} $PAGE | ssh "$HOST" '
    set -e
    mkdir -p ~/xrnwal-sync/data
    chmod 700 ~/xrnwal-sync ~/xrnwal-sync/data
    cd ~/xrnwal-sync
    # Unpacked beside the live files and moved in whole, so a copy cut short changes nothing and a
    # file the repo dropped does not stay behind.
    rm -rf .incoming web.old
    mkdir .incoming
    tar xzf - -C .incoming
    test -s .incoming/xrnwal-sync.py
    if [ -d .incoming/web ]; then
        test -s .incoming/web/index.html
        if [ -d web ]; then mv web web.old; fi
        mv .incoming/web web
    fi
    mv .incoming/xrnwal-sync.py xrnwal-sync.py
    chmod 755 xrnwal-sync.py
    rm -rf .incoming web.old
'

echo "Setting up the service..."
report "$(ssh "$HOST" '
    set -e
    S=$PREFIX/var/service
    export SVDIR=$S
    # Written each time, so the service always runs as this script says.
    run() {
        cat <<EOS
#!$PREFIX/bin/sh
# xrnwal sync: the money app data, bill photos and the laptop page (see ~/xrnwal-sync and the
# home-server README).
# Login is ~/.config/xrn-sync/users, shared with the other xrn sync services.
$HOME/.local/bin/sv-guard '"$PORT"' $HOME/xrnwal-sync/xrnwal-sync.py || exit 1
exec python $HOME/xrnwal-sync/xrnwal-sync.py \\
  --port '"$PORT"' --data $HOME/xrnwal-sync/data \\
  --users $HOME/.config/xrn-sync/users 2>&1
EOS
    }
    if [ -d "$S/xrnwal-sync" ]; then
        run > "$S/xrnwal-sync/run.new"
        chmod 755 "$S/xrnwal-sync/run.new"
        mv "$S/xrnwal-sync/run.new" "$S/xrnwal-sync/run"
        sv restart xrnwal-sync >/dev/null
        echo "restarted xrnwal-sync with this program"
        exit 0
    fi
    # Built under a dot name, which runit ignores, so it never starts half written.
    T=$S/.xrnwal-sync.new
    rm -rf "$T"
    mkdir -p "$T/log"
    run > "$T/run"
    # Written out, not copied from a sibling service: a fresh phone has none to copy.
    printf "#!%s/bin/sh\nmkdir -p \"%s/var/log/sv/xrnwal-sync\"\nexec svlogd -tt \"%s/var/log/sv/xrnwal-sync\"\n" \
        "$PREFIX" "$PREFIX" "$PREFIX" > "$T/log/run"
    chmod 755 "$T/run" "$T/log/run"
    chmod 700 "$T" "$T/log"
    mv "$T" "$S/xrnwal-sync"
    echo "installed the xrnwal-sync service, on port '"$PORT"'"
')"

echo "Waiting for it to answer..."
tries=0
until [ "$(ssh "$HOST" "curl -s -m 3 http://127.0.0.1:$PORT/health" || true)" = ok ]; do
    tries=$((tries + 1))
    if [ "$tries" -ge 8 ]; then
        echo "It did not start. Its log:" >&2
        ssh "$HOST" 'tail -20 $PREFIX/var/log/sv/xrnwal-sync/current' >&2 || true
        exit 1
    fi
    sleep 2
done
report "it answers on 127.0.0.1:$PORT/health"

# `funnel`, never `serve`: serve rewrites the port as tailnet-only and takes the calendar offline.
echo "Publishing /xrnwal..."
report "$(ssh "$HOST" '
    set -e
    tailscale funnel --bg --set-path /xrnwal http://127.0.0.1:'"$PORT"' >/dev/null
    echo "published /xrnwal, to port '"$PORT"'"
')"
ssh "$HOST" 'tailscale funnel status'

echo
echo "Done. What it did:"
printf '%s' "$did" | sed 's/^/  - /'
