// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Brian Lantz

import React from 'react';
import { S } from '../styles.js';

/** Chooses the chat's project: a repo git-agent knows and a branch (or none). */
export default function ProjectMenu({ app }) {
  const { repos, repo, branch, error } = app.state.projectMenu;
  return (
    <div style={S.modalScrim} onClick={app.closeProjectMenu}>
      <div
        role="dialog"
        aria-label="Project"
        onClick={(e) => e.stopPropagation()}
        style={{ ...S.modal, ...S.dialogBody, width: 380 }}
      >
        <div style={S.dialogTitle}>Project</div>
        <p style={S.dialogHint}>
          Files are read from this branch through git-agent, and the cluster router looks only at
          this repo's code.
        </p>
        <label style={S.fieldLabel} htmlFor="sp-project-repo">
          Repository
        </label>
        <select
          id="sp-project-repo"
          value={repo}
          onChange={app.setProjectField('repo')}
          disabled={!repos}
          style={S.field}
        >
          <option value="">{repos ? 'None' : 'Loading…'}</option>
          {(repos || []).map((r) => (
            <option key={r} value={r}>
              {r}
            </option>
          ))}
        </select>
        <label style={{ ...S.fieldLabel, marginTop: 16 }} htmlFor="sp-project-branch">
          Branch
        </label>
        <input
          id="sp-project-branch"
          value={branch}
          onChange={app.setProjectField('branch')}
          style={S.field}
        />
        {!!error && (
          <div role="alert" style={S.composerNote}>
            {error}
          </div>
        )}
        <div style={S.dialogButtons}>
          <button style={S.quietBtn} onClick={() => app.applyProject(true)}>
            No project
          </button>
          <div style={{ flex: 1 }} />
          <button style={S.quietBtn} onClick={app.closeProjectMenu}>
            Cancel
          </button>
          <button style={S.primaryBtn} onClick={() => app.applyProject()} disabled={!repo}>
            Use project
          </button>
        </div>
      </div>
    </div>
  );
}
