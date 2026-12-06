import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const nextBin = fileURLToPath(new URL("../node_modules/next/dist/bin/next", import.meta.url));
const forwardedArgs = process.argv.slice(2).map((arg) => {
  if (arg === "--host") return "--hostname";
  if (arg.startsWith("--host=")) return `--hostname=${arg.slice("--host=".length)}`;
  return arg;
});

const child = spawn(process.execPath, [nextBin, "dev", ...forwardedArgs], {
  stdio: "inherit",
  windowsHide: false,
});

child.on("error", (error) => {
  console.error("Unable to start the Next.js development server:", error);
  process.exitCode = 1;
});

child.on("exit", (code, signal) => {
  if (signal) {
    process.kill(process.pid, signal);
    return;
  }
  process.exitCode = code ?? 1;
});
