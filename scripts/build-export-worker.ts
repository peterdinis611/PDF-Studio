/**
 * Backward-compatible wrapper — prefer `tsx scripts/build-client.ts`.
 * Usage: tsx scripts/build-export-worker.ts [--watch]
 */
import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const watch = process.argv.includes("--watch");
const tsxBin = path.join(__dirname, "..", "node_modules", "tsx", "dist", "cli.mjs");
const args = [tsxBin, path.join(__dirname, "build-client.ts")];
if (watch) args.push("--watch");

const child = spawn(process.execPath, args, { stdio: "inherit" });
child.on("exit", (code) => process.exit(code ?? 0));
