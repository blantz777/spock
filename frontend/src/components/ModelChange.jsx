// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Brian Lantz

import React from 'react';
import { S } from '../styles.js';

/** A note in the conversation where the model changes. Display only: it is never sent. */
export default function ModelChange({ from, to }) {
  return (
    <div role="note" style={S.modelChange}>
      <span style={S.modelChangeRule} />
      <span>
        Model changed: <span style={S.mono}>{from}</span> → <span style={S.mono}>{to}</span>
      </span>
      <span style={S.modelChangeRule} />
    </div>
  );
}
