// Rebuild the static chat / QQ stickers with node --import tsx scripts/render-mamo-stickers.ts
import sharp from "sharp";
import { amaraClosedEye, amaraOutline, mamoEar, mamoFoot, mamoRaisedTrunk } from "../lib/amara-symbol";

const ink = "#a34a2c";
const gold = "#efa332";
const pink = "#ea6f68";
const blue = "#58829c";
const cream = "#fffbf3";

function heart(x: number, y: number, size: number, angle: number, fill = pink) {
  return `<path transform="translate(${x} ${y}) rotate(${angle}) scale(${size / 40})"
    d="M0 19C-39 -4 -13 -28 0 -12C13 -28 39 -4 0 19Z" fill="${fill}"/>`;
}

function star(x: number, y: number, r: number, fill = gold) {
  return `<path transform="translate(${x} ${y}) scale(${r/16})" fill="${fill}"
    d="M0 -17Q3 -3 15 0Q3 3 0 17Q-3 3 -15 0Q-3 -3 0 -17"/>`;
}

const designs = {
  hello: {
    paper: "#fae7c3", transform: "translate(-4 6) rotate(-5 50 50)",
    detail: `<path d="M114 25q10 -7 8 -19M127 34q15 -9 15 -25" stroke="${ink}" stroke-width="6" fill="none"/>
      ${star(-16, 5, 15)}${star(12, -14, 9, pink)}${star(137, 96, 10)}`,
  },
  pat: {
    paper: "#fce2d7", transform: "translate(1 10) rotate(-12 50 60)",
    detail: `<path d="M-18 25l-13 -6M-8 12l-10 -13M8 4l-4 -15" stroke="${ink}" stroke-width="6"/>
      ${heart(109, 5, 38, 15)}${heart(73, -16, 18, -12)}`,
  },
  heart: {
    paper: "#fcdbdf", transform: "translate(-8 11) rotate(4 50 50)",
    detail: `${heart(107, 16, 72, 14, "#dc514e")}${heart(-16, 12, 26, -20)}${star(61, -9, 10)}`,
  },
  cheer: {
    paper: "#ffe7ad", transform: "translate(0 -8) rotate(-10 50 50)",
    detail: `${star(94, -13, 20)}${star(-8, -10, 12, pink)}${star(134, 77, 12, blue)}
      <path d="M-17 111l-9 6M0 121l-4 11M116 102l10 8" stroke="${ink}" stroke-width="6"/>
      <path d="M127 8l8 -10M-28 92l-12 2" stroke="${blue}" stroke-width="8"/>
      <circle cx="22" cy="-16" r="5" fill="${blue}"/><circle cx="50" cy="125" r="6" fill="${pink}"/>`,
  },
  letter: {
    paper: "#dce9e7", transform: "translate(-10 8)",
    detail: `<g transform="translate(115 35) rotate(-14)" stroke="${ink}" stroke-width="4">
      <rect x="-34" y="-23" width="68" height="46" rx="5" fill="${cream}"/>
      <path d="M-33 -20L0 4L33 -20Q33 -23 28 -23H-28Q-33 -23 -33 -20Z" fill="#ffc498"/>
      <g stroke="none">${heart(0, 3, 25, 0, "#d94d49")}</g></g>${star(-19, 9, 13, blue)}${star(54, -12, 9)}`,
  },
  nap: {
    paper: "#344566", transform: "translate(3 34) scale(1 .79) rotate(6 50 50)",
    detail: `<path fill="#ffdb82" d="M17 -25A25 25 0 1 0 43 10A28 28 0 0 1 17 -25"/>
      <path d="M99 38h11l-11 13h11m6 -39h16l-16 18h16" fill="none" stroke="${cream}" stroke-width="5"/>
      ${star(74, 1, 12, "#ffdc86")}${star(-22, 39, 9, cream)}${star(130, 85, 9, "#ffdc86")}`,
  },
};

async function render(pose: keyof typeof designs) {
  const { paper, transform, detail } = designs[pose];
  const jumping = pose === "cheer";
  const sleepy = pose === "nap";
  const raised = !sleepy && pose !== "pat";
  const eye = sleepy || pose === "pat" || jumping
    ? `<path d="${amaraClosedEye}" transform="translate(52 49) scale(1 ${jumping ? -1 : 1})"/>`
    : `<circle cx="53" cy="47" r="11.6"/><circle cx="57" cy="43" r="3.4" fill="white"/>`;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="-63 -54 224 224"
      stroke-linecap="round" stroke-linejoin="round">
    <circle cx="49" cy="58" r="106" fill="${paper}" stroke="${cream}" stroke-width="9"/>
    <ellipse cx="48" cy="${jumping ? 135 : 119}" rx="${jumping ? 32 : 65}" ry="6" fill="#4f2d24" opacity=".13"/>
    <g transform="${transform}" fill="${sleepy ? "#ffcd9c" : ink}">
      <circle cx="49" cy="50" r="43" fill="${sleepy ? "#293752" : cream}"/>
      <path d="${mamoFoot}" transform="translate(24 88) rotate(${jumping ? 44 : 10})"/>
      <path d="${mamoFoot}" transform="translate(75 88) rotate(${jumping ? -46 : -10})"/>
      <path d="${mamoEar}" transform="rotate(${jumping ? 28 : 0} 20 7)"/>
      <path d="${amaraOutline(raised ? mamoRaisedTrunk : undefined)}" fill-rule="evenodd"/>
      ${eye}
      <ellipse cx="35" cy="62" rx="10" ry="6" fill="#ffa994"/>
    </g>
    ${detail}
  </svg>`;
  await sharp(Buffer.from(svg)).png().toFile(`public/stickers/mamo_${pose}.png`);
}

void Promise.all((Object.keys(designs) as (keyof typeof designs)[]).map(render));
