#!/bin/bash
# Checks and builds Spock (Java + frontend), copies the jar and run.sh to ~/ai-env/spock, and restarts it
# through launchd. SKIP_CHECKS=1 skips the checks. Any failed step stops the script.
set -euo pipefail
GIT="$(cd "$(dirname "$0")/.." && pwd)"
SPOCK_HOME="$HOME/ai-env/spock"

cd "$GIT/cluster-build"
[[ "${SKIP_CHECKS:-0}" == 1 ]] || ./check-all.sh spock
./gradlew :spock:clean :spock:bootJar
mkdir -p "$SPOCK_HOME"
cp "$GIT"/spock/build/libs/spock-*.jar "$GIT/spock/run.sh" "$SPOCK_HOME/"
"$GIT/spock/restart.sh"
