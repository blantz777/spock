#!/bin/bash
# SPDX-License-Identifier: GPL-3.0-or-later
# Copyright (C) 2026 Brian Lantz

# Checks and builds Spock (Java + frontend), copies run.sh to ~/ai-env/spock and cluster-build's
# cluster.properties to ~/ai-env/cluster; cluster-build/ops/activate.sh
# puts the jar there (keeping the previous releases), restarts it and smoke-tests it (a failure rolls back). SKIP_CHECKS=1 skips the checks. Any failed step stops the script.
set -euo pipefail

# --rollback: the previous release, restarted and smoke-tested; --list: the releases kept.
case "${1:-}" in --rollback | --list) exec "$(dirname "$0")/../cluster-build/ops/activate.sh" spock "$1" ;; esac
GIT="$(cd "$(dirname "$0")/.." && pwd)"
SPOCK_HOME="$HOME/ai-env/spock"

cd "$GIT/cluster-build"
[[ "${SKIP_CHECKS:-0}" == 1 ]] || ./check-all.sh spock
./gradlew :spock:clean :spock:bootJar
mkdir -p "$SPOCK_HOME"
cp "$GIT/spock/run.sh" "$SPOCK_HOME/"
# Cluster topology and service URLs (cluster.stt.url among them), read at startup; the router's deploy
# copies it too, so a key added for Spock doesn't wait for a router deploy.
mkdir -p "$HOME/ai-env/cluster"
cp "$GIT/cluster-build/config/cluster.properties" "$HOME/ai-env/cluster/cluster.properties"
"$GIT/cluster-build/ops/activate.sh" spock "$GIT"/spock/build/libs/spock-*.jar
