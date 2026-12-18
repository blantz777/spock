// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Brian Lantz

import React from 'react';
import { SUGGESTIONS } from '../providers.js';

/** Extracted from App: renders with the App instance's state and handlers. */
export default function EmptyState({ app }) {
  return (
    <div
      style={{
        minHeight: '100%',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '40px 24px',
        textAlign: 'center',
      }}
    >
      <div
        style={{
          width: 86,
          height: 86,
          borderRadius: 24,
          background: '#bd5d3a',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          marginBottom: 22,
          boxShadow: '0 8px 24px rgba(189,93,58,0.22)',
          overflow: 'hidden',
        }}
      >
        <img
          src="./spock-logo.png"
          alt="Spock"
          style={{ width: '100%', height: '100%', objectFit: 'contain', padding: 3 }}
        />
      </div>
      <h1
        style={{
          fontFamily: "'Newsreader', serif",
          fontWeight: 500,
          fontSize: 32,
          margin: '0 0 8px',
          letterSpacing: '-0.015em',
        }}
      >
        Good to see you.
      </h1>
      <p
        style={{
          margin: '0 0 30px',
          color: '#8a8175',
          fontSize: 15,
          maxWidth: 380,
          lineHeight: 1.6,
        }}
      >
        Spock here. Ask me anything — I'll reason it through with you.
      </p>
      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          gap: 10,
          justifyContent: 'center',
          maxWidth: 560,
        }}
      >
        {SUGGESTIONS.map((text) => (
          <button
            key={text}
            className="sp-sugg"
            onClick={() => app.useSuggestion(text)}
            style={{
              padding: '10px 15px',
              background: '#fffefb',
              border: '1px solid #e6dfd1',
              borderRadius: 11,
              fontFamily: "'Newsreader', serif",
              fontSize: 14.5,
              color: '#4a443d',
              textAlign: 'left',
              maxWidth: 260,
              transition: 'border-color .15s, transform .15s',
            }}
          >
            {text}
          </button>
        ))}
      </div>
    </div>
  );
}
