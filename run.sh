#!/bin/bash
# SPDX-License-Identifier: GPL-3.0-or-later
# Copyright (C) 2026 Brian Lantz

# Starts Spock in the foreground (launchd supervises it: deploy/net.blantz.spock.plist).
# Runs the jar next to this script (deployed: ~/ai-env/spock) or build/libs (dev).
set -euo pipefail
DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
JAR="$(ls -1 "$DIR"/spock-*.jar "$DIR"/build/libs/spock-*.jar 2>/dev/null | head -1 || true)"
[[ -n "$JAR" ]] || { echo "No spock jar next to $DIR or in build/libs" >&2; exit 1; }
mkdir -p "$DIR/logs"
[[ -e "$DIR/logs/spock.log" ]] && mv "$DIR/logs/spock.log" "$DIR/logs/spock.log.last"
exec java -jar "$JAR" "$@" >"$DIR/logs/spock.log" 2>&1 </dev/null
