import { useEffect, useState } from "react";
import { ThemeToggleButton } from "./ThemeToggle";
import Logo from "./Logo";
import { APP_NAME } from "../brand";

// The points of the network pictures, like devices on a network, each
// linked to the middle (the "uplink"). Coordinates are in a 400 × 400
// box, with the middle at 200, 200.
const PANEL_NODES = [
  [70, 90],
  [200, 40],
  [330, 80],
  [365, 210],
  [320, 335],
  [195, 365],
  [70, 320],
  [35, 200],
];
// Behind the sign-in form: spread wider, out towards the edges, so the
// form in the middle stays clear
const FORM_NODES = [
  [30, 40],
  [150, 10],
  [300, 25],
  [385, 110],
  [390, 270],
  [330, 385],
  [175, 395],
  [40, 360],
  [10, 215],
];
const CENTRE = [200, 200];

// A network picture: points linked to the middle, with small dots
// travelling along the links towards the centre, over and over. It's
// drawn in the text colour of whatever it sits in (white on the green
// panel, green behind the form).
//   nodes  the points (see above)
//   faint  much lighter, for behind the form
//   fill   stretch to cover the whole area instead of staying square
// Anyone with "reduce motion" switched on gets it without the moving dots.
function Network({ nodes, faint = false, fill = false }) {
  const [still] = useState(
    () => window.matchMedia("(prefers-reduced-motion: reduce)").matches,
  );
  const o = faint ? 0.4 : 1; // how strong everything is
  const ring = nodes.map((node, i) => [node, nodes[(i + 1) % nodes.length]]);
  return (
    <svg
      viewBox="0 0 400 400"
      preserveAspectRatio={fill ? "xMidYMid slice" : "xMidYMid meet"}
      className="absolute inset-0 h-full w-full"
      aria-hidden="true"
    >
      {ring.map(([a, b], i) => (
        <line
          key={`r${i}`}
          x1={a[0]}
          y1={a[1]}
          x2={b[0]}
          y2={b[1]}
          stroke="currentColor"
          strokeOpacity={0.1 * o}
          strokeWidth="1"
        />
      ))}
      {nodes.map(([x, y], i) => (
        <g key={i}>
          <line
            x1={x}
            y1={y}
            x2={CENTRE[0]}
            y2={CENTRE[1]}
            stroke="currentColor"
            strokeOpacity={0.18 * o}
            strokeWidth="1.2"
          />
          <circle
            cx={x}
            cy={y}
            r="5"
            fill="currentColor"
            fillOpacity={0.35 * o}
          />
          <circle
            cx={x}
            cy={y}
            r="11"
            fill="currentColor"
            fillOpacity={0.08 * o}
          />
          {!still && (
            <circle r="2.6" fill="currentColor">
              <animateMotion
                dur={faint ? "4.5s" : "3.2s"}
                begin={`${i * 0.5}s`}
                repeatCount="indefinite"
                path={`M${x},${y} L${CENTRE[0]},${CENTRE[1]}`}
              />
              <animate
                attributeName="opacity"
                values={`0;${0.9 * o};${0.9 * o};0`}
                keyTimes="0;0.15;0.8;1"
                dur={faint ? "4.5s" : "3.2s"}
                begin={`${i * 0.5}s`}
                repeatCount="indefinite"
              />
            </circle>
          )}
        </g>
      ))}
    </svg>
  );
}

