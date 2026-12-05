/**
 * Diff analysis and code change understanding.
 *
 * Parses the unified diff and extracts meaningful change descriptions
 * to feed into requirement-to-code analysis.
 */
export interface CodeChange {
  filePath: string;
  changeType: 'added' | 'modified' | 'deleted' | 'renamed';
  additions: number;
  deletions: number;
  hunks: DiffHunk[];
  language?: string;
}

export interface DiffHunk {
  oldStart: number;
  oldLines: number;
  newStart: number;
  newLines: number;
  lines: DiffLine[];
}

export interface DiffLine {
  type: 'context' | 'addition' | 'deletion';
  content: string;
  lineNumber?: number;
}

/** Parse unified diff into structured representation. */
export function parseDiff(diffText: string): CodeChange[] {
  const changes: CodeChange[] = [];
  // Simple parser - real implementation would be more robust
  const fileSections = diffText.split('diff --git ').slice(1);

  for (const section of fileSections) {
    const lines = section.split('\n');
    const header = lines[0];
    const match = header.match(/a\/(.+) b\/(.+)/);
    if (!match) continue;

    const filePath = match[2];
    const hunks: DiffHunk[] = [];

    // Very basic parsing for demonstration
    const codeChange: CodeChange = {
      filePath,
      changeType: 'modified',
      additions: 0,
      deletions: 0,
      hunks,
    };

    changes.push(codeChange);
  }

  return changes;
}

/** Summarize code changes in human-readable form. */
export function summarizeChanges(changes: CodeChange[]): string {
  return changes
    .map(c => `${c.changeType}: ${c.filePath} (+${c.additions}/-${c.deletions})`)
    .join('\n');
}
