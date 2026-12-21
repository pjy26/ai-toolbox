"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from "react";
import { useSessionContext } from "@supabase/auth-helpers-react";
import {
  ArrowLeft, ArrowRight, ArrowUp, ArrowUpRight, Check, ChevronDown, ChevronRight,
  Feather, Heart, Menu, MessageCircle, Play, Plus, X,
} from "lucide-react";
import { AmaraLogo } from "@/components/amara-brand";
import { LocaleToggle, useLocale } from "@/components/locale-provider";
import { Presence, SceneControls } from "@/components/home-scene";
import { homeCopy, type HomeCopy } from "@/lib/home-copy";
import s from "./home.module.css";

const topics = [MessageCircle, Feather, Heart];
const anchors = ["first", "how-it-works", "dreams"];
const policyLinks = ["/privacy", "/terms", "/cancellation", "/content-policy", "/contact"];

function Header({ t, signedIn, about }: { t: HomeCopy; signedIn: boolean; about: () => void }) {
  const [menu, setMenu] = useState(false);
  const [current, setCurrent] = useState(0);
  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const sections = anchors.map(id => document.getElementById(id)!);
    const observe = new IntersectionObserver(entries => {
      for (const entry of entries) {
        if (entry.isIntersecting) setCurrent(sections.indexOf(entry.target as HTMLElement));
      }
    }, { rootMargin: "-47% 0px -47% 0px" });
    sections.forEach(section => observe.observe(section));
    return () => observe.disconnect();
  }, []);
  return (
    <header className={s.header} data-open={menu} onKeyDown={e => {
      if (e.key === "Escape" && menu) {
        setMenu(false);
        trigger.current?.focus();
      }
    }} onBlur={e => {
      if (!e.currentTarget.contains(e.relatedTarget)) setMenu(false);
    }}>
      <Link href="#first" aria-label={t.home} onClick={() => setMenu(false)}>
        <AmaraLogo theme="night" height={28} decorative />
      </Link>
      <button type="button" className={s.menu} aria-expanded={menu} ref={trigger}
        aria-controls="navigation" aria-label={t.menu} onClick={() => setMenu(!menu)}>
        {menu ? <X /> : <Menu />}
      </button>
      <nav id="navigation" aria-label={t.nav} onClick={() => setMenu(false)}>
        {[t.meet, t.talk, t.memories].map((name, i) =>
          <a href={"#" + anchors[i]} key={i} aria-current={current === i ? "location" : undefined}>{name}</a>)}
        <button type="button" onClick={about}>{t.about}</button>
        <Link href="/pricing">{t.price}</Link>
      </nav>
      <div className={s.actions}>
        <LocaleToggle tone="dark" className={s.language} />
        <Link className={s.login} href={signedIn ? "/app" : "/login?redirect=/app"}>
          {signedIn ? t.open : t.login}<ArrowUpRight size={16} />
        </Link>
      </div>
    </header>
  );
}

function useMotion() {
  const [paused, setPaused] = useState(true);
  useEffect(() => {
    const query = matchMedia("(prefers-reduced-motion: reduce)");
    const match = () => setPaused(query.matches);
    match();
    query.addEventListener("change", match);
    return () => query.removeEventListener("change", match);
  }, []);
  return { paused, toggle: () => setPaused(p => !p) };
}

