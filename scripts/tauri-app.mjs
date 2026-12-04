import { spawnSync } from "node:child_process";
import { homedir } from "node:os";
import { resolve } from "node:path";

const [app, ...args] = process.argv.slice(2);
if (!["desktop", "phone"].includes(app) || args.length === 0) {
  console.error("Usage: node scripts/tauri-app.mjs <desktop|phone> <tauri command>");
  process.exit(1);
}

const appDirectory = resolve(`apps/${app}`);
const config = resolve(appDirectory, "src-tauri/tauri.conf.json");
const insertion = ["android", "ios"].includes(args[0]) ? 2 : 1;
const command = [...args.slice(0, insertion), "--config", config, ...args.slice(insertion)];
const cargoBin = resolve(homedir(), ".cargo/bin");
const result = spawnSync("pnpm", ["exec", "tauri", ...command], {
  cwd: appDirectory,
  env: { ...process.env, PATH: `${cargoBin}:${process.env.PATH ?? ""}` },
  stdio: "inherit",
  shell: process.platform === "win32",
});
process.exit(result.status ?? 1);
