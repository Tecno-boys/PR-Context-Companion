/**
 * Deterministic Jira issue-key discovery from trusted PR metadata.
 *
 * Keys are never inferred by a model. Each candidate records every place it
 * was found. Candidates are *unverified* until Jira confirms them: strings like
 * `UTF-8` match the key pattern, so the orchestrator looks each key up and
 * reports the ones Jira does not recognize.
 */
import type { IssueKeySource } from '../shared/types';
import { isValidIssueKey } from '../integrations/jira/normalize';

export interface KeyDiscoveryInput {
  title?: string;
  description?: string;
  sourceBranch?: string;
  commitMessages?: string[];
  manualKeys?: string[];
}

export interface DiscoveredKey {
  key: string;
  sources: IssueKeySource[];
}

/** Prefixes that look like project keys but are standards, encodings or release labels. */
const NOT_PROJECT_KEYS = new Set([
  'UTF', 'ISO', 'SHA', 'MD', 'HTTP', 'HTTPS', 'RFC', 'CVE', 'CWE', 'TLS', 'SSL', 'AES', 'RSA', 'ES', 'IPV',
  'RELEASE', 'HOTFIX', 'FEATURE', 'BUGFIX', 'SPRINT', 'VERSION', 'PYTHON', 'NODE', 'JAVA', 'GPT', 'X', 'V',
]);

const TEXT_KEY = /(?<![A-Za-z0-9_-])([A-Z][A-Z0-9_]{1,9}-\d{1,9})(?![A-Za-z0-9_])/g;
const BRANCH_KEY = /(?<![A-Za-z0-9])([A-Za-z][A-Za-z0-9_]{1,9})-(\d{1,9})(?![A-Za-z0-9])/g;

function keysInText(text: string | undefined): string[] {
  if (!text) return [];
  const found: string[] = [];
  for (const match of text.matchAll(TEXT_KEY)) {
    const key = match[1];
    if (!NOT_PROJECT_KEYS.has(key.split('-')[0])) found.push(key);
  }
  return found;
}

function keysInBranch(branch: string | undefined): string[] {
  if (!branch) return [];
  const found: string[] = [];
  for (const match of branch.matchAll(BRANCH_KEY)) {
    const project = match[1].toUpperCase();
    if (!NOT_PROJECT_KEYS.has(project)) found.push(`${project}-${match[2]}`);
  }
  return found;
}

export function discoverIssueKeys(input: KeyDiscoveryInput): DiscoveredKey[] {
  const byKey = new Map<string, Set<IssueKeySource>>();
  const add = (key: string, source: IssueKeySource) => {
    if (!isValidIssueKey(key)) return;
    if (!byKey.has(key)) byKey.set(key, new Set());
    byKey.get(key)!.add(source);
  };

  // Insertion order is priority order: reviewer's explicit choice, then the most deliberate metadata.
  for (const raw of input.manualKeys ?? []) add(raw.trim().toUpperCase(), 'manual');
  for (const key of keysInText(input.title)) add(key, 'pr-title');
  for (const key of keysInBranch(input.sourceBranch)) add(key, 'source-branch');
  for (const key of keysInText(input.description)) add(key, 'pr-description');
  for (const message of input.commitMessages ?? []) {
    for (const key of keysInText(message)) add(key, 'commit-message');
  }

  return [...byKey.entries()].map(([key, sources]) => ({ key, sources: [...sources] }));
}