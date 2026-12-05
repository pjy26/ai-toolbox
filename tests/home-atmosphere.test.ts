import assert from "node:assert/strict";
import test from "node:test";
import {
  evaluateAtmosphere,
  evaluateBeat,
  lerpOklch,
  oklchToRgb,
} from "../components/home/atmosphere-engine";
import { homeCopy } from "../lib/home-copy";

test("OKLCH conversion and shortest-arc hue interpolation produce valid sRGB channels", () => {
  const ivory = oklchToRgb([0.976, 0.008, 78]);
  const midnight = oklchToRgb([0.165, 0.018, 262]);
  assert.ok(ivory[0] > 240 && ivory[1] > 235 && ivory[2] > 225);
  assert.ok(midnight[0] < 30 && midnight[1] < 35 && midnight[2] < 45);

  const midHue = lerpOklch([0.5, 0.05, 350], [0.5, 0.05, 10], 0.5);
  assert.ok(Math.abs(midHue[2] - 0) < 0.01 || Math.abs(midHue[2] - 360) < 0.01);
});

test("atmosphere engine smoothly transitions from pre-dawn paper to midnight dream with valid RGB bounds", () => {
  const preDawn = evaluateAtmosphere(0);
  const morning = evaluateAtmosphere(0.21);
  const dusk = evaluateAtmosphere(0.58);
  const dream = evaluateAtmosphere(0.84);
  const finale = evaluateAtmosphere(1);

  assert.equal(preDawn.nightFactor, 0);
  assert.ok(preDawn.preDawnGlow > 0.9);
  assert.ok(morning.sunStrength > 0.9);
  assert.ok(dusk.duskWash > 0.7);
  assert.equal(dream.nightFactor, 1);
  assert.ok(dream.dreamRingStrength > 0.9);
  assert.ok(finale.nightEndRim > 0.9);

  // Verify day/night ink polarity flips cleanly in the 0.62 -> 0.70 twilight corridor
  assert.ok(dusk.inkPrimary[0] < 60, "daylight ink stays dark for contrast");
  assert.ok(dream.inkPrimary[0] > 230, "midnight ink flips warm ivory for contrast");

  // Sweep 0..1 ensuring finite, clamped RGB channels and valid clocks
  for (let i = 0; i <= 100; i += 1) {
    const state = evaluateAtmosphere(i / 100);
    for (const channel of [...state.bgTop, ...state.bgBottom, ...state.inkPrimary, ...state.accent]) {
      assert.ok(Number.isFinite(channel) && channel >= 0 && channel <= 255);
    }
    assert.match(state.clockLabel, /^\d{2}:\d{2}$/);
  }
});

test("beat envelopes peak inside their hold window and vanish outside bounds", () => {
  const before = evaluateBeat(0.05, 0.1, 0.17, 0.3, 0.36);
  const peak = evaluateBeat(0.22, 0.1, 0.17, 0.3, 0.36);
  const after = evaluateBeat(0.4, 0.1, 0.17, 0.3, 0.36);

  assert.equal(before.opacity, 0);
  assert.equal(before.active, false);
  assert.equal(peak.opacity, 1);
  assert.equal(peak.blur, 0);
  assert.equal(peak.active, true);
  assert.equal(after.opacity, 0);
  assert.equal(after.active, false);
});

test("homeCopy keeps pinned bilingual headlines, concise dialogue budgets, and exact highlight phrases", () => {
  assert.equal(homeCopy.zh.heroTitle, "Amara 是一个会记得你的 AI 伴侣。");
  assert.equal(
    homeCopy.en.heroTitle,
    "Amara is an AI companion who remembers you.",
  );
  assert.equal(homeCopy.zh.chapters.length, 3);
  assert.equal(homeCopy.en.chapters.length, 3);
  assert.equal(homeCopy.zh.dream.sources.length, 3);
  assert.equal(homeCopy.en.dream.sources.length, 3);

  for (const locale of ["en", "zh"] as const) {
    const copy = homeCopy[locale];
    assert.equal(copy.scenarios.length, 3);
    assert.deepEqual(
      copy.scenarios.map((s) => s.id),
      ["crowd", "focus", "distance"],
    );
    assert.equal(copy.railStops.length, 6);

    for (const scenario of copy.scenarios) {
      assert.equal(scenario.chapters.length, 3);
      assert.equal(scenario.dream.sources.length, 3);
      assert.ok(scenario.lateNight.headline.length > 0);

      for (const chapter of scenario.chapters) {
        assert.equal(chapter.traces.length, 2);
        if (locale === "zh") {
          assert.ok(
            chapter.userText.length <= 28,
            `[zh/${scenario.id}/${chapter.id}] userText too long (${chapter.userText.length}): ${chapter.userText}`,
          );
          assert.ok(
            chapter.amaraText.length <= 45,
            `[zh/${scenario.id}/${chapter.id}] amaraText too long (${chapter.amaraText.length}): ${chapter.amaraText}`,
          );
        }
        for (const trace of chapter.traces) {
          assert.ok(
            chapter.amaraText.includes(trace.highlightPhrase),
            `[${locale}/${scenario.id}/${chapter.id}] missing highlight phrase "${trace.highlightPhrase}" in "${chapter.amaraText}"`,
          );
        }
      }
    }
  }
});
