// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Brian Lantz

// Spock's own paths, from the folder its page is served in, so the app works at the top of a site
// and under a path of a reverse proxy ("/spock/") alike.

/** "/api/repos" at the top of a site, "/spock/api/repos" when the page is served under "/spock/". */
export function api(path, base = document.baseURI) {
  const url = new URL(path, base);
  return url.pathname + url.search;
}
