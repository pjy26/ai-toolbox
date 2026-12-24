"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { ArrowUpRight, Menu, X } from "lucide-react";
import { AmaraLogo } from "@/components/amara-brand";
import { LocaleToggle } from "@/components/locale-provider";
import type { HomeCopy } from "@/lib/home-copy";
import s from "@/app/home.module.css";

const anchors = ["first", "how-it-works", "dreams"];

export function SiteHeader({ t, night, signedIn, about }: { t: HomeCopy; night?: boolean; signedIn: boolean; about?: () => void }) {
  const [menu, setMenu] = useState(false);
  const [current, setCurrent] = useState(0);
  const [scrolled, setScrolled] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!about) return;
    const onScroll = () => setScrolled(window.scrollY > 36);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    const sections = anchors.map(id => document.getElementById(id)!);
    const observe = new IntersectionObserver(entries => {
      for (const entry of entries) {
        if (entry.isIntersecting) setCurrent(sections.indexOf(entry.target as HTMLElement));
      }
    }, { rootMargin: "-47% 0px -47% 0px" });
    sections.forEach(section => observe.observe(section));
    return () => {
      observe.disconnect();
      window.removeEventListener("scroll", onScroll);
    };
  }, [about]);
  return (
    <header className={s.header} data-pricing={!about} data-open={menu} data-scrolled={scrolled} onKeyDown={e => {
      if (e.key === "Escape" && menu) {
        setMenu(false);
        trigger.current?.focus();
      }
    }} onBlur={e => {
      if (!e.currentTarget.contains(e.relatedTarget)) setMenu(false);
    }}>
      <Link href={about ? "#first" : "/"} aria-label={t.home} onClick={() => setMenu(false)}>
        <AmaraLogo theme={night && !scrolled && !menu ? "night" : "day"} height={29} decorative />
      </Link>
      <button type="button" className={s.menu} aria-expanded={menu} ref={trigger}
        aria-controls="navigation" aria-label={t.menu} onClick={() => setMenu(!menu)}>
        {menu ? <X /> : <Menu />}
      </button>
      <nav id="navigation" aria-label={t.nav} onClick={() => setMenu(false)}>
        {[t.meet, t.talk, t.memories].map((name, i) =>
          <a href={(about ? "" : "/") + "#" + anchors[i]} key={i}
            aria-current={about && current === i ? "location" : undefined}>{name}</a>)}
        {about ? <button type="button" onClick={about}>{t.about}</button> : <Link href="/#your-say">{t.about}</Link>}
        <Link href="/pricing" aria-current={about ? undefined : "page"}>{t.price}</Link>
      </nav>
      <div className={s.actions}>
        <LocaleToggle className={s.language} />
        <Link className={s.login} href={signedIn ? "/app" : about ? "/login?redirect=/app" : "/login?redirect=/pricing"}>
          {signedIn ? t.open : t.login}<ArrowUpRight size={16} />
        </Link>
      </div>
    </header>
  );
}
