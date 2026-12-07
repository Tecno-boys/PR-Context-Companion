import { describe, expect, it } from 'vitest';
import { adfToText, storageToText, truncateText } from '../../src/integrations/atlassian/text';

describe('adfToText', () => {
  it('flattens headings, lists and paragraphs', () => {
    const doc = {
      type: 'doc',
      content: [
        { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'Acceptance Criteria' }] },
        {
          type: 'bulletList',
          content: [
            { type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Retries three times' }] }] },
            { type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Logs each attempt' }] }] },
          ],
        },
        { type: 'paragraph', content: [{ type: 'text', text: 'Done.' }] },
      ],
    };
    expect(adfToText(doc)).toBe('## Acceptance Criteria\n- Retries three times\n- Logs each attempt\nDone.');
  });

  it('handles task lists, mentions and non-document input safely', () => {
    const doc = {
      type: 'doc',
      content: [
        { type: 'taskList', content: [{ type: 'taskItem', attrs: { state: 'DONE' }, content: [{ type: 'text', text: 'Ship' }] }] },
        { type: 'paragraph', content: [{ type: 'mention', attrs: { text: '@Alice' } }] },
      ],
    };
    expect(adfToText(doc)).toContain('- [x] Ship');
    expect(adfToText(doc)).toContain('@Alice');
    expect(adfToText(null)).toBe('');
    expect(adfToText(42)).toBe('');
    expect(adfToText('plain')).toBe('plain');
  });
});

describe('storageToText', () => {
  it('strips tags, macro parameters and decodes entities', () => {
    const html =
      '<h1>Design</h1><p>Use &amp; retry</p><ul><li>One</li><li>Two</li></ul><ac:structured-macro><ac:parameter ac:name="x">hidden</ac:parameter></ac:structured-macro>';
    const out = storageToText(html);
    expect(out).toContain('# Design');
    expect(out).toContain('Use & retry');
    expect(out).toContain('- One');
    expect(out).not.toContain('hidden');
    expect(out).not.toContain('<');
  });
});

describe('truncateText', () => {
  it('reports truncation', () => {
    expect(truncateText('abcdef', 3)).toEqual({ text: 'abc', truncated: true });
    expect(truncateText('abc', 3)).toEqual({ text: 'abc', truncated: false });
  });
});