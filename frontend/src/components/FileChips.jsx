// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Brian Lantz

import React from 'react';
import { S } from '../styles.js';
import { formatSize } from '../attachments.js';

/** An eye: "view this file". */
const EYE = (
  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z" />
    <circle cx="12" cy="12" r="3" />
  </svg>
);

/**
 * Attached text files as chips (path and size). With {@code onView}, each gets an eye button that
 * opens a read-only view; with {@code onRemove}, a × button.
 */
export default function FileChips({ files, onRemove, onView, align = 'flex-start' }) {
  if (!files?.length) return null;
  return (
    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', justifyContent: align }}>
      {files.map((f, i) => (
        <span key={f.path} style={S.fileChip} title={f.path}>
          <span style={{ ...S.mono, fontSize: 12 }}>{f.path.split('/').pop()}</span>
          <span style={{ color: '#8a8175', fontSize: 11 }}>{formatSize(f.content.length)}</span>
          {onView && (
            <button
              className="sp-quiet"
              aria-label={`View ${f.path}`}
              title="View the file (read-only)"
              onClick={() => onView(f)}
              style={S.fileChipView}
            >
              {EYE}
            </button>
          )}
          {onRemove && (
            <button
              aria-label={`Remove ${f.path}`}
              onClick={() => onRemove(i)}
              style={S.fileChipRemove}
            >
              ×
            </button>
          )}
        </span>
      ))}
    </div>
  );
}
