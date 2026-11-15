import React, { useEffect, useState } from 'react';
import { S } from '../styles.js';
import { discardRequest, repoJson } from '../chatApi.js';
import { BRANCHES_PATH, age, branchStatus, olderThan } from '../branches.js';

const AGES = [
  [0, 'Any age'],
  [7, 'Older than 7 days'],
  [30, 'Older than 30 days'],
];

const dangerBtn = { ...S.primaryBtn, background: '#a8442a' };

/**
 * Lists the branches git-agent pushed (Apply to branch, fix_issue, …) in every repo, oldest
 * first, each with a Delete button. git-agent deletes merged ones every night; unmerged ones stay
 * until they are deleted here or with Discard branch.
 */
export default function BranchesDialog({ onClose }) {
  const [repos, setRepos] = useState(null);
  const [error, setError] = useState('');
  const [days, setDays] = useState(0);
  const [confirm, setConfirm] = useState(null); // "repo:branch" awaiting confirmation
  const [busy, setBusy] = useState(null); // "repo:branch" being deleted
  const [rowErrors, setRowErrors] = useState({});

  useEffect(() => {
    let live = true;
    fetch(BRANCHES_PATH)
      .then(repoJson)
      .then(
        (body) => live && setRepos(body.repos || []),
        (err) => live && setError(err.message),
      );
    return () => {
      live = false;
    };
  }, []);

  const remove = async (repo, branch) => {
    const key = `${repo}:${branch}`;
    setConfirm(null);
    setBusy(key);
    try {
      await repoJson(await fetch(...discardRequest({ repo }, branch)));
      setRepos((rs) =>
        rs.map((r) =>
          r.repo === repo ? { ...r, branches: r.branches.filter((b) => b.branch !== branch) } : r,
        ),
      );
    } catch (err) {
      setRowErrors((e) => ({ ...e, [key]: err.message }));
    } finally {
      setBusy(null);
    }
  };

  const now = Date.now();
  const shown = (repos || [])
    .map((r) => ({ ...r, branches: (r.branches || []).filter((b) => olderThan(b, days, now)) }))
    .filter((r) => r.error || r.branches.length > 0);

  return (
    <div style={S.modalScrim} onClick={onClose}>
      <div
        role="dialog"
        aria-label="git-agent branches"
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
        <div style={S.dialogTitle}>git-agent branches</div>
        <p style={S.dialogHint}>
          Branches git-agent pushed: Apply to branch, fix_issue, add_unit_tests and the rest. Merged
          ones are deleted every night; the others stay until you delete them here.
        </p>
        <select
          aria-label="Age"
          value={days}
          onChange={(e) => setDays(Number(e.target.value))}
          style={{ ...S.field, width: 'auto', marginBottom: 10 }}
        >
          {AGES.map(([d, label]) => (
            <option key={d} value={d}>
              {label}
            </option>
          ))}
        </select>
        <div className="spock-scroll" style={{ overflowY: 'auto', flex: 1, minHeight: 60 }}>
          {!repos && !error && <div style={S.dialogHint}>Loading…</div>}
          {!!error && (
            <div role="alert" style={S.composerNote}>
              {error}
            </div>
          )}
          {repos && shown.length === 0 && (
            <div style={{ ...S.dialogHint, fontStyle: 'italic' }}>No git-agent branches.</div>
          )}
          {shown.map((r) => (
            <section key={r.repo} aria-label={r.repo} style={{ marginBottom: 14 }}>
              <div style={{ ...S.sectionLabel, padding: '6px 0 4px' }}>{r.repo}</div>
              {!!r.error && (
                <div role="alert" style={S.composerNote}>
                  {r.error}
                </div>
              )}
              {r.branches.map((b) => {
                const key = `${r.repo}:${b.branch}`;
                return (
                  <div
                    key={b.branch}
                    role="listitem"
                    aria-label={b.branch}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 12,
                      padding: '8px 0',
                      borderTop: '1px solid #ece4d5',
                    }}
                  >
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ ...S.mono, fontSize: 12.5, overflowWrap: 'anywhere' }}>
                        {b.branch}
                      </div>
                      <div style={{ fontSize: 12, color: '#8a8175', marginTop: 2 }}>
                        {age(b.date, now)} old · {branchStatus(b)}
                        {b.subject ? ` · ${b.subject}` : ''}
                      </div>
                      {!!rowErrors[key] && (
                        <div role="alert" style={S.composerNote}>
                          {rowErrors[key]}
                        </div>
                      )}
                    </div>
                    {confirm === key ? (
                      <>
                        <button style={S.quietBtn} onClick={() => setConfirm(null)}>
                          Keep
                        </button>
                        <button style={dangerBtn} onClick={() => remove(r.repo, b.branch)}>
                          Delete branch
                        </button>
                      </>
                    ) : (
                      <button
                        style={S.quietBtn}
                        disabled={busy === key}
                        onClick={() => setConfirm(key)}
                      >
                        {busy === key ? 'Deleting…' : 'Delete'}
                      </button>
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
