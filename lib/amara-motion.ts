/* Amavey — one SVG, no fonts or network calls. Typed ES module adapted from Amara-Motion-Kit. */

import { amaraOutline, amaraClosedEye } from "./amara-symbol";

export type AmaraMotionTheme = "day" | "black" | "clay" | "night" | "incognito";
export type AmaraMotionState =
  | "idle"
  | "email"
  | "password"
  | "hello"
  | "welcome"
  | "listening"
  | "thinking"
  | "cue"
  | "ephemeral"
  | "blink";

export interface AmaraMotionOptions {
  theme?: AmaraMotionTheme;
  autoplay?: boolean;
  symbolOnly?: boolean;
}

export interface AmaraMotionHandle {
  svg: SVGSVGElement;
  setState: (mode?: AmaraMotionState, progress?: number, ms?: number) => void;
  replay: () => void;
  color: (name?: AmaraMotionTheme) => void;
  destroy: () => void;
}

type PoseTuple = [number, number, number, number];

const SHARED_STYLE = `<style>.amara-logo{display:block;overflow:visible}
.amara-logo .am-head{transform-origin:49.5px 50px}
.amara-logo .am-pen{stroke-dasharray:380;stroke-dashoffset:0}
.amara-logo .am-closed{opacity:0;transform:scaleY(.25)}
.amara-logo .am-symbol{fill:var(--amara-symbol,inherit)}
.amara-logo .am-title{fill:var(--amara-word,inherit)}
.amara-logo.am-enter .am-pen{animation:amaraWrite 1.28s .125s backwards}
.amara-logo.am-enter .am-dot{animation:amaraIn 2.91s backwards}
.amara-logo.am-enter .am-open{animation:amaraBlink 2.91s backwards}
.amara-logo.am-enter .am-closed{animation:amaraClose 2.91s backwards}
.amara-logo.am-enter .am-head{animation:amaraTilt 2.91s backwards}
.amara-logo.am-enter .am-slide{animation:amaraAside .885s 1.045s cubic-bezier(.63,0,.19,1) backwards}
.amara-logo.am-enter .am-letter{animation:amaraLetter .63s cubic-bezier(.19,.74,.3,1) backwards;animation-delay:var(--am-delay)}
@keyframes amaraWrite{
  0%{opacity:0;stroke-width:0;stroke-dashoffset:380;animation-timing-function:ease-in}
  7%{opacity:1;stroke-width:20.3;stroke-dashoffset:378;animation-timing-function:cubic-bezier(.4,0,.6,1)}
  81%{stroke-dashoffset:100;animation-timing-function:cubic-bezier(.41,0,.23,1)}
  100%{stroke-dashoffset:0}
}
@keyframes amaraIn{
  0%{opacity:0;transform:translate(0,-11px) scale(.25);animation-timing-function:cubic-bezier(.2,.4,.2,1)}
  9%{opacity:1;transform:translate(0,1px) scale(1.05)}
  15%{transform:translate(0,0) scale(1)}
  26%{transform:translate(-3px,-4px) scale(.99)}
  38%{transform:translate(3px,3px) scale(1)}
  52%{transform:translate(8px,0) scale(1)}
  68%{transform:translate(10px,-3px) scale(1)}
  75%{transform:translate(8px,-2px) scale(1)}
  90%,100%{transform:translate(0,0) scale(1)}
}
@keyframes amaraBlink{
  0%,77%,87%,100%{transform:scale(1);opacity:1}
  80%,83%{transform:scale(1.1,.13);opacity:0}
}
@keyframes amaraClose{
  0%,77%,87%,100%{opacity:0;transform:scaleY(.25)}
  80%,83%{opacity:1;transform:scaleY(1)}
}
@keyframes amaraTilt{
  0%,41%,100%{transform:rotate(0)}
  54%{transform:rotate(-4deg)}
  67%{transform:rotate(1deg)}
  76%{transform:rotate(0)}
  82%{transform:translateY(2px) rotate(2deg)}
  94%{transform:translateY(0) rotate(0)}
}
@keyframes amaraAside{
  from{transform:translate(228px,0)}
  to{transform:translate(0,0)}
}
@keyframes amaraLetter{
  from{transform:translate(5px,19px);opacity:0}
  to{transform:translate(0,0);opacity:1}
}
@media(prefers-reduced-motion:reduce){
 .amara-logo.am-enter *{animation:none!important;transition:none!important}
}
.amara-logo .am-tail{stroke-dasharray:92;stroke-dashoffset:0}
.amara-logo.am-enter .am-tail{animation:amaraTail .41s .995s cubic-bezier(.35,0,.34,1) backwards}
@keyframes amaraTail{from{stroke-dashoffset:92;opacity:0} 9%{opacity:1}to{stroke-dashoffset:0;opacity:1}}
@media(prefers-reduced-motion:reduce){.amara-logo.am-enter .am-tail{animation:none!important}}
</style>`;

