// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Brian Lantz

/** git-agent's pull requests: the list Spock shows and the requests that act on one. */

import { api } from './paths.js';

/** The URL listing git-agent's open pull requests in every repo. */
export const PULLS_PATH = api('api/repo/pulls');

const post = (url, body) => [
  url,
  { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) },
];

/** The request that closes a pull request unmerged and deletes its branch (git_close_pull). */
export function closePullRequest(repo, number) {
  return post(api('api/repo/pulls/close'), { repo, number });
}

/** The request that asks git-agent to revise a pull request (revise_pr: a /git-agent comment). */
export function revisePullRequest(repo, number, instructions) {
  return post(api('api/repo/pulls/revise'), { repo, number, instructions });
}

/** A pull request's checks in words. */
export function checksText(checks) {
  return (
    {
      success: 'checks passed',
      failure: 'checks failed',
      error: 'checks failed',
      pending: 'checks running',
    }[checks] || 'no checks'
  );
}

/** Whether a pull request waits on you (git-agent's needs-you label). */
export function waitsOnYou(pull) {
  return (pull.labels || []).includes('needs-you');
}
