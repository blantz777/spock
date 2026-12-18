// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Brian Lantz

import React from 'react';
import { S } from '../styles.js';

/** Extracted from App: renders with the App instance's state and handlers. */
export default function ModelMenu({ app }) {
  const { models, modelsLoading, modelsError, settings } = app.state;
  return (
    <div style={{ position: 'fixed', inset: 0, zIndex: 45 }} onClick={app.toggleModelMenu}>
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          position: 'absolute',
          top: 54,
          left: '50%',
          transform: 'translateX(-50%)',
          width: 340,
          maxWidth: '88vw',
          background: '#fffefb',
          border: '1px solid #e6dfd1',
          borderRadius: 14,
          boxShadow: '0 18px 50px rgba(42,37,33,0.2)',
          overflow: 'hidden',
        }}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: '13px 15px',
            borderBottom: '1px solid #ece4d5',
          }}
        >
          <span style={{ fontFamily: "'Newsreader', serif", fontSize: 16, fontWeight: 600 }}>
            Choose a model
          </span>
          <button
            className="sp-refresh"
            onClick={app.loadModels}
            style={{ border: 'none', background: 'none', fontSize: 12, color: '#bd5d3a', padding: 0 }}
          >
            Refresh
          </button>
        </div>

        <div className="spock-scroll" style={{ maxHeight: 320, overflowY: 'auto', padding: 7 }}>
          {modelsLoading && (
            <div
              className="sp-pulse"
              style={{
                padding: 18,
                textAlign: 'center',
                color: '#8a8175',
                fontFamily: "'Newsreader', serif",
                fontStyle: 'italic',
              }}
            >
              Fetching models…
            </div>
          )}
          {!!modelsError && !modelsLoading && (
            <div style={{ padding: '14px 13px', color: '#b06a3a', fontSize: 13, lineHeight: 1.5 }}>
              {modelsError} You can still type a model name in Settings.
            </div>
          )}
          {models.map((id) => (
            <button
              key={id}
              className="sp-modelopt"
              onClick={() => app.chooseModel(id)}
              style={{
                width: '100%',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 8,
                padding: '10px 11px',
                border: 'none',
                borderRadius: 8,
                ...S.mono,
                fontSize: 12.5,
                color: '#2a2521',
                textAlign: 'left',
                background: id === settings.model ? '#f4efe6' : 'none',
                fontWeight: id === settings.model ? 500 : 400,
              }}
            >
              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {id}
              </span>
              {id === settings.model && <span style={{ color: '#bd5d3a', fontSize: 13 }}>✓</span>}
            </button>
          ))}
        </div>

        <div
          style={{
            padding: '11px 15px',
            borderTop: '1px solid #ece4d5',
            fontSize: 12,
            color: '#8a8175',
          }}
        >
          Current:{' '}
          <span style={{ ...S.mono, color: '#6b635a' }}>{settings.model || 'none'}</span>
        </div>
      </div>
    </div>
  );
}