function Introduction({ t, signedIn, chat, paused, toggle }: {
  t: HomeCopy; signedIn: boolean; chat: string; paused: boolean; toggle: () => void;
}) {
  const [phase, setPhase] = useState(0);
  const hero = useRef<HTMLElement>(null);

  useEffect(() => {
    const node = hero.current!;
    if (paused) {
      node.style.removeProperty("--depth");
      return;
    }
    let frame: number | undefined;
    function update() {
      frame = undefined;
      const distance = Math.min(window.scrollY, node.clientHeight);
      node.style.setProperty("--depth", distance + "px");
    }
    function queue() {
      if (!frame) frame = requestAnimationFrame(update);
    }
    queue();
    window.addEventListener("scroll", queue, { passive: true });
    return () => {
      window.removeEventListener("scroll", queue);
      if (frame) cancelAnimationFrame(frame);
    };
  }, [paused]);

  return (
    <section className={s.hero} id="first" aria-labelledby="introduction" ref={hero}>
      <div className={s.landscape} data-phase={phase} aria-hidden="true">
        <i className={s.meteor} /><i className={s.meteor} />
        <div className={s.reflection} />
      </div>
      <div className={s.sky}>
        <Presence phase={phase} paused={paused} label={t.reveal}
          onTouch={() => setPhase(p => (p + 1) % t.lines.length)} />
      </div>
      <div className={s.intro}>
        <h1 id="introduction">{t.title}<em>{t.accent}</em></h1>
        <div aria-live="polite" className={s.line}><p key={phase}>{t.lines[phase]}</p></div>
        <div className={s.calls}>
          <Link className={s.cta} href={chat}>
            {signedIn ? t.back : t.begin}<ArrowUpRight size={19} />
          </Link>
          <a className={s.try} href="#how-it-works">
            <Play size={14} fill="currentColor" />{t.demo}
          </a>
        </div>
      </div>
      <div className={s.horizon}>
        <SceneControls t={t} paused={paused} toggle={toggle} />
        <a href="#how-it-works" className={s.scroll} aria-label={t.explore}>
          <span>{t.explore}</span><ChevronDown size={18} strokeWidth={1.5}/>
        </a>
        <span>{t.note}</span>
      </div>
    </section>
  );
}

// Keep one tab stop per group while allowing direct access to every example.
function moveSelection(e: KeyboardEvent<HTMLButtonElement>, index: number, select: (i: number) => void) {
  const buttons = e.currentTarget.parentElement!.querySelectorAll("button");
  const count = buttons.length;
  const keys: Record<string, number> = {
    ArrowRight: (index + 1) % count, ArrowDown: (index + 1) % count,
    ArrowLeft: (index + count - 1) % count, ArrowUp: (index + count - 1) % count,
    Home: 0, End: count - 1,
  };
  if (!(e.key in keys)) return;
  e.preventDefault();
  select(keys[e.key]);
  buttons[keys[e.key]].focus();
}


function Sample({ t, chat }: { t: HomeCopy; chat: string }) {
  const [index, change] = useState(0);
  const [choice, answer] = useState(0);
  const scene = t.scenes[index];
  function select(next: number) {
    if (index !== next) {
      change(next);
      answer(0);
    }
  }
  return (
    <section className={s.conversation} id="how-it-works" aria-labelledby="stage-title" data-current={index}>
      <div className={s.stage}>
        <p className={s.eyebrow}>{t.sample}</p>
        <h2 id="stage-title">{t.sampleTitle}</h2>
        <div className={s.tabs} role="group" aria-label={t.sampleTitle}>
          {t.scenes.map((item, i) => {
            const Icon = topics[i];
            return (
              <button type="button" key={i} aria-pressed={index === i} tabIndex={index === i ? 0 : -1}
                onClick={() => select(i)} aria-controls="conversation"
                onKeyDown={e => moveSelection(e, i, select)}>
                <Icon size={17} strokeWidth={1.6} />{item.title}
              </button>
            );
          })}
        </div>
        <div id="conversation" className={s.transcript}>
          <div key={index} className={s.messages}>
            {index === 1 && <p className={s.timestamp}>{t.sceneTime}</p>}
            <p className={s.user}><span className="sr-only">{t.you} </span>{scene.opening}</p>
            <div className={s.says}><i aria-label="Amara" role="img" /><p>{scene.answer}</p></div>
          </div>
          <p className={s.pick}>{index === 1 && t.later + " · "}{t.pick}</p>
          <div className={s.choices} role="group" aria-label={t.pick}>
            {scene.replies.map(([line], i) => (
              <button key={i} type="button" aria-pressed={choice === i} tabIndex={choice === i ? 0 : -1}
                aria-controls="response" onClick={() => answer(i)}
                onKeyDown={e => moveSelection(e, i, answer)}>
                {line}{choice === i ? <Check size={16}/> : <ChevronRight size={16}/>}
              </button>
            ))}
          </div>
          <div aria-live="polite" id="response" aria-atomic="true">
            <div className={s.says} key={index + "-" + choice}>
              <i aria-label="Amara" role="img"/><p>{scene.replies[choice][1]}</p>
            </div>
          </div>
        </div>
        <p className={s.caption}>{t.sampleNote}</p>
        <Link href={chat} className={s.textLink}>{t.begin}<ArrowUpRight size={16}/></Link>
      </div>
    </section>
  );
}

