/**
 * Plain-text conversion for Jira's Atlassian Document Format (ADF) and
 * Confluence storage format, plus bounded truncation.
 *
 * Output is untrusted data destined for display and for model input. These
 * functions only flatten structure; they do not interpret instructions.
 */

type AdfNode = {
  type?: string;
  text?: string;
  attrs?: Record<string, unknown>;
  content?: AdfNode[];
};

const BLOCK_TYPES = new Set(['paragraph', 'blockquote', 'panel', 'codeBlock', 'rule', 'mediaSingle', 'expand']);

function adfInline(node: AdfNode): string {
  switch (node.type) {
    case 'text':
      return node.text ?? '';
    case 'hardBreak':
      return '\n';
    case 'mention':
      return typeof node.attrs?.text === 'string' ? node.attrs.text : '@user';
    case 'emoji':
      return typeof node.attrs?.text === 'string' ? node.attrs.text : '';
    case 'status':
      return typeof node.attrs?.text === 'string' ? `[${node.attrs.text}]` : '';
    case 'inlineCard':
      return typeof node.attrs?.url === 'string' ? node.attrs.url : '';
    default:
      return (node.content ?? []).map(adfInline).join('');
  }
}

function adfBlock(node: AdfNode, depth: number, out: string[]): void {
  switch (node.type) {
    case 'heading': {
      const level = Math.min(Math.max(Number(node.attrs?.level) || 1, 1), 6);
      out.push(`${'#'.repeat(level)} ${adfInline(node).trim()}`);
      return;
    }
    case 'bulletList':
    case 'orderedList': {
      let index = 1;
      for (const item of node.content ?? []) {
        const marker = node.type === 'orderedList' ? `${index}.` : '-';
        index += 1;
        const inner: string[] = [];
        for (const child of item.content ?? []) adfBlock(child, depth + 1, inner);
        const [first = '', ...rest] = inner.join('\n').split('\n');
        out.push(`${'  '.repeat(depth)}${marker} ${first}`);
        for (const line of rest) out.push(line);
      }
      return;
    }
    case 'taskList': {
      for (const item of node.content ?? []) {
        const done = item.attrs?.state === 'DONE';
        out.push(`${'  '.repeat(depth)}- [${done ? 'x' : ' '}] ${adfInline(item).trim()}`);
      }
      return;
    }
    case 'table': {
      for (const row of node.content ?? []) {
        const cells = (row.content ?? []).map((cell) => {
          const inner: string[] = [];
          for (const child of cell.content ?? []) adfBlock(child, 0, inner);
          return inner.join(' ').replace(/\s+/g, ' ').trim();
        });
        out.push(cells.join(' | '));
      }
      return;
    }
    case 'codeBlock':
      out.push(adfInline(node));
      return;
    case 'rule':
      out.push('---');
      return;
    default:
      if (node.content && node.content.some((c) => BLOCK_TYPES.has(c.type ?? '') || c.type === 'heading' || /List$/.test(c.type ?? '') || c.type === 'table')) {
        for (const child of node.content) adfBlock(child, depth, out);
        return;
      }
      out.push(adfInline(node));
  }
}

/** Convert an ADF document (or plain string) to plain text. Returns '' for anything else. */
export function adfToText(value: unknown): string {
  if (typeof value === 'string') return value;
  if (value === null || typeof value !== 'object') return '';
  const doc = value as AdfNode;
  const out: string[] = [];
  for (const child of doc.content ?? []) adfBlock(child, 0, out);
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

const ENTITIES: Record<string, string> = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'", '&nbsp;': ' ' };

/** Flatten Confluence storage-format XHTML to plain text, dropping macro parameters. */
export function storageToText(html: string): string {
  return html
    .replace(/<ac:parameter[\s\S]*?<\/ac:parameter>/g, '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/<h([1-6])[^>]*>/g, (_m, level: string) => `\n${'#'.repeat(Number(level))} `)
    .replace(/<li[^>]*>/g, '\n- ')
    .replace(/<\/(p|div|tr|h[1-6]|ul|ol|table)>/g, '\n')
    .replace(/<br\s*\/?>/g, '\n')
    .replace(/<\/t[dh]>/g, ' | ')
    .replace(/<[^>]+>/g, '')
    .replace(/&(amp|lt|gt|quot|#39|nbsp);/g, (entity) => ENTITIES[entity] ?? entity)
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function truncateText(text: string, maxChars: number): { text: string; truncated: boolean } {
  if (text.length <= maxChars) return { text, truncated: false };
  return { text: text.slice(0, maxChars), truncated: true };
}