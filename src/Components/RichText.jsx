import DOMPurify from "dompurify";

// Shows a message/description that has formatting (bold, lists, links…).
// The HTML was already cleaned on the server before it was saved; this
// cleans it again in the browser (defense in depth) right before showing
// it, so nothing unexpected can run even if a bad value ever got stored.
const CONFIG = {
  ALLOWED_TAGS: [
    "p", "br", "div", "span",
    "b", "strong", "i", "em", "u", "s", "strike",
    "ul", "ol", "li",
    "blockquote", "code", "pre",
    "h1", "h2", "h3", "h4",
    "a",
  ],
  ALLOWED_ATTR: ["href", "title", "target", "rel"],
  ALLOWED_URI_REGEXP: /^(?:https?:|mailto:|tel:)/i,
};

// Formatting that Tailwind's reset would otherwise hide (list markers,
// link colour, spacing). Baked in so every place that shows rich text
// looks the same.
const FORMATTING =
  "break-words [&_ul]:list-disc [&_ol]:list-decimal [&_ul]:pl-5 [&_ol]:pl-5 " +
  "[&_li]:my-0.5 [&_p]:my-1.5 first:[&_p]:mt-0 last:[&_p]:mb-0 " +
  "[&_a]:text-brand [&_a]:underline [&_a]:underline-offset-2 " +
  "[&_blockquote]:border-l-2 [&_blockquote]:border-line [&_blockquote]:pl-3 [&_blockquote]:text-muted " +
  "[&_h1]:text-lg [&_h1]:font-semibold [&_h2]:text-base [&_h2]:font-semibold [&_h3]:font-semibold " +
  "[&_code]:rounded [&_code]:bg-line/60 [&_code]:px-1 [&_code]:text-[0.9em] " +
  "[&_pre]:overflow-x-auto [&_pre]:rounded-md [&_pre]:bg-line/50 [&_pre]:p-2";

export default function RichText({ html, className = "" }) {
  const clean = DOMPurify.sanitize(String(html ?? ""), CONFIG);
  return (
    <div
      className={`${FORMATTING} ${className}`}
      // Safe: cleaned by DOMPurify just above, and sanitized on the server
      // before it was ever stored.
      dangerouslySetInnerHTML={{ __html: clean }}
    />
  );
}