const SHARED_MASK = `<defs><mask id="amara-reveal" maskUnits="userSpaceOnUse" x="-12" y="-12" width="150" height="138">
    <path class="am-pen" d="M91.5 51C91.5 24.6 73.3 5.8 49.1 5.8C24.5 5.8 7.5 25 7.5 50C7.5 75.5 25.5 94.1 49.8 94.1C74.1 94.1 91.5 75.2 91.5 50V71C91.5 88 97 91 104 91C113 91 119 81 125 75" fill="none" stroke="white" stroke-width="20.3" stroke-linecap="round" stroke-linejoin="round"/>
    <path fill="black" d="M99 49C99 62.8 93.7 74.6 83.1 84.6L82.4 85.3L83.1 110H132V49Z"/>
    <path class="am-tail" d="M91.5 60V73C91.5 88 97 91 104 91C113 91 119 81 125 75" fill="none" stroke="white" stroke-width="20.3" stroke-linecap="round"/>
    </mask></defs>`;

const SYMBOL_BODY = `<g class="am-head">
        <path d="${amaraOutline()}" fill-rule="evenodd" mask="url(#amara-reveal)"/>
        <g transform="translate(49.5 50)"><g class="am-dot"><g class="am-gaze">
          <circle class="am-open" r="11.6"/>
          <path class="am-closed" d="${amaraClosedEye}"/>
        </g></g></g>
      </g>`;

const SIGNATURE_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="544" height="112" viewBox="0 0 544 112" role="img" aria-label="Amavey" class="amara-logo am-enter"><title>Amavey</title>
${SHARED_STYLE}
${SHARED_MASK}
<g transform="translate(4 6) scale(.9)" fill="#9E4323">
      <g class="am-symbol"><g class="am-slide">${SYMBOL_BODY}</g></g></g>
    <g transform="translate(132 5) scale(.41)" fill="#000000"><g class="am-title" fill-rule="evenodd"><g transform="translate(0 0)"><path class="am-letter" style="--am-delay:1.632s" d="M0 181C0 178 1.2 175 4.6 176C9 177.4 11 177.8 14 177.8C34 177.8 44 155.5 56.5 126L99.5 24.6C106.9 7.6 111.4 0 122.4 0C134 0 140.6 9.5 147.9 28.4L195.3 151.4C201 166.4 206.7 177.5 219 177.5C221.1 177.5 221.8 178.6 221.1 180.4C218.1 189.1 208.7 195 196.5 195C179.1 195 171.9 186 165.8 170L157.7 149.4C151.1 132.4 133.5 124.4 111.1 124.4C88.1 124.4 71.7 132.4 64.1 150.2L60 159.7C49.5 184 38.9 196.5 20.1 196.5C8 196.5 0 190.6 0 181ZM76 118.7C86.6 113.5 98 111 111.2 111C124.5 111 136.9 113.1 147 117.4L120.7 44.9C118 37.1 116.1 33.3 113 33.3C109.8 33.3 108.4 37.4 105.1 45.7Z"/></g>
