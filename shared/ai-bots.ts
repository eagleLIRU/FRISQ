/**
 * Well-known AI-related crawler tokens used to read robots.txt policy.
 * This is a point-in-time list (vendors add and rename tokens); FRISQ reports directives it can read in
 * robots.txt, which is not proof of how any given AI product actually crawls or cites a site.
 */
export type AiBotPurpose = 'training' | 'search' | 'user-action' | 'other';

export interface AiBot {
  token: string;
  vendor: string;
  purpose: AiBotPurpose;
}

export const AI_BOTS: readonly AiBot[] = [
  { token: 'GPTBot', vendor: 'OpenAI', purpose: 'training' },
  { token: 'OAI-SearchBot', vendor: 'OpenAI', purpose: 'search' },
  { token: 'ChatGPT-User', vendor: 'OpenAI', purpose: 'user-action' },
  { token: 'ClaudeBot', vendor: 'Anthropic', purpose: 'training' },
  { token: 'Claude-SearchBot', vendor: 'Anthropic', purpose: 'search' },
  { token: 'Claude-User', vendor: 'Anthropic', purpose: 'user-action' },
  { token: 'anthropic-ai', vendor: 'Anthropic', purpose: 'training' },
  { token: 'PerplexityBot', vendor: 'Perplexity', purpose: 'search' },
  { token: 'Perplexity-User', vendor: 'Perplexity', purpose: 'user-action' },
  { token: 'Google-Extended', vendor: 'Google', purpose: 'training' },
  { token: 'Applebot-Extended', vendor: 'Apple', purpose: 'training' },
  { token: 'CCBot', vendor: 'Common Crawl', purpose: 'training' },
  { token: 'Bytespider', vendor: 'ByteDance', purpose: 'training' },
  { token: 'Meta-ExternalAgent', vendor: 'Meta', purpose: 'training' },
  { token: 'Amazonbot', vendor: 'Amazon', purpose: 'other' },
  { token: 'cohere-ai', vendor: 'Cohere', purpose: 'training' },
  { token: 'DuckAssistBot', vendor: 'DuckDuckGo', purpose: 'search' },
];

export const AI_BOT_LIST_AS_OF = '2026-10';
