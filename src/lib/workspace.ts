import { WORKSPACE_KEY_RE } from '../../shared/constants';

/**
 * Workspace key: a random 256-bit secret kept in this browser. The server stores only its SHA-256 hash and uses it to
 * scope history. It is not an account: clearing site data loses access unless you saved the key (Settings).
 */

const STORAGE_KEY = 'webdoc.workspaceKey.v1';
let memoryKey: string | null = null;
let persistent = true;

function generate(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  let bin = '';
  bytes.forEach((b) => (bin += String.fromCharCode(b)));
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function getWorkspaceKey(): string {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (stored && WORKSPACE_KEY_RE.test(stored)) {
      memoryKey = stored;
      return stored;
    }
  } catch {
    persistent = false;
  }
  if (memoryKey) return memoryKey;
  const fresh = generate();
  memoryKey = fresh;
  try {
    localStorage.setItem(STORAGE_KEY, fresh);
  } catch {
    persistent = false;
  }
  return fresh;
}

export function isKeyPersistent(): boolean {
  getWorkspaceKey();
  return persistent;
}

/** Replaces the workspace key (import from another browser, or start fresh). Returns false if the key is malformed. */
export function setWorkspaceKey(key: string): boolean {
  const k = key.trim();
  if (!WORKSPACE_KEY_RE.test(k)) return false;
  memoryKey = k;
  try {
    localStorage.setItem(STORAGE_KEY, k);
    persistent = true;
  } catch {
    persistent = false;
  }
  return true;
}

export function newWorkspaceKey(): string {
  const k = generate();
  setWorkspaceKey(k);
  return k;
}

export function maskKey(key: string): string {
  return `${key.slice(0, 4)}${'•'.repeat(12)}${key.slice(-4)}`;
}
