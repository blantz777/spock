// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Brian Lantz

import React from 'react';
import { S } from '../styles.js';
import FileChips from './FileChips.jsx';

/** Extracted from App: renders with the App instance's state and handlers. */
export default function UserMessage({ app, m, index }) {
  if (app.state.editingIndex === index) {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 9 }}>
        <textarea
          value={app.state.editText}
          onChange={(e) => app.setState({ editText: e.target.value })}
          rows={3}
          style={{
            width: '100%',
            resize: 'vertical',
            padding: '12px 14px',
            border: '1px solid #bd5d3a',
            borderRadius: 12,
            fontSize: 15,
            lineHeight: 1.6,
            color: '#2a2521',
            background: '#fffefb',
            outline: 'none',
          }}
        />
        <div style={{ display: 'flex', gap: 9, justifyContent: 'flex-end' }}>
          <button
            onClick={() => app.setState({ editingIndex: -1, editText: '' })}
            style={{
              padding: '7px 14px',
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
            onClick={() => app.saveEdit(index)}
            style={{
              padding: '7px 14px',
              border: 'none',
              background: '#bd5d3a',
              borderRadius: 8,
              fontSize: 13,
              fontWeight: 500,
              color: '#fff',
            }}
          >
            Save &amp; submit
          </button>
        </div>
      </div>
    );
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8, alignItems: 'flex-end' }}>
      {!!m.images?.length && (
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
          {m.images.map((url, i) => (
            <img
              key={i}
              src={url}
              alt=""
              style={{
                width: 120,
                height: 120,
                objectFit: 'cover',
                borderRadius: 11,
                border: '1px solid #ece3d3',
              }}
            />
          ))}
        </div>
      )}
      <FileChips files={m.files} align="flex-end" onView={app.viewFile} />
      {!!m.content && <div style={S.userBubble}>{m.content}</div>}
      <button
        className="sp-quiet"
        onClick={() => app.setState({ editingIndex: index, editText: m.content })}
        style={{
          border: 'none',
          background: 'none',
          fontSize: 12,
          color: '#8a8175',
          padding: '1px 3px',
        }}
      >
        Edit
      </button>
    </div>
  );
}
