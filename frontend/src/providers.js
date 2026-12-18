// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Brian Lantz

// Provider presets — every entry is an OpenAI-compatible /v1 endpoint.
export const PRESETS = {
  openai: {
    label: 'OpenAI',
    hint: 'Cloud API',
    baseUrl: 'https://api.openai.com/v1',
    model: 'gpt-4o-mini',
    needsKey: true,
  },
  groq: {
    label: 'Groq',
    hint: 'Cloud API',
    baseUrl: 'https://api.groq.com/openai/v1',
    model: 'llama-3.3-70b-versatile',
    needsKey: true,
  },
  ollama: {
    // Base URL overridden at startup from /api/config (cluster.router.url) — see presetBaseUrl.
    label: 'Cluster',
    hint: 'Local router · no key',
    baseUrl: 'http://defiant.blantz.net:8080/v1',
    model: 'auto',
    needsKey: false,
  },
  custom: {
    label: 'Custom',
    hint: 'Any endpoint',
    baseUrl: 'http://defiant.blantz.net:8080/v1',
    model: '',
    needsKey: false,
  },
};

// Presets that point at the cluster router, whose address comes from /api/config at startup.
const CLUSTER_PRESETS = new Set(['ollama', 'custom']);

/** Whether a provider key talks to the cluster router (which understands metadata.project). */
export function isClusterProvider(provider) {
  return CLUSTER_PRESETS.has(provider);
}

/**
 * The base URL a preset starts with: the cluster router's (from /api/config) for the Cluster and
 * Custom presets once it is known, otherwise the preset's built-in one.
 */
export function presetBaseUrl(key, clusterBaseUrl) {
  return clusterBaseUrl && CLUSTER_PRESETS.has(key) ? clusterBaseUrl : PRESETS[key].baseUrl;
}

export const DEFAULT_SETTINGS = {
  provider: 'openai',
  baseUrl: PRESETS.openai.baseUrl,
  apiKey: '',
  model: PRESETS.openai.model,
  reasoningEffort: '',
};

/**
 * Reasoning effort choices, sent as OpenAI's `reasoning_effort`; '' sends none (the model's or the
 * router's own). On the cluster it reaches gpt-oss (brainiac, and auto when it routes there).
 */
export const REASONING_EFFORTS = [
  ['', 'Default'],
  ['low', 'Low'],
  ['medium', 'Medium'],
  ['high', 'High'],
];

export const SUGGESTIONS = [
  'Explain the Vulcan nerve pinch, scientifically',
  'Write a haiku about pure logic',
  'What does IDIC stand for',
  'Draft a calm reply to a tense email',
];

export function formatDuration(seconds) {
  if (seconds == null) return '';
  return seconds < 10 ? `${seconds.toFixed(1)}s` : `${Math.round(seconds)}s`;
}

export function formatUsage(u) {
  if (!u) return '';
  const inTok = u.prompt_tokens || 0;
  const outTok = u.completion_tokens || 0;
  const total = u.total_tokens || inTok + outTok;
  return `${inTok} in · ${outTok} out · ${total} tok`;
}