function Stories({ t }: { t: HomeCopy }) {
  const [index, setIndex] = useState(0);
  const start = useRef(0);
  const story = t.stories[index];
  function step(direction: number) {
    setIndex(i => (i + direction + t.stories.length) % t.stories.length);
  }
  return (
    <section className={s.stories} id="dreams" data-story={index} aria-label={t.storyTitle}>
      <div className={s.scenery} aria-hidden="true"><div className={s.moon}/></div>
      <div className={s.storyText}>
        <p className={s.eyebrow}>{t.storyTitle}</p>
        <div role="group" className={s.chapters} aria-label={t.seek}>
          {t.stories.map(([name], i) =>
            <button key={i} onClick={() => setIndex(i)} type="button" aria-pressed={index === i}
              tabIndex={index === i ? 0 : -1} onKeyDown={e => moveSelection(e, i, setIndex)}
              aria-controls="excerpt">{name}</button>)}
        </div>
        <div className={s.reader} onTouchStart={e => { start.current = e.touches[0].clientX; }}
          onTouchEnd={e => {
            const delta = e.changedTouches[0].clientX - start.current;
            if (Math.abs(delta) > 60) step(delta < 0 ? 1 : -1);
          }}>
          <button type="button" aria-label={t.previous} onClick={() => step(-1)}><ArrowLeft size={20} /></button>
          <div id="excerpt" aria-live="polite" aria-atomic="true">
            <article key={index}>
              <h2>{story[1]}</h2>
              <p>{story[2]}</p>
              <small>{story[3]}</small>
            </article>
          </div>
          <button type="button" aria-label={t.next} onClick={() => step(1)}><ArrowRight size={20} /></button>
        </div>
      </div>
      <p className={s.storyNote}>{t.storyNote}</p>
      <Link className={s.textLink} href="/pricing">{t.plans}<ArrowUpRight size={16}/></Link>
    </section>
  );
}

export default function HomePage() {
  const { session, isLoading } = useSessionContext();
  const { locale } = useLocale();
  const t = homeCopy[locale];
  const motion = useMotion();
  const dialog = useRef<HTMLDialogElement>(null);
  const signedIn = !isLoading && !!session;
  const openAbout = useCallback(() => dialog.current?.showModal(), []);
  const chat = signedIn ? "/chat" : "/login?redirect=/chat";
  useEffect(() => {
    const follow = () => {
      if (location.hash === "#your-say") openAbout();
    };
    follow();
    window.addEventListener("hashchange", follow);
    return () => window.removeEventListener("hashchange", follow);
  }, [openAbout]);

  return (
    <div className={s.page} data-paused={motion.paused} lang={locale === "zh" ? "zh-CN" : "en"}>
      <Header t={t} signedIn={signedIn} about={openAbout} />
      <main>
        <Introduction t={t} chat={chat} signedIn={signedIn} {...motion} />
        <Sample t={t} chat={chat} />
        <Stories t={t} />
      </main>
      <footer className={s.footer}>
        <a href="#first" aria-label={t.home}><AmaraLogo theme="night" height={22} decorative /></a>
        <div>
          <button type="button" onClick={openAbout}>{t.privacy}</button>
          {t.policies.map((label, i) => <Link key={i} href={policyLinks[i]}>{label}</Link>)}
        </div>
        <a href="#first" aria-label={t.backTop}><ArrowUp size={18} /></a>
        <p>{t.adult}</p>
      </footer>
      <dialog ref={dialog} className={s.dialog} aria-labelledby="about-heading"
        onClose={() => {
          if (location.hash === "#your-say") history.replaceState(history.state, "", location.pathname + location.search);
        }}
        onClick={e => { if (e.target === e.currentTarget) dialog.current?.close(); }}>
        <div>
          <button type="button" className={s.close} aria-label={t.close} onClick={() => dialog.current?.close()}><X/></button>
          <h2 id="about-heading">{t.aboutTitle}</h2>
          {t.questions.map(([question, answer], i) =>
            <details key={i} open={i === 0}>
              <summary>{question}<Plus size={18}/></summary><p>{answer}</p>
            </details>)}
          <Link href="/privacy">{t.policies[0]} <ArrowUpRight size={15}/></Link>
        </div>
      </dialog>
    </div>
  );
}
