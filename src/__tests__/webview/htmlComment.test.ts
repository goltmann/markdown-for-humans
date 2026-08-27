/**
 * @jest-environment jsdom
 */

/**
 * Regression coverage for HTML comments (`<!-- ... -->`) surviving the
 * markdown -> ProseMirror -> markdown round-trip.
 *
 * Before the HtmlComment extension, marked emitted a standalone comment as an
 * `html` token, which the blank-line lexer normalizer dropped as "content-free"
 * — so the comment never entered the document and vanished on the first save.
 * HtmlComment registers a marked block tokenizer that turns a standalone
 * comment into a dedicated `htmlComment` node instead.
 */

import { Editor } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import { Markdown } from '@tiptap/markdown';
import { MarkdownParagraph } from '../../webview/extensions/markdownParagraph';
import { BlankLinePreservation } from '../../webview/extensions/blankLinePreservation';
import { HtmlComment } from '../../webview/extensions/htmlComment';
import {
  installBlankLineLexerNormalizer,
  normalizeBlankLineGreedyTokens,
} from '../../webview/utils/markedLexerNormalizer';
import { getEditorMarkdownForSync } from '../../webview/utils/markdownSerialization';

function createEditor(): Editor {
  const element = document.createElement('div');
  document.body.appendChild(element);

  const editor = new Editor({
    element,
    extensions: [
      StarterKit.configure({ paragraph: false } as never),
      MarkdownParagraph,
      BlankLinePreservation,
      HtmlComment,
      Markdown.configure({ markedOptions: { gfm: true, breaks: true } }),
    ],
  });

  const instance =
    (editor as unknown as { markdown?: { instance?: unknown } }).markdown?.instance ??
    (editor as unknown as { storage?: { markdown?: { instance?: unknown } } }).storage?.markdown
      ?.instance;
  installBlankLineLexerNormalizer(instance);

  return editor;
}

/** Parse markdown into the editor, then serialize back out. */
function roundTrip(markdown: string): string {
  const editor = createEditor();
  try {
    editor.commands.setContent(markdown, { contentType: 'markdown' });
    return getEditorMarkdownForSync(editor, 'preserve');
  } finally {
    editor.destroy();
  }
}

type JsonNode = {
  type?: string;
  text?: string;
  attrs?: Record<string, unknown>;
  content?: JsonNode[];
};

function topLevelTypes(markdown: string): string[] {
  const editor = createEditor();
  try {
    editor.commands.setContent(markdown, { contentType: 'markdown' });
    const doc = editor.getJSON() as JsonNode;
    const nodes = [...(doc.content ?? [])];
    const last = nodes[nodes.length - 1];
    if (last && last.type === 'paragraph' && !last.content) nodes.pop();
    return nodes.map(n => (n.type === 'paragraph' && !n.content ? 'EMPTY-P' : (n.type ?? '?')));
  } finally {
    editor.destroy();
  }
}

describe('HtmlComment round-trip', () => {
  it('preserves a single-line comment between paragraphs', () => {
    expect(roundTrip('Before\n\n<!-- a note -->\n\nAfter')).toBe(
      'Before\n\n<!-- a note -->\n\nAfter'
    );
  });

  it('preserves a comment as the first block', () => {
    expect(roundTrip('<!-- header -->\n\nBody')).toBe('<!-- header -->\n\nBody');
  });

  it('preserves a comment as the last block', () => {
    expect(roundTrip('Body\n\n<!-- footer -->')).toBe('Body\n\n<!-- footer -->');
  });

  it('preserves a multi-line comment verbatim', () => {
    const md = 'Text\n\n<!--\nline one\nline two\n-->\n\nMore';
    expect(roundTrip(md)).toBe(md);
  });

  it('preserves an empty comment', () => {
    expect(roundTrip('Text\n\n<!---->\n\nMore')).toBe('Text\n\n<!---->\n\nMore');
  });

  it('preserves two consecutive comments', () => {
    const md = '<!-- one -->\n\n<!-- two -->';
    expect(roundTrip(md)).toBe(md);
  });

  it('parses a standalone comment as an htmlComment node', () => {
    expect(topLevelTypes('# A\n\n<!-- note -->\n\n# B')).toEqual([
      'heading',
      'htmlComment',
      'heading',
    ]);
  });

  it('stores the raw comment (with delimiters) on the node', () => {
    const editor = createEditor();
    try {
      editor.commands.setContent('<!-- keep me -->', { contentType: 'markdown' });
      const doc = editor.getJSON() as JsonNode;
      const node = (doc.content ?? []).find(n => n.type === 'htmlComment');
      expect(node?.attrs?.comment).toBe('<!-- keep me -->');
    } finally {
      editor.destroy();
    }
  });
});

describe('HtmlComment token coexistence with the blank-line normalizer', () => {
  it('does not drop an htmlComment token', () => {
    const tokens = [
      { type: 'paragraph', raw: 'Text\n' },
      { type: 'htmlComment', raw: '<!-- x -->' },
    ];
    const out = normalizeBlankLineGreedyTokens(tokens);
    expect(out.map(t => t.type)).toContain('htmlComment');
  });

  it('still filters a pure-comment html token (the tokenizer, not the filter, preserves comments)', () => {
    // A raw `html` token carrying only a comment is still treated as
    // content-free scaffolding and dropped. Preservation comes from the block
    // tokenizer emitting `htmlComment` instead — never `html`.
    const tokens = [
      { type: 'paragraph', raw: 'Text\n' },
      { type: 'html', raw: '<!-- x -->' },
    ];
    const out = normalizeBlankLineGreedyTokens(tokens);
    expect(out.map(t => t.type)).not.toContain('html');
  });
});

describe('HtmlComment known limitations', () => {
  it('strips an inline mid-paragraph comment (not in scope)', () => {
    // Inline comments are handled by marked's inline lexer, not the block
    // tokenizer; they are not preserved by this fix. This test documents the
    // current behavior so a future inline fix has a checkpoint.
    const out = roundTrip('foo <!-- c --> bar');
    expect(out).not.toContain('<!-- c -->');
  });

  it('does not preserve an unclosed comment', () => {
    // The tokenizer requires a closing `-->`; an unclosed `<!-- foo` falls
    // through to marked's html rule and is dropped as before.
    expect(topLevelTypes('<!-- unclosed')).not.toContain('htmlComment');
  });
});
