#!/bin/bash
# SPDX-License-Identifier: GPL-3.0-or-later
# Copyright (C) 2026 Brian Lantz

# Restarts Spock (launchd daemon net.blantz.spock) and waits for its health endpoint.
exec "$(dirname "$0")/../cluster-build/ops/restart-service.sh" net.blantz.spock \
  http://localhost:8083/actuator/health 'spock-.*\.jar'
