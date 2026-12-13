import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { runSingleVariableAbBenchmark } from "../lib/experience-evaluation";

async function main() {
  const live = process.argv.includes("--live");
  const report = await runSingleVariableAbBenchmark({ live });

  const outDir = path.resolve(process.cwd(), "eval-results");
  await mkdir(outDir, { recursive: true });
  const outPath = path.join(outDir, `experience-eval-${Date.now()}.json`);
  await writeFile(outPath, `${JSON.stringify(report, null, 2)}\n`, "utf8");

  console.log(
    JSON.stringify(
      {
        outputFile: outPath,
        totalScenarios: report.totalScenarios,
        passedScenarios: report.passedScenarios,
        liveModelMetrics: report.liveModelMetrics,
        singleVariableComparisons: report.singleVariableComparisons,
        layer4Verification: report.layer4Verification,
        perScenarioSummary: report.v2Results.map((r) => ({
          id: r.scenarioId,
          passed: r.passed,
          coreHanzi: r.promptHanziCount,
          memoryCues: r.memoryCueCount,
          memoryTokens: r.memoryTokensEst,
          bubbles: r.bubblesCount,
          initialPauseMs: r.initialPauseMs,
          interBubblePauseMs: r.interBubblePauseMs,
          pipelineMs: r.pipelineLatencyMs,
          liveTtftMs: r.liveTtftMs ?? "PENDING_LIVE_API_KEY",
        })),
      },
      null,
      2,
    ),
  );

  if (report.passedScenarios !== report.totalScenarios) {
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
