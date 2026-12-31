"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from "react";
import { useSessionContext } from "@supabase/auth-helpers-react";
import {
  ArrowLeft, ArrowRight, ArrowUp, ArrowUpRight, Check, ChevronDown, ChevronRight,
  BookOpen, Mail, Moon, Play, Plus, X,
} from "lucide-react";
import { AmaraLogo } from "@/components/amara-brand";
import { SiteHeader } from "@/components/site-header";
import { useLocale } from "@/components/locale-provider";
import { Coast, PaperPlane, SceneControls, SceneImage, times } from "@/components/home-scene";
import { homeCopy, type HomeCopy } from "@/lib/home-copy";
import s from "./home.module.css";

const moments = [times[2], times[0], times[1]];
const chapterIcons = [BookOpen, Mail, Moon];
const policyLinks = ["/privacy", "/terms", "/cancellation", "/refund-policy", "/content-policy", "/contact"];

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

type IntroProps = {
  t: HomeCopy;
  signedIn: boolean;
  chat: string;
  paused: boolean;
  toggle: () => void;
  index: number;
  select: (index: number) => void;
};

function Introduction({ t, signedIn, chat, paused, toggle, index, select }: IntroProps) {
  const letter = useRef<HTMLDialogElement>(null);
  const [requested, requestScene] = useState(index);
  const { clock, Icon } = times[index];

  return (
    <section className={s.hero} id="first" aria-labelledby="introduction">
      <Coast index={index} paused={paused} requested={requested} onReady={select} onError={() => requestScene(index)} />
      <PaperPlane label={t.reveal} open={() => letter.current?.showModal()} />
      <div className={s.intro}>
        <h1 id="introduction">
          <span>{t.title[0]}</span>
          <span>{t.title[1]}</span>
          <em>{t.title[2]}</em>
        </h1>
        <p>{t.intro[0]}<br/>{t.intro[1]}</p>
        <div className={s.calls}>
          <Link className={s.cta} href={chat}>
            {signedIn ? t.back : t.begin}<ArrowRight size={20} strokeWidth={1.7}/>
          </Link>
          <a className={s.try} href="#how-it-works">
            <span><Play size={13} fill="currentColor" strokeWidth={1}/></span>{t.demo}
          </a>
        </div>
      </div>
      <div className={s.horizon}>
        <SceneControls t={t} paused={paused} toggle={toggle} />
        <a href="#how-it-works" className={s.scroll} aria-label={t.explore}>
          <span>{t.explore}</span><ChevronDown size={21} strokeWidth={1.6}/>
        </a>
        <div className={s.times}>
          <div aria-live="polite" aria-atomic="true">
            <span key={index}><Icon size={21} strokeWidth={1.5}/>{t.times[index]} <time>{clock}</time></span>
          </div>
          <button type="button" aria-label={t.prevTime} onClick={() => requestScene(i => (i + times.length - 1) % times.length)}>
            <ArrowLeft size={19} strokeWidth={1.6}/>
          </button>
          <button type="button" aria-label={t.nextTime} onClick={() => requestScene(i => (i + 1) % times.length)}>
            <ArrowRight size={19} strokeWidth={1.6}/>
          </button>
        </div>
      </div>
      <dialog ref={letter} className={`${s.dialog} ${s.letter}`} aria-labelledby="letter-heading"
        onClick={e => { if (e.target === e.currentTarget) letter.current?.close(); }}>
        <div>
          <button type="button" className={s.close} aria-label={t.close} onClick={() => letter.current?.close()}><X/></button>
          <time><Icon size={19} strokeWidth={1.5}/>{clock}</time>
          <h2 id="letter-heading">{t.letterTitle}</h2>
          <p>{t.letters[index]}</p>
          <i>Amavey</i>
          <Link href={chat}>{signedIn ? t.back : t.begin} <ArrowRight size={17}/></Link>
        </div>
      </dialog>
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

function Sample({ t, chat, signedIn }: { t: HomeCopy; chat: string; signedIn: boolean }) {
  const [index, change] = useState(1);
  const [choice, answer] = useState(0);
  const scene = t.scenes[index];
  const moment = moments[index];
  function select(next: number) {
    if (index !== next) {
      change(next);
      answer(0);
    }
  }
  return (
    <section className={s.conversation} id="how-it-works" aria-labelledby="stage-title">
      <div className={s.stage}>
        <div className={s.panel}>
          <h2 id="stage-title">{t.sampleTitle}</h2>
          <p className={s.caption}>{t.sampleNote}</p>
          <div className={s.tabs} role="group" aria-label={t.sampleTitle}>
            {t.scenes.map((item, i) => {
              const { Icon } = moments[i];
              return (
                <button type="button" key={i} aria-pressed={index === i} tabIndex={index === i ? 0 : -1}
                  onClick={() => select(i)} aria-controls="conversation"
                  onKeyDown={e => moveSelection(e, i, select)}>
                  <Icon size={17} strokeWidth={1.6} />{item.title}
                </button>
              );
            })}
          </div>
          <figure className={s.photo}>
            <SceneImage key={index} loading="lazy" src={moment.image} width="600" height="360" />
            <figcaption><time>{moment.clock}</time><span>{scene.title}</span></figcaption>
          </figure>
        </div>
        <div id="conversation" className={s.transcript}>
          <div key={index} className={s.messages}>
            {index === 2 && <p className={s.timestamp}>{t.sceneTime}</p>}
            <p className={s.user}><span className="sr-only">{t.you} </span>{scene.opening}</p>
            <div className={s.says}><i aria-label="Amavey" role="img" /><p>{scene.answer}</p></div>
          </div>
          <p className={s.pick}>{index === 2 && t.later + " · "}{t.pick}</p>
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
              <i aria-label="Amavey" role="img"/><p>{scene.replies[choice][1]}</p>
            </div>
          </div>
          <Link href={chat} className={s.textLink}>{signedIn ? t.back : t.begin}<ArrowUpRight size={16}/></Link>
        </div>
      </div>
    </section>
  );
}

function Stories({ t }: { t: HomeCopy }) {
  const [index, setIndex] = useState(0);
  const scenery = useRef<HTMLDivElement>(null);
  const [nearby, setNearby] = useState(false);
  useEffect(() => {
    // Native lazy loading still fetches this third-screen image on short displays.
    if (!("IntersectionObserver" in window)) {
      setNearby(true);
      return;
    }
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return;
      setNearby(true);
      observer.disconnect();
    }, { rootMargin: "480px 0px" });
    observer.observe(scenery.current!);
    return () => observer.disconnect();
  }, []);
  const start = useRef(0);
  const story = t.stories[index];
  function step(direction: number) {
    setIndex(i => (i + direction + t.stories.length) % t.stories.length);
  }
  return (
    <section className={s.stories} id="dreams" aria-label={t.storyTitle}>
      <div className={s.scenery} aria-hidden="true" ref={scenery}>
        {nearby && <img alt="" src={times[1].image} />}
      </div>
      <div className={s.storyText}>
        <h2>{t.storyTitle}</h2>
        <div role="group" className={s.chapters} aria-label={t.seek}>
          {t.stories.map(([name], i) => {
            const Icon = chapterIcons[i];
            return (
              <button key={i} onClick={() => setIndex(i)} type="button" aria-pressed={index === i}
                tabIndex={index === i ? 0 : -1} onKeyDown={e => moveSelection(e, i, setIndex)}
                aria-controls="excerpt"><Icon size={17} strokeWidth={1.6} aria-hidden="true" />{name}</button>
            );
          })}
        </div>
        <div className={s.reader} onTouchStart={e => { start.current = e.touches[0].clientX; }}
          onTouchEnd={e => {
            const delta = e.changedTouches[0].clientX - start.current;
            if (Math.abs(delta) > 60) step(delta < 0 ? 1 : -1);
          }}>
          <div id="excerpt" aria-live="polite" aria-atomic="true">
            <article key={index}>
              <h3>{story[1]}</h3>
              <p>{story[2]}</p>
              <small>{story[3]}</small>
            </article>
          </div>
        </div>
        <div className={s.turn}>
          <button type="button" aria-label={t.previous} onClick={() => step(-1)}><ArrowLeft size={18} /></button>
          <button type="button" aria-label={t.next} onClick={() => step(1)}><ArrowRight size={18} /></button>
          <Link className={s.textLink} href="/pricing">{t.plans}<ArrowUpRight size={16}/></Link>
        </div>
        <p className={s.storyNote}>{t.storyNote}</p>
      </div>
    </section>
  );
}

export default function HomePage() {
  const { session, isLoading } = useSessionContext();
  const { locale } = useLocale();
  const t = homeCopy[locale];
  const motion = useMotion();
  const [index, select] = useState(0);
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
    <div className={s.page} data-scene={times[index].name} data-paused={motion.paused} lang={locale === "zh" ? "zh-CN" : "en"}>
      <SiteHeader t={t} night={index === 1} signedIn={signedIn} about={openAbout} />
      <main>
        <Introduction t={t} index={index} select={select} chat={chat} signedIn={signedIn} {...motion} />
        <Sample t={t} chat={chat} signedIn={signedIn} />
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
