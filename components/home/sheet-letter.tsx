"use client";

import { useState } from "react";
import type { HomePageCopy } from "@/lib/home-copy";

export function SheetLetter({ t }: { t: HomePageCopy }) {
  const f = t.finale;
  const [letterOpened, setLetterOpened] = useState(false);

  return (
    <section id="letters" aria-labelledby="sheet-letter-heading" className="sheet-letter">
      {!letterOpened ? (
        <div className="sheet-letter-sealed">
          <div className="sheet-folio">
            <span>06:30</span>
            <span>{t.railStops[0].label}</span>
          </div>
          <div className="sheet-envelope-crease" aria-hidden="true" />
          <div className="sheet-seal-copy">
            <h2 id="sheet-letter-heading">{f.sealedTitle}</h2>
            <p>{f.letterSetting}</p>
          </div>
          <button
            type="button"
            onClick={() => setLetterOpened(true)}
            className="sheet-seal-button"
            aria-label={f.breakSeal}
          >
            <span className="sheet-wax-seal" aria-hidden="true">A</span>
            <span>{f.breakSeal}</span>
          </button>
          <p className="sheet-letter-modes">{f.letterModes.join(" · ")}</p>
        </div>
      ) : (
        <article className="sheet-letter-open">
          <div className="sheet-folio">
            <span>{f.letterSetting}</span>
            <button type="button" onClick={() => setLetterOpened(false)}>{f.reseal}</button>
          </div>
          <h2 id="sheet-letter-heading" className="sr-only">{f.lettersHeading}</h2>
          <div className="sheet-letter-body">
            <p>{f.letterP1}</p>
            <div>
              <p className="sheet-letter-struck">{f.letterStruck}</p>
              <p className="sheet-letter-whisper">{f.letterStruckWhisper}</p>
            </div>
            <p>{f.letterP2}</p>
          </div>
          <p className="sheet-letter-sign">{f.letterSign}</p>
        </article>
      )}
    </section>
  );
}
