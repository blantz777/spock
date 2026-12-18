// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Brian Lantz

import React from 'react';
import { S } from '../styles.js';
import { formatDuration } from '../providers.js';
import { changedFiles, filesBefore, refence } from '../diffs.js';
import ChangedFiles from './ChangedFiles.jsx';
import { isClusterProvider } from '../providers.js';

/** Extracted from App: renders with the App instance's state and handlers. */
/**
 * Thumbs up or down on an answer the router can tie to its request, then an optional note
 * (spock#12). The vote is kept with the chat and sent to the router's feedback log.
 */
export function Feedback({ m, onRate }) {
  const [noting, setNoting] = React.useState(false);
  const [note, setNote] = React.useState(m.feedbackNote || '');
  const vote = (rating) => {
    onRate(rating, m.feedback === rating ? note : '');
    setNoting(rating === 'down' && !m.feedbackNote);
  };
  const thumb = (rating, label, glyph) => (
    <button
      className="sp-quiet"
      aria-label={label}
      aria-pressed={m.feedback === rating}
      title={label}
      style={{ ...S.quietBtn, opacity: m.feedback && m.feedback !== rating ? 0.4 : 1 }}
      onClick={() => vote(rating)}
    >
      {glyph}
    </button>
  );
  return (
    <span style={{ display: 'inline-flex', gap: 10, alignItems: 'center' }}>
      {thumb('up', 'Good answer', '👍')}
      {thumb('down', 'Bad answer', '👎')}
      {m.feedback && !noting && (
        <button className="sp-quiet" style={S.quietBtn} onClick={() => setNoting(true)}>
          {m.feedbackNote ? 'Edit note' : 'Add a note'}
        </button>
      )}
      {noting && (
        <form
          style={{ display: 'inline-flex', gap: 6 }}
          onSubmit={(e) => {
            e.preventDefault();
            onRate(m.feedback || 'down', note.trim());
            setNoting(false);
          }}
        >
          <input
            aria-label="Feedback note"
            placeholder="What was wrong? (optional)"
            value={note}
            maxLength={2000}
            onChange={(e) => setNote(e.target.value)}
            style={{ fontSize: 12.5, padding: '2px 6px', minWidth: 200 }}
          />
          <button className="sp-quiet" style={S.quietBtn} type="submit">
            Send
          </button>
        </form>
      )}
    </span>
  );
}

/** Reads the answer aloud through the cluster router, or stops it (cluster-build#19). */
export function Speak({ speaking, onSpeak }) {
  const label = speaking ? 'Stop reading' : 'Read aloud';
  return (
    <button
      className="sp-quiet"
      aria-label={label}
      aria-pressed={speaking}
      title={label}
      style={S.quietBtn}
      onClick={onSpeak}
    >
      {speaking ? '■ Stop' : '🔊'}
    </button>
  );
}

export default function AssistantMessage({ app, m, isLast, index }) {
  const { streaming, elapsed } = app.state;
  const messages = app.activeConv()?.messages || [];
  const known = filesBefore(messages, index);
  const changed = m.pending ? [] : changedFiles(m.content, known);
  const showLive = m.pending && streaming && isLast;
  const showActions = isLast && !streaming && !!m.content;
  const canRate = !m.pending && !!m.content && !!m.requestId;
  const speaking = app.state.speakingKey === `${app.state.activeId}:${index}`;
  // While an answer asked to be spoken streams in, ■ Stop shows already (spock#14).
  const canSpeak =
    (!m.pending || speaking) && !!m.content && isClusterProvider(app.state.settings.provider);
  const speak = canSpeak && <Speak speaking={speaking} onSpeak={() => app.speakAnswer(index)} />;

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
        onClosePull={app.closePull}
      />

      {(canRate || canSpeak) && !showActions && (
        <div style={{ display: 'flex', gap: 16, marginTop: 1, alignItems: 'center' }}>
          {speak}
          {canRate && (
            <Feedback m={m} onRate={(rating, note) => app.rateAnswer(index, rating, note)} />
          )}
        </div>
      )}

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
          {speak}
          {canRate && (
            <Feedback m={m} onRate={(rating, note) => app.rateAnswer(index, rating, note)} />
          )}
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
