const __vite__mapDeps=(i,m=__vite__mapDeps,d=(m.f||(m.f=["assets/PortalHome-Bb-4Fu-N.js","assets/createLucideIcon-DW12Ni9B.js","assets/chevron-right-BgpSFEGT.js","assets/PortalStatusBadge-BA-hc9TZ.js","assets/index-C0l7140S.js","assets/react-dom-BDOhiyan.js","assets/x-DluOWJmv.js","assets/index-in5TPhFU.css","assets/Dashboard-BTDFGmOH.js","assets/trending-up-BRf3tXcD.js","assets/StatusBadge-BS4cxJ5W.js","assets/DueLabel-CWO4d606.js","assets/BarChart-C_Tc3rkG.js","assets/Card-C_nW6SGP.js","assets/PriorityBadge-BKRu_fk1.js"])))=>i.map(i=>d[i]);
import{n as e,o as t,r as n}from"./createLucideIcon-DW12Ni9B.js";import{t as r}from"./react-dom-BDOhiyan.js";import{t as i}from"./arrow-left-Ccf6vF0u.js";import{Ft as a,It as o,M as s,Ot as c,Pt as l,Tt as u,at as d,d as f,f as p,t as m}from"./index-C0l7140S.js";import{t as h}from"./AuthShell-DZU2iyue.js";var g=t(n(),1),_=r(),v=e(),y=1150,b=700,x=`
.sia { animation: sia-in 0.2s ease-out backwards; }
.sia.sia-drain { animation: sia-out 0.25s ease-in forwards; }
/* After lift-off the screen stays covered: the app replaces it the moment
   the arrow is gone, so the sign-in page is never seen in between */
.sia svg * { transform-box: fill-box; }

/* 1. The spill: spreads out wide, wobbles, then pulls in as the liquid
      rises into the arrow */
.sia-puddle { transform-origin: center; animation: sia-spill 1.15s cubic-bezier(.3,1.4,.5,1) forwards; }
@keyframes sia-spill {
  0% { transform: scale(0, 0.4); }
  30% { transform: scale(1.15, 1.1); }
  42% { transform: scale(0.95, 1); }
  100% { transform: scale(0.5, 0.75); }
}

/* Little drops bubbling up out of the puddle while it waits */
.sia-drop { transform-origin: center; opacity: 0; animation: sia-bubble 1.4s ease-in-out infinite; }
.sia-drop:nth-of-type(2) { animation-delay: 0.45s; }
.sia-drop:nth-of-type(3) { animation-delay: 0.9s; }
@keyframes sia-bubble {
  0% { opacity: 0; transform: translateY(0) scale(0.4); }
  20% { opacity: 1; }
  50% { transform: translateY(-26px) scale(1); }
  100% { opacity: 0; transform: translateY(0) scale(0.5); }
}

/* 2. The arrow forms: the stem rises out of the puddle, then the head
      pops open at the top */
.sia-stem { transform-origin: 50% 100%; animation: sia-rise 0.6s cubic-bezier(.3,1.3,.5,1) 0.4s backwards; }
@keyframes sia-rise { from { transform: scaleY(0); } }
.sia-head { transform-origin: 50% 0%; animation: sia-pop 0.4s cubic-bezier(.3,1.6,.5,1) 0.8s backwards; }
@keyframes sia-pop { from { transform: scale(0, 0); } }

/* 3. Waiting: a gentle bob */
.sia-arrow { animation: sia-bob 1.6s ease-in-out 1.15s infinite; }
@keyframes sia-bob { 50% { transform: translateY(-6px); } }

/* 4. Lift-off: a quick crouch, then up and away, stretching as it goes */
.sia-shoot .sia-arrow { animation: sia-launch 0.7s cubic-bezier(.55,0,.9,.35) forwards; }
@keyframes sia-launch {
  0% { transform: translateY(0) scaleY(1); }
  18% { transform: translateY(14px) scaleY(0.86); }
  100% { transform: translateY(-140vh) scaleY(1.7); }
}
.sia-shoot .sia-puddle { animation: sia-settle 0.5s ease-out forwards; }
@keyframes sia-settle {
  0% { transform: scale(0.5, 0.75); }
  25% { transform: scale(1.25, 0.6); }
  100% { transform: scale(0, 0); opacity: 0; }
}
.sia-shoot .sia-drop { animation: none; opacity: 0; }

/* The splash: drops flying up and out as the arrow leaves */
.sia-splash { opacity: 0; transform-origin: center; }
.sia-shoot .sia-splash { animation: sia-fly 0.55s cubic-bezier(.2,.8,.4,1) 0.1s forwards; }
@keyframes sia-fly {
  0% { opacity: 1; transform: translate(0, 0) scale(1); }
  100% { opacity: 0; transform: translate(var(--x), var(--y)) scale(0.3); }
}

/* A streak left behind as it shoots up */
.sia-trail { opacity: 0; transform-origin: 50% 100%; }
.sia-shoot .sia-trail { animation: sia-streak 0.6s ease-out 0.12s forwards; }
@keyframes sia-streak {
  0% { opacity: 0; transform: scaleY(0.2); }
  30% { opacity: 0.5; transform: scaleY(1); }
  100% { opacity: 0; transform: scaleY(1.4) translateY(-60px); }
}

.sia-text { animation: sia-in 0.4s ease-out 0.9s backwards; }
.sia-shoot .sia-text, .sia-drain .sia-text { opacity: 0; transition: opacity 0.2s; }
@keyframes sia-in { from { opacity: 0; } }
@keyframes sia-out { to { opacity: 0; } }
`,S=[{cx:85,x:`-46px`,y:`-38px`,r:6},{cx:115,x:`44px`,y:`-44px`,r:6},{cx:75,x:`-70px`,y:`-12px`,r:4.5},{cx:125,x:`68px`,y:`-16px`,r:4.5},{cx:100,x:`-8px`,y:`-60px`,r:4}];function C({status:e,onFinished:t,onCancelled:n}){let[r,i]=(0,g.useState)(`forming`),a=(0,g.useRef)(0);return(0,g.useEffect)(()=>{a.current=Date.now()},[]),(0,g.useEffect)(()=>{let r=[];if(e===`done`){let e=Math.max(0,y-(Date.now()-a.current));r.push(setTimeout(()=>i(`shoot`),e)),r.push(setTimeout(t,e+b))}else e===`failed`&&(r.push(setTimeout(()=>i(`drain`),0)),r.push(setTimeout(n,260)));return()=>r.forEach(clearTimeout)},[e]),(0,_.createPortal)((0,v.jsxs)(`div`,{role:`status`,"aria-live":`polite`,className:`sia fixed inset-0 z-60 flex flex-col items-center justify-center overflow-hidden bg-page ${r===`shoot`?`sia-shoot`:``} ${r===`drain`?`sia-drain`:``}`,children:[(0,v.jsx)(`style`,{children:x}),(0,v.jsxs)(`svg`,{viewBox:`0 0 200 300`,className:`h-72 w-48 overflow-visible text-brand`,children:[(0,v.jsxs)(`defs`,{children:[(0,v.jsxs)(`filter`,{id:`sia-goo`,children:[(0,v.jsx)(`feGaussianBlur`,{in:`SourceGraphic`,stdDeviation:`6`,result:`blur`}),(0,v.jsx)(`feColorMatrix`,{in:`blur`,mode:`matrix`,values:`1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 20 -8`,result:`goo`}),(0,v.jsx)(`feComposite`,{in:`SourceGraphic`,in2:`goo`,operator:`atop`})]}),(0,v.jsxs)(`linearGradient`,{id:`sia-streak`,x1:`0`,y1:`1`,x2:`0`,y2:`0`,children:[(0,v.jsx)(`stop`,{offset:`0`,stopColor:`currentColor`,stopOpacity:`0.6`}),(0,v.jsx)(`stop`,{offset:`1`,stopColor:`currentColor`,stopOpacity:`0`})]})]}),(0,v.jsx)(`rect`,{className:`sia-trail`,x:`94`,y:`-40`,width:`12`,height:`280`,rx:`6`,fill:`url(#sia-streak)`}),(0,v.jsxs)(`g`,{filter:`url(#sia-goo)`,fill:`currentColor`,children:[(0,v.jsx)(`ellipse`,{className:`sia-puddle`,cx:`100`,cy:`258`,rx:`60`,ry:`12`}),(0,v.jsx)(`circle`,{className:`sia-drop`,cx:`78`,cy:`252`,r:`6`}),(0,v.jsx)(`circle`,{className:`sia-drop`,cx:`118`,cy:`252`,r:`5`}),(0,v.jsx)(`circle`,{className:`sia-drop`,cx:`100`,cy:`250`,r:`5`}),S.map((e,t)=>(0,v.jsx)(`circle`,{className:`sia-splash`,cx:e.cx,cy:`252`,r:e.r,style:{"--x":e.x,"--y":e.y}},t)),(0,v.jsxs)(`g`,{className:`sia-arrow`,children:[(0,v.jsx)(`rect`,{className:`sia-stem`,x:`91`,y:`104`,width:`18`,height:`152`,rx:`9`}),(0,v.jsx)(`path`,{className:`sia-head`,d:`M60 140 100 100 140 140`,fill:`none`,stroke:`currentColor`,strokeWidth:`18`,strokeLinecap:`round`,strokeLinejoin:`round`})]})]})]}),(0,v.jsx)(`p`,{className:`sia-text mt-2 text-sm text-muted`,children:`Signing you in…`})]}),document.body)}var w=`h-11 w-full cursor-pointer rounded-lg bg-brand px-5 text-sm font-medium text-white transition hover:bg-brand/90 active:scale-[0.98] disabled:cursor-wait disabled:opacity-70`;function T(){let{me:e,authChecked:t,signIn:n,signIn2fa:r,logout:_}=c(),y=o(),b=a(),[x,S]=(0,g.useState)(`signin`),[T,E]=(0,g.useState)(``),[D,O]=(0,g.useState)(``),[k,A]=(0,g.useState)(``),[j,M]=(0,g.useState)(!1),[N,P]=(0,g.useState)(!1),[F,I]=(0,g.useState)(null),[L,R]=(0,g.useState)(``),[z,B]=(0,g.useState)(!1),[V,H]=(0,g.useState)(!1),U=(0,g.useRef)(!1);(0,g.useEffect)(()=>{t&&!U.current&&(U.current=!0,e&&_())},[t,e,_]);function W(e){let t=e===`customer`?`/portal`:`/`,n=b.state?.from,r=n&&e===`customer`===n.startsWith(`/portal`);y(r?n:t,{replace:!0})}let[G,K]=(0,g.useState)(null),q=(0,g.useRef)(null),J=()=>window.matchMedia(`(prefers-reduced-motion: reduce)`).matches;async function Y(e){e.preventDefault(),M(!0),A(``),J()||K(`loading`);try{let e=await n(T,D);if(e.twoFactorRequired){I(e.pending),R(``),B(!1),S(`2fa`),M(!1),K(null);return}X(e.user)}catch(e){A(e.message),M(!1),K(e=>e?`failed`:null),e.status===401&&H(!0)}}function X(e){q.current=e,e.role===`customer`?l(()=>import(`./PortalHome-Bb-4Fu-N.js`),__vite__mapDeps([0,1,2,3,4,5,6,7])):l(()=>import(`./Dashboard-BTDFGmOH.js`),__vite__mapDeps([8,1,9,4,5,6,7,10,11,12,13,14])),J()?W(e.role):K(`done`)}async function Z(e){e.preventDefault(),M(!0),A(``),J()||K(`loading`);try{X(await r(F,L.trim(),z))}catch(e){A(e.message),M(!1),K(e=>e?`failed`:null),e.status===401&&/again/i.test(e.message)&&(S(`signin`),I(null))}}async function Q(e){e.preventDefault(),M(!0),A(``);try{await u(`/password/forgot`,{method:`POST`,body:{email:T}}),P(!0)}catch(e){A(e.message)}M(!1)}return x===`2fa`?(0,v.jsxs)(h,{title:`Two-step verification`,children:[(0,v.jsxs)(`button`,{type:`button`,onClick:()=>{S(`signin`),I(null),A(``),O(``)},className:`mb-6 flex cursor-pointer items-center gap-1.5 text-sm text-muted transition hover:text-brand`,children:[(0,v.jsx)(i,{className:`h-4 w-4`}),`Back to sign in`]}),(0,v.jsx)(`h1`,{className:`text-2xl font-semibold`,children:`Enter your code`}),(0,v.jsx)(`p`,{className:`mt-1 text-sm text-muted`,children:`Open your authenticator app and enter the 6-digit code for this account.`}),(0,v.jsxs)(`form`,{onSubmit:Z,className:`mt-6 flex flex-col gap-4`,children:[(0,v.jsxs)(`label`,{className:p,children:[`Authenticator code`,(0,v.jsx)(`input`,{required:!0,autoFocus:!0,inputMode:`text`,autoComplete:`one-time-code`,value:L,onChange:e=>{R(e.target.value),A(``)},placeholder:`123456`,className:`${f} text-center text-lg tracking-widest`})]}),(0,v.jsxs)(`label`,{className:`flex cursor-pointer items-center gap-2 text-sm`,children:[(0,v.jsx)(`input`,{type:`checkbox`,checked:z,onChange:e=>B(e.target.checked),className:`h-4 w-4 cursor-pointer rounded border-line text-brand focus:ring-brand`}),`Trust this device for 30 days`]}),k&&(0,v.jsxs)(`div`,{role:`alert`,className:`flex items-start gap-2 rounded-lg bg-red-50 p-3 text-sm text-red-600`,children:[(0,v.jsx)(s,{className:`mt-0.5 h-4 w-4 shrink-0`}),(0,v.jsx)(`span`,{children:k})]}),(0,v.jsx)(`button`,{type:`submit`,disabled:j,className:w,children:j?`Verifying…`:`Verify`}),(0,v.jsx)(`p`,{className:`text-center text-xs text-muted`,children:`Lost your device? Enter one of your recovery codes above instead.`})]}),G&&(0,v.jsx)(C,{status:G,onFinished:()=>W(q.current.role),onCancelled:()=>K(null)})]}):x===`reset`?(0,v.jsxs)(h,{title:`Reset password`,children:[(0,v.jsxs)(`button`,{type:`button`,onClick:()=>{S(`signin`),P(!1)},className:`mb-6 flex cursor-pointer items-center gap-1.5 text-sm text-muted transition hover:text-brand`,children:[(0,v.jsx)(i,{className:`h-4 w-4`}),`Back to sign in`]}),(0,v.jsx)(`h1`,{className:`text-2xl font-semibold`,children:`Reset your password`}),N?(0,v.jsxs)(`p`,{className:`mt-6 flex items-start gap-3 rounded-lg bg-brand/10 p-4 text-sm text-brand`,children:[(0,v.jsx)(d,{className:`mt-0.5 h-4 w-4 shrink-0`}),`If there's an account for `,T.trim(),`, we've sent it a link to choose a new password. It works for 1 hour. Nothing arriving? Check your spam folder, or ask your admin.`]}):(0,v.jsxs)(`form`,{onSubmit:Q,className:`mt-6 flex flex-col gap-4`,children:[(0,v.jsx)(`p`,{className:`text-sm text-muted`,children:`Enter your email and we'll send you a link to choose a new password.`}),(0,v.jsxs)(`label`,{className:p,children:[`Email`,(0,v.jsx)(`input`,{required:!0,type:`email`,autoComplete:`email`,value:T,onChange:e=>E(e.target.value),className:f})]}),k&&(0,v.jsx)(`p`,{className:`text-sm text-red-500`,children:k}),(0,v.jsx)(`button`,{type:`submit`,disabled:j,className:w,children:j?`Sending…`:`Send reset link`})]})]}):(0,v.jsxs)(h,{title:`Sign in`,children:[(0,v.jsx)(`h1`,{className:`text-2xl font-semibold`,children:`Welcome back`}),(0,v.jsx)(`p`,{className:`mt-1 text-sm text-muted`,children:`Sign in to your support account.`}),(0,v.jsxs)(`form`,{onSubmit:Y,className:`mt-6 flex flex-col gap-4`,children:[(0,v.jsxs)(`label`,{className:p,children:[`Email`,(0,v.jsx)(`input`,{required:!0,type:`email`,autoComplete:`email`,value:T,onChange:e=>{E(e.target.value),A(``)},className:f})]}),(0,v.jsxs)(`div`,{className:`flex flex-col gap-1.5`,children:[(0,v.jsx)(`label`,{htmlFor:`password`,className:`text-sm font-medium`,children:`Password`}),(0,v.jsx)(m,{id:`password`,required:!0,autoComplete:`current-password`,value:D,onChange:e=>{O(e.target.value),A(``)}}),V&&(0,v.jsx)(`div`,{className:`flex items-center justify-between`,children:(0,v.jsx)(`button`,{type:`button`,onClick:()=>{S(`reset`),A(``)},className:`cursor-pointer text-xs text-brand hover:underline`,children:`Forgot password?`})})]}),k&&(0,v.jsxs)(`div`,{role:`alert`,className:`flex items-start gap-2 rounded-lg bg-red-50 p-3 text-sm text-red-600`,children:[(0,v.jsx)(s,{className:`mt-0.5 h-4 w-4 shrink-0`}),(0,v.jsx)(`span`,{children:k})]}),(0,v.jsx)(`button`,{type:`submit`,disabled:j,className:w,children:j?`Signing in…`:`Sign in`})]}),G&&(0,v.jsx)(C,{status:G,onFinished:()=>W(q.current.role),onCancelled:()=>K(null)})]})}export{T as default};