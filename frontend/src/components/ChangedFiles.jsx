import React, { useState } from 'react';
import { S } from '../styles.js';
import { diffStats, sideBySide } from '../diffs.js';

const ROW_BG = { change: null, del: '#f8e3dc', add: '#e2efd9', same: null };

/** One side of a diff row: line number and text, tinted by the row's kind. */
function Cell({ cell, tint }) {
  return (
    <>
      <td style={S.diffNum}>{cell ? cell.n : ''}</td>
      <td style={{ ...S.diffText, background: cell ? tint : '#f1ece2' }}>{cell ? cell.text : ''}</td>
    </>
  );
}

/** A file's before/after side by side, unchanged stretches folded. */
export function SideBySideDiff({ rows }) {
  return (
    <div style={S.diffScroll}>
      <table style={S.diffTable}>
        <tbody>
          {rows.map((row, i) =>
            row.kind === 'skip' ? (
              <tr key={i}>
                <td colSpan={4} style={S.diffSkip}>
                  ⋯ {row.count} unchanged line{row.count === 1 ? '' : 's'}
                </td>
              </tr>
            ) : (
              <tr key={i} data-kind={row.kind}>
                <Cell cell={row.left} tint={row.kind === 'change' ? '#f8e3dc' : ROW_BG[row.kind]} />
                <Cell cell={row.right} tint={row.kind === 'change' ? '#e2efd9' : ROW_BG[row.kind]} />
              </tr>
            ),
          )}
        </tbody>
      </table>
    </div>
  );
}

const BUILD = { passed: 'build passed', failed: 'build FAILED', skipped: 'build check skipped' };

/** The outcome of an apply that opened a pull request: its link, the build check, and Close. */
function PullResult({ result, onClosePull }) {
  const [state, setState] = useState(null); // null | 'working' | 'done' | error message
  return (
    <div role="status" style={{ fontSize: 12.5, color: '#4a443d' }}>
      {state === 'done' ? 'Closed' : 'Opened'} pull request{' '}
      <a href={result.url} target="_blank" rel="noreferrer">
        #{result.pr}
      </a>{' '}
      · {BUILD[result.build] || result.build}
      {state !== 'done' && (
        <button
          className="sp-quiet"
          style={{ ...S.quietBtn, marginLeft: 12 }}
          disabled={state === 'working'}
          onClick={async () => {
            setState('working');
            try {
              await onClosePull(result.pr);
              setState('done');
            } catch (err) {
              setState(err.message);
            }
          }}
        >
          {state === 'working' ? 'Closing…' : 'Close pull request'}
        </button>
      )}
      {!!state && state !== 'working' && state !== 'done' && (
        <div role="alert" style={S.composerNote}>
          {state}
        </div>
      )}
      {!!result.buildOutput && (
        <details style={{ marginTop: 6 }}>
          <summary>Build output</summary>
          <pre style={{ ...S.mono, fontSize: 11.5, whiteSpace: 'pre-wrap' }}>{result.buildOutput}</pre>
        </details>
      )}
    </div>
  );
}

/** The outcome of an apply: its pull request, or the pushed branch and build check, or why it failed. */
function ApplyResult({ result, onDiscard, onClosePull }) {
  const [discard, setDiscard] = useState(null); // null | 'working' | 'done' | error message
  if (result.error) {
    return (
      <div role="alert" style={S.composerNote}>
        {result.error}
      </div>
    );
  }
  if (result.pr) {
    return <PullResult result={result} onClosePull={onClosePull} />;
  }
  const build = BUILD;
  return (
    <div role="status" style={{ fontSize: 12.5, color: '#4a443d' }}>
      {discard === 'done' ? 'Discarded' : 'Pushed'} <span style={S.mono}>{result.branch}</span> ·{' '}
      {build[result.build] || result.build}
      {discard !== 'done' && (
        <button
          className="sp-quiet"
          style={{ ...S.quietBtn, marginLeft: 12 }}
          disabled={discard === 'working'}
          onClick={async () => {
            setDiscard('working');
            try {
              await onDiscard(result.branch);
              setDiscard('done');
            } catch (err) {
              setDiscard(err.message);
            }
          }}
        >
          {discard === 'working' ? 'Discarding…' : 'Discard branch'}
        </button>
      )}
      {!!discard && discard !== 'working' && discard !== 'done' && (
        <div role="alert" style={S.composerNote}>
          {discard}
        </div>
      )}
      {!!result.prError && (
        <div role="alert" style={S.composerNote}>
          No pull request: {result.prError}
        </div>
      )}
      {!!result.buildOutput && (
        <details style={{ marginTop: 6 }}>
          <summary>Build output</summary>
          <pre style={{ ...S.mono, fontSize: 11.5, whiteSpace: 'pre-wrap' }}>{result.buildOutput}</pre>
        </details>
      )}
    </div>
  );
}

/**
 * The files an answer changes, each with its +/− counts and a Diff toggle. In a project, "Apply to
 * branch" commits them all to a new proposal branch — when each was attached from the project's
 * repo (so its blob id is known).
 */
export default function ChangedFiles({ files, project, onApply, onDiscard, onClosePull }) {
  const [open, setOpen] = useState(() => new Set());
  const [applying, setApplying] = useState(false);
  const [result, setResult] = useState(null);
  if (!files.length) return null;
  const canApply = !!project && files.every((f) => f.blob);
  const apply = async () => {
    setApplying(true);
    setResult(null);
    try {
      setResult(await onApply(files));
    } catch (err) {
      setResult({ error: err.message });
    } finally {
      setApplying(false);
    }
  };
  const toggle = (path) =>
    setOpen((prev) => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });

  return (
    <div style={S.changedFiles}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
        <div style={S.changedTitle}>Changed files</div>
        <div style={{ flex: 1 }} />
        {!!project && (
          <button
            style={canApply && !applying ? S.primaryBtn : { ...S.primaryBtn, opacity: 0.5 }}
            disabled={!canApply || applying}
            title={
              canApply
                ? `Commit these files to a new branch off ${project.branch}`
                : 'Attach the files from the project repo (Repo file) to apply them'
            }
            onClick={apply}
          >
            {applying ? 'Applying…' : 'Apply to branch'}
          </button>
        )}
      </div>
      {!!result && (
        <ApplyResult
          key={result.branch || 'error'}
          result={result}
          onDiscard={onDiscard}
          onClosePull={onClosePull}
        />
      )}
      {files.map((f) => {
        const rows = sideBySide(f.before, f.after);
        const { added, removed } = diffStats(rows);
        const isOpen = open.has(f.path);
        return (
          <div key={f.path}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <span style={{ ...S.mono, fontSize: 12.5 }}>{f.path}</span>
              <span style={{ ...S.mono, fontSize: 11.5, color: '#4f7a3a' }}>+{added}</span>
              <span style={{ ...S.mono, fontSize: 11.5, color: '#b4532f' }}>−{removed}</span>
              <div style={{ flex: 1 }} />
              <button
                className="sp-quiet"
                style={S.quietBtn}
                aria-expanded={isOpen}
                onClick={() => toggle(f.path)}
              >
                {isOpen ? 'Hide diff' : 'Diff'}
              </button>
            </div>
            {isOpen && <SideBySideDiff rows={rows} />}
          </div>
        );
      })}
    </div>
  );
}
