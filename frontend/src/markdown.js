import { marked } from 'marked';
import DOMPurify from 'dompurify';

marked.setOptions({ breaks: true, gfm: true });

/** Renders assistant markdown to sanitized HTML. */
export function markdownToHtml(content) {
  return DOMPurify.sanitize(marked.parse(content || ''));
}
