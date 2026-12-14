import { useEffect, useRef } from "react";
import { Bold, Italic, List, ListOrdered, Underline } from "lucide-react";

// A small formatting box for writing a reply or note: bold, italic,
// underline, and bulleted / numbered lists. It produces HTML, which the
// server cleans before saving. Pasting plain text keeps it tidy; pasting
// a screenshot still attaches it.
const FORMATTING =
  "break-words [&_ul]:list-disc [&_ol]:list-decimal [&_ul]:pl-5 [&_ol]:pl-5 " +
  "[&_li]:my-0.5 [&_a]:text-brand [&_a]:underline";

const TOOLS = [
  { cmd: "bold", title: "Bold", Icon: Bold },
  { cmd: "italic", title: "Italic", Icon: Italic },
  { cmd: "underline", title: "Underline", Icon: Underline },
  { cmd: "insertUnorderedList", title: "Bulleted list", Icon: List },
  { cmd: "insertOrderedList", title: "Numbered list", Icon: ListOrdered },
];

export default function RichEditor({
  value,
  onChange,
  placeholder,
  onCtrlEnter,
  onFiles,
  isNote,
}) {
  const ref = useRef(null);
  const seeded = useRef(false);

  // Seed the box once with any starting value (used when editing an
  // existing message), then only clear it when the parent resets the
  // value to empty (e.g. after sending). Typing isn't fought: the parent
  // mirrors what's typed back into `value`.
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (!seeded.current) {
      seeded.current = true;
      if (value) {
        el.innerHTML = value;
        return;
      }
    }
    if (!value && el.innerHTML !== "") el.innerHTML = "";
  }, [value]);

  function emit() {
    const el = ref.current;
    if (!el) return;
    const text = el.innerText;
    // When it's visually empty, report truly empty so the placeholder shows
    // and a stray <br> doesn't count as content.
    if (!text.trim()) {
      if (el.innerHTML !== "") el.innerHTML = "";
      onChange({ html: "", text: "" });
      return;
    }
    onChange({ html: el.innerHTML, text });
  }

  function run(cmd) {
    ref.current?.focus();
    // execCommand is deprecated but is the simplest way to do basic
    // formatting in every browser, and the content is cleaned server-side.
    document.execCommand(cmd, false);
    emit();
  }

  function onPaste(e) {
    if (e.clipboardData.files.length) {
      e.preventDefault();
      onFiles?.(e.clipboardData.files);
      return;
    }
    // Paste as plain text, so messy formatting from other apps doesn't come in.
    e.preventDefault();
    const text = e.clipboardData.getData("text/plain");
    document.execCommand("insertText", false, text);
    emit();
  }

  return (
    <div>
      <div className="flex items-center gap-0.5 border-b border-line px-2 py-1">
        {TOOLS.map(({ cmd, title, Icon }) => (
          <button
            key={cmd}
            type="button"
            title={title}
            aria-label={title}
            // Keep the box's selection when clicking a tool
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => run(cmd)}
            className="flex h-7 w-7 cursor-pointer items-center justify-center rounded text-muted transition hover:bg-line/60 hover:text-ink"
          >
            <Icon className="h-4 w-4" />
          </button>
        ))}
      </div>
      <div
        ref={ref}
        contentEditable
        role="textbox"
        aria-multiline="true"
        suppressContentEditableWarning
        data-placeholder={placeholder}
        onInput={emit}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
            e.preventDefault();
            onCtrlEnter?.();
          }
        }}
        onPaste={onPaste}
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          if (e.dataTransfer.files.length) {
            e.preventDefault();
            onFiles?.(e.dataTransfer.files);
          }
        }}
        className={`block max-h-[420px] min-h-[4.5rem] w-full overflow-y-auto px-4 py-3 text-base focus:outline-none sm:text-sm ${FORMATTING} ${
          isNote ? "bg-amber-50/50" : "bg-white"
        } empty:before:pointer-events-none empty:before:text-muted empty:before:content-[attr(data-placeholder)]`}
      />
    </div>
  );
}
