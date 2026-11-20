import React from 'react';
import { S } from '../styles.js';
import { formatDuration } from '../providers.js';
import { changedFiles, filesBefore, refence } from '../diffs.js';
import ChangedFiles from './ChangedFiles.jsx';

/** Extracted from App: renders with the App instance's state and handlers. */
export default function AssistantMessage({ app, m, isLast, index }) {
  const { streaming, elapsed } = app.state;
  const messages = app.activeConv()?.messages || [];
  const known = filesBefore(messages, index);
  const changed = m.pending ? [] : changedFiles(m.content, known);
  const showLive = m.pending && streaming && isLast;
  const showActions = isLast && !streaming && !!m.content;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 11 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
        <div style={S.speaker}>Spock</div>
        {showLive && (
          <span className="sp-pulse" style={{ ...S.mono, fontSize: 10.5, color: '#c4b9a6' }}>
            {formatDuration(elapsed / 1000)}
          </span>
        )}
      </div>

      {m.pending && !m.content && (
        <div
          className="sp-pulse"
          style={{
            fontFamily: "'Newsreader', serif",
            fontStyle: 'italic',
            fontSize: 16,
            color: '#8a8175',
          }}
        >
          Reasoning…
        </div>
      )}

      {app.renderMarkdown(refence(m.content, known))}

      <ChangedFiles
        files={changed}
        project={app.currentProject()}
        onApply={app.applyChanges}
        onDiscard={app.discardBranch}
        onClosePull={app.closePull}
      />

      {showActions && (
        <div style={{ display: 'flex', gap: 16, marginTop: 1, alignItems: 'center' }}>
          <button className="sp-quiet" style={S.quietBtn} onClick={app.regenerate}>
            ↻ Regenerate
          </button>
          <button
            className="sp-quiet"
            style={S.quietBtn}
            onClick={() => navigator.clipboard?.writeText(m.content)}
          >
            Copy
          </button>
          {m.duration != null && (
            <span style={{ ...S.mono, fontSize: 11.5, color: '#c4b9a6', marginLeft: 'auto' }}>
              {formatDuration(m.duration)}
            </span>
          )}
        </div>
      )}
    </div>
  );
}
