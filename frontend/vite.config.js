// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Brian Lantz

import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Built by Gradle (npmBuild) into build/frontend/static, which the Spring Boot jar serves at "/".
// The base is relative, and the page's own requests go through paths.js's api(), so the app also
// works under a path of a reverse proxy ("/spock/").
export default defineConfig({
  plugins: [react()],
  base: './',
  server: {
    port: 5173,
    host: true,
    // Dev: conversation API and config from the Spock service on 8083.
    proxy: { '/api': 'http://localhost:8083' },
  },
  build: {
    outDir: '../build/frontend/static',
    emptyOutDir: true,
  },
  // Unit tests (npm test, run by Gradle's npmTest in ./gradlew check) with a 95% coverage gate,
  // matching the JaCoCo gate on the Java side.
  test: {
    environment: 'jsdom',
    setupFiles: ['./test/setup.js'],
    include: ['test/**/*.test.{js,jsx}'],
    restoreMocks: true,
    coverage: {
      provider: 'v8',
      include: ['src/**/*.{js,jsx}'],
      exclude: ['src/main.jsx'],
      reporter: ['text', 'html'],
      thresholds: { lines: 95, branches: 95 },
    },
  },
});
