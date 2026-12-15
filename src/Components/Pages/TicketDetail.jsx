import { useEffect, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import {
  ArrowLeft,
  Lock,
  Send,
  ChevronDown,
  Mail,
  Phone,
  Building2,
  UserRound,
  TicketX,
  BookOpen,
  CircleCheck,
  TriangleAlert,
  Trash2,
  Pencil,
  Hand,
  Tag,
  MonitorSmartphone,
  MessageCircle,
  MapPin,
  Navigation,
  PanelRightClose,
  PanelRightOpen,
} from "lucide-react";
import Avatar from "../Avatar";
import RichText from "../RichText";
import RichEditor from "../RichEditor";
import StatusBadge from "../StatusBadge";
import PriorityBadge from "../PriorityBadge";
import DueLabel from "../DueLabel";
import Modal from "../Modal";
import { AttachButton, AttachmentChips, AttachmentList } from "../Attachments";
import useAttachments from "../useAttachments";
import useSavedState from "../savedState";
import { inputClass, labelClass, secondaryButton } from "../formStyles";
import { can } from "../teamRoles";
import { extractKeywords, relevance } from "../Knowledge";
import useData from "../../useData";
import {
  STATUSES,
  PRIORITIES,
  DEPARTMENTS,
  AGENTS,
  isDone,
  timeAgo,
} from "../../data";
import Droplets from "../Droplets";
import TicketJobs from "../TicketJobs";
import TicketInvoice from "../TicketInvoice";
import AnswerModal from "../AnswerModal";
import { directionsLink, mapsLink } from "../../location";
import { api } from "../../api";

// Turns a time into the format a date-time input expects, e.g. "2026-09-24T17:30"
function toInputValue(time) {
  const date = new Date(time);
  date.setMinutes(date.getMinutes() - date.getTimezoneOffset());
  return date.toISOString().slice(0, 16);
}

function formatDate(time) {
  return new Date(time).toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

// Link to one saved answer in the Knowledge Base, already searched and opened
function answerLink(answer) {
  return `/knowledge-base?search=${encodeURIComponent(answer.title)}&open=${answer.id}`;
}

const SOURCES = {
  email: "Email",
  portal: "Customer portal",
  website: "Website form",
  phone: "Phone",
  whatsapp: "WhatsApp",
  agent: "Created by an agent",
  backup: "Backup gateway",
};

// How a reply or note reached the customer (see "channel" on messages)
const AGENT_CHANNEL_LABEL = {
  email: "Emailed",
  whatsapp: "Sent on WhatsApp",
};
const NOTE_CHANNEL_LABEL = {
  call: "Called",
  whatsapp: "On WhatsApp",
  onsite: "On site",
  other: "Other",
};

// Turns a plain-text body into safe HTML to seed the editor with, so a
// note written before formatting existed can still be edited. Escapes
// HTML and keeps line breaks.
function plainToHtml(text) {
  const escaped = String(text ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
  return escaped.replace(/\n/g, "<br>");
}

// One entry in the conversation. `onDelete` is only given for internal
// notes this person may delete (their own, or any if they're an Admin).
// `onEdit` is given for messages this person may edit (their own notes,
// any note if Admin, and the ticket description if Admin).
function Message({ message, onDelete, onEdit, onSaveFix }) {
  // Deleting asks "are you sure?" right on the note first
  const [confirming, setConfirming] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState("");

  // Editing shows the formatting box in place of the text
  const [editing, setEditing] = useState(false);
  const [editHtml, setEditHtml] = useState("");
  const [editBody, setEditBody] = useState("");
  const [savingEdit, setSavingEdit] = useState(false);
  const [editError, setEditError] = useState("");

  function startEdit() {
    const seed = message.bodyHtml || plainToHtml(message.body);
    setEditHtml(seed);
    setEditBody(message.body ?? "");
    setEditError("");
    setEditing(true);
  }

  async function saveEdit() {
    if (!editBody.trim()) {
      setEditError("A message can't be empty.");
      return;
    }
    setSavingEdit(true);
    setEditError("");
    // Only send formatting when there is some, so a plain edit stays plain
    const hasFormatting =
      /<(b|strong|i|em|u|s|strike|ul|ol|li|a|blockquote|h[1-4]|code|pre)\b/i.test(
        editHtml,
      );
    try {
      await onEdit(message, {
        body: editBody,
        bodyHtml: hasFormatting ? editHtml : null,
      });
      setEditing(false);
    } catch (err) {
      setEditError(err.message);
    } finally {
      setSavingEdit(false);
    }
  }

  async function confirmDelete() {
    setDeleting(true);
    setError("");
    try {
      await onDelete(message);
    } catch (err) {
      setError(err.message);
      setDeleting(false);
    }
  }

  const styles = {
    customer: "border-line bg-white",
    agent: "border-brand/30 bg-brand/5",
    note: "border-dashed border-amber-300 bg-amber-50",
  };

  return (
    <li className={`rounded-xl border p-4 ${styles[message.kind]}`}>
      <div className="flex items-center gap-3">
        <Avatar name={message.author} size="sm" />
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium">{message.author}</p>
          <p className="text-xs text-muted">
            {message.kind === "customer"
              ? "Customer"
              : message.kind === "agent"
                ? (AGENT_CHANNEL_LABEL[message.channel] ?? "Replied")
                : `Internal note${NOTE_CHANNEL_LABEL[message.channel] ? ` · ${NOTE_CHANNEL_LABEL[message.channel]}` : ""}`}
            {" · "}
            <span title={formatDate(message.at)}>{timeAgo(message.at)}</span>
          </p>
        </div>
        {message.kind === "note" && (
          <span className="flex shrink-0 items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-700">
            <Lock className="h-3 w-3" />
            <span className="hidden sm:inline">Only agents see this</span>
            <span className="sm:hidden">Internal</span>
          </span>
        )}
        {onSaveFix && message.body && (
          <button
            type="button"
            aria-label="Save to Knowledge Base"
            title="Save to Knowledge Base (it stays here too)"
            onClick={() => onSaveFix(message.body)}
            className="shrink-0 cursor-pointer rounded-lg p-1.5 text-muted transition hover:bg-brand/10 hover:text-brand active:scale-[0.92]"
          >
            <BookOpen className="h-4 w-4" />
          </button>
        )}
        {onEdit && !editing && !confirming && (
          <button
            type="button"
            aria-label="Edit this message"
            title={message.kind === "note" ? "Edit this note" : "Edit the description"}
            onClick={startEdit}
            className="shrink-0 cursor-pointer rounded-lg p-1.5 text-muted transition hover:bg-brand/10 hover:text-brand active:scale-[0.92]"
          >
            <Pencil className="h-4 w-4" />
          </button>
        )}
        {onDelete && !confirming && !editing && (
          <button
            type="button"
            aria-label="Delete this note"
            title="Delete this note"
            onClick={() => setConfirming(true)}
            className="shrink-0 cursor-pointer rounded-lg p-1.5 text-amber-700/70 transition hover:bg-red-50 hover:text-red-500 active:scale-[0.92]"
          >
            <Trash2 className="h-4 w-4" />
          </button>
        )}
      </div>
      {confirming && (
        <div className="mt-3 flex flex-col gap-2 rounded-lg bg-red-50 p-3 text-sm text-red-600 sm:flex-row sm:items-center">
          <p className="flex-1">
            Delete this note
            {message.attachments?.length ? " and its files" : ""}? This can't be
            undone.
          </p>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => {
                setConfirming(false);
                setError("");
              }}
              disabled={deleting}
              className="h-9 flex-1 cursor-pointer rounded-lg border border-red-200 bg-white px-3 text-sm transition hover:bg-red-100 sm:flex-none"
            >
              Keep it
            </button>
            <button
              type="button"
              onClick={confirmDelete}
              disabled={deleting}
              className="btn-glass btn-glass-red min-h-8.5 sm:min-h-7 flex-1 cursor-pointer rounded-md px-3 text-sm font-medium transition active:scale-[0.97] disabled:cursor-wait disabled:opacity-70 sm:flex-none py-0.5 leading-5 text-center sm:text-[13px] basis-auto"
            >
              {deleting ? "Deleting…" : "Delete note"}
            </button>
          </div>
          {error && <p className="w-full text-xs">{error}</p>}
        </div>
      )}
      {editing ? (
        <div className="mt-3">
          <div className="overflow-hidden rounded-xl border border-line">
            <RichEditor
              value={editHtml}
              onChange={({ html, text }) => {
                setEditHtml(html);
                setEditBody(text);
              }}
              onCtrlEnter={saveEdit}
              isNote={message.kind === "note"}
              placeholder="Edit this message…"
            />
          </div>
          {editError && (
            <p className="mt-2 text-xs text-red-500">{editError}</p>
          )}
          <div className="mt-2 flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setEditing(false)}
              disabled={savingEdit}
              className="h-9 cursor-pointer rounded-lg border border-line bg-white px-3 text-sm transition hover:bg-line/40"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={saveEdit}
              disabled={savingEdit}
              className="btn-glass btn-glass-brand h-9 cursor-pointer rounded-lg px-3 text-sm font-medium transition active:scale-[0.97] disabled:cursor-wait disabled:opacity-70"
            >
              {savingEdit ? "Saving…" : "Save"}
            </button>
          </div>
        </div>
      ) : message.bodyHtml ? (
        <RichText
          html={message.bodyHtml}
          className="mt-3 text-sm leading-relaxed"
        />
      ) : (
        message.body && (
          <p className="mt-3 whitespace-pre-wrap text-sm leading-relaxed">
            {message.body}
          </p>
        )
      )}
      <AttachmentList files={message.attachments} />
    </li>
  );
}

// WhatsApp's free "click to chat" link for a phone number. Numbers are
// kept as typed (e.g. "473-555-1234" or "+1 473 555 1234"); WhatsApp
// wants the full international number, digits only. Grenada numbers
// typed without the country code (7 digits, or 10 starting 473) get
// "1 473" added.
function whatsappLink(phone, text = "") {
  let digits = String(phone ?? "").replace(/\D/g, "");
  if (digits.length === 7) digits = `1473${digits}`;
  else if (digits.length === 10 && digits.startsWith("473"))
    digits = `1${digits}`;
  if (digits.length < 8) return null;
  return `https://wa.me/${digits}${text ? `?text=${encodeURIComponent(text)}` : ""}`;
}

// The ways to answer, in the reply box
const REPLY_WAYS = {
  email: { label: "Email", icon: Mail },
  whatsapp: { label: "WhatsApp", icon: MessageCircle },
  portal: { label: "Portal", icon: MonitorSmartphone },
  note: { label: "Note", icon: Lock },
};

// For notes: what the agent did (shown on the note)
const NOTE_CHANNELS = [
  { id: "call", label: "Call", icon: Phone },
  { id: "whatsapp", label: "WhatsApp", icon: MessageCircle },
  { id: "onsite", label: "On site", icon: MapPin },
  { id: "", label: "Just a note", icon: Lock },
];

// Which ways can reach this customer. The box always starts on Note, so
// opening a ticket doesn't risk firing off a reply by accident; switch to
// email/WhatsApp/portal when you actually want to answer the customer.
function replyWays(ticket) {
  const customer = ticket.requester;
  const email =
    Boolean(ticket.emailTo) || Boolean(customer.email && ticket.emailReady);
  const whatsapp = Boolean(whatsappLink(customer.phone));
  const ways = { email, whatsapp, portal: false, note: true };
  // Only a portal login to reach them: replies show there
  if (!email && !whatsapp && ticket.portalAccess) ways.portal = true;
  return { ways, start: "note" };
}

// Why a way can't be used, for its tooltip
function whyNot(way, ticket) {
  const customer = ticket.requester;
  if (way === "email")
    return customer.email
      ? "No mailbox to send from yet: connect one in Integrations → Email."
      : "No email address on this customer.";
  if (way === "whatsapp") return "No phone number on this customer.";
  return "";
}

// One line above the reply box saying where it goes
function ReplyGoesTo({ ticket, way }) {
  const customer = ticket.requester;
  const first = customer.name.split(" ")[0];
  const lines = {
    email: ticket.emailTo
      ? `Emailed to ${ticket.emailTo}, in the same email thread.`
      : `Emailed to ${customer.email}. Their reply comes back to this ticket.`,
    whatsapp: `Opens WhatsApp with this ready to send to ${customer.phone}. Tap send there.`,
    portal: `Shows in ${first}'s customer portal.`,
    note: "Only your team sees notes. Say how you reached them, if you did.",
  };
  const Icon = REPLY_WAYS[way].icon;
  return (
    <p className="flex items-start gap-2 border-b border-line px-4 py-2 text-xs text-muted">
      <Icon className="mt-0.5 h-3.5 w-3.5 shrink-0" />
      <span>
        {lines[way]}
        {way !== "note" &&
          way !== "portal" &&
          ticket.portalAccess &&
          " It also shows in their customer portal."}
      </span>
    </p>
  );
}

// The box at the bottom for answering the customer or writing a note
function Composer({ ticket, onSend }) {
  const { ways, start } = replyWays(ticket);
  // null = the best way for this ticket (worked out above)
  const [chosen, setChosen] = useState(null);
  const way = chosen && ways[chosen] ? chosen : start;
  const [noteChannel, setNoteChannel] = useState("");
  // The box keeps both: `html` (with formatting) and `body` (plain text,
  // for the send check and WhatsApp).
  const [html, setHtml] = useState("");
  const [body, setBody] = useState("");
  const [thenStatus, setThenStatus] = useState(""); // "" = keep the current status

  // Also save the note to the Knowledge Base? Ticked: the save box opens
  // with the note in it, once it's added. (Resolving or closing the
  // ticket opens that box anyway, if nothing was saved from it yet.)
  const [saveChoice, setSaveChoice] = useState(false);
  const saveToAnswers = saveChoice;

  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState("");
  // Files to send with it: picked with the paperclip, dropped on the
  // box, or pasted (e.g. a screenshot)
  const attach = useAttachments();
  const canSend =
    (body.trim() || attach.files.length > 0) && !attach.uploading && !sending;

  const isNote = way === "note";

  // Saves to the database. What you wrote is only cleared once it's
  // saved, so nothing is lost if it doesn't go through.
  async function send() {
    if (!canSend) return;
    setSending(true);
    setSendError("");
    // WhatsApp: open it now, straight from the click (browsers block
    // pop-ups that open later), with the message ready to send
    if (way === "whatsapp")
      window.open(
        whatsappLink(ticket.requester.phone, body.trim()),
        "_blank",
        "noopener",
      );
    // Only send formatting when the box actually has some, so plain
    // messages stay plain.
    const hasFormatting =
      /<(b|strong|i|em|u|s|strike|ul|ol|li|a|blockquote|h[1-4]|code|pre)\b/i.test(
        html,
      );
    try {
      await onSend(
        isNote ? "note" : "agent",
        body.trim(),
        thenStatus || null,
        isNote && saveToAnswers && Boolean(body.trim()),
        attach.ids,
        isNote ? noteChannel || null : way === "portal" ? null : way,
        hasFormatting ? html : null,
      );
      setBody("");
      setHtml("");
      setThenStatus("");
      setSaveChoice(false);
      setNoteChannel("");
      attach.clear();
    } catch (err) {
      setSendError(err.message);
    } finally {
      setSending(false);
    }
  }

  const sendLabel = {
    email: "Send email",
    whatsapp: "Send on WhatsApp",
    portal: "Send reply",
    note: "Add note",
  }[way];

  return (
    <div
      className={`rounded-xl border bg-white ${isNote ? "border-amber-300" : "border-line"}`}
    >
      <div className="flex items-center gap-1 overflow-x-auto border-b border-line px-2 text-sm">
        <span className="hidden shrink-0 px-2 text-xs text-muted sm:inline">
          Reply by
        </span>
        {Object.entries(REPLY_WAYS)
          .filter(([id]) => id !== "portal" || ways.portal)
          .map(([id, { label, icon: Icon }]) => {
            const active = way === id;
            const usable = ways[id];
            return (
              <button
                key={id}
                type="button"
                onClick={() => usable && setChosen(id)}
                disabled={!usable}
                title={usable ? "" : whyNot(id, ticket)}
                className={`flex shrink-0 cursor-pointer items-center gap-1.5 px-3 py-3 transition disabled:cursor-not-allowed disabled:opacity-40 ${
                  active
                    ? `border-b-2 font-medium ${id === "note" ? "border-amber-500 text-amber-700" : "border-brand text-brand"}`
                    : "border-b-2 border-transparent text-muted hover:text-ink"
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                {label}
              </button>
            );
          })}
      </div>

      <ReplyGoesTo ticket={ticket} way={way} />

      {isNote && (
        <div className="flex flex-wrap gap-1.5 border-b border-line px-4 py-2">
          {NOTE_CHANNELS.map(({ id, label, icon: Icon }) => (
            <button
              key={id || "none"}
              type="button"
              onClick={() => setNoteChannel(id)}
              className={`flex cursor-pointer items-center gap-1.5 rounded-full border px-3 py-1 text-xs transition active:scale-[0.97] ${
                noteChannel === id
                  ? "border-amber-400 bg-amber-100 font-medium text-amber-800"
                  : "border-line text-muted hover:border-amber-300 hover:text-ink"
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              {label}
            </button>
          ))}
        </div>
      )}

      <RichEditor
        value={html}
        onChange={({ html: h, text }) => {
          setHtml(h);
          setBody(text);
        }}
        onCtrlEnter={send}
        onFiles={(files) => attach.add(files)}
        isNote={isNote}
        placeholder={
          isNote
            ? noteChannel === "call"
              ? "What was said on the call?"
              : noteChannel === "onsite"
                ? "What was done on site?"
                : "Write a note for your team. The customer won't see it."
            : `Write your reply to ${ticket.requester.name.split(" ")[0]}...`
        }
      />

      {(attach.files.length > 0 || attach.uploading > 0 || attach.error) && (
        <div className="border-t border-line px-4 py-3">
          <AttachmentChips attach={attach} />
          {way === "whatsapp" && attach.files.length > 0 && (
            <p className="mt-2 text-xs text-amber-700">
              Files can't go through the WhatsApp link: they're saved on the
              ticket, so attach them in WhatsApp too.
            </p>
          )}
        </div>
      )}

      <div className="flex flex-col gap-2 border-t border-line p-3 sm:flex-row sm:flex-wrap sm:items-center sm:justify-end">
        <AttachButton attach={attach} className="sm:mr-auto" />
        {isNote && (
          <label className="flex cursor-pointer items-center gap-2 text-sm text-amber-800">
            <input
              type="checkbox"
              checked={saveToAnswers}
              onChange={(e) => setSaveChoice(e.target.checked)}
              className="h-4 w-4 cursor-pointer accent-amber-500"
            />
            Also save to Knowledge Base
          </label>
        )}
        <label className="flex items-center gap-2 text-sm text-muted">
          <span className="whitespace-nowrap">Then set status</span>
          <select
            value={thenStatus}
            onChange={(e) => setThenStatus(e.target.value)}
            className={`${inputClass} h-10 cursor-pointer sm:w-60`}
          >
            <option value="">Keep as {STATUSES[ticket.status].label}</option>
            {Object.entries(STATUSES)
              .filter(([id]) => id !== ticket.status)
              .map(([id, { label }]) => (
                <option key={id} value={id}>
                  {label}
                </option>
              ))}
          </select>
        </label>
        <button
          type="button"
          onClick={send}
          disabled={!canSend}
          className={`flex h-10 cursor-pointer items-center justify-center gap-2 rounded-lg px-5 text-sm font-medium text-white transition active:scale-[0.97] disabled:cursor-not-allowed disabled:opacity-50 ${
            isNote
              ? "bg-amber-500 hover:bg-amber-500/90"
              : "bg-brand hover:bg-brand/90"
          }`}
        >
          <Send className="h-4 w-4" />
          {sending ? "Sending…" : sendLabel}
        </button>
      </div>
      {sendError && (
        <p className="border-t border-line px-4 py-2.5 text-sm text-red-500">
          {sendError}
        </p>
      )}
    </div>
  );
}

// Who the ticket is for, in one line under the title: their name (opens
// their page), business, buttons to call, WhatsApp or email them, and how many
// other tickets of theirs are still open (also opens their page, where
// they're listed)
function CustomerLine({ customer, location, otherOpen }) {
  const iconLink =
    "flex h-8 w-8 items-center justify-center rounded-lg border border-line bg-white text-muted transition hover:border-brand/40 hover:text-brand active:scale-[0.95]";
  return (
    <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-2 text-sm">
      <Link
        to={`/customers/${customer.id}`}
        className="flex min-w-0 items-center gap-2 font-medium hover:text-brand"
      >
        <Avatar name={customer.name} size="sm" />
        <span className="truncate">{customer.name}</span>
      </Link>
      <span className="flex min-w-0 items-center gap-1 text-muted">
        {customer.company ? (
          <Building2 className="h-3.5 w-3.5 shrink-0" />
        ) : (
          <UserRound className="h-3.5 w-3.5 shrink-0" />
        )}
        <span className="truncate">{customer.company ?? "Individual"}</span>
      </span>
      <span className="flex items-center gap-1.5">
        {customer.phone && (
          <a
            href={`tel:${customer.phone}`}
            title={`Call ${customer.phone}`}
            aria-label={`Call ${customer.name}`}
            className={iconLink}
          >
            <Phone className="h-4 w-4" />
          </a>
        )}
        {location && (
          <a
            href={directionsLink(location)}
            target="_blank"
            rel="noreferrer"
            title={`Directions to ${customer.name}${location.note ? ` (${location.note})` : ""}`}
            aria-label={`Directions to ${customer.name}`}
            className={iconLink}
          >
            <Navigation className="h-4 w-4" />
          </a>
        )}
        {whatsappLink(customer.phone) && (
          <a
            href={whatsappLink(customer.phone)}
            target="_blank"
            rel="noreferrer"
            title={`WhatsApp ${customer.phone}`}
            aria-label={`WhatsApp ${customer.name}`}
            className={iconLink}
          >
            <MessageCircle className="h-4 w-4" />
          </a>
        )}
        {customer.email ? (
          <a
            href={`mailto:${customer.email}`}
            title={`Email ${customer.email}`}
            aria-label={`Email ${customer.name}`}
            className={iconLink}
          >
            <Mail className="h-4 w-4" />
          </a>
        ) : (
          <Link
            to={`/customers/${customer.id}`}
            title="No email yet: add one on their page"
            className="text-xs text-muted hover:text-brand"
          >
            No email yet
          </Link>
        )}
      </span>
      {otherOpen.length > 0 && (
        <Link
          to={`/customers/${customer.id}`}
          className="rounded-md bg-brand/10 px-2 py-0.5 text-xs font-medium text-brand transition hover:bg-brand/20"
        >
          {otherOpen.length} other open ticket
          {otherOpen.length === 1 ? "" : "s"}
        </Link>
      )}
    </div>
  );
}

// The panel with status, priority, department, assignee and due date
function Properties({ ticket, me, onChange, onDelete }) {
  return (
    <div className="flex flex-col gap-4">
      <label className={labelClass}>
        Status
        <select
          value={ticket.status}
          onChange={(e) => onChange({ status: e.target.value })}
          className={`${inputClass} cursor-pointer`}
        >
          {Object.entries(STATUSES).map(([id, { label }]) => (
            <option key={id} value={id}>
              {label}
            </option>
          ))}
        </select>
      </label>

      <div className={labelClass}>
        Priority
        <div className="grid grid-cols-4 gap-1.5">
          {Object.entries(PRIORITIES).map(([value, { label }]) => (
            <button
              key={value}
              type="button"
              onClick={() => onChange({ priority: Number(value) })}
              className={`h-9 cursor-pointer rounded-lg border text-xs transition active:scale-[0.97] ${
                ticket.priority === Number(value)
                  ? "border-brand bg-brand/10 font-medium text-brand"
                  : "border-line text-muted hover:border-brand/40 hover:text-brand"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <label className={labelClass}>
        Department
        <select
          value={ticket.department ?? ""}
          onChange={(e) => onChange({ department: e.target.value })}
          className={`${inputClass} cursor-pointer`}
        >
          {/* Only shown while the ticket has no team, e.g. a new request
              from the customer portal. Once a team is picked, it goes away. */}
          {!ticket.department && (
            <option value="" disabled>
              No team yet: pick one
            </option>
          )}
          {DEPARTMENTS.map((d) => (
            <option key={d.id} value={d.id}>
              {d.name}
            </option>
          ))}
        </select>
      </label>

      <div className={labelClass}>
        <div className="flex items-center justify-between gap-2">
          <label htmlFor="assignee">Assigned to</label>
          {/* A tech picking up a ticket nobody (or someone else) has */}
          {ticket.assignee !== me.id && (
            <button
              type="button"
              onClick={() => onChange({ assignee: me.id })}
              className="flex cursor-pointer items-center gap-1 rounded-md px-1.5 py-0.5 text-xs font-medium text-brand transition hover:bg-brand/10 active:scale-[0.97]"
            >
              <Hand className="h-3.5 w-3.5" />
              Assign to me
            </button>
          )}
        </div>
        <select
          id="assignee"
          value={ticket.assignee ?? ""}
          onChange={(e) => onChange({ assignee: e.target.value || null })}
          className={`${inputClass} cursor-pointer`}
        >
          <option value="">Unassigned</option>
          {AGENTS.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
              {a.title ? ` · ${a.title}` : ""}
            </option>
          ))}
        </select>
      </div>

      <label className={labelClass}>
        Due by
        <input
          type="datetime-local"
          value={toInputValue(ticket.dueBy)}
          onChange={(e) =>
            e.target.value &&
            onChange({ dueBy: new Date(e.target.value).getTime() })
          }
          className={`${inputClass} block cursor-pointer appearance-none text-left`}
        />
        <DueLabel ticket={ticket} />
      </label>

      <TicketLocation ticket={ticket} onChange={onChange} />

      {/* Admins and the Super Admin only; asks before deleting */}
      {can(me.role, "deleteTickets") && (
        <button
          type="button"
          onClick={onDelete}
          className="mt-1 flex h-10 cursor-pointer items-center justify-center gap-2 rounded-lg border border-red-200 text-sm text-red-500 transition hover:bg-red-50 active:scale-[0.97]"
        >
          <Trash2 className="h-4 w-4" />
          Delete ticket
        </button>
      )}
    </div>
  );
}

// Which of the customer's saved locations this job is at — pick it, and see
// the building photo + directions so you go to the exact right place.
function TicketLocation({ ticket, onChange }) {
  const [locations, setLocations] = useState(null); // null = loading
  useEffect(() => {
    let live = true;
    api(`/locations?customerId=${ticket.customerId}`)
      .then((r) => live && setLocations(r.locations))
      .catch(() => live && setLocations([]));
    return () => {
      live = false;
    };
  }, [ticket.customerId]);

  // Nothing saved for this customer yet: point to their page to add one
  if (locations !== null && locations.length === 0) {
    return (
      <div className={labelClass}>
        Location
        <p className="text-xs text-muted">
          No locations saved for this customer yet. Add them on the customer's
          page.
        </p>
      </div>
    );
  }

  const chosen = locations?.find((l) => l.id === ticket.locationId) ?? null;
  const place =
    chosen && chosen.latitude != null && chosen.longitude != null
      ? { lat: chosen.latitude, lng: chosen.longitude }
      : null;

  return (
    <div className={labelClass}>
      Location
      <select
        value={ticket.locationId ?? ""}
        onChange={(e) => onChange({ locationId: e.target.value || null })}
        disabled={locations === null}
        className={`${inputClass} cursor-pointer`}
      >
        <option value="">No location</option>
        {(locations ?? []).map((l) => (
          <option key={l.id} value={l.id}>
            {l.label || "Location"}
            {l.address ? ` — ${l.address}` : ""}
          </option>
        ))}
      </select>

      {chosen && (
        <div className="mt-1 rounded-lg border border-line p-2.5">
          {chosen.note && <p className="text-sm">{chosen.note}</p>}
          {chosen.photos?.length > 0 && (
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              {chosen.photos.map((p) => (
                <a key={p.id} href={p.url} target="_blank" rel="noreferrer">
                  <img
                    src={p.url}
                    alt={p.fileName}
                    className="h-14 w-14 rounded-md border border-line object-cover"
                  />
                </a>
              ))}
            </div>
          )}
          {place && (
            <div className="mt-2 flex gap-1.5">
              <a
                href={directionsLink(place)}
                target="_blank"
                rel="noreferrer"
                className="btn-glass flex min-h-8 flex-1 items-center justify-center gap-1.5 rounded-md px-2 text-xs font-medium"
              >
                <Navigation className="h-3.5 w-3.5" />
                Directions
              </a>
              <a
                href={mapsLink(place, "")}
                target="_blank"
                rel="noreferrer"
                className="flex h-8 flex-1 items-center justify-center gap-1.5 rounded-md border border-line px-2 text-xs transition hover:border-brand/40 hover:text-brand"
              >
                <MapPin className="h-3.5 w-3.5" />
                Map
              </a>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// "Are you sure?" before deleting a ticket. It can't be undone, so the
// ticket number has to be typed in first.
function DeleteTicketModal({ ticket, onConfirm, onClose }) {
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const matches = typed.trim().replace(/^#/, "") === String(ticket.id);

  async function handleDelete(e) {
    e.preventDefault();
    if (!matches || busy) return;
    setBusy(true);
    setError("");
    try {
      await onConfirm();
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  }

  return (
    <Modal
      title={`Delete ticket #${ticket.id}?`}
      onClose={onClose}
      onSubmit={handleDelete}
      footer={
        <>
          <button type="button" onClick={onClose} className={secondaryButton}>
            Keep it
          </button>
          <button
            type="submit"
            disabled={!matches || busy}
            className="btn-glass btn-glass-red min-h-8.5 sm:min-h-7 flex-1 cursor-pointer rounded-md px-3 text-sm font-medium transition active:scale-[0.97] disabled:cursor-not-allowed disabled:opacity-50 sm:flex-none py-0.5 leading-5 text-center sm:text-[13px] basis-auto"
          >
            {busy ? "Deleting…" : "Delete for good"}
          </button>
        </>
      }
    >
      <div className="rounded-lg border border-line bg-page p-3 text-sm">
        <p className="font-medium">{ticket.subject}</p>
        <p className="text-muted">
          {ticket.requester.name}
          {ticket.requester.company && ` · ${ticket.requester.company}`}
        </p>
      </div>

      <div className="flex items-start gap-3 rounded-lg bg-red-50 p-3 text-sm text-red-600">
        <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" />
        <p>
          This deletes the ticket and its whole conversation, internal notes and
          history, for good. <strong>It can't be undone.</strong> Knowledge Base
          answers saved from it stay.
        </p>
      </div>
      <p className="text-sm text-muted">
        Finished with it? Setting the status to <strong>Closed</strong> keeps it
        for your records instead.
      </p>

      <label className={labelClass}>
        <span>
          Type <strong>{ticket.id}</strong> to confirm
        </span>
        <input
          autoFocus
          inputMode="numeric"
          autoComplete="off"
          value={typed}
          onChange={(e) => {
            setTyped(e.target.value);
            setError("");
          }}
          placeholder={String(ticket.id)}
          className={inputClass}
        />
      </label>
      {error && <p className="text-sm text-red-500">{error}</p>}
    </Modal>
  );
}

export default function TicketDetail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const {
    me,
    tickets,
    updateTicket,
    deleteTicket,
    addMessage,
    deleteNote,
    editMessage,
    answers,
    addAnswer,
    loadConversation,
    customers,
  } = useData();
  const [showDetails, setShowDetails] = useState(false); // phones only
  // Desktop: the details panel can be collapsed to the side. Saved, so it
  // stays how you left it across a refresh and when moving between pages.
  const [panelOpen, setPanelOpen] = useSavedState("ticket.panelOpen", true);
  // A message if a change (status, assignee...) didn't save
  const [changeError, setChangeError] = useState("");
  const [savedAnswer, setSavedAnswer] = useState(null); // the answer just saved from a note
  // The "save the fix to the Knowledge Base" box: { draft, resolved }
  const [fixBox, setFixBox] = useState(null);
  // Just closed here: say the customer is told, with a WhatsApp button
  const [justClosed, setJustClosed] = useState(null); // ticket id
  const [deleting, setDeleting] = useState(false); // the "are you sure?" box

  const ticket = tickets.find((t) => t.id === Number(id));
  // The list of tickets has no conversations (too much to send for
  // thousands of tickets), so it's loaded when the ticket is opened
  const needsConversation = Boolean(ticket) && !ticket.messages;
  const [loadError, setLoadError] = useState("");
  // Which ticket it was asked for, so it's only asked once
  const asked = useRef(null);
  useEffect(() => {
    // Loaded: forget, so it's asked again if the list ever drops it
    // (e.g. reloaded after reconnecting, with the ticket changed)
    if (!needsConversation) {
      asked.current = null;
      return;
    }
    if (asked.current === id) return;
    asked.current = id;
    loadConversation(Number(id)).catch((err) => setLoadError(err.message));
  }, [needsConversation, id, loadConversation]);

  // Go back to wherever you came from (Inbox, a customer, the dashboard...)
  function goBack() {
    if (window.history.state?.idx > 0) navigate(-1);
    else navigate("/inbox");
  }

  if (!ticket) {
    return (
      <div className="flex min-h-[60vh] flex-col items-center justify-center gap-3 text-center">
        <TicketX className="h-10 w-10 text-muted" />
        <h1 className="text-xl font-semibold">Ticket #{id} doesn't exist</h1>
        <Link
          to="/inbox"
          className="text-sm font-medium text-brand hover:underline"
        >
          Back to Inbox
        </Link>
      </div>
    );
  }

  const customer = ticket.requester;
  const otherOpen = tickets.filter(
    (t) =>
      t.customerId === ticket.customerId && t.id !== ticket.id && !isDone(t),
  );

  // Saved answers that share keywords with this ticket: likely fixes.
  // Answers that were saved from this same ticket are left out.
  const ticketKeywords = extractKeywords(
    `${ticket.subject} ${ticket.subject} ${ticket.description}`,
    8,
  );
  const suggested = answers
    .filter((a) => a.ticketId !== ticket.id)
    .map((a) => ({ answer: a, score: relevance(a, ticketKeywords) }))
    .filter((s) => s.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 3)
    .map((s) => s.answer);

  const hasAnswer = answers.some((a) => a.ticketId === ticket.id);

  // Opens the "save the fix" box, filled in from the ticket: its title,
  // what the customer said, and the fix (the note given, or else the
  // ticket's notes, or else the team's last reply)
  function askToSaveFix(fix, { resolved = false } = {}) {
    const said = (ticket.messages ?? []).filter((m) => m.body?.trim());
    const notes = said.filter((m) => m.kind === "note").map((m) => m.body);
    const lastReply = said.filter((m) => m.kind === "agent").at(-1)?.body;
    const solution = fix?.trim() || notes.join("\n\n") || lastReply || "";
    const problem = ticket.description?.trim() || ticket.subject;
    setFixBox({
      resolved,
      draft: {
        title: ticket.subject,
        department: ticket.department,
        problem,
        solution,
        keywords: extractKeywords(
          `${ticket.subject} ${ticket.subject} ${problem} ${solution}`,
        ),
      },
    });
  }

  // After the status changes here: finished now (and wasn't before)?
  // Ask to save the fix (once per ticket), and if closed, say the
  // customer is told
  function afterStatus(status, before, fix) {
    const finishing = isDone({ status }) && !isDone({ status: before });
    if (finishing && !hasAnswer) askToSaveFix(fix, { resolved: true });
    if (status === "closed") setJustClosed(ticket.id);
  }

  // Sends a reply or note to the server (throws if it doesn't save, so
  // the reply box can keep what was written)
  async function handleSend(
    kind,
    body,
    status,
    saveToAnswers,
    attachmentIds,
    channel,
    bodyHtml,
  ) {
    const before = ticket.status;
    await addMessage(ticket.id, kind, body, status, attachmentIds, channel, bodyHtml);
    setSavedAnswer(null);
    if (status) afterStatus(status, before, body);
    // Ticked "Also save to Knowledge Base" (and not asked already above)
    if (saveToAnswers && !(status && isDone({ status }) && !hasAnswer))
      askToSaveFix(body);
  }

  // Saves what's in the box. The notes on the ticket stay as they are.
  async function saveFix(fields) {
    const answer = await addAnswer({
      ...fields,
      ticketId: ticket.id,
      source: "note",
    });
    setSavedAnswer(answer);
  }

  const closedNow = justClosed === ticket.id && ticket.status === "closed";
  const closedText = `Hi ${customer.name.split(" ")[0]}, your request #${ticket.id} (${ticket.subject}) is now closed. If you need anything else, just let us know.`;
  // The opening message (lowest id) is the ticket description — matches
  // how the server decides what an Admin may edit.
  const descId = (ticket.messages ?? []).reduce(
    (lo, m) => (lo == null || m.id < lo ? m.id : lo),
    null,
  );

  return (
    <div className="flex flex-col gap-4 sm:gap-6">
      {changeError && (
        <p
          role="alert"
          className="flex items-start gap-2 rounded-lg bg-red-50 p-3 text-sm text-red-600"
        >
          <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" />
          {changeError}
        </p>
      )}
      <div
        className={`grid grid-cols-1 gap-4 sm:gap-6 ${
          panelOpen ? "lg:grid-cols-[1fr_20rem]" : "lg:grid-cols-1"
        }`}
      >
        {/* Right side on desktop: ticket details.
            Desktop: stays pinned in view while the conversation scrolls,
            and scrolls on its own if it's taller than the screen
            (7rem = the top bar plus the page's padding above and below).
            Collapses to the side on desktop (panelOpen); still shows,
            stacked, on phones. */}
        <aside
          className={`flex flex-col gap-4 lg:sticky lg:top-0 lg:order-2 lg:max-h-[calc(100vh-7rem)] lg:self-start lg:overflow-y-auto lg:overscroll-contain ${
            panelOpen ? "" : "lg:hidden"
          }`}
        >
          <div className="rounded-xl border border-line bg-white">
            <div className="flex items-center justify-between p-4">
              <button
                type="button"
                onClick={() => setShowDetails((s) => !s)}
                className="flex flex-1 cursor-pointer items-center justify-between gap-2 text-left lg:cursor-default"
              >
                <span className="font-semibold">Ticket details</span>
                <ChevronDown
                  className={`h-4 w-4 text-muted transition lg:hidden ${showDetails ? "rotate-180" : ""}`}
                />
              </button>
              {/* Desktop only: collapse the whole panel to the side */}
              <button
                type="button"
                onClick={() => setPanelOpen(false)}
                title="Hide details"
                aria-label="Hide details"
                className="ml-2 hidden cursor-pointer rounded-md p-1 text-muted transition hover:bg-brand/10 hover:text-brand lg:inline-flex"
              >
                <PanelRightClose className="h-4 w-4" />
              </button>
            </div>
            <div
              className={`border-t border-line p-4 lg:block ${showDetails ? "block" : "hidden"}`}
            >
              <Properties
                ticket={ticket}
                me={me}
                onChange={async (changes) => {
                  setChangeError("");
                  const before = ticket.status;
                  try {
                    await updateTicket(ticket.id, changes);
                    if (changes.status) afterStatus(changes.status, before);
                  } catch (err) {
                    setChangeError(err.message);
                  }
                }}
                onDelete={() => setDeleting(true)}
              />
            </div>
          </div>

          {/* Jobs on the calendar for this ticket (TicketJobs.jsx) */}
          <div className="rounded-xl border border-line bg-white p-4">
            <p className="mb-2 font-semibold">Jobs</p>
            <TicketJobs ticket={ticket} />
          </div>

          {/* Billing it in QuickBooks (TicketInvoice.jsx) */}
          <TicketInvoice ticket={ticket} />

          {suggested.length > 0 && (
            <div className="rounded-xl border border-line bg-white p-4">
              <p className="mb-2 flex items-center gap-2 font-semibold">
                <BookOpen className="h-4 w-4 text-brand" />
                Suggested fixes
              </p>
              <ul className="flex flex-col gap-1">
                {suggested.map((a) => (
                  <li key={a.id}>
                    <Link
                      to={answerLink(a)}
                      className="block rounded-md px-2 py-1.5 text-sm transition hover:bg-brand/5 hover:text-brand"
                    >
                      <span className="block truncate font-medium">
                        {a.title}
                      </span>
                      <span className="block truncate text-xs text-muted">
                        {a.solution}
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </aside>

        {/* Left side: the header (so the details panel on the right lines up
            with the Back button) and then the conversation */}
        <section className="flex min-w-0 flex-col gap-4 lg:order-1">
          {/* Desktop only: bring the collapsed details panel back */}
          {!panelOpen && (
            <button
              type="button"
              onClick={() => setPanelOpen(true)}
              className="hidden cursor-pointer items-center gap-1.5 self-end rounded-lg border border-line bg-white px-3 py-1.5 text-sm text-muted transition hover:border-brand/40 hover:text-brand active:scale-[0.97] lg:inline-flex"
            >
              <PanelRightOpen className="h-4 w-4" />
              Ticket details
            </button>
          )}
          <div className="flex flex-col gap-3">
            <button
              type="button"
              onClick={goBack}
              className="flex w-fit cursor-pointer items-center gap-1.5 text-sm text-muted transition hover:text-brand"
            >
              <ArrowLeft className="h-4 w-4" />
              Back
            </button>
            <div>
              <p className="text-sm font-medium text-muted">
                Ticket #{ticket.id}
              </p>
              <h1 className="mt-1 text-xl font-semibold sm:text-2xl">
                {ticket.subject}
              </h1>
              <CustomerLine
                customer={customer}
                location={
                  // The customer's saved location (from their customer record)
                  customers.find((c) => c.id === ticket.customerId)?.location
                }
                otherOpen={otherOpen}
              />
              <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2">
                <StatusBadge status={ticket.status} />
                <PriorityBadge priority={ticket.priority} />
                <DueLabel ticket={ticket} />
                <span className="text-sm text-muted">
                  Opened {timeAgo(ticket.createdAt)}{" "}
                  {ticket.source === "agent"
                    ? "by the team"
                    : `via ${SOURCES[ticket.source] ?? ticket.source}`}
                </span>
              </div>
              {/* Tags, e.g. brought over from Freshdesk */}
              {ticket.tags?.length > 0 && (
                <ul className="mt-3 flex flex-wrap gap-1.5">
                  {ticket.tags.map((tag) => (
                    <li
                      key={tag}
                      className="flex items-center gap-1 rounded-md bg-brand/10 px-2 py-0.5 text-xs font-medium text-brand"
                    >
                      <Tag className="h-3 w-3" />
                      {tag}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
          {/* Only the messages and notes. Changes (status, assigned,
              priority...) aren't shown here: they go to the bell. */}
          {!ticket.messages && (
            <p className="flex items-center gap-2 rounded-xl border border-line bg-white p-4 text-sm text-muted">
              {loadError ? (
                <span className="text-red-500">{loadError}</span>
              ) : (
                <>
                  <Droplets className="h-4 w-4" />
                  Loading the conversation…
                </>
              )}
            </p>
          )}
          <ul className="flex flex-col gap-3">
            {(ticket.messages ?? [])
              .filter((m) => m.kind !== "event")
              .map((m) => (
                <Message
                  key={m.id}
                  message={m}
                  // Notes can be deleted by whoever wrote them, or an Admin
                  // Notes and replies can be saved to the Knowledge Base
                  onSaveFix={
                    m.kind === "note" || m.kind === "agent"
                      ? (body) => askToSaveFix(body)
                      : undefined
                  }
                  onDelete={
                    m.kind === "note" &&
                    (m.authorId === me.id || can(me.role, "deleteTickets"))
                      ? (note) => deleteNote(ticket.id, note.id)
                      : undefined
                  }
                  // Agents edit their own notes; Admins edit any note and
                  // the ticket description (the opening message).
                  onEdit={
                    (m.kind === "note" &&
                      (m.authorId === me.id ||
                        can(me.role, "deleteTickets"))) ||
                    (m.id === descId && can(me.role, "deleteTickets"))
                      ? (msg, fields) =>
                          editMessage(ticket.id, msg.id, fields)
                      : undefined
                  }
                />
              ))}
          </ul>

          {savedAnswer?.ticketId === ticket.id && (
            <div className="flex items-center gap-2 rounded-lg bg-brand/10 px-3 py-2.5 text-sm text-brand">
              <CircleCheck className="h-4 w-4 shrink-0" />
              <p className="flex-1">
                Note saved to the{" "}
                <Link
                  to={answerLink(savedAnswer)}
                  className="font-medium underline"
                >
                  Knowledge Base
                </Link>{" "}
                with keywords: {savedAnswer.keywords.join(", ")}
              </p>
            </div>
          )}

          {closedNow && (
            <div className="flex flex-col gap-2 rounded-lg border border-line bg-white px-3 py-2.5 text-sm sm:flex-row sm:items-center">
              <CircleCheck className="hidden h-4 w-4 shrink-0 text-brand sm:block" />
              <p className="flex-1">
                Ticket closed.{" "}
                {customer.email && ticket.emailReady
                  ? `${customer.name.split(" ")[0]} gets an email saying #${ticket.id} is closed, in about a minute.`
                  : "The customer isn't emailed (no email address, or no company mailbox yet)."}
              </p>
              {whatsappLink(customer.phone) && (
                <a
                  href={whatsappLink(customer.phone, closedText)}
                  target="_blank"
                  rel="noreferrer"
                  className="flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-lg border border-line px-3 font-medium text-brand transition hover:border-brand/40 hover:bg-brand/5 active:scale-[0.97]"
                >
                  <MessageCircle className="h-4 w-4" />
                  Tell them on WhatsApp
                </a>
              )}
              <button
                type="button"
                onClick={() => setJustClosed(null)}
                className="h-9 shrink-0 cursor-pointer rounded-lg px-3 text-muted transition hover:bg-line/50 hover:text-ink"
              >
                Done
              </button>
            </div>
          )}

          {/* key: a fresh reply box for every ticket, so drafts never follow you */}
          <Composer key={ticket.id} ticket={ticket} onSend={handleSend} />
        </section>
      </div>

      {fixBox && (
        <AnswerModal
          draft={fixBox.draft}
          heading={
            fixBox.resolved
              ? "Save the fix to the Knowledge Base?"
              : "Save to Knowledge Base"
          }
          intro={
            fixBox.resolved
              ? "This ticket is finished. Tidy up how it was fixed so the next person finds it. The notes on the ticket stay as they are."
              : "Tidy it up for the Knowledge Base. The note on the ticket stays as it is."
          }
          cancelLabel={fixBox.resolved ? "Skip" : "Cancel"}
          onSave={saveFix}
          onClose={() => setFixBox(null)}
        />
      )}

      {deleting && (
        <DeleteTicketModal
          ticket={ticket}
          onConfirm={async () => {
            await deleteTicket(ticket.id);
            navigate("/inbox", { replace: true });
          }}
          onClose={() => setDeleting(false)}
        />
      )}
    </div>
  );
}
