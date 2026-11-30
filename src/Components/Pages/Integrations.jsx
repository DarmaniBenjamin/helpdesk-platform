import { useState } from "react";
import { Check, Copy, ExternalLink, Globe } from "lucide-react";
import { copyText } from "../copyText";
import IntegrationCard from "../IntegrationCard";
import BackupAlerts from "../BackupAlerts";
import EmailIntegration from "../EmailIntegration";
// Phone (PBX) hidden for now — card off the list, code and /api/phone route
// left in place. To bring it back: restore the import and <PhoneIntegration />.
// import PhoneIntegration from "../PhoneIntegration";
import QuickBooksIntegration from "../QuickBooksIntegration";
import WhatsAppIntegration from "../WhatsAppIntegration";
import MyIntegrations from "../MyIntegrations";
import { can } from "../teamRoles";
import useData from "../../useData";
import { inputClass, labelClass, secondaryButton } from "../formStyles";

// Integrations: every way customers can reach the helpdesk, in one
// place. Each one turns what comes in (a form, an email, a WhatsApp
// message, a phone call) into tickets in the same Inbox.
//
// Website form (here), email (EmailIntegration.jsx), WhatsApp
// (WhatsAppIntegration.jsx), phone (PhoneIntegration.jsx), QuickBooks
// invoices (QuickBooksIntegration.jsx) and backup alerts (BackupAlerts.jsx).

function CopyButton({ value, label }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      onClick={async () => {
        if (await copyText(value, `Copy the ${label}:`)) {
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        }
      }}
      className={`${secondaryButton} flex items-center justify-center gap-2`}
    >
      {copied ? (
        <Check className="h-4 w-4 text-brand" />
      ) : (
        <Copy className="h-4 w-4" />
      )}
      {copied ? "Copied" : `Copy ${label}`}
    </button>
  );
}

// The public request form (/request): its link, and the code to put it
// on another website, with its colours picked here
function WebsiteForm() {
  const origin = window.location.origin;
  const [dark, setDark] = useState(false);
  const [accent, setAccent] = useState("");

  const extras = [
    dark ? "theme=dark" : "",
    /^#?[0-9a-f]{6}$/i.test(accent) ? `accent=${accent.replace("#", "")}` : "",
  ].filter(Boolean);
  const src = `${origin}/request?embed=1${extras.length ? `&${extras.join("&")}` : ""}`;
  const link = `${origin}/request`;

  // The iframe, plus a few lines that let it grow and shrink with the
  // form (the form tells the page its height, see RequestForm.jsx)
  const embed = `<iframe id="deskflow-form" src="${src}" title="Contact support" style="width:100%;border:0;min-height:600px"></iframe>
<script>
  window.addEventListener("message", function (e) {
    if (e.origin !== "${origin}" || !e.data || e.data.type !== "deskflow-height") return;
    document.getElementById("deskflow-form").style.height = e.data.height + "px";
  });
</script>`;

  return (
    <IntegrationCard icon={Globe} title="Website form" on={true}>
      <p className="text-sm text-muted">
        Anyone can send a request without an account. Each one becomes a ticket,
        and the customer is added or matched by email.
      </p>

      {/* The link */}
      <div className="flex flex-col gap-2">
        <p className="text-sm font-medium">Share the link</p>
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <code className="min-w-0 flex-1 truncate rounded-lg border border-line bg-page px-3 py-2.5 font-mono text-sm">
            {link}
          </code>
          <div className="flex gap-2">
            <CopyButton value={link} label="link" />
            <a
              href={link}
              target="_blank"
              rel="noreferrer"
              className={`${secondaryButton} flex items-center justify-center gap-2`}
            >
              <ExternalLink className="h-4 w-4" />
              Open
            </a>
          </div>
        </div>
      </div>

      {/* Putting it on another website */}
      <div className="flex flex-col gap-3">
        <div>
          <p className="text-sm font-medium">Put it on your website</p>
          <p className="text-sm text-muted">
            Paste this where the form should appear, e.g. a Custom HTML block in
            WordPress. It fits its height to the form by itself.
          </p>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <label className={labelClass}>
            <span>Button colour</span>
            <div className="flex gap-2">
              <input
                type="color"
                value={
                  /^#?[0-9a-f]{6}$/i.test(accent)
                    ? `#${accent.replace("#", "")}`
                    : "#00b67a"
                }
                onChange={(e) => setAccent(e.target.value)}
                aria-label="Pick a colour"
                className="h-11 w-12 shrink-0 cursor-pointer rounded-lg border border-line bg-white p-1"
              />
              <input
                value={accent}
                onChange={(e) => setAccent(e.target.value.trim())}
                placeholder="Helpdesk green"
                autoCapitalize="none"
                spellCheck="false"
                className={inputClass}
              />
            </div>
          </label>
          <div className={labelClass}>
            <span>Colours</span>
            <div className="flex h-11 rounded-lg border border-line bg-white p-1 text-sm">
              {[
                { label: "Light", value: false },
                { label: "Dark", value: true },
              ].map((t) => (
                <button
                  key={t.label}
                  type="button"
                  onClick={() => setDark(t.value)}
                  className={`flex-1 cursor-pointer rounded-md transition active:scale-[0.97] ${
                    dark === t.value
                      ? "bg-brand/10 font-medium text-brand"
                      : "text-muted hover:text-ink"
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        <pre className="max-h-56 overflow-auto whitespace-pre-wrap break-all rounded-lg border border-line bg-page p-3 font-mono text-xs leading-relaxed">
          {embed}
        </pre>
        <div className="flex">
          <CopyButton value={embed} label="code" />
        </div>
      </div>
    </IntegrationCard>
  );
}

export default function Integrations() {
  const { me } = useData();
  // Agents: only their own email and WhatsApp
  if (!can(me?.role, "integrations")) return <MyIntegrations />;
  return (
    <div className="flex flex-col gap-1.5 sm:gap-2">
      <div>
        <h1 className="text-2xl font-semibold sm:text-3xl">Integrations</h1>
        <p className="mt-1 text-sm text-muted">
          Every way customers can reach you, landing in one Inbox.
        </p>
      </div>

      <WebsiteForm />
      <EmailIntegration />
      <WhatsAppIntegration />
      {/* <PhoneIntegration /> — hidden for now (see note at the import) */}
      <QuickBooksIntegration />
      <BackupAlerts />
    </div>
  );
}
