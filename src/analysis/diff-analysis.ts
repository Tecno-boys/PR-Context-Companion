/**
 * Diff analysis and code change understanding.
 *
 * Parses unified diff into structured representation for requirement-to-code
 * analysis. Supports added/modified/deleted/renamed files with hunks.
 */
export interface CodeChange {
  filePath: string;
  changeType: 'added' | 'modified' | 'deleted' | 'renamed';
  additions: number;
  deletions: number;
  hunks: DiffHunk[];
  language?: string;
  oldPath?: string; // only set for renames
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
  if (!diffText || !diffText.trim()) return [];

  const changes: CodeChange[] = [];
  const fileSections = diffText.split('\n').reduce<{ section: string[]; current: string[] }>((acc, line) => {
    if (line.startsWith('diff --git ') && acc.current.length > 0) {
      acc.section.push(acc.current.join('\n'));
      acc.current = [line];
    } else {
      acc.current.push(line);
    }
    return acc;
  }, { section: [], current: [] });

  // Handle last section
  const sections = [...fileSections.section];
  if (fileSections.current.length > 0) {
    sections.push(fileSections.current.join('\n'));
  }

  for (const section of sections) {
    const change = parseFileSection(section);
    if (change) changes.push(change);
  }

  return changes;
}

/** Parse a single file section from a unified diff. */
function parseFileSection(section: string): CodeChange | null {
  const lines = section.split('\n');
  const header = lines.find((l) => l.startsWith('diff --git '));
  if (!header) return null;

  // Parse paths from header: "diff --git a/path b/path"
  const headerMatch = header.match(/^diff --git a\/(.+) b\/(.+)$/);
  if (!headerMatch) return null;

  const oldPath = headerMatch[1];
  const newPath = headerMatch[2];

  // Detect new/deleted/renamed files
  const isNewFile = lines.some((l) => l.startsWith('new file mode'));
  const isDeletedFile = lines.some((l) => l.startsWith('deleted file mode'));
  const renameMatch = lines.find((l) => l.startsWith('rename '));
  const isRenamed = !!renameMatch;

  let changeType: CodeChange['changeType'] = 'modified';
  if (isNewFile) changeType = 'added';
  else if (isDeletedFile) changeType = 'deleted';
  else if (isRenamed) changeType = 'renamed';

  const filePath = changeType === 'deleted' ? oldPath : newPath;
  const language = detectLanguage(filePath);

  const hunks: DiffHunk[] = [];
  let additions = 0;
  let deletions = 0;

  let currentHunk: DiffHunk | null = null;
  let newLineNum = 0;
  let oldLineNum = 0;

  for (const line of lines) {
    // Hunk header: @@ -a,b +c,d @@
    const hunkMatch = line.match(/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/);
    if (hunkMatch) {
      if (currentHunk) {
        hunks.push(currentHunk);
      }
      oldLineNum = parseInt(hunkMatch[1], 10);
      newLineNum = parseInt(hunkMatch[3], 10);
      currentHunk = {
        oldStart: oldLineNum,
        oldLines: hunkMatch[2] ? parseInt(hunkMatch[2], 10) : 1,
        newStart: newLineNum,
        newLines: hunkMatch[4] ? parseInt(hunkMatch[4], 10) : 1,
        lines: [],
      };
      continue;
    }

    if (!currentHunk) continue;

    if (line.startsWith('+') && !line.startsWith('+++')) {
      currentHunk.lines.push({ type: 'addition', content: line.slice(1), lineNumber: newLineNum });
      newLineNum++;
      additions++;
    } else if (line.startsWith('-') && !line.startsWith('---')) {
      currentHunk.lines.push({ type: 'deletion', content: line.slice(1), lineNumber: oldLineNum });
      oldLineNum++;
      deletions++;
    } else if (line.startsWith(' ')) {
      currentHunk.lines.push({ type: 'context', content: line.slice(1), lineNumber: newLineNum });
      newLineNum++;
      oldLineNum++;
    }
    // Ignore other lines (file headers, index lines, etc.)
  }

  if (currentHunk) {
    hunks.push(currentHunk);
  }

  const change: CodeChange = {
    filePath,
    changeType,
    additions,
    deletions,
    hunks,
    language,
  };

  if (isRenamed) {
    change.oldPath = oldPath;
  }

  return change;
}

/** Detect programming language from file extension. */
function detectLanguage(filePath: string): string | undefined {
  const ext = filePath.split('.').pop()?.toLowerCase();
  const map: Record<string, string> = {
    ts: 'TypeScript',
    tsx: 'TypeScript',
    js: 'JavaScript',
    jsx: 'JavaScript',
    py: 'Python',
    java: 'Java',
    go: 'Go',
    rs: 'Rust',
    rb: 'Ruby',
    php: 'PHP',
    cs: 'C#',
    cpp: 'C++',
    c: 'C',
    h: 'C',
    hpp: 'C++',
    swift: 'Swift',
    kt: 'Kotlin',
    scala: 'Scala',
    sh: 'Shell',
    bash: 'Shell',
    yml: 'YAML',
    yaml: 'YAML',
    json: 'JSON',
    md: 'Markdown',
    sql: 'SQL',
    css: 'CSS',
    html: 'HTML',
    xml: 'XML',
    toml: 'TOML',
    lock: 'Lockfile',
  };
  return ext ? map[ext] : undefined;
}

/** Summarize code changes in human-readable form. */
export function summarizeChanges(changes: CodeChange[]): string {
  return changes
    .map((c) => `${c.changeType}: ${c.filePath} (+${c.additions}/-${c.deletions})`)
    .join('\n');
}

/** Get statistics about a set of code changes. */
export function getChangeStats(changes: CodeChange[]): {
  totalFiles: number;
  totalAdditions: number;
  totalDeletions: number;
  addedFiles: number;
  modifiedFiles: number;
  deletedFiles: number;
  renamedFiles: number;
} {
  let totalAdditions = 0;
  let totalDeletions = 0;
  let addedFiles = 0;
  let modifiedFiles = 0;
  let deletedFiles = 0;
  let renamedFiles = 0;

  for (const change of changes) {
    totalAdditions += change.additions;
    totalDeletions += change.deletions;
    switch (change.changeType) {
      case 'added': addedFiles++; break;
      case 'modified': modifiedFiles++; break;
      case 'deleted': deletedFiles++; break;
      case 'renamed': renamedFiles++; break;
    }
  }

  return {
    totalFiles: changes.length,
    totalAdditions,
    totalDeletions,
    addedFiles,
    modifiedFiles,
    deletedFiles,
    renamedFiles,
  };
}
