#!/bin/bash
# Restarts Spock (launchd daemon com.lantz.spock) and waits for its health endpoint.
exec "$(dirname "$0")/../cluster-build/ops/restart-service.sh" com.lantz.spock \
  http://localhost:8083/actuator/health 'spock-.*\.jar'
