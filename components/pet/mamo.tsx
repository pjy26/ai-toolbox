import { useId } from "react";
import { amaraClosedEye, amaraOutline } from "@/lib/amara-symbol";
import styles from "./mamo.module.css";

export type Pose = "invite" | "idle" | "pat" | "letter" | "nap";

const raisedTrunk = "V65C99 76 103 80 110 80C123 80 126 69 128 57C129 50.5 137 50.5 139 57C143 80 127 97 108 97C96 97 87 94 83.1 84.6";
const foot = "M-7 3Q-6 -1 0 -1Q6 -1 7 3L8.3 17Q8.6 21.5 4 21.5H-4Q-8.6 21.5 -8.3 17Z";

export function Mamo({ pose, className }: { pose: Pose; className?: string }) {
  const carrying = pose === "letter" || pose === "invite";
  const closed = pose === "pat" || pose === "nap";
  return (
    <svg className={className} viewBox="-77 -41 252 178" aria-hidden="true" fill="currentColor">
      <ellipse cx="49" cy="110" rx="73" ry="6" opacity=".11" />
      <g className={styles[pose]}>
        <g className={styles.body}>
          <circle cx="49.5" cy="50" r="41" fill={pose === "nap" ? "#292e43" : "#fff8ec"} />
          <path d={foot} transform="translate(24 88) rotate(10)" />
          <path d={foot} transform="translate(75 88) rotate(-10)" />
          <path className={styles.ear} d="M20 7C9 1 -13 11 -26 32C-38 54 -32 72 -17 72C-9 72 -3 66 -3 59C-6 37 2 19 20 7Z" />
          <path d={amaraOutline(carrying ? raisedTrunk : undefined)} fillRule="evenodd" />
          <g transform={carrying ? "translate(58 44)" : "translate(53 50)"}>
            {closed ? <path d={amaraClosedEye} /> : <circle className={styles.eye} r="11.6" />}
          </g>
          {carrying && (
            <g transform="translate(133 38) rotate(-11)">
              <g className={styles.envelope} stroke="currentColor" strokeWidth="3" strokeLinejoin="round">
                <rect x="-28" y="-18" width="56" height="36" rx="3.3" fill="#fffaf0" />
                <path d="M-27 -16L-2 2Q0 3 2 2L27 -16Q27 -18 24 -18H-24Q-27 -18 -27 -16Z" fill="#f4b28e" />
                <circle cy="2" r="4.2" stroke="none" />
              </g>
            </g>
          )}
          {pose === "pat" && <path className={styles.tickle} d="M-31 11l-8 -6m18 -3 -4 -9m16 5 1 -8" fill="none" stroke="currentColor" strokeLinecap="round" strokeWidth="3.4" />}
          {pose === "nap" && <path className={styles.zzz} d="M108 24h11l-11 12h11m10 -36h16l-16 18h16" stroke="currentColor" fill="none" strokeWidth="3.6" strokeLinecap="round" strokeLinejoin="round" />}
        </g>
      </g>
    </svg>
  );
}

// A paper landscape with a fixed horizon. On narrow screens only the outer hills crop.
function Hills({ night }: { night: boolean }) {
  const sky = useId();
  const sprig = useId();
  return (
    <svg viewBox="0 0 840 300" preserveAspectRatio="xMidYMid slice" className="absolute inset-0 h-full w-full" aria-hidden="true">
      <defs>
        <linearGradient id={sky} x2="0" y2="1">
          <stop stopColor={night ? "#171b2a" : "#f8ecdb"} />
          <stop offset="1" stopColor={night ? "#3b4158" : "#fffbf3"} />
        </linearGradient>
        <g id={sprig} fill="currentColor">
          <path d="M0 0Q-1 -29 -19 -49M-2 -16Q3 -29 15 -35" fill="none" stroke="currentColor" strokeWidth="1.4" />
          <path d="M-9 -34Q-25 -39 -22 -54Q-9 -48 -9 -34M2 -24Q4 -37 19 -39Q17 -26 2 -24M-1 -9Q-16 -12 -19 -25Q-4 -24 -1 -9M0 -3Q3 -16 18 -16Q13 -4 0 -3" />
        </g>
      </defs>
      <rect width="840" height="300" fill={`url(#${sky})`} />
      {night ? (
        <g fill="#eac8aa">
          <path d="M251 39a33 33 0 1 0 39 46a36 36 0 0 1 -39 -46" />
          {[[112,62],[164,115],[216,39],[337,61],[391,28],[519,52],[593,87],[642,25],[695,130],[775,81]].map(([cx, cy], i) => (
            <circle key={cx} cx={cx} cy={cy} r={i % 3 === 0 ? 2 : 1.2} />
          ))}
        </g>
      ) : (
        <>
          <circle cx="254" cy="76" r="40" fill="#efbc83" />
          <g fill="none" stroke="#fff9ed" strokeWidth="4" strokeLinecap="round">
            <path d="M122 93h123m-60 -10h35m351 48h129m-73 -9h49" />
          </g>
          <path d="M559 67q6 -2 10 3q1 -7 9 -9m8 -13q5 -1 8 2q1 -5 7 -7m6 35q4 -2 7 1q1 -4 6 -6" stroke="#987258" strokeWidth="1.6" strokeLinecap="round" fill="none" />
        </>
      )}
      <path d="M0 158 Q66 104 180 155T425 194Q546 178 606 161T748 152Q782 146 840 104V300H0Z" fill={night ? "#333951" : "#eddbc6"} />
      <path d="M0 173Q114 122 228 187T524 196Q679 139 840 186V300H0Z" fill={night ? "#2a3147" : "#d5d8cb"} />
      <path d="M0 206Q120 148 259 214Q410 254 569 208T840 180V300H0Z" fill={night ? "#23293c" : "#eddfc7"} />
      <path d="M0 237Q88 185 238 220T549 225Q772 170 840 232V300H0Z" fill={night ? "#1b2030" : "#fbf3e6"} />
      <g color={night ? "#667084" : "#9c9d82"}>
        <use href={`#${sprig}`} transform="translate(137 247) rotate(-12) scale(1.27)" />
        <use href={`#${sprig}`} transform="translate(161 246) rotate(19) scale(.74)" />
        <use href={`#${sprig}`} transform="translate(636 248) rotate(25) scale(.94)" />
        <use href={`#${sprig}`} transform="translate(620 247) scale(-.66 .66)" />
        <use href={`#${sprig}`} transform="translate(782 275) scale(-1.6 1.6)" />
        <path d="M261 257l-5 -8m6 8 3 -11m0 12 5 -6m262 22 2 -7m2 8 5 -5M56 229l-5 -7m8 7 2 -9" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
      </g>
      <path d="M73 260h118m-91 7h39m464 -5h71m59 18h62m-575 -6h15m345 -24h11" stroke={night ? "#394257" : "#e7d1b2"} strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}

export function MamoScene({ pose, replay, label, onTap }: {
  pose: Pose; replay: number; label: string; onTap: () => void;
}) {
  return (
    <div className="relative isolate h-[220px] overflow-hidden sm:h-[270px] lg:h-[300px]">
      <Hills night={pose === "nap"} />
      <button type="button" aria-label={label} onClick={onTap}
        className={`absolute bottom-[4%] left-1/2 h-[82%] -translate-x-1/2 rounded-full touch-manipulation ${pose === "nap" ? "text-[#e7be9f]" : "text-brand"}`}>
        <Mamo key={replay} pose={pose} className="h-full w-auto overflow-visible" />
      </button>
    </div>
  );
}
