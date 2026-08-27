/**
 * Copyright (c) 2025-2026 Concret.io
 *
 * Licensed under the MIT License. See LICENSE file in the project root for details.
 */

/**
 * HTML comment (`<!-- ... -->`) preservation extension.
 *
 * Standalone block-level HTML comments used to be dropped on parse: marked
 * emits them as `html` tokens, and the blank-line lexer normalizer treats a
 * pure-comment `html` token as "content-free" and filters it out before it
 * reaches the ProseMirror document (see `isContentFreeHtmlToken` in
 * markedLexerNormalizer.ts). With nothing in the document, serialization had
 * nothing to write back, so comments vanished on the first WYSIWYG edit.
 *
 * This node registers a custom marked *block* tokenizer that intercepts `<!--`
 * before marked's built-in html rule fires (marked runs extension tokenizers
 * first). A standalone comment therefore becomes a dedicated `htmlComment`
 * token — never an `html` token — so it cannot be caught by the content-free
 * filter, and it round-trips losslessly via `renderMarkdown`.
 *
 * Round-trip:
 * - parse:     `<!-- note -->` → htmlComment node with attrs.comment
 * - serialize: htmlComment node → `<!-- note -->`
 *
 * Scope: block-level comments only. Inline mid-paragraph comments
 * (`text <!-- c --> text`) are handled by marked's inline lexer and are not
 * covered here.
 */

import { Node, mergeAttributes } from '@tiptap/core';
import type { JSONContent, MarkdownRendererHelpers, MarkdownToken } from '@tiptap/core';

interface HtmlCommentToken {
  type: string;
  raw: string;
  comment: string;
}

// Anchored at the start of a block. `[\s\S]*?` matches multi-line comment
// bodies; the trailing `[ \t]*(?:\n|$)` consumes only this comment's own line
// terminator so following blank lines are left to marked's `space` token and
// BlankLinePreservation still sees them. Requires a closing `-->`; an unclosed
// `<!-- foo` declines here and falls through to marked's html rule.
const BLOCK_COMMENT_RE = /^<!--[\s\S]*?-->[ \t]*(?:\n|$)/;

// Strips this comment's own trailing spaces/newline so the stored attr is the
// bare `<!-- ... -->`.
const TRAILING_NEWLINE_RE = /[ \t]*\n?$/;

export const HtmlComment = Node.create({
  name: 'htmlComment',

  group: 'block',
  atom: true,
  selectable: true,
  isolating: true,
  defining: true,

  // Match MathBlock/Mermaid so the marked tokenizer and ProseMirror parse rules
  // run ahead of generic block fallbacks.
  priority: 250,

  addAttributes() {
    return {
      // The full raw `<!-- ... -->` text. Storing raw (not just the inner body)
      // keeps the round-trip lossless — internal spacing and newlines survive.
      comment: {
        default: '',
        parseHTML: element => element.getAttribute('data-comment') ?? '',
        renderHTML: attributes => ({
          'data-comment': (attributes.comment as string) ?? '',
        }),
      },
    };
  },

  parseHTML() {
    return [
      {
        tag: 'div[data-html-comment]',
      },
    ];
  },

  renderHTML({ HTMLAttributes }) {
    return [
      'div',
      mergeAttributes(HTMLAttributes, {
        'data-html-comment': '',
        class: 'md4h-html-comment',
      }),
    ];
  },

  markdownTokenName: 'htmlComment',

  markdownTokenizer: {
    name: 'htmlComment',
    level: 'block' as const,
    start(src: string): number {
      return src.indexOf('<!--');
    },
    tokenize(src: string): HtmlCommentToken | undefined {
      const match = BLOCK_COMMENT_RE.exec(src);
      if (!match) return undefined;
      return {
        type: 'htmlComment',
        // `raw` must include the consumed line terminator so marked advances
        // the correct number of characters.
        raw: match[0],
        // Stored attr is the `<!-- ... -->` only, without the trailing newline.
        comment: match[0].replace(TRAILING_NEWLINE_RE, ''),
      };
    },
  },

  parseMarkdown: (token: MarkdownToken, helpers) =>
    helpers.createNode(
      'htmlComment',
      { comment: (token as unknown as { comment?: string }).comment ?? '' },
      []
    ),

  renderMarkdown: ((node: JSONContent, _helpers: MarkdownRendererHelpers) => {
    return (node.attrs?.comment as string) ?? '';
  }) as unknown as never,

  addNodeView() {
    return ({ node }) => {
      const container = document.createElement('div');
      container.className = 'md4h-html-comment';
      container.setAttribute('data-html-comment', '');
      container.contentEditable = 'false';
      container.title = 'HTML comment (edit in source view)';

      const render = (n: typeof node) => {
        container.textContent = (n.attrs?.comment as string) ?? '';
      };

      render(node);

      return {
        dom: container,
        update: updatedNode => {
          if (updatedNode.type.name !== 'htmlComment') return false;
          render(updatedNode);
          return true;
        },
      };
    };
  },
});