<g transform="translate(216 0)"><path class="am-letter" style="--am-delay:1.696s" d="M0 87.5C3.4 79.4 12.5 74 21.7 74C34.4 74 41.6 82.3 43.1 97C54.2 81.2 69.2 73.5 85.7 73.5C102.5 73.5 113.1 81.8 118.1 97.3C129 81.6 143.2 73.5 161.5 73.5C187.9 73.5 197.4 91.1 197.4 117.9V154.2C197.4 172 199.6 178.9 208.9 178.9C212.5 178.9 216.5 177.5 220.3 174.7C217.8 187.3 207.8 195.7 194.8 195.7C177.3 195.7 171.4 183.8 171.4 164.2V122.3C171.4 102.7 165.3 93.5 151.1 93.5C136.1 93.5 122.2 106.8 122.2 126.6V187.6C122.2 192 120.6 194.1 116.3 194.1H102C98 194.1 96.2 192 96.2 187.6V122.3C96.2 102.7 89.7 93.5 75.2 93.5C59.9 93.5 46.1 106.8 46.1 126.6V187.6C46.1 192 44.4 194.1 40.1 194.1H25.9C21.7 194.1 20 192 20 187.6V127.2C20 101.4 15.2 90.6 1.5 89.8C.1 89.7 -.4 88.8 0 87.5Z"/></g>
<g transform="translate(441 0)"><path class="am-letter" style="--am-delay:1.760s" d="M67 73.5C101 73.5 119.3 95.1 119.3 126.7V152.3C119.3 171.2 123.2 178.6 132.2 178.6C137.5 178.6 142.1 176.4 146.5 172.6C143.2 185.7 131.1 195.7 117.6 195.7C103.9 195.7 95.6 187.9 94.3 172.1C83.5 187.6 67.6 196.5 48.9 196.5C18.8 196.5 0 175.4 0 144C0 105.1 29.8 73.5 67 73.5ZM66 87.7C42.6 87.7 26.6 114.2 26.6 143C26.6 163.2 36.5 176.2 53.9 176.2C76.7 176.2 93.2 151.1 93.2 121.4C93.2 100.7 83.9 87.7 66 87.7Z"/></g>
<g transform="translate(592 0)"><path class="am-letter" style="--am-delay:1.824s" d="M0 87.2C3.5 79 12.2 73.8 22.8 73.8C33.4 73.8 40.6 79.4 45.8 93.5C55.4 119.6 64.8 145.6 73.2 169.5C84.2 146.8 94.6 123.4 103.4 102.6C106.2 96 106.8 91.6 104.2 88.2C102.2 85.4 101.8 82.2 103.8 78.8C106.6 74.4 111.8 73.5 117.4 73.5C126.4 73.5 132.2 80.2 132.2 89.8C132.2 97.6 128.4 107.4 121.2 121.2C107.8 146.8 94.2 171.2 81.2 190.4C77.8 195.2 74.2 196.5 69.2 196.5C63.6 196.5 59.4 193.2 55.8 184.2C43.2 154.6 31.8 126.8 20.6 100.5C17 92.2 12.4 90.4 1.5 89.6C.1 89.5 -.4 88.6 0 87.2Z"/></g>
<g transform="translate(716 0)"><path class="am-letter" style="--am-delay:1.888s" d="M67.5 73.5C99.5 73.5 119.6 92.4 119.6 116.4C119.6 128.6 112.4 136.8 98.8 137.8L26.5 141.4C28.2 165.4 44.8 178.4 67.6 178.4C86.2 178.4 99.8 171.2 111.2 159.4C113.4 157.2 115.8 157.8 116.8 160C117.8 162.4 116.8 166.4 113.8 170.8C101.8 187.8 84.4 196.5 61.2 196.5C24.2 196.5 0 171.8 0 137.8C0 100.8 29.2 73.5 67.5 73.5ZM64.8 87.7C45.2 87.7 29.8 103.6 26.8 128.2L86.4 125.4C92.4 125.1 95.4 122.2 95.4 116.4C95.4 99.6 83.2 87.7 64.8 87.7Z"/></g>
<g transform="translate(840 0)"><path class="am-letter" style="--am-delay:1.952s" d="M0 87.2C3.5 79 12.2 73.8 22.8 73.8C33.6 73.8 40.8 79.6 46 93.8C55.4 119.4 64.4 144.6 72.4 167.8C83.8 145.6 94.4 122.6 103.4 102.2C106.2 95.8 106.8 91.6 104.2 88.2C102.2 85.4 101.8 82.2 103.8 78.8C106.6 74.4 111.8 73.5 117.6 73.5C126.6 73.5 132.4 80.2 132.4 89.8C132.4 97.8 128.4 108 120.8 122.4C102.6 156.8 85.2 189.2 66.8 220.6C55.6 239.8 42.4 247.5 25.4 247.5C11.8 247.5 3.4 240.6 3.4 231.2C3.4 223.8 9 218.6 16.4 218.6C22.8 218.6 26.8 222 29.2 227.4C30.8 231 32.8 232.6 35.8 232.6C42.4 232.6 48.8 225.4 57.4 209.6L64.8 195.8C59.8 193.6 56.2 188.6 52.8 180.2C41.4 152.2 31 125.6 20.6 100.5C17 92.2 12.4 90.4 1.5 89.6C.1 89.5 -.4 88.6 0 87.2Z"/></g>
</g></g></svg>`;

const SYMBOL_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128" viewBox="0 0 128 128" role="img" aria-label="Amavey" class="amara-logo am-enter"><title>Amavey</title>
${SHARED_STYLE}
${SHARED_MASK}
<g transform="translate(8.2 14)" fill="#9E4323">
      <g class="am-symbol"><g class="am-only">${SYMBOL_BODY}</g></g></g>
    </svg>`;

const SCHEMES: Record<AmaraMotionTheme, [string, string]> = {
  day: ["#9E4323", "#000000"],
  black: ["#000000", "#000000"],
  clay: ["#9E4323", "#9E4323"],
  night: ["#E7BE9F", "#F8F5EF"],
  incognito: ["#5C6D7E", "#3B4754"],
};

const STATE_DURATIONS: Record<AmaraMotionState, number> = {
  password: 220,
  email: 185,
  idle: 320,
  hello: 250,
  welcome: 240,
  listening: 180,
  thinking: 240,
  cue: 200,
  ephemeral: 230,
  blink: 120,
};

