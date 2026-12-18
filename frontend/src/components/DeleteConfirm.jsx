// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Brian Lantz

import React from 'react';
import { S } from '../styles.js';

/** Extracted from App: renders with the App instance's state and handlers. */
export default function DeleteConfirm({ app }) {
  const { pendingDelete } = app.state;
  if (!pendingDelete) return null;

  return (
    <div style={S.modalScrim} onClick={app.cancelDeleteConv}>
      <div
        style={{ ...S.modal, width: 400 }}
        onClick={(e) => e.stopPropagation()}
      >
        <div style={{ padding: '22px 24px 20px' }}>
          <h2
            style={{
              fontFamily: "'Newsreader', serif",
              fontSize: 20,
              fontWeight: 600,
              margin: 0,
              letterSpacing: '-0.01em',
            }}
          >
            Delete conversation?
          </h2>
          <p style={{ margin: '10px 0 0', fontSize: 13.5, lineHeight: 1.55, color: '#6b635a' }}>
            “{pendingDelete.title || 'New chat'}” will be permanently deleted, on this device and
            on the server. This can't be undone.
          </p>
          <div style={{ display: 'flex', gap: 9, justifyContent: 'flex-end', marginTop: 20 }}>
            <button
              onClick={app.cancelDeleteConv}
              style={{
                padding: '8px 16px',
                border: '1px solid #e6dfd1',
                background: 'none',
                borderRadius: 8,
                fontSize: 13,
                color: '#6b635a',
              }}
            >
              Cancel
            </button>
            <button
              className="sp-save"
              onClick={app.confirmDeleteConv}
              style={{
                padding: '8px 16px',
                border: 'none',
                background: '#bd5d3a',
                borderRadius: 8,
                fontSize: 13,
                fontWeight: 500,
                color: '#fff',
              }}
            >
              Delete
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