// The frame for the sign-in and invite pages.
//   Big screens: a green panel on the left (the logo in the middle of a
//   moving network picture) and the form on the right, with a much
//   fainter network behind it.
//   Phones and tablets: a shorter green banner across the top with the
//   same moving network and the logo, and the form on a sheet that
//   slides up over the bottom of it, like an app.
// The whole frame is pinned to the screen (fixed), so pulling down on a
// phone doesn't drag the page around. If the form is taller than the
// space it has (small phones, the keyboard open), only the form part
// scrolls, and it doesn't bounce.
// Things come in with short animations (index.css).
export default function AuthShell({ title, children }) {
  useEffect(() => {
    document.title = `${title} · ${APP_NAME}`;
  }, [title]);

  // While this page is open, stop the phone's "rubber band" pull on the
  // page itself, then put things back the way they were when leaving
  // (the rest of the app scrolls as a whole page on phones).
  useEffect(() => {
    const html = document.documentElement;
    const body = document.body;
    const before = {
      htmlOverscroll: html.style.overscrollBehavior,
      bodyOverscroll: body.style.overscrollBehavior,
      bodyOverflow: body.style.overflow,
    };
    html.style.overscrollBehavior = "none";
    body.style.overscrollBehavior = "none";
    body.style.overflow = "hidden";
    return () => {
      html.style.overscrollBehavior = before.htmlOverscroll;
      body.style.overscrollBehavior = before.bodyOverscroll;
      body.style.overflow = before.bodyOverflow;
    };
  }, []);

  return (
    // fixed inset-0: the frame always fills the screen exactly and never
    // moves. Phones: a column (banner on top, the sheet takes the rest).
    // Big screens: two equal halves side by side (grid-cols-2 also stops
    // long text, like an email address, from stretching things wider
    // than the screen).
    <div className="fixed inset-0 flex flex-col overflow-hidden bg-page lg:grid lg:grid-cols-2">
      {/* Light / dark switch in the top corner (on a white pill on phones,
          so it shows on the green banner) */}
      <div className="absolute right-3 top-3 z-20 rounded-xl bg-white/90 shadow-sm lg:bg-transparent lg:shadow-none">
        <ThemeToggleButton />
      </div>

      {/* Big screens: the welcome panel. A column: the logo and name centre
          in the space above, the copyright sits at the bottom in normal
          flow so the two can never overlap, whatever the screen size. */}
      <div className="relative hidden overflow-hidden bg-brand text-white lg:flex lg:flex-col">
        <div className="flex min-h-0 flex-1 flex-col items-center justify-center px-8 pt-8">
          {/* The network, as big as fits — capped by width AND height
              (52vh) so it shrinks on short screens instead of shoving the
              name down into the copyright */}
          <div className="animate-fade-in relative aspect-square w-[min(80%,34rem,52vh)]">
            <Network nodes={PANEL_NODES} />
            <div className="absolute inset-0 flex items-center justify-center">
              <div className="animate-rise-in wait-2 rounded-[1.4rem] shadow-2xl shadow-black/20">
                <Logo light className="h-20 w-20 xl:h-24 xl:w-24" />
              </div>
            </div>
          </div>

          <p className="animate-rise-in wait-3 mt-3 text-3xl font-semibold tracking-tight">
            {APP_NAME}
          </p>
        </div>

        <p className="animate-fade-in shrink-0 pb-8 text-center text-sm text-white/70">
          © {new Date().getFullYear()} {APP_NAME}
        </p>
      </div>

      {/* Phones and tablets: the green banner, with the moving network
          and the logo and name in the middle. shrink-0 keeps it the same
          height, even when the keyboard is open. */}
      <div className="relative flex h-[38dvh] min-h-60 shrink-0 items-center justify-center overflow-hidden bg-brand pb-6 text-white lg:hidden">
        <div className="animate-fade-in absolute inset-0">
          <Network nodes={PANEL_NODES} />
        </div>
        <div className="relative flex flex-col items-center gap-2">
          <div className="animate-rise-in wait-1 rounded-2xl shadow-xl shadow-black/20">
            <Logo light className="h-16 w-16" />
          </div>
          <p className="animate-rise-in wait-2 text-2xl font-semibold tracking-tight">
            {APP_NAME}
          </p>
        </div>
      </div>

      {/* The form, with a faint green network behind it. Phones: on a
          sheet with rounded top corners that sits over the bottom of the
          banner. Big screens: centred on its side. The sheet itself
          never moves; the network stays put behind it and only the
          inner part scrolls if it has to. */}
      <div className="relative z-10 -mt-6 flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-t-3xl bg-page shadow-[0_-8px_24px_rgb(0_0_0/0.08)] lg:mt-0 lg:rounded-none lg:shadow-none">
        <div className="animate-fade-in pointer-events-none absolute inset-0 text-brand">
          <Network nodes={FORM_NODES} faint fill />
        </div>

        {/* The scrolling part. overscroll-none: no bounce when you pull
            past the top or bottom */}
        <div className="relative flex h-full flex-col items-center overflow-y-auto overscroll-none px-5 pb-10 pt-8 sm:px-6 lg:py-10">
          {/* The form rises into place (my-auto centres it on big
              screens but lets it scroll if it's ever too tall) */}
          <div className="animate-rise-in wait-2 relative w-full max-w-sm lg:my-auto">
            {children}
          </div>
        </div>
      </div>
    </div>
  );
}
