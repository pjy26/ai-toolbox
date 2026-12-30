"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { createClientComponentClient } from "@supabase/auth-helpers-nextjs";
import { AmaraSymbol } from "@/components/amara-brand";
import { AmaraMotionLogo, type AmaraMotionLogoHandle } from "@/components/amara-motion-logo";
import { LocaleToggle, useLocale } from "@/components/locale-provider";

const DEFAULT_DESTINATION = "/app";

const MOTION_COPY = {
  zh: {
    signIn: {
      opening: "嗨，",
      ending: "又见面了。",
      submit: "登录",
      prompt: "第一次来？",
      toggle: "创建账号",
      passwordPlaceholder: "密码",
      done: "我们接着聊。",
    },
    signUp: {
      opening: "你好，",
      ending: "初次见面。",
      submit: "注册",
      prompt: "已有账号？",
      toggle: "登录",
      passwordPlaceholder: "设置密码",
      done: "从今天开始。",
    },
  },
  en: {
    signIn: {
      opening: "Welcome ",
      ending: "back.",
      submit: "Sign in",
      prompt: "New to Amavey?",
      toggle: "Create an account",
      passwordPlaceholder: "Password",
      done: "Right where we left off.",
    },
    signUp: {
      opening: "Nice to ",
      ending: "meet you.",
      submit: "Create account",
      prompt: "Already have an account?",
      toggle: "Sign in",
      passwordPlaceholder: "Create a password",
      done: "Let’s begin.",
    },
  },
} as const;

function curve(t: number): number {
  const v = Math.max(0, Math.min(1, t));
  return v * v * v * (10 - 15 * v + 6 * v * v);
}

function getSafeRedirect(value: string | null): string {
  if (!value) return DEFAULT_DESTINATION;

  const candidate = value.trim();
  if (
    !candidate.startsWith("/") ||
    candidate.startsWith("//") ||
    candidate.includes("\\") ||
    /[\u0000-\u001f\u007f]/.test(candidate)
  ) {
    return DEFAULT_DESTINATION;
  }

  try {
    const url = new URL(candidate, "https://amara.local");
    if (url.origin !== "https://amara.local") return DEFAULT_DESTINATION;
    return `${url.pathname}${url.search}${url.hash}`;
  } catch {
    return DEFAULT_DESTINATION;
  }
}

const isLegacyPhone = (value: string) => /^1[3-9]\d{9}$/.test(value.trim());

// Compatibility only: legacy mainland China accounts used a phone-derived
// email identifier for Supabase password auth. New accounts use real emails.
const toLegacyAuthEmail = (value: string) => {
  const trimmed = value.trim();
  return isLegacyPhone(trimmed) ? `${trimmed}@phone.pjytoolbox.xyz` : trimmed;
};

function MailIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <rect x="2.6" y="4.6" width="18.8" height="14.8" rx="3" />
      <path d="M3.4 6.1L10 11.6Q12 13.1 14 11.6L20.6 6.1" />
    </svg>
  );
}

function LockIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <rect x="4.5" y="10" width="15" height="11" rx="2.6" />
      <path d="M7.7 10V7.35a4.3 4.3 0 1 1 8.6 0V10M12 14.4v2.1" />
    </svg>
  );
}

function InviteKeyIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <circle cx="8.5" cy="12" r="4.2" />
      <path d="M12.7 12H20.5M17.5 12v2.8M20.2 12v2.2" />
    </svg>
  );
}

function ArrowIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path
        d="M3 12H20M14 5L21 12L14 19"
        stroke="currentColor"
        strokeWidth="1.8"
        fill="none"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export default function LoginForm() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [inviteCode, setInviteCode] = useState("");
  const [inviteRequired, setInviteRequired] = useState(false);
  const [signupClosed, setSignupClosed] = useState(false);
  const [isSignUp, setIsSignUp] = useState(false);
  const [forgotMode, setForgotMode] = useState(false);
  const [forgotSent, setForgotSent] = useState(false);
  const [accountCreated, setAccountCreated] = useState(false);
  const [authDone, setAuthDone] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [supabase] = useState(() => createClientComponentClient());
  const { t, locale } = useLocale();
  const isZh = locale === "zh";
  const copy = MOTION_COPY[isZh ? "zh" : "en"][isSignUp ? "signUp" : "signIn"];

  const motionRef = useRef<AmaraMotionLogoHandle>(null);
  const mainRef = useRef<HTMLElement>(null);
  const sheetRef = useRef<HTMLElement>(null);
  const logoBtnRef = useRef<HTMLButtonElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const flourishRef = useRef<SVGPathElement>(null);
  const chromeLeftRef = useRef<HTMLAnchorElement>(null);
  const chromeRightRef = useRef<HTMLDivElement>(null);
  const doneTextRef = useRef<HTMLParagraphElement>(null);

  const playingRef = useRef<number>(0);
  const idleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const arrivedRef = useRef(false);

  const clearIdleTimer = useCallback(() => {
    if (idleTimerRef.current !== null) {
      clearTimeout(idleTimerRef.current);
      idleTimerRef.current = null;
    }
  }, []);

  const arrive = useCallback((elapsedMs: number) => {
    const btn = logoBtnRef.current;
    const body = bodyRef.current;
    const screen = mainRef.current;
    const sheet = sheetRef.current;
    if (!btn || !body || !screen || !sheet) return;

    const btnWidth = btn.offsetWidth || 280;
    const maxScale = Math.max(1, Math.min(2.45, (screen.clientWidth - 42) / btnWidth));
    const sheetRect = sheet.getBoundingClientRect();
    const screenRect = screen.getBoundingClientRect();
    const offset = screenRect.top + screen.clientHeight / 2 - sheetRect.top - btn.offsetHeight / 2;

    const s = 1 - curve((elapsedMs - 2890) / 1140);
    btn.style.transform = s ? `translateY(${s * offset}px) scale(${1 + s * (maxScale - 1)})` : "";

    const p = curve((elapsedMs - 3330) / 810);
    body.style.opacity = String(p);
    body.style.transform = p === 1 ? "" : `translateY(${(1 - p) * 22}px)`;
    (body as HTMLDivElement & { inert?: boolean }).inert = p < 0.92;

    if (chromeLeftRef.current) chromeLeftRef.current.style.opacity = String(p);
    if (chromeRightRef.current) chromeRightRef.current.style.opacity = String(p);

    if (flourishRef.current) {
      flourishRef.current.style.strokeDashoffset = String(1 - curve((elapsedMs - 3890) / 650));
    }
  }, []);

  const play = useCallback(() => {
    cancelAnimationFrame(playingRef.current);
    bodyRef.current?.getAnimations?.({ subtree: true }).forEach((anim) => anim.cancel());

    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      motionRef.current?.setState("idle");
      arrive(6000);
      arrivedRef.current = true;
      return;
    }

    arrivedRef.current = false;
    motionRef.current?.replay();
    const started = performance.now();
    arrive(0);

    const step = (now: number) => {
      const elapsed = now - started;
      arrive(elapsed);
      if (elapsed < 4580) {
        playingRef.current = requestAnimationFrame(step);
      } else {
        arrive(4580);
        arrivedRef.current = true;
        playingRef.current = 0;
      }
    };
    playingRef.current = requestAnimationFrame(step);
  }, [arrive]);

  // Keep the full sequence available by clicking the logo, without blocking sign-in.
  const handleLogoReady = useCallback(() => {
    cancelAnimationFrame(playingRef.current);
    playingRef.current = 0;
    motionRef.current?.setState("idle");
    arrive(6000);
    arrivedRef.current = true;
  }, [arrive]);

  useEffect(() => {
    const media = window.matchMedia("(prefers-reduced-motion: reduce)");
    const onReducedChange = () => { if (media.matches) handleLogoReady(); };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") handleLogoReady();
    };

    media.addEventListener("change", onReducedChange);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      cancelAnimationFrame(playingRef.current);
      clearIdleTimer();
      media.removeEventListener("change", onReducedChange);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [clearIdleTimer, handleLogoReady]);

  useEffect(() => {
    // The CDN can serve the complete sign-in form. Invitation data stays in the browser.
    const params = new URLSearchParams(window.location.search);
    const initialInvite = (params.get("invite") || params.get("code") || "").trim();
    if (initialInvite) {
      setInviteCode(initialInvite);
      setInviteRequired(true);
      setIsSignUp(true);
    }
    const controller = new AbortController();
    fetch("/api/auth/signup", { cache: "no-store", signal: controller.signal })
      .then(async (res) => {
        if (!res.ok) return;
        const status = (await res.json()) as { inviteRequired?: boolean; closed?: boolean };
        if (typeof status.inviteRequired === "boolean") {
          setInviteRequired(status.inviteRequired || Boolean(initialInvite));
        }
        if (typeof status.closed === "boolean") setSignupClosed(status.closed);
      })
      .catch(() => { /* Non-blocking beta status probe. */ });
    return () => controller.abort();
  }, []);

  useEffect(() => {
    if (!forgotMode && !accountCreated && arrivedRef.current && flourishRef.current) {
      flourishRef.current.style.strokeDashoffset = "0";
    }
  }, [forgotMode, accountCreated]);

  const goToDestination = useCallback(() => {
    const searchParams = new URLSearchParams(window.location.search);
    router.replace(getSafeRedirect(searchParams.get("redirectTo") || searchParams.get("redirect")));
    router.refresh();
  }, [router]);

  useEffect(() => {
    if (!authDone) return;
    motionRef.current?.setState("welcome");
    if (!window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      doneTextRef.current?.animate(
        [
          { opacity: 0, transform: "translateY(8px)" },
          { opacity: 1, transform: "none" },
        ],
        { duration: 500, easing: "ease-out" },
      );
    }
    const redirectTimer = setTimeout(() => {
      goToDestination();
    }, 900);
    return () => clearTimeout(redirectTimer);
  }, [authDone, goToDestination]);

  const pulseState = useCallback((state: "hello" | "welcome", resetDelayMs: number) => {
    clearIdleTimer();
    motionRef.current?.setState(state);
    idleTimerRef.current = setTimeout(() => {
      motionRef.current?.setState("idle");
      idleTimerRef.current = null;
    }, resetDelayMs);
  }, [clearIdleTimer]);

  const lookAtInput = useCallback((input: HTMLInputElement, initialFocus = false) => {
    clearIdleTimer();
    const pos = typeof input.selectionStart === "number" ? input.selectionStart : input.value.length;
    const ratio = Math.min(1, Math.max(0, pos / 24));
    motionRef.current?.setState("email", ratio, initialFocus ? 230 : 110);
  }, [clearIdleTimer]);

  const handlePasswordFocus = useCallback(() => {
    clearIdleTimer();
    motionRef.current?.setState("password");
  }, [clearIdleTimer]);

  const handleFieldBlur = useCallback(() => {
    clearIdleTimer();
    motionRef.current?.setState("idle");
  }, [clearIdleTimer]);

  const handleLogoClick = useCallback(() => {
    if (!email && !password && !forgotMode && !accountCreated && !authDone) {
      play();
      return;
    }
    motionRef.current?.replay();
  }, [accountCreated, authDone, email, forgotMode, password, play]);

  const handleToggleMode = useCallback(() => {
    cancelAnimationFrame(playingRef.current);
    playingRef.current = 0;
    if (!arrivedRef.current) {
      arrive(6000);
      arrivedRef.current = true;
    }

    setIsSignUp((prev) => !prev);
    setError("");

    if (!window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      bodyRef.current?.animate(
        [
          { opacity: 0.05, transform: "translateY(8px)" },
          { opacity: 1, transform: "none" },
        ],
        { duration: 470, easing: "ease-out" },
      );
      flourishRef.current?.animate(
        [{ strokeDashoffset: 1 }, { strokeDashoffset: 0 }],
        { duration: 550, delay: 200, fill: "backwards" },
      );
      pulseState("hello", 650);
    }
  }, [arrive, pulseState]);

  const translateError = (message: string, code?: string) => {
    if (code === "INVALID_INVITE_CODE") return t.login.invalidInviteCode;
    if (code === "BETA_CAPACITY_REACHED") return t.login.betaCapacityReached;
    if (code === "BETA_GATE_UNAVAILABLE") return t.login.betaGateUnavailable;
    if (code === "ALREADY_REGISTERED") return t.login.alreadyRegistered;
    if (code === "INVALID_EMAIL") return t.login.invalidEmail;
    if (code === "INVALID_PASSWORD") return t.login.passwordRequirements;
    const normalized = message.toLowerCase();
    if (normalized.includes("already registered") || normalized.includes("already been registered")) {
      return t.login.alreadyRegistered;
    }
    if (normalized.includes("rate limit")) return t.login.rateLimited;
    if (normalized.includes("password")) return t.login.passwordRequirements;
    if (normalized.includes("email")) return t.login.invalidEmail;
    return message;
  };

  const handleForgot = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!email.trim()) {
      setError(t.login.resetEmailRequired);
      return;
    }
    if (isLegacyPhone(email)) {
      setError(t.login.legacyPhoneReset);
      return;
    }

    setLoading(true);
    setError("");
    const { error: resetError } = await supabase.auth.resetPasswordForEmail(email.trim(), {
      redirectTo: `${window.location.origin}/reset-password`,
    });
    setLoading(false);
    if (resetError) {
      setError(translateError(resetError.message));
      return;
    }
    setForgotSent(true);
    pulseState("welcome", 550);
  };

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setLoading(true);
    setError("");

    if (isSignUp) {
      const authEmail = email.trim();
      try {
        const res = await fetch("/api/auth/signup", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            email: authEmail,
            password,
            inviteCode: inviteCode.trim(),
          }),
        });
        const payload = (await res.json().catch(() => ({}))) as {
          ok?: boolean;
          confirmed?: boolean;
          error?: string;
          code?: string;
        };

        if (!res.ok || !payload.ok) {
          if (payload.code === "BETA_CAPACITY_REACHED") setSignupClosed(true);
          if (payload.code === "INVALID_INVITE_CODE") setInviteRequired(true);
          setError(translateError(payload.error || t.login.loginError, payload.code));
          setLoading(false);
          return;
        }

        if (payload.confirmed) {
          const { data: signedIn, error: signInError } = await supabase.auth.signInWithPassword({
            email: authEmail,
            password,
          });
          if (!signInError && signedIn.session) {
            setAuthDone(true);
            return;
          }
        }

        setAccountCreated(true);
        setLoading(false);
        pulseState("welcome", 550);
      } catch {
        setError(t.login.loginError);
        setLoading(false);
      }
      return;
    }

    const authEmail = toLegacyAuthEmail(email);
    const { data, error: authError } = await supabase.auth.signInWithPassword({
      email: authEmail,
      password,
    });

    if (authError || !data.session) {
      setError(t.login.invalidCredentials);
      setLoading(false);
      return;
    }

    if (data.user.email?.toLowerCase() !== authEmail.toLowerCase()) {
      await supabase.auth.signOut();
      setError(t.login.loginError);
      setLoading(false);
      return;
    }

    setAuthDone(true);
  };

  const returnToSignIn = () => {
    clearIdleTimer();
    motionRef.current?.setState("idle");
    setForgotMode(false);
    setForgotSent(false);
    setAccountCreated(false);
    setIsSignUp(false);
    setError("");
    setPassword("");
  };

  return (
    <div className="amara-login">
      <Link
        ref={chromeLeftRef}
        href="/"
        className="amara-login-chrome absolute left-5 top-5 z-20 inline-flex min-h-11 items-center sm:left-8"
        aria-label="Amavey home"
      >
        <AmaraSymbol size={24} decorative />
      </Link>
      <div
        ref={chromeRightRef}
        className="amara-login-chrome absolute right-5 top-4 z-20 sm:right-8"
      >
        <LocaleToggle />
      </div>

      <main ref={mainRef} className="amara-login-main">
        <section ref={sheetRef} className={`amara-login-sheet ${isZh ? "cn" : "en"}`}>
          <button
            ref={logoBtnRef}
            type="button"
            onClick={handleLogoClick}
            aria-label={isZh ? "重播 Amavey 动效" : "Replay Amavey"}
            className="amara-login-logo"
          >
            <AmaraMotionLogo
              ref={motionRef}
              theme="day"
              autoplay={false}
              clickableReplay={false}
              onReady={handleLogoReady}
              className="w-full"
            />
          </button>

          <div ref={bodyRef} className="amara-login-body">
            {accountCreated ? (
              <div>
                <h1>{t.login.confirmationTitle}</h1>
                <p className="text-sm leading-7 text-[#756c63]">{t.login.confirmationMessage}</p>
                <p className="mt-3 break-all text-sm font-medium text-[#9e4323]">{email}</p>
                <button
                  type="button"
                  onClick={returnToSignIn}
                  className="amara-login-action"
                >
                  <span>{t.login.backToSignIn}</span>
                  <ArrowIcon />
                </button>
              </div>
            ) : forgotMode ? (
              forgotSent ? (
                <div>
                  <h1>{t.login.resetSentTitle}</h1>
                  <p className="text-sm leading-7 text-[#756c63]">
                    {t.login.resetSent}{" "}
                    <span className="break-all font-medium text-[#9e4323]">{email}</span>.
                    <br />
                    {t.login.resetExpiry}
                  </p>
                  <button
                    type="button"
                    onClick={returnToSignIn}
                    className="amara-login-action"
                  >
                    <span>{t.login.backToSignIn}</span>
                    <ArrowIcon />
                  </button>
                </div>
              ) : (
                <form onSubmit={handleForgot}>
                  <h1>{t.login.resetTitle}</h1>
                  <label className="amara-login-field">
                    <MailIcon />
                    <input
                      type="text"
                      aria-label={t.login.email}
                      placeholder={t.login.email}
                      value={email}
                      onFocus={(event) => lookAtInput(event.currentTarget, true)}
                      onClick={(event) => lookAtInput(event.currentTarget)}
                      onKeyUp={(event) => lookAtInput(event.currentTarget)}
                      onChange={(event) => {
                        setEmail(event.target.value);
                        lookAtInput(event.currentTarget);
                      }}
                      onBlur={handleFieldBlur}
                      required
                      autoComplete="email"
                    />
                  </label>

                  {error && <p role="alert" className="mt-2 text-left text-sm text-[#9e4323]">{error}</p>}

                  <button type="submit" disabled={loading} className="amara-login-action">
                    <span>{loading ? t.login.sending : t.login.sendReset}</span>
                    <ArrowIcon />
                  </button>

                  <div className="amara-login-change">
                    <button type="button" onClick={returnToSignIn}>
                      {t.login.backToSignIn}
                    </button>
                  </div>
                </form>
              )
            ) : (
              <>
                <h1 style={authDone ? { visibility: "hidden" } : undefined}>
                  <span>{copy.opening}</span>
                  <em>
                    <span>{copy.ending}</span>
                    <svg viewBox="0 0 104 12" preserveAspectRatio="none" aria-hidden="true">
                      <path
                        ref={flourishRef}
                        className="amara-login-flourish"
                        d="M2 9C20 1.8 75 .7 101 5.9"
                        fill="none"
                        stroke="currentColor"
                        strokeLinecap="round"
                        strokeWidth="1.7"
                        pathLength={1}
                        strokeDasharray="1 1"
                        strokeDashoffset={0}
                      />
                    </svg>
                  </em>
                </h1>

                <form
                  onSubmit={handleSubmit}
                  style={authDone ? { visibility: "hidden" } : undefined}
                >
                  <label className="amara-login-field">
                    <MailIcon />
                    <input
                      type={isSignUp ? "email" : "text"}
                      aria-label={t.login.email}
                      placeholder={t.login.email}
                      value={email}
                      onFocus={(event) => lookAtInput(event.currentTarget, true)}
                      onClick={(event) => lookAtInput(event.currentTarget)}
                      onKeyUp={(event) => lookAtInput(event.currentTarget)}
                      onChange={(event) => {
                        setEmail(event.target.value);
                        lookAtInput(event.currentTarget);
                      }}
                      onBlur={handleFieldBlur}
                      required
                      autoComplete="username"
                    />
                  </label>

                  <label className="amara-login-field">
                    <LockIcon />
                    <input
                      type="password"
                      aria-label={copy.passwordPlaceholder}
                      placeholder={copy.passwordPlaceholder}
                      value={password}
                      onFocus={handlePasswordFocus}
                      onChange={(event) => setPassword(event.target.value)}
                      onBlur={handleFieldBlur}
                      required
                      minLength={6}
                      autoComplete={isSignUp ? "new-password" : "current-password"}
                    />
                  </label>

                  {isSignUp && (inviteRequired || Boolean(inviteCode)) && (
                    <label className="amara-login-field">
                      <InviteKeyIcon />
                      <input
                        type="text"
                        aria-label={t.login.inviteCode}
                        placeholder={t.login.inviteCode}
                        value={inviteCode}
                        onFocus={(event) => lookAtInput(event.currentTarget, true)}
                        onClick={(event) => lookAtInput(event.currentTarget)}
                        onKeyUp={(event) => lookAtInput(event.currentTarget)}
                        onChange={(event) => {
                          setInviteCode(event.target.value);
                          lookAtInput(event.currentTarget);
                        }}
                        onBlur={handleFieldBlur}
                        required={inviteRequired}
                        autoComplete="off"
                        spellCheck={false}
                      />
                    </label>
                  )}

                  {isSignUp && signupClosed && !error && (
                    <p role="status" className="mt-2 text-left text-sm text-[#9e4323]">
                      {t.login.betaCapacityReached}
                    </p>
                  )}

                  {error && <p role="alert" className="mt-2 text-left text-sm text-[#9e4323]">{error}</p>}

                  <button type="submit" disabled={loading || (isSignUp && signupClosed)} className="amara-login-action">
                    <span>{loading ? (isSignUp ? t.login.creatingAccount : t.login.signingIn) : copy.submit}</span>
                    <ArrowIcon />
                  </button>

                  <div className="amara-login-change">
                    <span>{copy.prompt}</span>
                    <button type="button" onClick={handleToggleMode}>
                      {copy.toggle}
                    </button>
                  </div>

                  {!isSignUp ? (
                    <div className="mt-3 text-center">
                      <button
                        type="button"
                        onClick={() => {
                          clearIdleTimer();
                          motionRef.current?.setState("idle");
                          setForgotMode(true);
                          setError("");
                        }}
                        className="inline-flex min-h-9 items-center text-xs text-[#756c63]/80 transition-colors hover:text-[#9e4323]"
                      >
                        {t.login.forgotPassword}
                      </button>
                    </div>
                  ) : (
                    <p className="mt-4 text-center text-[11px] leading-5 text-[#756c63]/80">
                      {t.login.ageAndTerms}{" "}
                      <Link href="/terms" className="text-[#9e4323] underline underline-offset-4">{t.login.terms}</Link>
                      {" "}{t.login.and}{" "}
                      <Link href="/content-policy" className="text-[#9e4323] underline underline-offset-4">{t.login.contentPolicy}</Link>
                      {isZh ? "。" : "."}
                    </p>
                  )}
                </form>

                {authDone && (
                  <div className="amara-login-done">
                    <p ref={doneTextRef}>{copy.done}</p>
                  </div>
                )}
              </>
            )}
          </div>
        </section>
      </main>
    </div>
  );
}
