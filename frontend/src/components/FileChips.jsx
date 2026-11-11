import React from 'react';
import { S } from '../styles.js';
import { formatSize } from '../attachments.js';

/** Attached text files as chips (path and size); with {@code onRemove}, each gets a × button. */
export default function FileChips({ files, onRemove, align = 'flex-start' }) {
  if (!files?.length) return null;
  return (
    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', justifyContent: align }}>
      {files.map((f, i) => (
        <span key={f.path} style={S.fileChip} title={f.path}>
          <span style={{ ...S.mono, fontSize: 12 }}>{f.path.split('/').pop()}</span>
          <span style={{ color: '#8a8175', fontSize: 11 }}>{formatSize(f.content.length)}</span>
          {onRemove && (
            <button
              aria-label={`Remove ${f.path}`}
              onClick={() => onRemove(i)}
              style={S.fileChipRemove}
            >
              ×
            </button>
          )}
        </span>
      ))}
    </div>
  );
}
