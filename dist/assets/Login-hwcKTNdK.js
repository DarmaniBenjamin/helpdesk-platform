const __vite__mapDeps=(i,m=__vite__mapDeps,d=(m.f||(m.f=["assets/PortalHome-D-8qXQXE.js","assets/createLucideIcon-DW12Ni9B.js","assets/chevron-right-BgpSFEGT.js","assets/PortalStatusBadge-BNGIYWqV.js","assets/index-Cyb58WMd.js","assets/index-DvS-EfsK.css","assets/Dashboard-CnNEB8_4.js","assets/trending-up-BRf3tXcD.js","assets/StatusBadge-B9dcU9e2.js","assets/DueLabel-HmBu3CFa.js","assets/BarChart-B1odgtBi.js","assets/Card-C_nW6SGP.js","assets/PriorityBadge-B5-IOXxo.js"])))=>i.map(i=>d[i]);
import{n as e,o as t,r as n}from"./createLucideIcon-DW12Ni9B.js";import{t as r}from"./arrow-left-Ccf6vF0u.js";import{$ as i,Ct as a,Dt as o,Tt as s,_t as c,d as l,f as u,j as d,t as f,wt as p,yt as m}from"./index-Cyb58WMd.js";import{t as h}from"./AuthShell-Ct6ryq8L.js";var g=t(n(),1),_=o(),v=e(),y=1150,b=700,x=`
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
`,S=[{cx:85,x:`-46px`,y:`-38px`,r:6},{cx:115,x:`44px`,y:`-44px`,r:6},{cx:75,x:`-70px`,y:`-12px`,r:4.5},{cx:125,x:`68px`,y:`-16px`,r:4.5},{cx:100,x:`-8px`,y:`-60px`,r:4}];function C({status:e,onFinished:t,onCancelled:n}){let[r,i]=(0,g.useState)(`forming`),a=(0,g.useRef)(0);return(0,g.useEffect)(()=>{a.current=Date.now()},[]),(0,g.useEffect)(()=>{let r=[];if(e===`done`){let e=Math.max(0,y-(Date.now()-a.current));r.push(setTimeout(()=>i(`shoot`),e)),r.push(setTimeout(t,e+b))}else e===`failed`&&(r.push(setTimeout(()=>i(`drain`),0)),r.push(setTimeout(n,260)));return()=>r.forEach(clearTimeout)},[e]),(0,_.createPortal)((0,v.jsxs)(`div`,{role:`status`,"aria-live":`polite`,className:`sia fixed inset-0 z-60 flex flex-col items-center justify-center overflow-hidden bg-page ${r===`shoot`?`sia-shoot`:``} ${r===`drain`?`sia-drain`:``}`,children:[(0,v.jsx)(`style`,{children:x}),(0,v.jsxs)(`svg`,{viewBox:`0 0 200 300`,className:`h-72 w-48 overflow-visible text-brand`,children:[(0,v.jsxs)(`defs`,{children:[(0,v.jsxs)(`filter`,{id:`sia-goo`,children:[(0,v.jsx)(`feGaussianBlur`,{in:`SourceGraphic`,stdDeviation:`6`,result:`blur`}),(0,v.jsx)(`feColorMatrix`,{in:`blur`,mode:`matrix`,values:`1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 20 -8`,result:`goo`}),(0,v.jsx)(`feComposite`,{in:`SourceGraphic`,in2:`goo`,operator:`atop`})]}),(0,v.jsxs)(`linearGradient`,{id:`sia-streak`,x1:`0`,y1:`1`,x2:`0`,y2:`0`,children:[(0,v.jsx)(`stop`,{offset:`0`,stopColor:`currentColor`,stopOpacity:`0.6`}),(0,v.jsx)(`stop`,{offset:`1`,stopColor:`currentColor`,stopOpacity:`0`})]})]}),(0,v.jsx)(`rect`,{className:`sia-trail`,x:`94`,y:`-40`,width:`12`,height:`280`,rx:`6`,fill:`url(#sia-streak)`}),(0,v.jsxs)(`g`,{filter:`url(#sia-goo)`,fill:`currentColor`,children:[(0,v.jsx)(`ellipse`,{className:`sia-puddle`,cx:`100`,cy:`258`,rx:`60`,ry:`12`}),(0,v.jsx)(`circle`,{className:`sia-drop`,cx:`78`,cy:`252`,r:`6`}),(0,v.jsx)(`circle`,{className:`sia-drop`,cx:`118`,cy:`252`,r:`5`}),(0,v.jsx)(`circle`,{className:`sia-drop`,cx:`100`,cy:`250`,r:`5`}),S.map((e,t)=>(0,v.jsx)(`circle`,{className:`sia-splash`,cx:e.cx,cy:`252`,r:e.r,style:{"--x":e.x,"--y":e.y}},t)),(0,v.jsxs)(`g`,{className:`sia-arrow`,children:[(0,v.jsx)(`rect`,{className:`sia-stem`,x:`91`,y:`104`,width:`18`,height:`152`,rx:`9`}),(0,v.jsx)(`path`,{className:`sia-head`,d:`M60 140 100 100 140 140`,fill:`none`,stroke:`currentColor`,strokeWidth:`18`,strokeLinecap:`round`,strokeLinejoin:`round`})]})]})]}),(0,v.jsx)(`p`,{className:`sia-text mt-2 text-sm text-muted`,children:`Signing you in…`})]}),document.body)}var w=`h-11 w-full cursor-pointer rounded-lg bg-brand px-5 text-sm font-medium text-white transition hover:bg-brand/90 active:scale-[0.98] disabled:cursor-wait disabled:opacity-70`;function T(){let{me:e,authChecked:t,signIn:n,logout:o}=m(),_=s(),y=p(),[b,x]=(0,g.useState)(`signin`),[S,T]=(0,g.useState)(``),[E,D]=(0,g.useState)(``),[O,k]=(0,g.useState)(``),[A,j]=(0,g.useState)(!1),[M,N]=(0,g.useState)(!1),[P,F]=(0,g.useState)(!1),I=(0,g.useRef)(!1);(0,g.useEffect)(()=>{t&&!I.current&&(I.current=!0,e&&o())},[t,e,o]);function L(e){let t=e===`customer`?`/portal`:`/`,n=y.state?.from,r=n&&e===`customer`===n.startsWith(`/portal`);_(r?n:t,{replace:!0})}let[R,z]=(0,g.useState)(null),B=(0,g.useRef)(null),V=()=>window.matchMedia(`(prefers-reduced-motion: reduce)`).matches;async function H(e){e.preventDefault(),j(!0),k(``),V()||z(`loading`);try{let e=await n(S,E);B.current=e,e.role===`customer`?a(()=>import(`./PortalHome-D-8qXQXE.js`),__vite__mapDeps([0,1,2,3,4,5])):a(()=>import(`./Dashboard-CnNEB8_4.js`),__vite__mapDeps([6,1,7,4,5,8,9,10,11,12])),V()?L(e.role):z(`done`)}catch(e){k(e.message),j(!1),z(e=>e?`failed`:null),e.status===401&&F(!0)}}async function U(e){e.preventDefault(),j(!0),k(``);try{await c(`/password/forgot`,{method:`POST`,body:{email:S}}),N(!0)}catch(e){k(e.message)}j(!1)}return b===`reset`?(0,v.jsxs)(h,{title:`Reset password`,children:[(0,v.jsxs)(`button`,{type:`button`,onClick:()=>{x(`signin`),N(!1)},className:`mb-6 flex cursor-pointer items-center gap-1.5 text-sm text-muted transition hover:text-brand`,children:[(0,v.jsx)(r,{className:`h-4 w-4`}),`Back to sign in`]}),(0,v.jsx)(`h1`,{className:`text-2xl font-semibold`,children:`Reset your password`}),M?(0,v.jsxs)(`p`,{className:`mt-6 flex items-start gap-3 rounded-lg bg-brand/10 p-4 text-sm text-brand`,children:[(0,v.jsx)(i,{className:`mt-0.5 h-4 w-4 shrink-0`}),`If there's an account for `,S.trim(),`, we've sent it a link to choose a new password. It works for 1 hour. Nothing arriving? Check your spam folder, or ask your admin.`]}):(0,v.jsxs)(`form`,{onSubmit:U,className:`mt-6 flex flex-col gap-4`,children:[(0,v.jsx)(`p`,{className:`text-sm text-muted`,children:`Enter your email and we'll send you a link to choose a new password.`}),(0,v.jsxs)(`label`,{className:u,children:[`Email`,(0,v.jsx)(`input`,{required:!0,type:`email`,autoComplete:`email`,value:S,onChange:e=>T(e.target.value),className:l})]}),O&&(0,v.jsx)(`p`,{className:`text-sm text-red-500`,children:O}),(0,v.jsx)(`button`,{type:`submit`,disabled:A,className:w,children:A?`Sending…`:`Send reset link`})]})]}):(0,v.jsxs)(h,{title:`Sign in`,children:[(0,v.jsx)(`h1`,{className:`text-2xl font-semibold`,children:`Welcome back`}),(0,v.jsx)(`p`,{className:`mt-1 text-sm text-muted`,children:`Sign in to your support account.`}),(0,v.jsxs)(`form`,{onSubmit:H,className:`mt-6 flex flex-col gap-4`,children:[(0,v.jsxs)(`label`,{className:u,children:[`Email`,(0,v.jsx)(`input`,{required:!0,type:`email`,autoComplete:`email`,value:S,onChange:e=>{T(e.target.value),k(``)},className:l})]}),(0,v.jsxs)(`div`,{className:`flex flex-col gap-1.5`,children:[(0,v.jsx)(`label`,{htmlFor:`password`,className:`text-sm font-medium`,children:`Password`}),(0,v.jsx)(f,{id:`password`,required:!0,autoComplete:`current-password`,value:E,onChange:e=>{D(e.target.value),k(``)}}),P&&(0,v.jsx)(`div`,{className:`flex items-center justify-between`,children:(0,v.jsx)(`button`,{type:`button`,onClick:()=>{x(`reset`),k(``)},className:`cursor-pointer text-xs text-brand hover:underline`,children:`Forgot password?`})})]}),O&&(0,v.jsxs)(`div`,{role:`alert`,className:`flex items-start gap-2 rounded-lg bg-red-50 p-3 text-sm text-red-600`,children:[(0,v.jsx)(d,{className:`mt-0.5 h-4 w-4 shrink-0`}),(0,v.jsx)(`span`,{children:O})]}),(0,v.jsx)(`button`,{type:`submit`,disabled:A,className:w,children:A?`Signing in…`:`Sign in`})]}),R&&(0,v.jsx)(C,{status:R,onFinished:()=>L(B.current.role),onCancelled:()=>z(null)})]})}export{T as default};