let serial = 0;

export function mountAmaraMotion(host: HTMLElement, options: AmaraMotionOptions = {}): AmaraMotionHandle {
  const id = `amara-pen-${++serial}-${Math.random().toString(36).slice(2, 9)}`;
  const markup = (options.symbolOnly ? SYMBOL_SVG : SIGNATURE_SVG).replaceAll("amara-reveal", id);
  const parsed = new DOMParser().parseFromString(markup, "image/svg+xml");
  const svg = document.importNode(parsed.documentElement, true) as unknown as SVGSVGElement;
  svg.style.width = "100%";
  svg.style.height = "auto";

  const group = svg.querySelector<SVGGElement>(".am-gaze");
  const eye = group?.querySelector<SVGCircleElement>(".am-open") ?? null;
  const lid = group?.querySelector<SVGPathElement>(".am-closed") ?? null;
  const head = svg.querySelector<SVGGElement>(".am-head");
  const media = window.matchMedia("(prefers-reduced-motion: reduce)");

  let frame = 0;
  let from: PoseTuple = [0, 0, 0, 0];
  let target: PoseTuple = [0, 0, 0, 0];
  let current: PoseTuple = [0, 0, 0, 0];
  let start = 0;
  let duration = 0;

  function color(name: AmaraMotionTheme = "day") {
    const palette = SCHEMES[name] || SCHEMES.day;
    svg.style.setProperty("--amara-symbol", palette[0]);
    svg.style.setProperty("--amara-word", palette[1]);
  }

  function paint([x, y, close, angle]: PoseTuple) {
    if (!group || !eye || !lid || !head) return;
    group.setAttribute("transform", `translate(${x} ${y})`);
    eye.style.transform = close === 0 ? "none" : `scale(${1 + close * 0.12},${1 - close * 0.92})`;
    eye.style.opacity = String(1 - Math.min(1, close * 1.22));
    lid.style.opacity = String(Math.max(0, (close - 0.26) / 0.74));
    lid.style.transform = `scaleY(${0.2 + close * 0.8})`;
    head.style.transform = angle === 0 ? "none" : `rotate(${angle}deg)`;
  }

  function pose(mode: AmaraMotionState = "idle", progress = 0.5): PoseTuple {
    const ratio = Math.min(1, Math.max(0, Number(progress) || 0));
    switch (mode) {
      case "email":
        return [-9 + ratio * 21, 10, 0, -3 + ratio * 5];
      case "password":
        return [0, 5, 1, -7];
      case "hello":
        return [10, -4, 0, -5];
      case "welcome":
        return [0, 0, 1, 5];
      case "listening":
        return [-3 + ratio * 7, 4.4, 0, -1.6 + ratio * 2.8];
      case "thinking":
        return [4.2, -4.2, 0, 2.4];
      case "cue":
        return [2.6, -1.2, 0.72, -3.2];
      case "ephemeral":
        return [0, 2.2, 0.16, -1.2];
      case "blink":
        return [0, 0, 1, 0];
      default:
        return [0, 0, 0, 0];
    }
  }

  function finish() {
    svg.classList.remove("am-enter");
  }

  function tick(now: number) {
    const p = Math.max(0, Math.min(1, (now - start) / duration));
    const t = p * p * (3 - 2 * p);
    current = [
      from[0] + (target[0] - from[0]) * t,
      from[1] + (target[1] - from[1]) * t,
      from[2] + (target[2] - from[2]) * t,
      from[3] + (target[3] - from[3]) * t,
    ];
    paint(current);
    if (p < 1) frame = requestAnimationFrame(tick);
  }

  function setState(mode: AmaraMotionState = "idle", progress = 0.5, ms?: number) {
    finish();
    cancelAnimationFrame(frame);
    target = pose(mode, progress);
    from = [...current] as PoseTuple;
    duration = ms ?? STATE_DURATIONS[mode] ?? 280;
    if (media.matches || duration <= 0) {
      current = media.matches ? [0, 0, 0, 0] : [...target];
      paint(current);
      return;
    }
    start = performance.now();
    frame = requestAnimationFrame(tick);
  }

  function replay() {
    cancelAnimationFrame(frame);
    finish();
    current = [0, 0, 0, 0];
    paint(current);
    svg.getBoundingClientRect();
    if (!media.matches) svg.classList.add("am-enter");
  }

  function reset() {
    setState("idle", 0.5, 0);
  }

  function destroy() {
    cancelAnimationFrame(frame);
    media.removeEventListener("change", reset);
    svg.remove();
  }

  color(options.theme ?? "day");
  if (options.autoplay === false || media.matches) finish();
  host.replaceChildren(svg);
  media.addEventListener("change", reset);

  return { svg, setState, replay, color, destroy };
}
