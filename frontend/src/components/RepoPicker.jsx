// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Brian Lantz

import React from 'react';
import { S } from '../styles.js';
import { projectRef } from '../chatApi.js';

/** Most matching paths listed at once; typing narrows the list. */
const SHOWN = 200;

/** Picks a file of the project's branch to attach. */
export default function RepoPicker({ app }) {
  const { files, filter, loading, error, truncated } = app.state.repoPicker;
  const project = app.currentProject();
  const words = filter.toLowerCase().split(/\s+/).filter(Boolean);
  const matches = files.filter((f) => words.every((w) => f.toLowerCase().includes(w)));
  return (
    <div style={S.modalScrim} onClick={app.closeRepoPicker}>
      <div
        role="dialog"
        aria-label="Add file from repo"
        onClick={(e) => e.stopPropagation()}
        style={{ ...S.modal, ...S.dialogBody, width: 560 }}
      >
        <div style={S.dialogTitle}>Add file from {projectRef(project)}</div>
        <input
          autoFocus
          placeholder="Filter by path…"
          value={filter}
          onChange={app.setRepoFilter}
          style={S.field}
        />
        {!!error && (
          <div role="alert" style={S.composerNote}>
            {error}
          </div>
        )}
        <div style={S.pickerList}>
          {loading && <div style={S.dialogHint}>Loading…</div>}
          {!loading &&
            matches.slice(0, SHOWN).map((path) => (
              <button key={path} style={S.pickerItem} onClick={() => app.attachRepoFile(path)}>
                {path}
              </button>
            ))}
          {!loading && !error && matches.length === 0 && (
            <div style={S.dialogHint}>No matching files.</div>
          )}
        </div>
        {!loading && (matches.length > SHOWN || truncated) && (
          <div style={S.dialogHint}>
            {matches.length > SHOWN ? `Showing ${SHOWN} of ${matches.length}. ` : ''}
            {truncated ? 'The branch has more files than were listed. ' : ''}
            Type to narrow the list.
          </div>
        )}
      </div>
    </div>
  );
}
