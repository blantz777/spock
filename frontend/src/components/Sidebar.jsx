// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Brian Lantz

import React from 'react';
import { S } from '../styles.js';
import { matchesSearch } from '../chatApi.js';

/** Extracted from App: renders with the App instance's state and handlers. */
export default function Sidebar({ app }) {
  const { conversations, activeId, isMobile, settings, searchQuery } = app.state;
  const shown = conversations.filter((c) => matchesSearch(c, searchQuery));
  const style = isMobile
    ? {
        ...S.sidebarBase,
        position: 'fixed',
        zIndex: 40,
        top: 0,
        left: 0,
        bottom: 0,
        width: 282,
        boxShadow: '0 16px 50px rgba(42,37,33,0.22)',
      }
    : { ...S.sidebarBase, width: 250, flex: '0 0 250px', height: '100%' };

  return (
    <aside style={style}>
      <div style={S.brandRow}>
        <div style={S.brandTile}>
          <img
            src="./spock-logo.png"
            alt="Spock"
            style={{ width: '100%', height: '100%', objectFit: 'contain', padding: 1 }}
          />
        </div>
        <span style={S.brandName}>Spock</span>
      </div>

      <div style={{ padding: '4px 14px 12px' }}>
        <button className="sp-newchat" style={S.newChatBtn} onClick={app.newChat}>
          <span style={{ fontSize: 17, lineHeight: 1, color: '#bd5d3a', fontWeight: 500 }}>+</span>
          New chat
        </button>
      </div>

      <div className="spock-scroll" style={{ flex: 1, overflowY: 'auto', padding: '2px 10px 10px' }}>
        <div style={S.sectionLabel}>Conversations</div>
        {conversations.length > 0 && (
          <input
            type="search"
            aria-label="Search conversations"
            placeholder="Search titles and summaries"
            value={searchQuery}
            onChange={(e) => app.setState({ searchQuery: e.target.value })}
            onKeyDown={(e) => e.key === 'Escape' && app.setState({ searchQuery: '' })}
            style={S.searchInput}
          />
        )}
        {shown.map((c) => {
          const isEditing = app.state.editingConvId === c.id;
          return (
            <div
              key={c.id}
              className="sp-conv"
              onClick={() => !isEditing && app.selectConv(c.id)}
              title={c.summary || undefined}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 6,
                padding: '9px 10px',
                borderRadius: 9,
                fontSize: 13.5,
                marginBottom: 2,
                cursor: isEditing ? 'default' : 'pointer',
                color: '#3a352f',
                background: c.id === activeId ? '#efe7d6' : 'none',
                fontWeight: c.id === activeId ? 500 : 400,
              }}
            >
              {isEditing ? (
                <input
                  autoFocus
                  value={app.state.editingTitleText}
                  onClick={(e) => e.stopPropagation()}
                  onChange={(e) => app.setState({ editingTitleText: e.target.value })}
                  onBlur={app.commitRenameConv}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') app.commitRenameConv();
                    if (e.key === 'Escape') app.cancelRenameConv();
                  }}
                  style={{
                    flex: 1,
                    minWidth: 0,
                    font: 'inherit',
                    color: 'inherit',
                    background: '#fffefb',
                    border: '1px solid #bd5d3a',
                    borderRadius: 6,
                    padding: '2px 6px',
                    outline: 'none',
                  }}
                />
              ) : (
                <span
                  onDoubleClick={(e) => app.startRenameConv(c.id, c.title, e)}
                  style={{
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                    flex: 1,
                  }}
                >
                  {c.title || 'New chat'}
                </span>
              )}
              {!isEditing && (
                <button
                  className="sp-rename"
                  onClick={(e) => app.startRenameConv(c.id, c.title, e)}
                  title="Rename"
                  style={{
                    border: 'none',
                    background: 'none',
                    color: '#b8ac9a',
                    fontSize: 12,
                    lineHeight: 1,
                    padding: '4px 6px',
                    borderRadius: 6,
                    opacity: 0.7,
                    transition: 'background-color .15s, color .15s',
                  }}
                >
                  ✎
                </button>
              )}
              {!isEditing && (
                <button
                  className="sp-del"
                  onClick={(e) => app.deleteConv(c.id, c.title, e)}
                  title="Delete"
                  style={{
                    border: 'none',
                    background: 'none',
                    color: '#b8ac9a',
                    fontSize: 15,
                    lineHeight: 1,
                    padding: '4px 6px',
                    borderRadius: 6,
                    opacity: 0.7,
                    transition: 'background-color .15s, color .15s',
                  }}
                >
                  ×
                </button>
              )}
            </div>
          );
        })}
        {conversations.length > 0 && shown.length === 0 && (
          <div style={S.sidebarNote}>No conversation matches.</div>
        )}
        {conversations.length === 0 && (
          <div
            style={{
              padding: '10px 8px',
              color: '#8a8175',
              fontSize: 13,
              fontStyle: 'italic',
              fontFamily: "'Newsreader', serif",
            }}
          >
            No conversations yet.
          </div>
        )}
      </div>

      <div
        style={{
          borderTop: '1px solid #ece4d5',
          padding: '12px 14px',
          display: 'flex',
          flexDirection: 'column',
          gap: 9,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '0 4px' }}>
          <span
            style={{
              width: 7,
              height: 7,
              borderRadius: '50%',
              background: app.isConfigured() ? '#5b9a6b' : '#c98a3a',
              flex: '0 0 auto',
            }}
          />
          <span
            style={{
              fontSize: 12,
              color: '#8a8175',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}
          >
            {app.preset().label} · {settings.model || 'no model'}
          </span>
        </div>
        <button
          className="sp-settings-btn"
          onClick={() => app.setState({ showPulls: true, sidebarOpen: false })}
          style={{
            width: '100%',
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            padding: '9px 12px',
            background: 'none',
            border: '1px solid #e6dfd1',
            borderRadius: 9,
            fontSize: 13,
            fontWeight: 500,
            color: '#4a443d',
          }}
        >
          <span style={{ fontSize: 14 }}>⑂</span> git-agent pull requests
        </button>
        <button
          className="sp-settings-btn"
          onClick={() =>
            app.setState({
              showSettings: true,
              sidebarOpen: false,
              modelsError: '',
              settingsPrompt: false,
            })
          }
          style={{
            width: '100%',
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            padding: '9px 12px',
            background: 'none',
            border: '1px solid #e6dfd1',
            borderRadius: 9,
            fontSize: 13,
            fontWeight: 500,
            color: '#4a443d',
          }}
        >
          <span style={{ fontSize: 14 }}>⚙</span> Settings
        </button>
      </div>
    </aside>
  );
}
