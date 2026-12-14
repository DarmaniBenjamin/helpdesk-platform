// Cleaning up the formatted (HTML) body of a message or ticket description.
//
// Messages keep two forms: `body` is plain text (for search, lists and
// lining up imported files), and `bodyHtml` is the same thing with
// formatting. Anything that could run — scripts, event handlers, iframes,
// styles, javascript: links — is stripped here before it's ever stored, so
// a formatted note from a customer or an imported Freshdesk ticket can't
// carry anything harmful. The browser also cleans it again when it shows
// it (defense in depth), but nothing unsafe is ever written in the first
// place.
import sanitizeHtmlLib from "sanitize-html";

// The only tags and attributes allowed through. No style/class (so no CSS
// tricks), no images or media tags, no scripts/iframes/forms.
const OPTIONS = {
  allowedTags: [
    "p", "br", "div", "span",
    "b", "strong", "i", "em", "u", "s", "strike",
    "ul", "ol", "li",
    "blockquote", "code", "pre",
    "h1", "h2", "h3", "h4",
    "a",
  ],
  allowedAttributes: {
    a: ["href", "title"],
  },
  allowedSchemes: ["http", "https", "mailto", "tel"],
  // Links always open safely in a new tab and don't leak the page.
  transformTags: {
    a: (tagName, attribs) => ({
      tagName: "a",
      attribs: {
        ...(attribs.href ? { href: attribs.href } : {}),
        ...(attribs.title ? { title: attribs.title } : {}),
        target: "_blank",
        rel: "noopener noreferrer nofollow",
      },
    }),
  },
  disallowedTagsMode: "discard",
};

// Returns clean HTML, or null when there's nothing left after cleaning.
export function sanitizeHtml(dirty) {
  if (dirty == null) return null;
  const clean = sanitizeHtmlLib(String(dirty), OPTIONS).trim();
  // Treat "nothing but empty tags / whitespace" as no HTML at all.
  if (!clean || !textOf(clean)) return null;
  return clean;
}

// The plain-text version of some HTML (for `body`, search and snippets).
// Block tags and <br> become line breaks so it reads sensibly.
export function htmlToText(html) {
  if (html == null) return "";
  const withBreaks = String(html)
    .replace(/<\/(p|div|li|h[1-6]|blockquote|tr)>/gi, "\n")
    .replace(/<br\s*\/?>/gi, "\n");
  return sanitizeHtmlLib(withBreaks, { allowedTags: [], allowedAttributes: {} })
    .replace(/\n{3,}/g, "\n\n")
    .replace(/[ \t]+\n/g, "\n")
    .trim();
}

// Just the visible text, to tell whether HTML is really empty
function textOf(html) {
  return sanitizeHtmlLib(String(html), { allowedTags: [], allowedAttributes: {} })
    .replace(/\s+/g, "")
    .trim();
}
