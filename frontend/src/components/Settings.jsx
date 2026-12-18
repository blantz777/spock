// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Brian Lantz

import React from 'react';
import { S } from '../styles.js';
import { PRESETS, REASONING_EFFORTS } from '../providers.js';

/** Extracted from App: renders with the App instance's state and handlers. */
export default function Settings({ app }) {
  const { settings, settingsPrompt, models, modelsLoading, modelsError } = app.state;
  const needsKey = app.preset().needsKey;
  const ready = app.isConfigured();

  return (
    <div style={S.modalScrim} onClick={() => app.setState({ showSettings: false, settingsPrompt: false })}>
      <div className="spock-scroll" style={S.modal} onClick={(e) => e.stopPropagation()}>
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: '20px 24px 16px',
            borderBottom: '1px solid #ece4d5',
            position: 'sticky',
            top: 0,
            background: '#faf6ee',
            zIndex: 2,
          }}
        >
          <div>
            <h2
              style={{
                fontFamily: "'Newsreader', serif",
                fontSize: 22,
                fontWeight: 600,
                margin: 0,
                letterSpacing: '-0.01em',
              }}
            >
              Settings
            </h2>
            <p style={{ margin: '3px 0 0', fontSize: 13, color: '#8a8175' }}>
              Connect Spock to any OpenAI-compatible provider.
            </p>
          </div>
          <button
            className="sp-close"
            onClick={() => app.setState({ showSettings: false, settingsPrompt: false })}
            style={{
              border: 'none',
              background: 'none',
              fontSize: 24,
              color: '#8a8175',
              lineHeight: 1,
              padding: '0 4px',
            }}
          >
            ×
          </button>
        </div>

        <div style={{ padding: '22px 24px', display: 'flex', flexDirection: 'column', gap: 22 }}>
          {settingsPrompt && (
            <div
              style={{
                display: 'flex',
                gap: 11,
                alignItems: 'flex-start',
                padding: '13px 15px',
                background: '#f3e7df',
                border: '1px solid #e3c9ba',
                borderRadius: 12,
              }}
            >
              <span style={{ fontSize: 16, lineHeight: 1.3 }}>✦</span>
              <div style={{ fontSize: 13.5, lineHeight: 1.55, color: '#7a4a36' }}>
                Let's get you connected first. Add your provider details below and your message
                will send automatically.
              </div>
            </div>
          )}

          <div>
            <label style={{ ...S.fieldLabel, marginBottom: 10 }}>Provider</label>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: 9 }}>
              {Object.entries(PRESETS).map(([key, p]) => {
                const selected = settings.provider === key;
                return (
                  <button
                    key={key}
                    onClick={() => app.setProvider(key)}
                    style={{
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 3,
                      alignItems: 'flex-start',
                      textAlign: 'left',
                      padding: '12px 14px',
                      borderRadius: 11,
                      border: `1.5px solid ${selected ? '#bd5d3a' : '#e6dfd1'}`,
                      background: selected ? '#f3e7df' : '#fffefb',
                    }}
                  >
                    <span style={{ fontWeight: 600, fontSize: 14 }}>{p.label}</span>
                    <span style={{ fontSize: 11.5, color: '#9b9286' }}>{p.hint}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <label style={S.fieldLabel}>Base URL</label>
            <input
              className="sp-field"
              value={settings.baseUrl}
              onChange={app.setField('baseUrl')}
              placeholder="https://api.openai.com/v1"
              style={S.field}
            />
          </div>

          <div>
            <label
              style={{
                ...S.fieldLabel,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
              }}
            >
              <span>API Key</span>
              <span
                style={{
                  textTransform: 'none',
                  letterSpacing: 0,
                  fontFamily: "'IBM Plex Sans', sans-serif",
                  color: '#8a8175',
                }}
              >
                {needsKey ? 'required' : 'not required'}
              </span>
            </label>
            <input
              className="sp-field"
              type="password"
              value={settings.apiKey}
              onChange={app.setField('apiKey')}
              placeholder="sk-…"
              style={S.field}
            />
            <p style={{ margin: '8px 0 0', fontSize: 11.5, color: '#8a8175', lineHeight: 1.5 }}>
              Stored only in this browser's local storage. Sent directly to your provider.
            </p>
          </div>

          <div>
            <label style={S.fieldLabel}>Model</label>
            <div style={{ display: 'flex', gap: 9 }}>
              <input
                className="sp-field"
                value={settings.model}
                onChange={app.setField('model')}
                placeholder="gpt-4o-mini"
                style={{ ...S.field, flex: 1, width: 'auto' }}
              />
              <button
                className="sp-fetch"
                onClick={app.loadModels}
                style={{
                  padding: '0 16px',
                  border: '1px solid #e0d5c2',
                  background: '#fffefb',
                  borderRadius: 10,
                  fontSize: 13,
                  fontWeight: 500,
                  color: '#4a443d',
                  whiteSpace: 'nowrap',
                }}
              >
                Fetch list
              </button>
            </div>

            {models.length > 0 && (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 7, marginTop: 11 }}>
                {models.slice(0, 24).map((id) => (
                  <button
                    key={id}
                    onClick={() =>
                      app.setState((st) => ({ settings: { ...st.settings, model: id } }))
                    }
                    style={{
                      padding: '6px 11px',
                      border: `1px solid ${id === settings.model ? '#bd5d3a' : '#e0d5c2'}`,
                      background: id === settings.model ? '#f3e7df' : '#fffefb',
                      borderRadius: 8,
                      ...S.mono,
                      fontSize: 11.5,
                      color: '#4a443d',
                    }}
                  >
                    {id}
                  </button>
                ))}
              </div>
            )}

            {modelsLoading && (
              <div
                className="sp-pulse"
                style={{
                  marginTop: 10,
                  fontSize: 12.5,
                  color: '#8a8175',
                  fontStyle: 'italic',
                  fontFamily: "'Newsreader', serif",
                }}
              >
                Fetching models…
              </div>
            )}
            {!!modelsError && !modelsLoading && (
              <div style={{ marginTop: 10, fontSize: 12.5, color: '#b06a3a' }}>{modelsError}</div>
            )}
          </div>

          <div>
            <label style={S.fieldLabel}>Reasoning effort</label>
            <div style={{ display: 'flex', gap: 7 }}>
              {REASONING_EFFORTS.map(([value, label]) => {
                const selected = (settings.reasoningEffort || '') === value;
                return (
                  <button
                    key={label}
                    aria-pressed={selected}
                    onClick={() =>
                      app.setState((st) => ({
                        settings: { ...st.settings, reasoningEffort: value },
                      }))
                    }
                    style={{
                      flex: 1,
                      padding: '8px 0',
                      border: `1px solid ${selected ? '#bd5d3a' : '#e0d5c2'}`,
                      background: selected ? '#f3e7df' : '#fffefb',
                      borderRadius: 8,
                      fontSize: 13,
                      fontWeight: selected ? 600 : 500,
                      color: '#4a443d',
                    }}
                  >
                    {label}
                  </button>
                );
              })}
            </div>
            <p style={{ margin: '8px 0 0', fontSize: 11.5, color: '#8a8175', lineHeight: 1.5 }}>
              How long a reasoning model thinks before answering. On the cluster it applies to
              gpt-oss (brainiac, and auto when it goes there); Default leaves it to the model.
            </p>
          </div>
        </div>

        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12,
            padding: '16px 24px',
            borderTop: '1px solid #ece4d5',
            position: 'sticky',
            bottom: 0,
            background: '#faf6ee',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12.5, color: '#8a8175' }}>
            <span
              style={{
                width: 8,
                height: 8,
                borderRadius: '50%',
                background: ready ? '#5b9a6b' : '#c98a3a',
              }}
            />
            {ready ? 'Ready to chat' : 'Provider not configured'}
          </div>
          <button
            className="sp-save"
            onClick={app.saveSettings}
            style={{
              padding: '11px 24px',
              border: 'none',
              background: '#bd5d3a',
              borderRadius: 11,
              fontSize: 14,
              fontWeight: 600,
              color: '#fff',
            }}
          >
            Save
          </button>
        </div>
      </div>
    </div>
  );
}
