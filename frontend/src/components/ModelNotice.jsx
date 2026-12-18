// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Brian Lantz

import React from 'react';
import { S } from '../styles.js';
import { PRESETS } from '../providers.js';

const label = (provider) => PRESETS[provider]?.label || provider;

/** Above the composer: the opened chat used a model on another provider than the current one. */
export default function ModelNotice({ app }) {
  const { modelNotice, settings } = app.state;
  return (
    <div role="status" style={S.modelNotice}>
      <span>
        This chat used <span style={S.mono}>{modelNotice.model}</span> on{' '}
        {label(modelNotice.provider)}; you're on {label(settings.provider)}.
      </span>
      <div style={{ flex: 1 }} />
      <button style={S.primaryBtn} onClick={app.switchToNoticeModel}>
        Switch
      </button>
      <button style={S.quietBtn} onClick={app.dismissModelNotice}>
        Keep current
      </button>
    </div>
  );
}
