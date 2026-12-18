// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Brian Lantz

import React, { useEffect, useState } from 'react';
import { S } from '../styles.js';
import { repoJson } from '../chatApi.js';
import {
  PULLS_PATH,
  checksText,
  closePullRequest,
  revisePullRequest,
  waitsOnYou,
} from '../pulls.js';

const dangerBtn = { ...S.primaryBtn, background: '#a8442a' };

/**
 * Lists git-agent's open pull requests in every repo. Each row opens the pull request in Forgejo,
 * asks git-agent for a revision (a /git-agent comment it answers on the pull request), or closes it
 * unmerged, which also deletes its branch. Merging happens in Forgejo.
 */
export default function PullsDialog({ onClose }) {
  const [pulls, setPulls] = useState(null);
  const [errors, setErrors] = useState([]);
  const [error, setError] = useState('');
  const [confirm, setConfirm] = useState(null); // "repo#number" awaiting confirmation
  const [revising, setRevising] = useState(null); // "repo#number" with the text box open
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(null); // "repo#number" being closed or revised
  const [notes, setNotes] = useState({}); // "repo#number" → { error } | { message }

  useEffect(() => {
    let live = true;
    fetch(PULLS_PATH)
      .then(repoJson)
      .then(
        (body) => {
          if (!live) return;
          setPulls(body.pulls || []);
          setErrors(body.errors || []);
        },
        (err) => live && setError(err.message),
      );
    return () => {
      live = false;
    };
  }, []);

  const act = async (key, request, done) => {
    setBusy(key);
    try {
      const body = await repoJson(await fetch(...request));
      done(body);
    } catch (err) {
      setNotes((n) => ({ ...n, [key]: { error: err.message } }));
    } finally {
      setBusy(null);
    }
  };

  const close = (p, key) => {
    setConfirm(null);
    act(key, closePullRequest(p.repo, p.number), () =>
      setPulls((ps) => ps.filter((x) => !(x.repo === p.repo && x.number === p.number))),
    );
  };

  const revise = (p, key) => {
    const instructions = text.trim();
    if (!instructions) return;
    act(key, revisePullRequest(p.repo, p.number, instructions), (body) => {
      setRevising(null);
      setText('');
      setNotes((n) => ({ ...n, [key]: { message: body.message } }));
    });
  };

  const repos = [...new Set((pulls || []).map((p) => p.repo))];

  return (
    <div style={S.modalScrim} onClick={onClose}>
      <div
        role="dialog"
        aria-label="git-agent pull requests"
        onClick={(e) => e.stopPropagation()}
        style={{
          ...S.modal,
          ...S.dialogBody,
          width: 640,
          maxHeight: '80vh',
          display: 'flex',
          flexDirection: 'column',
        }}
      >
        <div style={S.dialogTitle}>git-agent pull requests</div>
        <p style={S.dialogHint}>
          Open pull requests git-agent made: from issues, Apply, fix_issue and the rest. Review and
          merge them in Forgejo; ask for a revision or close one here.
        </p>
        <div className="spock-scroll" style={{ overflowY: 'auto', flex: 1, minHeight: 60 }}>
          {!pulls && !error && <div style={S.dialogHint}>Loading…</div>}
          {!!error && (
            <div role="alert" style={S.composerNote}>
              {error}
            </div>
          )}
          {errors.map((e) => (
            <div key={e.repo} role="alert" style={S.composerNote}>
              {e.repo}: {e.error}
            </div>
          ))}
          {pulls && pulls.length === 0 && (
            <div style={{ ...S.dialogHint, fontStyle: 'italic' }}>No open git-agent pull requests.</div>
          )}
          {repos.map((repo) => (
            <section key={repo} aria-label={repo} style={{ marginBottom: 14 }}>
              <div style={{ ...S.sectionLabel, padding: '6px 0 4px' }}>{repo}</div>
              {pulls
                .filter((p) => p.repo === repo)
                .map((p) => {
                  const key = `${p.repo}#${p.number}`;
                  const note = notes[key];
                  return (
                    <div
                      key={key}
                      role="listitem"
                      aria-label={key}
                      style={{ padding: '8px 0', borderTop: '1px solid #ece4d5' }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <a href={p.url} target="_blank" rel="noreferrer" style={{ fontSize: 13.5 }}>
                            #{p.number} {p.title}
                          </a>
                          <div style={{ fontSize: 12, color: '#8a8175', marginTop: 2 }}>
                            into {p.base} · {checksText(p.checks)}
                            {waitsOnYou(p) ? ' · waits on you' : ''}
                          </div>
                        </div>
                        {confirm === key ? (
                          <>
                            <button style={S.quietBtn} onClick={() => setConfirm(null)}>
                              Keep
                            </button>
                            <button style={dangerBtn} onClick={() => close(p, key)}>
                              Close pull request
                            </button>
                          </>
                        ) : (
                          <>
                            <button
                              style={S.quietBtn}
                              disabled={busy === key}
                              onClick={() => setRevising(revising === key ? null : key)}
                            >
                              Revise
                            </button>
                            <button
                              style={S.quietBtn}
                              disabled={busy === key}
                              onClick={() => setConfirm(key)}
                            >
                              Close
                            </button>
                          </>
                        )}
                      </div>
                      {revising === key && (
                        <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
                          <textarea
                            aria-label={`What to change in ${key}`}
                            value={text}
                            onChange={(e) => setText(e.target.value)}
                            rows={2}
                            style={{ ...S.field, flex: 1 }}
                          />
                          <button
                            style={S.primaryBtn}
                            disabled={busy === key || !text.trim()}
                            onClick={() => revise(p, key)}
                          >
                            {busy === key ? 'Asking…' : 'Ask git-agent'}
                          </button>
                        </div>
                      )}
                      {!!note?.error && (
                        <div role="alert" style={S.composerNote}>
                          {note.error}
                        </div>
                      )}
                      {!!note?.message && (
                        <div role="status" style={{ fontSize: 12, color: '#4a443d', marginTop: 6 }}>
                          {note.message}
                        </div>
                      )}
                    </div>
                  );
                })}
            </section>
          ))}
        </div>
        <div style={S.dialogButtons}>
          <div style={{ flex: 1 }} />
          <button style={S.primaryBtn} onClick={onClose}>
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
