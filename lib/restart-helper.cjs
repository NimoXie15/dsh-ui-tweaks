/**
 * dsh-ui-tweaks 桌面端自动重启助手（detached 的 Node 模式进程）。
 *
 * 用法：DeepSeek Harness.exe restart-helper.cjs <job-json>
 *   job = { exe, mainPid, hostPid, logPath, delayMs, waitMs }
 *
 * 为什么需要它：插件宿主是 Electron 主进程的子进程，宿主自己一退官方外壳就弹「应用无法
 * 启动或已意外停止」的对话框；所以要重启得由进程外的助手来做：
 *   1) 等 delayMs（让 POST /restart 的 202 先回到页面）；
 *   2) 按 PID 结束 Electron 主进程（不带 /T：助手是 host 的子进程，/T 会把助手自己也带走）；
 *   3) 等 host 随 IPC 断开自己退；等不到就点名结束它；
 *   4) 按镜像名清掉还活着的同 exe 进程（自己除外）；
 *   5) 用原 exe、去掉 ELECTRON_RUN_AS_NODE / DSH_DESKTOP_NODE_EXECUTABLE 的干净环境重新拉起。
 * 全程写日志；每一步失败都留下可读的记录。
 */
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const cp = require("node:child_process");

function isAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); return true; } catch (e) { return Boolean(e && e.code === "EPERM"); }
}

function sleep(ms) { return new Promise((resolve) => setTimeout(resolve, Math.max(0, Number(ms) || 0))); }

function readJob(text) { try { return JSON.parse(text); } catch { return null; } }

function makeLogger(logPath) {
  return function log(line) {
    try { fs.appendFileSync(logPath, new Date().toISOString() + " [desktop-restart-helper:" + process.pid + "] " + line + "\n"); } catch {}
  };
}

/** 只结束指定 PID（不带 /T）。返回结果短语，只用于日志。 */
function killPid(pid, spawnSyncFn) {
  const run = spawnSyncFn || cp.spawnSync;
  if (!isAlive(pid)) return "already-exited";
  try {
    const r = run("taskkill", ["/PID", String(pid), "/F"], { windowsHide: true, encoding: "utf8", timeout: 15000 });
    return "taskkill exit " + (r && r.status);
  } catch (e) { return "failed: " + String((e && e.message) || e); }
}

/**
 * 按镜像名列出正在运行的进程（tasklist CSV）。助手自己也是这个 exe（Electron 的 Node 模式），
 * 所以调用方必须把 process.pid 排除掉。
 */
function peerPids(exe, spawnSyncFn) {
  const name = path.basename(exe).toLowerCase();
  const run = spawnSyncFn || cp.spawnSync;
  try {
    const r = run("tasklist", ["/FO", "CSV", "/NH", "/FI", "IMAGENAME eq " + path.basename(exe)], { windowsHide: true, encoding: "utf8", timeout: 15000 });
    const out = [];
    for (const line of String((r && r.stdout) || "").split(/\r?\n/)) {
      const m = /^"([^"]*)","(\d+)"/.exec(line);
      if (m && m[1].toLowerCase() === name) out.push(Number(m[2]));
    }
    return out;
  } catch { return []; }
}

async function run(job, deps) {
  const d = deps || {};
  const log = d.log || makeLogger(job.logPath);
  const spawnSyncFn = d.spawnSync || cp.spawnSync;
  const spawnFn = d.spawn || cp.spawn;
  const alive = d.isAlive || isAlive;
  const wait = d.sleep || sleep;
  log("start exe=" + JSON.stringify(job.exe) + " mainPid=" + job.mainPid + " hostPid=" + job.hostPid + " delayMs=" + job.delayMs);
  await wait(job.delayMs);
  log("kill main " + job.mainPid + ": " + (d.killPid ? d.killPid(job.mainPid) : killPid(job.mainPid, spawnSyncFn)));
  const deadline = Date.now() + Math.max(2000, Number(job.waitMs) || 15000);
  while (Date.now() < deadline && alive(job.hostPid)) { await wait(200); }
  if (alive(job.hostPid)) log("kill host " + job.hostPid + ": " + (d.killPid ? d.killPid(job.hostPid) : killPid(job.hostPid, spawnSyncFn)));
  for (let i = 0; i < 25; i++) {
    const left = peerPids(job.exe, spawnSyncFn).filter((pid) => pid !== process.pid);
    if (left.length === 0) break;
    log("cleanup same-exe pids " + left.join(","));
    for (const pid of left) log("  kill " + pid + ": " + (d.killPid ? d.killPid(pid) : killPid(pid, spawnSyncFn)));
    await wait(300);
  }
  await wait(500);
  const env = Object.assign({}, process.env);
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.DSH_DESKTOP_NODE_EXECUTABLE;
  const child = spawnFn(job.exe, [], { cwd: path.dirname(job.exe), env, detached: true, stdio: "ignore", windowsHide: false });
  if (child && typeof child.on === "function") child.on("error", (e) => log("relaunch error " + String((e && e.message) || e)));
  if (child && typeof child.unref === "function") child.unref();
  log("relaunch spawned pid=" + (child && child.pid));
  await wait(1500);
  log("relaunch alive=" + alive(child && child.pid));
}

if (require.main === module) {
  const job = readJob(process.argv[2]);
  if (!job || !job.exe || !job.logPath) { process.exitCode = 2; }
  else { run(job).catch((e) => { try { makeLogger(job.logPath)("fatal " + String((e && e.stack) || e)); } catch {} }); }
}

module.exports = { isAlive, killPid, peerPids, run, readJob };
