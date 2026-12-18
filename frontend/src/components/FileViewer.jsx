// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Brian Lantz

import React from 'react';
import hljs from 'highlight.js';
import { S } from '../styles.js';
import { formatSize, languageFor } from '../attachments.js';

/** The file's lines as highlighted HTML (hljs escapes the text), one string per line. */
function highlightedLines(path, content) {
  const lang = languageFor(path);
  const language = hljs.getLanguage(lang) ? lang : 'plaintext';
  const html = hljs.highlight(content.replace(/\n$/, ''), { language, ignoreIllegals: true }).value;
  return html.split('\n');
}

/** A read-only view of an attached file: path, size, and the text with line numbers. */
export default function FileViewer({ file, onClose }) {
  const lines = highlightedLines(file.path, file.content);
  return (
    <div style={S.modalScrim} onClick={onClose}>
      <div
        role="dialog"
        aria-label={`View ${file.path}`}
        tabIndex={-1}
        ref={(el) => el?.focus()}
        onKeyDown={(e) => e.key === 'Escape' && onClose()}
        onClick={(e) => e.stopPropagation()}
        style={{ ...S.modal, ...S.dialogBody, width: 860, display: 'flex', flexDirection: 'column' }}
      >
        <div style={{ display: 'flex', alignItems: 'baseline', gap: 10, marginBottom: 10 }}>
          <div style={{ ...S.mono, fontSize: 13.5, fontWeight: 600, wordBreak: 'break-all' }}>
            {file.path}
          </div>
          <span style={{ color: '#8a8175', fontSize: 11.5, whiteSpace: 'nowrap' }}>
            {formatSize(file.content.length)} · {lines.length} line{lines.length === 1 ? '' : 's'}
            {file.blob ? ` · ${file.blob.slice(0, 8)}` : ''} · read-only
          </span>
          <div style={{ flex: 1 }} />
          <button style={S.quietBtn} onClick={onClose}>
            Close
          </button>
        </div>
        <div className="spock-scroll" style={S.viewerScroll}>
          <table style={S.diffTable}>
            <tbody>
              {lines.map((html, i) => (
                <tr key={i}>
                  <td style={S.viewerNum}>{i + 1}</td>
                  {/* hljs output: the file's text is escaped, only its <span>s are markup. */}
                  <td className="hljs" style={S.diffText} dangerouslySetInnerHTML={{ __html: html || ' ' }} />
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
