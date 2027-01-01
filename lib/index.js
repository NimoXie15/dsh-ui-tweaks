/**
 * dsh-ui-tweaks host half.
 *
 * 回环路由（只放行 127.0.0.1 / ::1；写操作集中在这里，客户端半区调它们）：
 * - GET  /local-plugins：profile 里非 registry 直装的包名 + 运行中的 DSH 版本。
 *   客户端据此把「本地链接 / Git 直装」标出来并跳过 registry 比对，也用来判「DSH 不符」。
 * - POST /normalize-excludes：手动归并豁免表（加载时也会静默跑一次）。
 * - POST /check-policy：供应链门禁的事前预检 —— 点「检查更新」**之前**先判断整个
 *   profile 是否已被 minimumReleaseAge 卡住。只读 lockfile + 查 registry 发布时间，
 *   不跑 pnpm install --dry-run（那个会联网、慢、还可能触发其它副作用）。
 * - POST /open-path：打开 / 显示位置 / 用指定应用打开（会话释放后改动卡的动作补位）；
 *   action:"probe" 只诊断子进程能不能起，不弹窗。
 * - POST /open-apps：系统文件关联枚举（同上，供「打开方式」菜单）。
 * - POST /read-text：只读取回文件文本（限 4MB，供补位 diff 对齐真实行号）。
 * - POST /preflight-source：两步法更新前的来源预检（目标版本是否存在于 registry、tarball 能否取到），
 *   失败则客户端不卸载 —— 避免「卸载成功、安装失败」把插件弄丢（0.2.4 加）。
 * - GET|POST /restart：GET 只读重启方案（app / shell / relaunch / manual），POST 才执行。
 *   故意拆两个方法：GET 无副作用，预取或直粘 URL 都不会把宿主停掉（见文末「模块 7」）。
 *
 * profile 的 pnpm-workspace.yaml 写入（全文件只此一处）：归并 minimumReleaseAgeExclude
 * 序列。为什么必须收敛：
 * DSH 给自带 pnpm 11.7.0 注入供应链策略 minimumReleaseAge=1440（分钟，不在任何配置文件里），
 * pnpm 在解析之前先校验磁盘上现有的 lockfile，任一 entry 未成熟即整体中止安装并报
 * ERR_PNPM_MINIMUM_RELEASE_AGE_VIOLATION（exit 1）；而该白名单按包名匹配，同一个包名出现
 * 多条时「文件中靠前的那条生效」。于是同包重复/陈旧条目会静默抵消掉真正需要的豁免
 * （例：dsh-context@0.61.0 陈旧条排在 dsh-context@0.69.0 前面，后者从未生效），
 * 之后 profile 的每一次安装都失败；而一次成功的「未成熟版本」安装又会把新条目追加到
 * 末尾，让旧条重新变成靠前那条 —— 紧接着的下一次安装立刻 FAIL。所以这必须常态化自动收敛。
 * 安全约束：只改这一个序列，其余字节逐字节保持原样；写前备份
 * pnpm-workspace.yaml.bak-<时间戳>；同目录临时文件 + renameSync 原子替换；写后重读校验；
 * 无变化不写文件；幂等；结果永远是原条目的子集（绝不比现状更宽松）；陈旧剪除只针对
 * profile dependencies 里的受管包名，重复折叠适用于任何包名；裸名（不带 @版本）豁免该包
 * 全部版本，永不视为陈旧。整个过程不外抛异常。仅回环访问放行。
 *
 * 模块 6：官方桌面客户端的窗口记忆（记住主窗口上次的大小/位置/最大化状态）。
 * 官方主进程写死 1280x820 且无任何窗口状态持久化；渲染层被官方沙箱焊死
 * （contextIsolation+sandbox，dshDesktop 桥只暴露给 dsh-app://app 主框架），
 * 页面里拿不到任何窗口能力，所以这条路走插件服务端 + 进程外 Win32：
 * spawn 一个隐藏 PowerShell helper（lib/window-helper.ps1），沿父进程链找到
 * DeepSeek Harness.exe 的主窗口。实测客户端在插件加载前就已把窗口 show 出来，
 * 隐藏期无感还原做不到，可达的是窗口出现后 ~0.2s 内归位（肉眼基本无感，且
 * 先于任何插件 UI 打开）；之后每秒采样 GetWindowPlacement 持久化。
 * 仅 Windows + ELECTRON_RUN_AS_NODE=1（官方客户端内的 dsh 运行时）时激活；
 * web profile / dsh-web-shell 下自动不动作。文件落 profile 的 ui-tweaks/ 子目录。
 *
 * 模块 7：立即重启（让刚装上的插件代码在下一次启动被加载）。
 * 参考 @linxin666/dsh-client-ui-plugin-manager 的三段式：只读方案 → 二次确认 → 执行。
 * 方案按运行形态分四种：① 打包桌面端（app）：由进程外助手结束 Electron 主进程并用原
 * exe 重新拉起，不再经过官方的「应用无法启动或已意外停止」对话框；② 桌面端助手起不来
 * 时退回旧流程（shell）：插件只退出，重启交给外壳自己的对话框；③ 终端里跑的 dsh 用
 * detached 助手按原命令行重拉（relaunch，剔除 --inspect 之类会重新绑定端口的开关）；
 * ④ 被监督/无 TTY 的进程不动，如实报 manual。relaunch 起不了助手时退化为 manual ——
 * 绝不在无法重拉的情况下把进程停掉。重启前先 GET 读方案，让确认面板说的后果与实际执行一致。
 *
 * 桌面端自动重启（app，0.5.7 加）：由 lib/restart-helper.cjs 完成（文件头有完整流程）。
 * host 只负责起助手并把 202 先回给页面；杀主进程、等进程退净、重新拉起都在助手进程里做。
 * 日志落 ui-tweaks-restart.log（与 CLI relaunch 的日志同一个文件）。
 */
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join, basename, resolve as pathResolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { spawn, spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { PRESET_DEFINITION as OPS_PTC_DEFINITION } from "./presets/ptc-ops.mjs";
import { resolvePresetDefinition } from "./presets/resolve.mjs";
import { detectIndexSearch, listSearchCandidates, searchSavedSessions, searchViaIndex } from "./search.js";

export const name = "ui-tweaks";
export const inject = ["webServer"];

const SELF = "@nimoxie/dsh-ui-tweaks";
const LOCAL_SPEC_RE = /^(link:|file:)/;                 // 本地路径（link:→按包名查 node_modules）
const REMOTE_SPEC_RE = /^(git[+:@]|github:|git:|http)/; // Git 仓库 / URL 直装
const LOOPBACK_RE = /^(127\.|::1$|::ffff:127\.)/;
const EXCLUDE_KEY = "minimumReleaseAgeExclude";
const WORKSPACE_FILE = "pnpm-workspace.yaml";

function readJson(p) {
  try { return JSON.parse(readFileSync(p, "utf8")); } catch { return null; }
}

/* 应用内路径浏览器（客户端模块 16）：列目录给选择器用，也供其它插件调用。
   不传 path 列盘符；wantFiles 决定是否列文件；exts 按扩展名过滤（大小写不敏感）。
   只给名字与绝对路径，不读内容；跳过点文件与 node_modules，不递归。 */
function listDirectory(raw, wantFiles, exts) {
  const target = typeof raw === "string" ? raw.trim() : "";
  if (target === "") {
    if (process.platform === "win32") {
      const drives = [];
      for (const letter of "CDEFGHIJKLMNOPQRSTUVWXYZ") {
        const root = letter + ":\\";
        try {
          if (statSync(root).isDirectory()) { drives.push({ name: root, path: root }); }
        } catch {
          // 没这个盘
        }
      }
      return { path: "", parent: "", dirs: drives, files: [] };
    }
    return { path: "/", parent: "", dirs: [{ name: "/", path: "/" }], files: [] };
  }
  const full = pathResolve(target);
  const info = statSync(full);
  const dir = info.isDirectory() ? full : dirname(full);
  const dirs = [];
  const files = [];
  let filesTotal = 0; // 过滤前的文件数：给客户端区分「空目录」与「没有匹配项」
  const wanted = Array.isArray(exts) ? exts.filter(Boolean) : [];
  const acceptFile = (name) =>
    wanted.length === 0 || wanted.some((ext) => name.toLowerCase().endsWith(String(ext).toLowerCase()));
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith(".") || entry.name === "node_modules") { continue; }
    const abs = join(dir, entry.name);
    if (entry.isDirectory()) { dirs.push({ name: entry.name, path: abs }); }
    else {
      filesTotal += 1;
      if (wantFiles && acceptFile(entry.name)) { files.push({ name: entry.name, path: abs }); }
    }
  }
  const byName = (a, b) => a.name.localeCompare(b.name, "zh-Hans-CN");
  dirs.sort(byName);
  files.sort(byName);
  const parent = dirname(dir) === dir ? "" : dirname(dir);
  return { path: dir, parent, dirs, files, filesTotal };
}

function hasUs(m) {
  return !!(m && m.dsh && m.dsh.profile && Array.isArray(m.dsh.profile.bundles) && m.dsh.profile.bundles.includes(SELF));
}

/* ---- 插件配置（prefs）：排序增强的开关与顺序记忆，存 profile/ui-tweaks/prefs.json ---- */
const PREFS_DEFAULT = {
  order: { enabled: true, forkFollow: true, pinRunning: true },
  ui: { configOnTop: true, pluginListSort: true, hideSelfRow: true },
  features: {
    tablefix: true,
    scrollbar: true,
    changes: true,
    reviewUnified: true,
    anim: true,
    layoutMemory: true,
    sidebarPins: true,
    expandAll: true,
    updates: true,
    pathPicker: true,
    handleHover: true,
    globalSearchShortcut: true,
    inConversationFind: true,
    ptcOpsPreset: true,
    imeSelectionFix: true,
  },
};

function prefsFile(dir) { return join(dir, "ui-tweaks", "prefs.json"); }

function readPrefs() {
  const base = JSON.parse(JSON.stringify(PREFS_DEFAULT));
  const dir = findProfileDir();
  if (!dir) { return base; }
  let saved = null;
  try { saved = JSON.parse(readFileSync(prefsFile(dir), "utf8")); } catch { saved = null; }
  if (!saved || typeof saved !== "object") { return base; }
  for (const group of ["order", "ui", "features"]) {
    const src = saved[group];
    if (!src || typeof src !== "object") { continue; }
    for (const key of Object.keys(base[group])) {
      if (typeof src[key] === "boolean") { base[group][key] = src[key]; }
    }
  }
  return base;
}

function writePrefs(patch) {
  const cur = readPrefs();
  if (patch && typeof patch === "object") {
    for (const group of ["order", "ui", "features"]) {
      const src = patch[group];
      if (!src || typeof src !== "object") { continue; }
      for (const key of Object.keys(cur[group])) {
        if (typeof src[key] === "boolean") { cur[group][key] = src[key]; }
      }
    }
  }
  const dir = findProfileDir();
  if (dir) {
    try {
      mkdirSync(join(dir, "ui-tweaks"), { recursive: true });
      writeFileSync(prefsFile(dir), JSON.stringify(cur, null, 2) + "\n");
    } catch { /* 写不进去也让内存里的值生效 */ }
  }
  return cur;
}

/* 0.3.4 起「会话排序增强」不再是独立的 loader 条目。老 profile 的
   cordis.patch.yml 里可能还留着 `- id: ui-tweaks-running-pin` + `disabled: true`，
   会在插件页被当成一条 override 再次列出来；这里只删除**仅含 id/disabled** 的块。 */
function cleanupLegacyRow() {
  const dir = findProfileDir();
  if (!dir) { return false; }
  const file = join(dir, "cordis.patch.yml");
  let text;
  try { text = readFileSync(file, "utf8"); } catch { return false; }
  const lines = text.split(/\r?\n/);
  const idRe = /^\s*-\s*id:\s*['"]?ui-tweaks-running-pin['"]?\s*$/;
  let idx = -1;
  for (let i = 0; i < lines.length; i++) { if (idRe.test(lines[i])) { idx = i; break; } }
  if (idx < 0) { return false; }
  let end = idx + 1;
  for (; end < lines.length; end++) {
    const ln = lines[end];
    if (/^\s*-\s*id:/.test(ln)) { break; }        /* 下一条 */
    if (/^\S/.test(ln)) { break; }               /* 顶层键，块结束 */
    if (!/^\s*(#|disabled:\s*(true|false)\s*$|$)/.test(ln)) { return false; }  /* 有别的字段：不动 */
  }
  lines.splice(idx, end - idx);
  try { writeFileSync(file, lines.join("\n")); return true; } catch { return false; }
}

function findProfileDir() {
  //   （profile 根 package.json 的判据是 dsh.profile.bundles 且包含本插件）。
  let dir = dirname(dirname(fileURLToPath(import.meta.url)));
  for (let depth = 0; depth < 8; depth++) {
    const m = readJson(join(dir, "package.json"));
    if (hasUs(m)) { return dir; }
    const parent = dirname(dir);
    if (parent === dir) { break; }
    dir = parent;
  }
  // ② link: 软链安装：Node 默认把 ESM 模块解析到真实路径，import.meta.url
  //    指向 profile 外的仓库目录，①必然失败。退回扫描 profiles/*：
  //    DSH_HOME 环境变量 → 用户主目录默认 .dsh（dsh 未设环境变量时的标准位置）。
  //    多个 profile 都装了本插件时按 host 进程形态二选一
  //    （桌面 host 跑在 ELECTRON_RUN_AS_NODE=1 的 Electron Node 下）。
  const homes = [process.env.DSH_HOME, join(homedir(), ".dsh")].filter(Boolean);
  let hits = [];
  for (const home of homes) {
    try {
      for (const entry of readdirSync(join(home, "profiles"))) {
        const dir2 = join(home, "profiles", entry);
        if (hasUs(readJson(join(dir2, "package.json")))) { hits.push(dir2); }
      }
    } catch { /* 该 home 不存在或不可读，试下一个 */ }
    if (hits.length) { break; }
  }
  if (hits.length === 0) { return null; }
  if (hits.length === 1) { return hits[0]; }
  const wanted = process.env.ELECTRON_RUN_AS_NODE === "1" ? "desktop" : "web";
  return hits.find((d) => new RegExp(wanted + "$").test(d)) || hits[0];
}

// ---------- minimumReleaseAgeExclude 归并 ----------

/** yaml 标量去引号：'x' / "x" → x，其余原样 */
function unquote(s) {
  const m = /^(['"])([\s\S]*)\1$/.exec(s);
  return m ? m[2] : s;
}

/**
 * YAML 标量输出：plain scalar **不能**以 `@` / `` ` `` 等指示符开头，而 scoped 包名
 * （@scope/pkg@1.2.3）全以 @ 开头 —— 直接裸写会让整个 pnpm-workspace.yaml 解析失败
 * （pnpm 报 bad indentation of a sequence entry），profile 里所有 pnpm 操作全挂。
 * 安全字符集以外的值一律用单引号包起来（内部单引号翻倍）。
 */
function yamlScalar(value) {
  const s = String(value);
  if (/^[A-Za-z0-9_][A-Za-z0-9._~\/@+-]*$/.test(s)) { return s; }
  return "'" + s.replace(/'/g, "''") + "'";
}

/** 条目原文 → 裸值：去空白、去行尾注释、去引号 */
function entryValue(raw) {
  const s = String(raw).trim();
  const quoted = unquote(s);
  if (quoted !== s) { return quoted; }      // 整段就是带引号的标量
  const i = s.indexOf(" #");                // 裸标量后跟注释
  return i < 0 ? s : unquote(s.slice(0, i).trim());
}

/** 版本键里的 'name@version' → {name, version}（scoped 与裸名都要能分） */
function splitNameVersion(s) {
  const at = s.startsWith("@") ? s.indexOf("@", 1) : s.indexOf("@");
  if (at <= 0) { return { name: s, version: null }; }
  return { name: s.slice(0, at), version: s.slice(at + 1) || null };
}

/** '1.2.3(peer@x)' → '1.2.3'；link:/file:/workspace: 协议没有版本概念 → undefined */
function cleanVersion(v) {
  const s = String(v || "").trim().replace(/\([\s\S]*$/, "").replace(/^['"]|['"]$/g, "");
  if (!s || /^(link:|file:|workspace:)/.test(s)) { return undefined; }
  return s;
}

/**
 * 从 pnpm-lock.yaml 取两张表：
 *   importers = profile 自己声明的直连依赖（面板管的那些插件）
 *   all       = importers 覆盖后的全量（含传递依赖）
 * link:/file:/workspace: 这类没有发布版本的条目不进表（查询得到 undefined = 未锁定）。
 */
function parseLockMaps(text) {
  const fromImporters = new Map();
  const fromPackages = new Map();
  let section = null;
  let inImporterDeps = false;
  let pendingName = null;
  for (const line of String(text).split(/\r?\n/)) {
    const top = /^([A-Za-z][\w-]*):\s*$/.exec(line);   // 缩进 0 的顶层段落
    if (top) { section = top[1]; inImporterDeps = false; pendingName = null; continue; }
    if (section === "importers") {
      if (/^ {4}(?:dependencies|devDependencies|optionalDependencies):\s*$/.test(line)) { inImporterDeps = true; continue; }
      if (/^ {2,4}\S/.test(line)) { inImporterDeps = false; continue; }   // 换 importer / 换字段
      if (inImporterDeps) {
        const k = /^ {6}(\S[\s\S]*?):\s*$/.exec(line);
        if (k) { pendingName = unquote(k[1]); continue; }
        const v = /^ {8}version:\s*(\S+)\s*$/.exec(line);
        if (v && pendingName) {
          const ver = cleanVersion(v[1]);
          if (ver) { fromImporters.set(pendingName, ver); }
          pendingName = null;
          continue;
        }
      }
    } else if (section === "packages") {
      const k = /^ {2}(\S[\s\S]*?):\s*$/.exec(line);      // 'name@version':
      if (k) {
        const p = splitNameVersion(unquote(k[1]));
        const ver = p.version && cleanVersion(p.version);
        if (ver) { fromPackages.set(p.name, ver); }
      }
    }
  }
  const out = new Map(fromPackages);
  for (const [k, v] of fromImporters) { out.set(k, v); }
  return { all: out, importers: fromImporters };
}

/** 兼容入口：全量映射（归并器用） */
function parseLockVersions(text) {
  return parseLockMaps(text).all;
}

/** '0.103.0' 比 '0.102.0' 新？按 semver 序比较（2026-01-01 审计修正）：
 *  旧实现按「.分段」逐段比，把 '0.4.0' vs '0.4.0-rc.1' 的第 3 段 '0' vs '0-rc'
 *  走字典序 → 判成「不更新」，于是 lockfile 钉在 prerelease、workspace 刚写了
 *  对应 release 豁免时，豁免被当陈旧剪掉（同类竞态事故复发路径）。
 *  现按 semver 规则：
 *  - core（主.次.修）逐段比：纯数字段按数值，缺段按 0，数字段 < 非数字段；
 *  - core 相等时无预发布后缀 > 有后缀（release > 它对应的 prerelease）；
 *  - 两侧都有预发布时按标识符逐个比：纯数字按数值、数字标识符 < 字母标识符、
 *    字母按字典序（ASCII）、前面全等时短的集合 < 长的集合；
 *  - 'v' 前缀剥掉（与 client.js meetsChannel 同口径）。
 *  判不准（空值/解析失败）一律当「不更新」——保守方向是保留，不误剪。 */
function isNewerVersion(a, b) {
  try {
    const na = String(a == null ? "" : a).replace(/^v/, "");
    const nb = String(b == null ? "" : b).replace(/^v/, "");
    if (!na || !nb) { return false; }
    // build 元数据（+之后）与预发布（-之后）分开：core 只留主.次.修
    const pa = na.split("+")[0].split("-");
    const pb = nb.split("+")[0].split("-");
    const ca = pa[0].split(".");
    const cb = pb[0].split(".");
    for (let i = 0; i < Math.max(ca.length, cb.length); i++) {
      const x = ca[i] ?? "0";   // 缺段按 0：'1.2' 与 '1.2.0' 视为同版
      const y = cb[i] ?? "0";
      const nx = /^\d+$/.test(x) ? parseInt(x, 10) : null;
      const ny = /^\d+$/.test(y) ? parseInt(y, 10) : null;
      if (nx !== null && ny !== null) {
        if (nx !== ny) { return nx > ny; }
      } else if (nx !== null) {
        return false;           // 数字段 < 非数字段
      } else if (ny !== null) {
        return true;
      } else if (x !== y) {
        return x > y;
      }
    }
    // core 相等 → 比预发布标识符（点分段）
    const preA = (pa[1] || "").split(".").filter(Boolean);
    const preB = (pb[1] || "").split(".").filter(Boolean);
    if (preA.length === 0 && preB.length === 0) { return false; }
    if (preA.length === 0) { return true; }    // release > prerelease
    if (preB.length === 0) { return false; }
    for (let i = 0; i < Math.max(preA.length, preB.length); i++) {
      const x = preA[i] ?? "";
      const y = preB[i] ?? "";
      if (x === "") { return false; }          // 前面全等时短的 < 长的
      if (y === "") { return true; }
      const nx = /^\d+$/.test(x) ? parseInt(x, 10) : null;
      const ny = /^\d+$/.test(y) ? parseInt(y, 10) : null;
      if (nx !== null && ny !== null) {
        if (nx !== ny) { return nx > ny; }
      } else if (nx !== null) {
        return false;                           // 数字标识符 < 字母标识符
      } else if (ny !== null) {
        return true;
      } else if (x !== y) {
        return x > y;                           // 字典序（ASCII）
      }
    }
    return false;
  } catch { return false; }
}

/** 豁免条目的 version 字段 → 版本数组。
 *  pnpm 会写合并写法 'pkg@v1 || v2'（同一包多个版本以 ' || ' 分隔）：此时 e.version
 *  是 "v1 || v2" 整串，不能当单个版本号比较（isNewerVersion 会解析乱掉 → 误判陈旧，
 *  把 pnpm 刚写的合并条目误删，2027-01-01 事故）。拆成段后逐段判定；某段里还带
 *  'name@' 形式就剥到 @ 之后（防御，与 exemptionSetOf 同口径）；空/无效返回 []。 */
function excludeVersionParts(versionText) {
  return String(versionText == null ? "" : versionText)
    .split("||")
    .map((s) => {
      const t = s.trim();
      if (!t) { return ""; }
      const at = t.startsWith("@") ? t.indexOf("@", 1) : t.indexOf("@");
      return at > 0 ? t.slice(at + 1) : t;
    })
    .filter(Boolean);
}

/**
 * 归并 profile pnpm-workspace.yaml 的 minimumReleaseAgeExclude 序列。
 * 只重排这一段的条目行，其余字节逐字节保留；无变化不写盘。
 * 任何异常都被吞掉，返回 {ok:false, code}。
 * dirOverride 只给测试用（指向临时目录），生产走 findProfileDir()。
 */
export function normalizeReleaseAgeExcludes(dirOverride) {
  let backup = null;
  try {
    const dir = dirOverride || findProfileDir();
    if (!dir) { return { ok: false, code: "profile-not-found" }; }
    const wsPath = join(dir, WORKSPACE_FILE);
    let raw;
    try { raw = readFileSync(wsPath, "utf8"); }
    catch (e) { return { ok: false, code: "workspace-unreadable: " + String((e && e.code) || e) }; }

    // 受管包名：profile dependencies 的键
    const manifest = readJson(join(dir, "package.json"));
    const managed = new Set(Object.keys((manifest && manifest.dependencies) || {}));

    // 锁定版本：lockfile 不可读/不存在时留空表，陈旧剪除据此退化为「无版本可依」
    let locked = new Map();
    let lockKnown = false;
    try { locked = parseLockVersions(readFileSync(join(dir, "pnpm-lock.yaml"), "utf8")); lockKnown = true; } catch { /* 无 lockfile */ }

    // 段落解析用 excludeBlockOf：这个块从哪到哪只有这一种判断。
    const blk = excludeBlockOf(raw);
    const lines = blk.lines;
    const keyLine = blk.keyLine;
    // 没有这个键不是错误：profile 本来就没有待归并的条目（或已被清理干净），按「无变化」回。
    if (keyLine < 0) { return { ok: true, changed: false, kept: [], removed: [], path: wsPath }; }
    const entries = blk.entries;
    // 键在但一条条目都没有，同样按「无变化」回（客户端是 fire-and-forget，500 只会变成日志噪声）。
    if (entries.length === 0) { return { ok: true, changed: false, kept: [], removed: [], path: wsPath }; }

    const groups = new Map();   // name → [entry…]（保序）
    for (const e of entries) {
      if (!groups.has(e.name)) { groups.set(e.name, []); }
      groups.get(e.name).push(e);
    }

    const keep = new Set();   // 保留的条目行号
    const removed = [];
    for (const [pkg, group] of groups) {
      if (group.length >= 2) {
        // 重复折叠（2027-01-01 重写，修复第四例同类事故）：保留所有「覆盖 lockfile 锁定
        // 版本，或比锁定版本更新」的条目，只剪「严格旧于 lockfile 锁定版本」的陈旧条目；
        // lockfile 完全没有该包时整组保守保留。
        //
        // 为什么不能只保留 newer（旧实现的 bug，本次修）：lockfile 锁定 0.103.0、workspace
        // 同时有 0.103.0 与 0.104.0 时，旧逻辑只 keep 0.104.0，把恰好等于锁定版本的 0.103.0
        // 静默删掉且不记 removed —— 而 pnpm 门禁要求「lockfile 里每个未成熟版本都在豁免表
        // 里」，删掉等于锁定版本的条目后，下一次任何 pnpm install/remove 直接
        // ERR_PNPM_MINIMUM_RELEASE_AGE_VIOLATION，整个 profile 锁死（同类事故第四例）。
        // 0.103.0 必须留着（它覆盖锁定版本），0.104.0 也留着（比锁定更新，可能是 pnpm
        // 刚写入的豁免）。
        //
        // 为什么剪掉严格旧于 locked 的条目是安全的：这些条目豁免的是 lockfile 里不存在的
        // 旧版本。归并收益是消除重复；旧 pnpm「靠前者生效」的遮蔽问题在 pnpm 11.9.0+ 已
        // 改为多条并集匹配（DSH 自带 11.28.5，见 CHANGELOG fbdc0eb），整组保留旧条目反而
        // 毫无收益、徒增歧义。剪除方向保守：只删 lockfile 里确实没有的旧版豁免。
        //
        // 全部条目都严格旧于 locked 时没有任何依据保留哪一条（locked 版本本身不在豁免表
        // 里，说明 pnpm 不需要它），整组保守保留且不记 removed —— 宁可留多余条目，绝不
        // 删掉正在用的。removed 必须如实记录所有被剪条目，否则诊断日志会骗人。
        const want = locked.get(pkg);
        if (want === undefined) {
          for (const e of group) { keep.add(e.idx); }
          continue;
        }
        const keptEntries = [];
        const staleEntries = [];   // 先攒着：只有确实留下部分条目时才真的算「被剪」
        for (const e of group) {
          // 裸名（version === null）豁免该包全部版本，永远算覆盖 —— 组里夹着裸名时
          // 不能把它当「不覆盖 locked」剪掉（剪掉等于把「全版本豁免」降级成单版本豁免，
          // 下次升级又会撞门禁）。裸名与其它条目并存时整组保留，不折叠。
          const covers = e.version === null || excludeVersionParts(e.version).some((v) => v === want || isNewerVersion(v, want));
          if (covers) { keptEntries.push(e); }
          else { staleEntries.push(e); }
        }
        if (keptEntries.length > 0) {
          for (const e of keptEntries) { keep.add(e.idx); }
          for (const e of staleEntries) { removed.push(e.value); }
          continue;
        }
        // 全是严格旧版：整组保守保留（无依据剪除，宁可留多余条目）。
        // 这一支实际没剪任何条目，所以不能把 staleEntries 记进 removed —— 否则诊断
        // 日志会写出「删了 X」但文件里 X 还在（2027-01-01 实测踩到）。
        for (const e of group) { keep.add(e.idx); }
        continue;
      }
      const e = group[0];
      // 陈旧剪除：只碰受管包名；裸名豁免全部版本，永不视为陈旧。
      // lockfile 整个缺失时不剪除（此时「锁定版本」无从谈起，剪掉受管条可能把
      // 尚未安装的 profile 卡死 —— 宁可不动，提交集方向也依然安全）。
      // 陈旧 = workspace 条目「旧于」lockfile 锁定版本。lockfile 里没有该包、或
      // workspace 条目比 lockfile 更新，都说明 pnpm 正在装新版本 —— 它先写 workspace
      // 白名单、后写 lockfile，窗口里 lockfile 还是旧版甚至没有该包，此时归并器若按
      // 「版本不等就剪」会把 pnpm 刚写的豁免当陈旧删掉，之后 pnpm 再装任何插件都报
      // ERR_PNPM_MINIMUM_RELEASE_AGE_VIOLATION，整个 profile 锁死（2026-12-31 事故）。
      // 宁可留一条暂时多余的豁免（无害），也不能删掉正在用的。
      // 合并写法 'v1 || v2' = 这几个版本都豁免：必须逐段判定 —— 任一段等于 locked
      // 或比 locked 新，这条就仍有效（可能正在用），只有整条都旧于 locked 才算真陈旧。
      // 只看整串会把 pnpm 刚写的合并条目误删（2027-01-01 事故）。
      const lockVer = locked.get(pkg);
      const parts = excludeVersionParts(e.version);
      const coversLock = parts.some((v) => v === lockVer || isNewerVersion(v, lockVer));
      if (lockKnown && managed.has(pkg) && e.version !== null && lockVer !== undefined && !coversLock) {
        removed.push(e.value);
        continue;
      }
      keep.add(e.idx);
    }

    if (removed.length > 0) {
      /* 诊断：剪除了哪些豁免条目，落 client-log.jsonl（与 search-path / check-policy 同款），
         便于真机核对归并器到底删了什么。日志写失败不影响归并主流程。 */
      try {
        mkdirSync(join(dir, "ui-tweaks"), { recursive: true });
        appendFileSync(join(dir, "ui-tweaks", "client-log.jsonl"), JSON.stringify({
          at: new Date().toISOString(), tag: "normalize-excludes",
          data: { removed, kept: keep.size, path: wsPath },
        }) + "\n");
      } catch { /* 诊断失败不影响归并 */ }
    }

    const entryIdx = new Set(entries.map((e) => e.idx));
    const keptInOrder = entries.filter((e) => keep.has(e.idx)).map((e) => e.value);
    const byIdx = new Map(entries.map((e) => [e.idx, e]));
    const newRaw = lines.map((line, i) => {
      if (!entryIdx.has(i)) { return line; }
      if (!keep.has(i)) { return ""; }
      /* 顺手修掉历史上「以 @/` 开头的裸标量」：scoped 包名做 plain scalar 会让整个
         pnpm-workspace.yaml 解析失败（pnpm: bad indentation of a sequence entry），
         一坏就是 profile 里所有 pnpm 操作全挂。只改确实不安全的那几行，其余保持原字节。 */
      if (!/^\s*-\s+['"]/.test(line) && /^\s*-\s+[@`]/.test(line)) {
        const e = byIdx.get(i);
        const indent = (/^\s*/.exec(line) || [""])[0];
        return indent + "- " + yamlScalar(e.value) + "\n";
      }
      return line;
    }).join("");

    if (newRaw === raw) { return { ok: true, changed: false, kept: keptInOrder, removed: [], path: wsPath }; }

    // 备份 + 原子替换 + 写后重读校验（.bak 只留最近几份）
    const w = atomicWriteWorkspace(dir, wsPath, raw, newRaw);
    backup = w.backup;
    if (!w.ok) { return { ok: false, code: w.code, path: wsPath, backup }; }

    return { ok: true, changed: true, kept: keptInOrder, removed, path: wsPath, backup };
  } catch (e) {
    return { ok: false, code: String((e && e.message) || e) };
  }
}

/**
 * 模块 6：官方桌面客户端的窗口记忆（见文件头注释）。
 * 只在 Windows + 官方客户端内的 dsh 运行时里动作；其它环境静默返回。
 */
function startWindowState(ctx) {
  if (process.platform !== "win32") { return; }
  if (process.env.ELECTRON_RUN_AS_NODE !== "1") { return; } // 仅官方客户端内的 dsh 运行时
  try {
    const dir = join(findProfileDir() || join(tmpdir(), "dsh-ui-tweaks"), "ui-tweaks");
    mkdirSync(dir, { recursive: true });
    // helper 落在 profile 子目录：.cs/.dll/.ps1 路径按 profile 唯一，仓库被删/移动后
    // 已启动的 helper 不受影响，编译缓存也跟 profile 走。
    const srcName = "window-helper.cs";
    const csPath = join(dir, srcName);
    const dllPath = join(dir, "window-helper.dll");
    // 内容没变就不重写 .cs：mtime 稳定才能让下面的 staleness 判断跳过重编译，
    // 否则每次客户端启动都白白同步编译 1~3s（阻塞 runtime 启动）。
    const srcContent = "\ufeff" + readFileSync(join(dirname(fileURLToPath(import.meta.url)), srcName), "utf8");
    let curContent = null;
    try { curContent = readFileSync(csPath, "utf8"); } catch { }
    if (curContent !== srcContent) { writeFileSync(csPath, srcContent); }
    const statePath = join(dir, "window-state.json");
    const logPath = join(dir, "window-helper.log");

    // Win32 interop 预编译成 DLL（系统 csc，仅首次/插件更新后一次，1~3s）。
    // 关键：绝不走独立 exe —— 本地编译的无签名 exe 会被 Windows/安全软件以
    // 「无法验证发布者」反复拦截（实测）；DLL 由 PowerShell 进程内加载，
    // 不触发任何安全提示，且免去 exe 的启动开销。
    let stale = true;
    try { stale = statSync(dllPath).mtimeMs < statSync(csPath).mtimeMs; } catch { }
    if (stale) {
      const csc = ["/Microsoft.NET/Framework64/v4.0.30319/csc.exe", "/Microsoft.NET/Framework/v4.0.30319/csc.exe"]
        .map((p) => join(process.env.SystemRoot || "C:\\Windows", p))
        .find((p) => { try { return statSync(p).isFile(); } catch { return false; } });
      if (!csc) {
        try { console.warn("[ui-tweaks] 未找到 csc.exe（.NET Framework），窗口记忆不可用"); } catch { }
        return;
      }
      const r = spawnSync(csc, ["-nologo", "-target:library", "-optimize+", `-out:${dllPath}`, csPath], { timeout: 30000 });
      if (!existsSync(dllPath)) {
        try { console.warn("[ui-tweaks] window-helper.dll 编译失败：" + String(r.stderr || r.stdout || "").slice(-300)); } catch { }
        return;
      }
    }

    const helperPath = join(dir, "window-helper.ps1");
    // 必须 UTF-8 BOM：PS 5.1 对无 BOM 脚本按 ANSI 解析，非 ASCII 内容会吞掉
    // 换行、静默吞掉下一行代码（实测踩过三次）。
    // 源文件本身可能已带 BOM：先剥掉再补一个，避免写出双 BOM（PS 会把第二个当正文）
    const ps1Raw = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "window-helper.ps1"), "utf8").replace(/^\uFEFF/, "");
    writeFileSync(helperPath, "\ufeff" + ps1Raw);
    const ps = join(process.env.SystemRoot || "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
    const child = spawn(ps, [
      "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-WindowStyle", "Hidden",
      "-File", helperPath,
      "-DshPid", String(process.pid),
      "-StateFile", statePath,
      "-LogPath", logPath,
    ], { stdio: "ignore", windowsHide: true });
    child.on("error", (e) => {
      try { console.warn("[ui-tweaks] window-state helper 启动失败：" + ((e && e.message) || e)); } catch { }
    });
    ctx.effect(() => () => { try { child.kill(); } catch { } }, "ui-tweaks: window-state helper");
  } catch (e) {
    try { console.warn("[ui-tweaks] window-state 初始化失败：" + ((e && e.message) || e)); } catch { }
  }
}

/**
 * 解析 minimumReleaseAgeExclude 段落 → { keyLine, lines, entries }。
 * 与归并器共用同一套「序列条目必须缩进」的语义；未找到键时 keyLine = -1。
 */
function excludeBlockOf(raw) {
  const lines = String(raw).split(/(?<=\n)/);   // 每行带着自己的换行符，join 即还原
  const keyRe = new RegExp("^" + EXCLUDE_KEY + "\\s*:\\s*(?:#[\\s\\S]*)?$");
  let keyLine = -1;
  for (let i = 0; i < lines.length; i++) {
    if (keyRe.test(lines[i].replace(/\r?\n$/, ""))) { keyLine = i; break; }
  }
  const entries = [];
  if (keyLine >= 0) {
    for (let i = keyLine + 1; i < lines.length; i++) {
      const body = lines[i].replace(/\r?\n$/, "");
      const m = /^(\s*)-\s+(\S[\s\S]*)$/.exec(body);
      if (!m || m[1].length === 0) { break; }
      const value = entryValue(m[2]);
      const nv = splitNameVersion(value);
      entries.push({ idx: i, line: lines[i], value, name: nv.name, version: nv.version });
    }
  }
  return { keyLine, lines, entries };
}


/** 备份 + 同目录临时文件 + renameSync 原子替换 + 写后重读校验（归并器用）。
 *  .bak 只保留最近 KEEP_BAK 份：归并器每次插件加载都会跑，长期下来旧备份会无限堆积。 */
const KEEP_BAK = 3;
function atomicWriteWorkspace(dir, wsPath, raw, newRaw) {
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const backup = wsPath + ".bak-" + stamp;
  writeFileSync(backup, raw, "utf8");
  try {
    const hits = readdirSync(dir).filter((n) => n.startsWith(WORKSPACE_FILE + ".bak-")).sort();
    for (const old of hits.slice(0, Math.max(0, hits.length - KEEP_BAK))) {
      try { unlinkSync(join(dir, old)); } catch { /* 删不掉就留着，不影响主流程 */ }
    }
  } catch { /* 目录读不了就算了 */ }
  const tmp = join(dir, "." + WORKSPACE_FILE + ".tmp-" + process.pid + "-" + Date.now());
  try {
    writeFileSync(tmp, newRaw, "utf8");
    renameSync(tmp, wsPath);
  } catch (e) {
    try { unlinkSync(tmp); } catch { /* 临时文件可能未创建 */ }
    throw e;
  }
  const after = readFileSync(wsPath, "utf8");
  if (after !== newRaw) { return { ok: false, code: "verify-mismatch", path: wsPath, backup }; }
  return { ok: true, path: wsPath, backup };
}



/**
 * Explorer 只认「编码过的 file URI」：它在自己的命令行里按逗号/等号切字段，
 * 裸路径遇到分隔符会把后半截丢掉（官方 dsh-native-command 同款处理）。
 * 非 ASCII 的百分号转义要还原（Explorer 拒绝百分号编码的非 ASCII，会打开「文档」目录）。
 */
export function explorerTargetOf(windowsPath) {
  let uri;
  try { uri = pathToFileURL(windowsPath, { windows: true }).href; }
  catch { return windowsPath; }
  return uri
    .replace(/(?:%[89A-F][0-9A-F])+/gi, (escaped) => { try { return decodeURIComponent(escaped); } catch { return escaped; } })
    .replace(/,/g, "%2C")
    .replace(/=/g, "%3D");
}

/**
 * 纯函数：把「路径 + 动作」翻成一条原生命令（便于离线单测，不 spawn）。
 * 只负责「打开 / 定位」这两种；用指定应用打开由官方 native-command 负责。
 * @returns {{cmd: string, args: string[]} | null} 路径不合法时 null。
 */
export function nativeOpenCommand(targetPath, action) {
  const p = String(targetPath || "");
  const act = action === "reveal" ? "reveal" : "open";
  if (!p) { return null; }
  const windowsAbs = /^[A-Za-z]:[\\/]/.test(p) || p.slice(0, 2) === "\\\\";
  const posixAbs = p.charAt(0) === "/";
  if (!windowsAbs && !posixAbs) { return null; }
  if (process.platform === "win32") {
    if (act === "reveal") { return { cmd: "explorer.exe", args: ["/select,", explorerTargetOf(p)] }; }
    return { cmd: "explorer.exe", args: [explorerTargetOf(p)] };
  }
  if (process.platform === "darwin") {
    if (act === "reveal") { return { cmd: "open", args: ["-R", p] }; }
    return { cmd: "open", args: [p] };
  }
  if (act === "reveal") { return { cmd: "xdg-open", args: [dirname(p)] }; }
  return { cmd: "xdg-open", args: [p] };
}

/* ========================================================================
 * 复用官方 @deepseek-ai/dsh-native-command（会话释放后补位的「打开方式」）
 *
 * 会话释放后官方 /api/changes.open 只回 404，但「枚举系统关联 + 打开/定位」
 * 本身是那个包里与 Session 无关的纯工具函数，就住在同一个 Host 进程里。
 * 这里按 Electron 布局定位到 app.asar 里的那份，动态 import 后直接复用：
 * 应用列表、默认打开、显示位置、用指定应用打开，全部与官方一致；取不到模块
 * 才退回本文件自带的 explorer 实现（nativeOpenCommand）。
 * ===================================================================== */
const NATIVE_CMD_REL = join("node_modules", "@deepseek-ai", "dsh-native-command", "lib", "index.js");
let nativeCmdPromise = null;

function officialNativeCommand() {
  if (nativeCmdPromise !== null) { return nativeCmdPromise; }
  nativeCmdPromise = (async () => {
    const exeDir = dirname(process.execPath);
    const roots = [
      join(exeDir, "resources", "app.asar", "dsh"),
      join(exeDir, "resources", "app", "dsh"),
    ];
    for (const root of roots) {
      const file = join(root, NATIVE_CMD_REL);
      try {
        if (!existsSync(file)) { continue; }
        const mod = await import(pathToFileURL(file).href);
        if (mod && typeof mod.nativeFileApplications === "function") { return mod; }
      } catch { /* 试下一个布局 */ }
    }
    return null;
  })().catch(() => null);
  return nativeCmdPromise;
}

/** 官方应用条目 → 客户端 validator 能接受的形状（icon 只留 data:image，其余置 null）。 */
function nativeAppEntry(app) {
  if (!app || typeof app.id !== "string" || !app.id) { return null; }
  const name = typeof app.name === "string" && app.name ? app.name : app.id;
  const icon = typeof app.icon === "string" && /^data:image\//.test(app.icon) ? app.icon : null;
  return { id: app.id, name: name, default: app.default === true, icon: icon };
}

/** spawn 一个 GUI 启动器：等到 spawn/error 落定再回，别让 ENOENT 静默吞掉。 */
function spawnGui(cmd, args) {
  return new Promise((resolve) => {
    let settled = false;
    const done = (r) => { if (!settled) { settled = true; resolve(r); } };
    let child;
    try {
      /* windowsHide 必须为 false：GUI 启动器一旦带上 CREATE_NO_WINDOW/SW_HIDE，
         由它拉起的窗口会继承「隐藏」，看起来就像点了没反应（DSH 自己也用 visible）。 */
      child = spawn(cmd, args, { detached: true, windowsHide: false, stdio: "ignore" });
    } catch (e) {
      done({ ok: false, code: String((e && e.code) || (e && e.message) || e), detail: String((e && e.message) || e) });
      return;
    }
    child.on("error", (e) => done({ ok: false, code: String((e && e.code) || (e && e.message) || e), detail: String((e && e.message) || e) }));
    child.on("spawn", () => { try { child.unref(); } catch { } done({ ok: true, pid: child.pid }); });
    const timer = setTimeout(() => done({ ok: false, code: "spawn-timeout" }), 4000);
    if (timer && typeof timer.unref === "function") { timer.unref(); }
  });
}

/**
 * 「打开方式」的应用列表（给客户端合成 GET /api/changes.open 用）。
 * 口径与官方完全一致：**只列系统关联里的真实应用**，不再发「系统默认应用」
 * 「选择其他应用…」这类自造项 —— 官方控件的规则是「主按钮＝列表第一个应用、
 * chevron 菜单列出全部、底部固定一条『显示文件位置』」，喂真实清单即可对齐。
 * 枚举不出来就回空数组：控件会退化成「只有显示文件位置」的形态，绝不编造应用。
 */
export async function listOpenApplications(targetPath) {
  const p = String(targetPath || "");
  if (!p) { return { ok: true, source: "fallback", apps: [] }; }
  const mod = await officialNativeCommand();
  if (!mod) { return { ok: true, source: "fallback", code: "native-command-unavailable", apps: [] }; }
  const ctl = new AbortController();
  const timer = setTimeout(() => { try { ctl.abort(); } catch { } }, 15000);
  try {
    const list = await mod.nativeFileApplications(p, ctl.signal);
    const apps = [], seen = new Set();
    for (const raw of Array.isArray(list) ? list : []) {
      const entry = nativeAppEntry(raw);
      if (entry && !seen.has(entry.id)) { seen.add(entry.id); apps.push(entry); }
    }
    return { ok: true, source: "native", count: apps.length, apps: apps };
  } catch (e) {
    return { ok: true, source: "fallback", code: String((e && e.code) || (e && e.message) || e), apps: [] };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * 打开 / 定位 / 用指定应用打开。优先用官方实现（与线上会话完全一致），
 * 失败时把错误码带回去（客户端只看到失败，但日志与本机探测能看到真因）。
 */
export async function openNativeTarget(targetPath, action, application) {
  const p = String(targetPath || "");
  const act = action === "reveal" ? "reveal" : "open";
  const app = String(application || "");
  if (!p) { return { ok: false, code: "path required" }; }
  const windowsAbs = /^[A-Za-z]:[\\/]/.test(p) || p.slice(0, 2) === "\\\\";
  const posixAbs = p.charAt(0) === "/";
  if (!windowsAbs && !posixAbs) { return { ok: false, code: "absolute-path required" }; }
  if (!existsSync(p)) { return { ok: false, code: "path-not-found", path: p }; }
  const mod = await officialNativeCommand();
  if (mod) {
    const ctl = new AbortController();
    const timer = setTimeout(() => { try { ctl.abort(); } catch { } }, 20000);
    try {
      if (act === "reveal") {
        await mod.revealNativePath(p, ctl.signal);
      } else if (app) {
        await mod.openNativeFileApplication(p, app, ctl.signal);
      } else {
        await mod.openNativePath(p, ctl.signal);
      }
      return { ok: true, source: "native", action: act, application: app || null, path: p };
    } catch (e) {
      return { ok: false, source: "native", code: String((e && e.code) || (e && e.message) || e), action: act, application: app || null, path: p };
    } finally {
      clearTimeout(timer);
    }
  }
  const command = nativeOpenCommand(p, act);
  if (command === null) { return { ok: false, code: "absolute-path required" }; }
  const r = await spawnGui(command.cmd, command.args);
  if (!r.ok) { return { ok: false, source: "spawn", code: r.code, detail: r.detail, action: act, application: app || null, path: p }; }
  return { ok: true, source: "spawn", action: act, application: app || null, path: p, pid: r.pid };
}

/** 只诊断、不弹窗：Host 进程能不能真正拉起子进程（cmd 输出 "probe" 即算通过）。 */
export async function probeNativeLaunch() {
  const out = { ok: false };
  try {
    out.nativeCommand = !!(await officialNativeCommand());
    out.child = await new Promise((resolve) => {
      let settled = false;
      const done = (r) => { if (!settled) { settled = true; resolve(r); } };
      let child;
      try { child = spawn("cmd.exe", ["/c", "echo", "probe"], { windowsHide: true, stdio: ["ignore", "pipe", "pipe"] }); }
      catch (e) { done({ spawn: false, code: String((e && e.code) || (e && e.message) || e) }); return; }
      let stdout = "";
      if (child.stdout) { child.stdout.on("data", (c) => { stdout += String(c); }); }
      child.on("error", (e) => done({ spawn: false, code: String((e && e.code) || (e && e.message) || e) }));
      child.on("close", (code) => done({ spawn: true, exitCode: code, stdout: stdout.trim() }));
      const timer = setTimeout(() => done({ spawn: false, code: "timeout" }), 5000);
      if (timer && typeof timer.unref === "function") { timer.unref(); }
    });
    out.ok = out.child.spawn === true && out.child.stdout === "probe";
    return out;
  } catch (e) {
    out.code = String((e && e.message) || e);
    return out;
  }
}

/**
 * pnpm 实际会用的 registry：环境变量 > profile/.npmrc > ~/.npmrc > npm 默认。
 * 预检必须问**同一个源**——面板比对直连 npmjs，但安装走 .npmrc（常见是 npmmirror），
 * 镜像没同步的版本「npmjs 有、pnpm 装不上」，只问 npmjs 就等于没预检。
 */
function resolveRegistry() {
  const fromEnv = process.env.NPM_CONFIG_REGISTRY || process.env.npm_config_registry;
  if (fromEnv) { return String(fromEnv).replace(/\/+$/, ""); }
  const files = [];
  const profile = findProfileDir();
  if (profile) { files.push(join(profile, ".npmrc")); }
  files.push(join(homedir(), ".npmrc"));
  for (const f of files) {
    try {
      const m = readFileSync(f, "utf8").match(/^\s*registry\s*=\s*(\S+)\s*$/m);
      if (m && m[1]) { return m[1].replace(/\/+$/, ""); }
    } catch { /* 没有这个文件就试下一个 */ }
  }
  return "https://registry.npmjs.org";
}

/* 预检用的 packument 缓存：同一 registry+包名 10 分钟内复用（两步法更新常被连点）。
   只缓存元数据，tarball 是否可下载每次仍实测 —— 缓存命中不该掩盖镜像掉包。 */
const PREFLIGHT_DOC_CACHE = new Map();
const PREFLIGHT_DOC_TTL_MS = 10 * 60 * 1000;
const PREFLIGHT_DOC_MAX = 40;

async function registryPackument(registry, name) {
  const key = registry + "|" + name;
  const hit = PREFLIGHT_DOC_CACHE.get(key);
  if (hit && Date.now() - hit.at < PREFLIGHT_DOC_TTL_MS) { return hit.doc; }
  const path = String(name).split("/").map(encodeURIComponent).join("/");
  const res = await fetch(registry + "/" + path, {
    headers: { accept: "application/vnd.npm.install-v1+json, application/json" },
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) {
    /* 404 = 这个源上确实没有这个包（本地 link、私有包、或镜像缺包）——该换下一个源，
       不能让调用方以为「源不可用」。打 notFound 标记，lookupPolicyDoc 据此前全部 404
       时给「查不到」，而不是 registry-unreachable（那样会把「包没发布」说成「网络坏了」）。 */
    const err = new Error(res.status === 404 ? "registry-not-found" : "registry-" + res.status);
    err.code = res.status === 404 ? "not-found" : "registry-" + res.status;
    err.notFound = res.status === 404;
    throw err;
  }
  const txt = await res.text();
  if (txt.length > 16 * 1024 * 1024) {
    const err = new Error("registry-too-large");
    err.code = "registry-too-large";
    throw err;
  }
  let doc;
  try { doc = JSON.parse(txt); } catch {
    const err = new Error("registry-invalid");
    err.code = "registry-invalid";
    throw err;
  }
  if (PREFLIGHT_DOC_CACHE.size >= PREFLIGHT_DOC_MAX) {
    const oldest = PREFLIGHT_DOC_CACHE.keys().next().value;
    if (oldest !== undefined) { PREFLIGHT_DOC_CACHE.delete(oldest); }
  }
  PREFLIGHT_DOC_CACHE.set(key, { at: Date.now(), doc });
  return doc;
}

/**
 * 更新前连通性预检：目标版本在 registry 上存在、tarball 能取到首字节。
 * 用途只有一个 —— 「先卸载再安装」的两步法更新前，先证明装得回来，
 * 避免卸载成功、安装却因网络/版本问题失败，把插件弄丢（0.2.4 加）。
 */
async function preflightSource(name, version) {
  const out = { ok: false, code: "", detail: "", version: "", tarball: "", registry: "" };
  const pkg = String(name || "").trim();
  if (!pkg) { out.code = "name-required"; return out; }
  const registry = resolveRegistry();
  out.registry = registry;
  let doc;
  try {
    doc = await registryPackument(registry, pkg);
  } catch (e) {
    const code = String((e && e.code) || "");
    if (code) { out.code = code; return out; }
    out.code = "network";
    out.detail = String((e && e.name) || (e && e.message) || e).slice(0, 160);
    return out;
  }
  const want = String(version || (doc && doc["dist-tags"] && doc["dist-tags"].latest) || "");
  const item = doc && doc.versions && doc.versions[want];
  if (!item) { out.code = "version-missing"; out.version = want; return out; }
  const tarball = (item.dist && item.dist.tarball) || "";
  if (!tarball) { out.code = "tarball-missing"; out.version = want; return out; }
  try {
    const head = await fetch(tarball, {
      headers: { range: "bytes=0-0" },
      signal: AbortSignal.timeout(15000),
    });
    if (!head.ok && head.status !== 206) {
      out.code = "tarball-" + head.status;
      out.version = want;
      out.tarball = tarball;
      return out;
    }
  } catch (e) {
    out.code = "network";
    out.detail = String((e && e.name) || (e && e.message) || e).slice(0, 160);
    return out;
  }
  out.ok = true; out.version = want; out.tarball = tarball;
  return out;
}


// ---------- 供应链门禁的事前预检（check-policy） ----------

/* pnpm 的 minimumReleaseAge 默认 24 小时（与 client.js 的 RELEASE_MATURITY_MS 同值）：
   发布未满 24h 的版本即使装上也过不了门禁；而门禁校验的是**整个 profile** 的 lockfile，
   一条未成熟条目就让整份 install/remove 失败（ERR_PNPM_MINIMUM_RELEASE_AGE_VIOLATION）。
   现在的痛点：插件只在更新失败后才解析 pnpm 输出，用户得先点一次更新、等 pnpm 跑完才看到
   报错 —— 而那个报错跟要更新的包无关，纯属整个 profile 被别的包卡住。所以加这条事前预检。 */
const RELEASE_MATURITY_MS = 24 * 60 * 60 * 1000;
const POLICY_DOC_TIMEOUT_MS = 8000;  // registry 请求超时：超时算 unknown，不算 blocked
const POLICY_CONCURRENCY = 4;       // 并发上限：npm registry 打满并发容易触发限流（客户端同理由）

/** registry URL 归一：去空白、必须 http(s)、补尾斜杠（客户端同款判断）。 */
function normalizeRegistryUrl(u) {
  const s = String(u || "").trim();
  if (!/^https?:\/\//i.test(s)) { return null; }
  return s.endsWith("/") ? s : s + "/";
}

/* 宿主服务读取：优先 ctx.get(name)，再退 ctx[name]（与路由里的 getService 同法）。
   抽成模块级小函数是为了让导出的 checkReleaseAgePolicy 也能用（它不活在路由闭包里）。 */
function hostService(ctx, name) {
  let svc = null;
  try { svc = typeof ctx.get === "function" ? ctx.get(name) : null; } catch { svc = null; }
  if (!svc && ctx) { try { svc = ctx[name] || null; } catch { svc = null; } }
  return svc;
}

/** 预检用的 registry 列表：优先问宿主 pluginManager.registries()（对齐 pnpm 实际在用的源，
 *  含镜像与兜底，换源思路同客户端）；拿不到退回 resolveRegistry()（环境变量/.npmrc/默认 npmjs）。 */
async function resolvePolicyRegistries(ctx) {
  const pm = ctx ? hostService(ctx, "pluginManager") : null;
  if (pm && typeof pm.registries === "function") {
    try {
      const a = await pm.registries();
      const list = [];
      const seen = new Set();
      const add = (u) => {
        const n = normalizeRegistryUrl(u);
        if (n && !seen.has(n)) { seen.add(n); list.push(n); }
      };
      const resolved = a && a.resolved ? normalizeRegistryUrl(a.resolved) : null;
      const fallbacks = (a && Array.isArray(a.fallbackRegistries)) ? a.fallbackRegistries : [];
      if (a && a.registry) { add(a.registry); } else { add(resolved); }
      for (const f of fallbacks) { add(f); }
      /* pnpm 自己那个若不在上面且是公共源，也加进来当最后兜底 */
      if (resolved && (resolved === "https://registry.npmjs.org/" || seen.has(resolved))) { add(resolved); }
      if (list.length) { return list; }
    } catch { /* 问不到就退回下面 */ }
  }
  const one = String(resolveRegistry()).replace(/\/+$/, "");
  return [one ? one + "/" : "https://registry.npmjs.org/"];
}

/* 预检查询用的 packument 缓存：与预检的分开 —— 预检要 versions/tarball（缩写文档），
   这里要 time 字段（完整文档），两者 accept 不同，不能混用同一份缓存。 */
const POLICY_DOC_CACHE = new Map();
const POLICY_DOC_TTL_MS = 10 * 60 * 1000;
const POLICY_DOC_MAX = 40;

async function fetchPolicyDoc(registry, name) {
  const key = registry + "|" + name;
  const hit = POLICY_DOC_CACHE.get(key);
  if (hit && Date.now() - hit.at < POLICY_DOC_TTL_MS) { return hit.doc; }
  const path = String(name).split("/").map(encodeURIComponent).join("/");
  /* 必须用 accept: application/json 拿完整文档：vnd.npm.install-v1+json 的缩写文档
     （预检 registryPackument 用的那个）不含 time 字段，拿不到发布时间。 */
  const res = await fetch(registry + path, {
    headers: { accept: "application/json" },
    signal: AbortSignal.timeout(POLICY_DOC_TIMEOUT_MS),
  });
  if (!res.ok) {
    /* 404 = 这个源上确实没有这个包（本地 link、私有包、镜像缺包）——该换下一个源，
       不能让调用方以为「源不可用」。打 notFound 标记，lookupPolicyDoc 据此在
       「全部 404」时给「查不到」，而不是 registry-unreachable（把「包没发布」说成「网络坏了」）。 */
    const nf = res.status === 404;
    const err = new Error(nf ? "registry-not-found" : "registry-" + res.status);
    err.code = nf ? "not-found" : "registry-" + res.status;
    err.notFound = nf;
    throw err;
  }
  const txt = await res.text();
  if (txt.length > 16 * 1024 * 1024) {
    const err = new Error("registry-too-large");
    err.code = "registry-too-large";
    throw err;
  }
  let doc;
  try { doc = JSON.parse(txt); } catch {
    const err = new Error("registry-invalid");
    err.code = "registry-invalid";
    throw err;
  }
  if (POLICY_DOC_CACHE.size >= POLICY_DOC_MAX) {
    const oldest = POLICY_DOC_CACHE.keys().next().value;
    if (oldest !== undefined) { POLICY_DOC_CACHE.delete(oldest); }
  }
  POLICY_DOC_CACHE.set(key, { at: Date.now(), doc });
  return doc;
}

/* 依次试每个源（换源思路同客户端）：任一成功即返回；全失败抛最后一个错误。 */
async function lookupPolicyDoc(registries, name) {
  let lastErr = null;
  let sawNotFound = false;
  for (const base of registries) {
    try { return await fetchPolicyDoc(base, name); }
    catch (e) {
      /* 404 单独记：本地 link、私有包、镜像缺包都会 404，这不等于「源不可用」。 */
      if (e && e.notFound) { sawNotFound = true; continue; }
      lastErr = e;
    }
  }
  if (!lastErr && sawNotFound) {
    const nf = new Error("registry-not-found");
    nf.code = "not-found";
    nf.notFound = true;
    throw nf;
  }
  throw lastErr || new Error("registry-unreachable");
}

/** 限并发的 map：裸 Promise.all 打满并发容易触发 registry 限流，按 lane 分批跑。 */
async function mapLimit(items, limit, worker) {
  const results = new Array(items.length);
  let next = 0;
  async function lane() {
    for (;;) {
      const i = next++;
      if (i >= items.length) { return; }
      results[i] = await worker(items[i], i);
    }
  }
  const lanes = [];
  const n = Math.max(1, Math.min(limit, items.length));
  for (let i = 0; i < n; i++) { lanes.push(lane()); }
  await Promise.all(lanes);
  return results;
}

/** 白名单条目 → 豁免表：name → Set<version>；裸名（不带版本）= 该包全部版本豁免。
 *  复用 excludeBlockOf 解析（归并器同款语义，不重写 YAML 解析）；合并写法
 *  'a@v1 || v2' 拆成多个版本分别比对（part 里还带 name 的按 name@version 再拆一次）。 */
function exemptionSetOf(raw) {
  const map = new Map();   // name → Set<version>；null = 全部版本豁免
  const blk = excludeBlockOf(String(raw));
  for (const e of blk.entries) {
    if (!map.has(e.name)) { map.set(e.name, new Set()); }
    if (e.version === null) { map.set(e.name, null); continue; }   // 裸名豁免全部版本
    const set = map.get(e.name);
    for (const part of String(e.version).split("||")) {
      const t = part.trim();
      if (!t) { continue; }
      const nv = t.includes("@") ? splitNameVersion(t) : { name: e.name, version: t };
      if (nv.name !== e.name || nv.version === null) { continue; }
      set.add(nv.version);
    }
  }
  return map;
}

/**
 * 事前预检：只读 lockfile + 查 registry 发布时间，判断整个 profile 是否会被
 * minimumReleaseAge 门禁卡住。**不跑 pnpm install --dry-run** —— 那个会联网、慢、
 * 且可能触发其它副作用（写 node_modules、改 lockfile）；这里纯读盘 + 有限并发查 registry。
 * 只查 profile 的直接依赖（package.json dependencies ∩ lockfile importers 的版本）：
 * 传递依赖的发布时间通常比直接依赖早，且全量查 registry 太慢。
 * 已在 minimumReleaseAgeExclude 白名单里的条目直接判「已豁免」，不查 registry。
 * registry 全失败 → { ok:false, code }；单个包查不到时间 → 进 unknown，不误判 blocked。
 * opts: { dir, ctx, now, registries } —— dir/now 仅测试用。绝不抛异常。
 */
export async function checkReleaseAgePolicy(opts) {
  const o = opts || {};
  const t0 = Date.now();
  const now = typeof o.now === "number" ? o.now : Date.now();
  try {
    const dir = o.dir || findProfileDir();
    if (!dir) { return { ok: false, code: "profile-not-found", message: "找不到 profile 目录" }; }

    // lockfile 不可读 = 无法判断门禁（如实报失败，不猜）
    let lockText;
    try { lockText = readFileSync(join(dir, "pnpm-lock.yaml"), "utf8"); }
    catch (e) { return { ok: false, code: "lockfile-unreadable", message: String((e && e.code) || (e && e.message) || e) }; }

    // 直接依赖的 (包名, 版本)：lockfile importers 段（profile 自己声明的那批），
    // 再按 package.json 的 dependencies 过滤 —— 只查直接依赖，不查传递依赖。
    const importers = parseLockMaps(lockText).importers;
    const manifest = readJson(join(dir, "package.json"));
    const directNames = new Set(Object.keys((manifest && manifest.dependencies) || {}));
    const candidates = [];
    for (const [name, version] of importers) {
      if (!directNames.has(name)) { continue; }
      const ver = cleanVersion(version);
      if (!ver) { continue; }   // link:/file:/workspace: 没有发布版本概念
      candidates.push({ name, version: ver });
    }

    // 豁免表：复用 excludeBlockOf 解析 pnpm-workspace.yaml 的 minimumReleaseAgeExclude
    let exemptMap = new Map();
    try { exemptMap = exemptionSetOf(readFileSync(join(dir, WORKSPACE_FILE), "utf8")); }
    catch { /* 读不到白名单 = 没有豁免，其余照查 */ }

    const exempted = [];
    const pending = [];
    for (const c of candidates) {
      const all = exemptMap.get(c.name);
      if (all === null || (all && all.has(c.version))) {
        exempted.push({ name: c.name, version: c.version });
        continue;
      }
      pending.push(c);
    }

    const registries = o.registries || await resolvePolicyRegistries(o.ctx);
    const results = await mapLimit(pending, POLICY_CONCURRENCY, async (c) => {
      try {
        const doc = await lookupPolicyDoc(registries, c.name);
        const time = (doc && doc.time) || null;
        const publishedAt = time ? time[c.version] : null;
        if (!publishedAt) { return { kind: "unknown", reason: "no-time-entry" }; }
        const t = Date.parse(publishedAt);
        if (!isFinite(t)) { return { kind: "unknown", reason: "bad-time" }; }
        return { kind: "mature", publishedAt };
      } catch (e) {
        return { kind: "unknown", reason: String((e && e.code) || (e && e.name) || (e && e.message) || e).slice(0, 120) };
      }
    });

    const blockers = [];
    const unknown = [];
    let failures = 0;
    let notFounds = 0;
    /* 「查到了但判不出来」的条数：no-time-entry / bad-time。
      这些是数据问题不是网络问题，不能算进 registry-unreachable。 */
    let unknownNonInfra = 0;
    /* 网络/源层失败的条数：registry-N（5xx/4xx 非 404）与各种异常。
       只有这些才算 registry-unreachable。 */
    let infraFailures = 0;
    for (let i = 0; i < pending.length; i++) {
      const r = results[i];
      if (r.kind === "unknown") {
        failures++;
        if (r.reason === "not-found") { notFounds++; }
        else if (/^no-time-entry$|^bad-time$/.test(r.reason)) { unknownNonInfra++; }
        else { infraFailures++; }
        unknown.push({ name: pending[i].name, version: pending[i].version, reason: r.reason });
        continue;
      }
      const t = Date.parse(r.publishedAt);
      if (now - t < RELEASE_MATURITY_MS) {
        blockers.push({
          name: pending[i].name, version: pending[i].version, publishedAt: r.publishedAt,
          readyAt: new Date(t + RELEASE_MATURITY_MS).toISOString(),
        });
      }
    }

    // registry 全失败：连一个包的时间都拿不到 = 网络/源问题，如实报失败，
    // 不猜 blocked（宁可让用户先解决网络，也别给一个假信号）。
    /* 只有「全是网络/源错误」才算 registry-unreachable。
       下面这些是**查到了但判不出来**，不是网络问题，不能报失败：
         - not-found：包在这个源上不存在（本地 link / 私有包 / 镜像缺包）
         - no-time-entry：文档在，但没这个版本的发布时间
         - bad-time：时间字段格式不对
       这些都归 unknown，回 ok:true + blocked:false（查不到就不拦），让客户端照常工作。 */
    if (pending.length > 0 && infraFailures === pending.length && infraFailures > 0) {
      return { ok: false, code: "registry-unreachable", message: "所有 registry 源都查不到发布时间（网络或源不可用）", checked: pending.length, elapsedMs: Date.now() - t0 };
    }

    return {
      ok: true,
      blocked: blockers.length > 0,
      blockers,
      exempted,
      checked: pending.length,
      unknown,
      elapsedMs: Date.now() - t0,
    };
  } catch (e) {
    return { ok: false, code: String((e && e.message) || e), message: String((e && e.message) || e) };
  }
}


// ---------- 自更新（模块 3 边角）：面板不能卸载自己 ----------

/**
 * 自更新所需的环境事实（profile 名 / 是否桌面端 / 客户端自带 CLI 的绝对路径）。
 * CLI 的 `plugin add` 把参数原样转给 pnpm（`runPlugin` → `runProfilePnpm`，带
 * `withFileLock(profile/package.json)`），**不经过** plugin-manager 的安装/卸载守卫，
 * 所以既不会撞 `already-installed`，也不必先卸载自己（面板的「卸载 → 安装」会把
 * 正在执行更新的插件本体卸掉，第二步随之消失 —— 真机上用户看到的就是「卸完就结束了」）。
 *
 * 桌面端必须用客户端自带的 CLI：PATH 上那份 npm 全局 dsh 会拒绝 desktop
 * profile（`managed exclusively by the Electron application`）。web profile 用
 * PATH 上的 dsh。路径由 process.execPath 推导，不硬编码、不随包分发。
 *
 * @param override 仅测试用：{ desktop, dir, execPath } 覆盖运行时探测。
 */
export function selfUpdateInfo(override) {
  const o = override || {};
  const desktop = o.desktop !== undefined ? o.desktop === true : isDesktopRuntime();
  const dir = o.dir !== undefined ? o.dir : findProfileDir();
  const execPath = o.execPath || process.execPath;
  const profile = dir ? basename(dir) : "";
  if (desktop) {
    const cli = join(dirname(execPath), "resources", "runtime", "cli", "bin", "dsh.cmd");
    let present = false;
    try { present = existsSync(cli); } catch { present = false; }
    return { desktop: true, profile: profile || "desktop", cli: present ? cli : "" };
  }
  return { desktop: false, profile: profile || "web", cli: "" };
}

// ---------- 运行中的 DSH 版本（更新前的兼容门禁用） ----------

/** 缓存：同一进程里版本不会变；读不到也缓存 null，避免每次检查都重试 */
let dshVersionCache;

/**
 * 运行中的 DSH 版本。首选宿主在 `profileContext` 上发布的 installAnchor（一个指向
 * 运行中 @deepseek-ai/dsh 清单的绝对路径）—— 打包桌面端唯一答得上的来源；兜底读
 * profile 自己装的 @deepseek-ai/dsh（npm 运行时）。
 * 读不到返回 null：调用方据此**不做**兼容门禁（宁可漏拦，不误伤正常更新）。
 */
function dshVersionOf(ctx) {
  if (dshVersionCache !== undefined) { return dshVersionCache; }
  dshVersionCache = null;
  try {
    const launched = ctx && typeof ctx.get === "function" ? ctx.get("profileContext") : null;
    const anchor = launched && typeof launched.installAnchor === "string" ? launched.installAnchor.trim() : "";
    if (anchor) {
      const m = readJson(anchor);
      if (m && typeof m.version === "string" && m.version.trim()) { dshVersionCache = m.version.trim(); return dshVersionCache; }
    }
  } catch { /* 没发布 anchor 的运行时 */ }
  try {
    const dir = findProfileDir();
    const m = dir ? readJson(join(dir, "node_modules", "@deepseek-ai", "dsh", "package.json")) : null;
    if (m && typeof m.version === "string" && m.version.trim()) { dshVersionCache = m.version.trim(); }
  } catch { /* 读不到就算了 */ }
  return dshVersionCache;
}

/**
 * DSH 的更新渠道与「该渠道下的最新版本」。
 *
 * 为什么要这个：插件里不少新版本是为 alpha / rc 渠道准备的（如 0.4.1-alpha.1 要求
 * DSH >= 0.4.1-alpha.1）。用户如果跑 stable（本机 0.4.0-rc.2），这些版本装不上，
 * 拿最新版去比就会一堆「版本不符」。正确做法是拿**渠道基准版本**当兼容上限。
 *
 * 渠道来源优先级：
 *   ① DSH 安装目录的 resources/app-update.yml 的 `channel`（electron-updater 的标准配置）
 *   ② 版本号推断：含 `-alpha` → alpha；含 `-rc` → 若等于 dist-tags.latest 则 stable，否则 rc
 *   ③ 都失败 → unknown，调用方退回「用本机运行版本」
 *
 * 渠道基准版本取 npm `@deepseek-ai/dsh` 的 dist-tags：
 *   stable → latest；alpha → alpha；rc → next 或 latest
 */
let dshChannelCache = null;
let dshChannelAt = 0;
const DSH_CHANNEL_CACHE_MS = 10 * 60 * 1000;
const DSH_CHANNEL_TIMEOUT_MS = 8000;

/** 从 DSH 安装目录读 electron-updater 的 channel。读不到返回 ""。 */
function dshChannelFromAppUpdate() {
  try {
    const exe = process.execPath || "";
    // 桌面端：resources/app-update.yml 与 app.asar 同级；web/CLI 形态可能没有这个文件
    const candidates = [
      join(dirname(exe), "resources", "app-update.yml"),
      join(dirname(dirname(exe)), "resources", "app-update.yml"),
    ];
    for (const p of candidates) {
      if (!existsSync(p)) { continue; }
      const txt = readFileSync(p, "utf8");
      const m = /^\s*channel:\s*['"]?([A-Za-z0-9._-]+)['"]?\s*$/m.exec(txt);
      if (m && m[1]) { return m[1].toLowerCase(); }
    }
  } catch { /* 读不到就算了 */ }
  return "";
}

/** 问 npm registry 拿 @deepseek-ai/dsh 的 dist-tags（带缓存；失败返回 null）。 */
async function dshDistTags(ctx) {
  const registries = await resolvePolicyRegistries(ctx);
  for (const base of registries) {
    const url = base + "@deepseek-ai%2Fdsh";
    try {
      const res = await fetch(url, {
        headers: { accept: "application/vnd.npm.install-v1+json" },
        signal: AbortSignal.timeout(DSH_CHANNEL_TIMEOUT_MS),
      });
      if (!res.ok) { continue; }
      const txt = await res.text();
      if (txt.length > 8 * 1024 * 1024) { continue; }
      const j = JSON.parse(txt);
      if (j && j["dist-tags"] && typeof j["dist-tags"] === "object") { return j["dist-tags"]; }
    } catch { /* 换下一个源 */ }
  }
  return null;
}

/** 渠道 → dist-tags 里对应的键名。 */
function tagKeyOfChannel(channel, tags, running) {
  const c = String(channel || "").toLowerCase();
  if (c === "alpha") { return "alpha"; }
  if (c === "beta") { return "beta"; }
  if (c === "next" || c === "rc") { return tags && tags.next ? "next" : "latest"; }
  if (c === "stable" || c === "latest") {
    /* stable 渠道的基准就是 latest —— 但用户可能跑的是 rc 版（最新稳定版本身就是 rc），
       此时 running 就是渠道版本，直接用 running 更准。 */
    return "latest";
  }
  return "latest";
}

/**
 * 解析渠道信息。绝不抛异常。
 * @param {object} opts { ctx, running } —— running 仅测试用
 * @returns {Promise<{ok:boolean, channel:string, channelVersion:string, running:string, source:string}>}
 */
async function resolveDshChannel(opts) {
  const o = opts || {};
  const running = o.running !== undefined ? String(o.running || "") : (dshVersionOf(o.ctx) || "");
  try {
    if (dshChannelCache && Date.now() - dshChannelAt < DSH_CHANNEL_CACHE_MS) {
      return Object.assign({}, dshChannelCache, { running });
    }
    /* ① 读 app-update.yml */
    let channel = dshChannelFromAppUpdate();
    let source = channel ? "app-update.yml" : "";
    /* ② 版本号推断（读不到配置文件时） */
    if (!channel && running) {
      const v = running.replace(/^v/, "");
      if (/-alpha\b/i.test(v)) { channel = "alpha"; }
      else if (/-rc\b/i.test(v)) { channel = "rc"; }
      else if (/-beta\b/i.test(v)) { channel = "beta"; }
      else { channel = "stable"; }
      source = source || "version-infer";
    }
    if (!channel) { channel = "stable"; source = source || "default"; }

    /* ③ 渠道基准版本：问 dist-tags；拿不到退回 running */
    const tags = await dshDistTags(o.ctx);
    const key = tagKeyOfChannel(channel, tags, running);
    let channelVersion = (tags && typeof tags[key] === "string" && tags[key]) || "";
    /* stable 渠道下，若 dist-tags.latest 比本机还旧（本机是更新的 rc），用本机更准 */
    if (channelVersion && running) {
      const cv = channelVersion.replace(/^v/, ""), rv = running.replace(/^v/, "");
      if (cmpSemverSafe(rv, cv) > 0) { channelVersion = rv; }
    }
    if (!channelVersion) { channelVersion = running; }

    const out = {
      ok: true,
      channel,
      channelVersion: channelVersion.replace(/^v/, ""),
      running: running.replace(/^v/, ""),
      source: tags ? (source + "+dist-tags") : source,
    };
    dshChannelCache = out;
    dshChannelAt = Date.now();
    return out;
  } catch (e) {
    return { ok: false, code: String((e && e.message) || e), running: running.replace(/^v/, "") };
  }
}

/** 容错的 semver 比较（解析不了返回 0，不抛）。 */
function cmpSemverSafe(a, b) {
  const pa = String(a || "").split(".").map((x) => parseInt(x, 10) || 0);
  const pb = String(b || "").split(".").map((x) => parseInt(x, 10) || 0);
  for (let i = 0; i < 3; i++) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d !== 0) { return d; }
  }
  return 0;
}

// ---------- 模块 7：立即重启 ----------

/** 重启助手等待旧进程退出的上限（毫秒）；超时就照拉，避免助手永远等下去 */
const RESTART_WAIT_MS = 30000;

/** 桌面端自动重启：回包后等多久才动手（毫秒），让 202 先回到页面 */
const DESKTOP_RESTART_DELAY_MS = 1500;
/** 桌面端自动重启：等旧进程退净的上限（毫秒） */
const DESKTOP_RESTART_WAIT_MS = 15000;

/** --inspect 系列会让新进程重新绑定固定端口，重拉时必须剔除 */
function isReusableExecArg(a) {
  return !/^--(?:inspect|inspect-brk|inspect-port|debug|debug-brk)(?:=|$)/.test(String(a));
}

/** 是否跑在官方桌面客户端里（进程树归 Electron 外壳，插件重启不了它） */
function isDesktopRuntime(env) {
  const e = env || process.env || {};
  return String(e.ELECTRON_RUN_AS_NODE || "") === "1" || !!(process.versions && process.versions.electron);
}

/**
 * 重启方案（纯函数，便于隔离测试）：
 *   app      —— 桌面客户端：detached 助手结束 Electron 主进程并用原 exe 重新拉起
 *   shell    —— 桌面客户端但助手起不来：只退出，重启交给外壳自己的对话框
 *   relaunch —— 终端里跑起来的 dsh：detached 助手按原命令行重拉
 *   manual   —— 无 TTY / 被别的程序托管：不动，如实告诉用户手动重启
 */
export function planRestart(facts) {
  const f = facts || {};
  if (f.desktop === true) {
    return { mode: "app", exe: f.execPath, mainPid: f.mainPid, hostPid: f.hostPid };
  }
  if (!f.interactive) { return { mode: "manual" }; }
  const script = f.argv && f.argv[0];
  if (!script) { return { mode: "manual" }; }
  return {
    mode: "relaunch",
    command: {
      execPath: f.execPath,
      argv: (f.execArgv || []).filter(isReusableExecArg).concat([script], (f.argv || []).slice(1)),
      cwd: f.cwd,
      env: f.env || process.env,
    },
  };
}

/** 重启日志：与 dsh 自己的日志同处 $DSH_HOME/logs 下 */
function restartLogPath() {
  const home = process.env.DSH_HOME || join(homedir(), ".dsh");
  return join(home, "logs", "ui-tweaks-restart.log");
}

/**
 * 重拉助手：作为 `node -e <源码> <job-json>` 运行，必须自包含、无依赖。
 * 先等旧进程消失（或等满 waitMs），再按原命令行把 dsh 拉起来；新进程若 3 秒内
 * 就退出，最多重试 5 次（端口还没释放这类瞬时失败很常见），日志落盘。
 */
const RELAUNCH_HELPER = [
  "const fs=require('node:fs'),cp=require('node:child_process');",
  "const job=JSON.parse(process.argv[1]);",
  "fs.mkdirSync(job.logDir,{recursive:true});",
  "const fd=fs.openSync(job.logPath,'a');",
  "const log=(l)=>{try{fs.appendFileSync(job.logPath,new Date().toISOString()+' '+l+'\\n')}catch{}};",
  "const alive=(pid)=>{try{process.kill(pid,0);return true}catch{return false}};",
  "const launch=(n)=>{",
  "  if(n>0)log('relaunch attempt '+(n+1));",
  "  const ch=cp.spawn(job.execPath,job.argv,{cwd:job.cwd,env:process.env,detached:true,stdio:['ignore',fd,fd]});",
  "  ch.unref();let code=null;ch.on('exit',(v)=>{code=v});",
  "  setTimeout(()=>{if(code===null){log('relaunch started (pid '+ch.pid+')');fs.closeSync(fd);return}"
    + "if(n<4){log('relaunch exited with '+code+'; retrying');launch(n+1);return}"
    + "log('relaunch gave up after exit '+code);fs.closeSync(fd)},3000)};",
  "const wait=(dl)=>{if(!alive(job.parentPid)||Date.now()>=dl){setTimeout(()=>launch(0),300);return}setTimeout(()=>wait(dl),200)};",
  "wait(Date.now()+job.waitMs);",
].join("\n");

/** 起一个 detached 重拉助手；起不来返回 false（调用方据此退化为 manual） */
export function startRelaunchHelper(command, logPath) {
  const file = logPath || restartLogPath();
  const job = {
    parentPid: process.pid,
    execPath: command.execPath,
    argv: command.argv,
    cwd: command.cwd,
    logDir: dirname(file),
    logPath: file,
    waitMs: RESTART_WAIT_MS,
  };
  try {
    mkdirSync(dirname(file), { recursive: true });
    const helper = spawn(command.execPath, ["-e", RELAUNCH_HELPER, JSON.stringify(job)], {
      cwd: command.cwd,
      env: command.env || process.env,
      detached: true,
      stdio: "ignore",
    });
    helper.unref();
    return helper.pid !== undefined;
  } catch (e) {
    try { appendFileSync(file, new Date().toISOString() + " helper failed: " + String((e && e.message) || e) + "\n"); } catch { /* 日志写不了就算了 */ }
    return false;
  }
}

/**
 * 桌面端自动重启助手：detached 起 lib/restart-helper.cjs（Node 模式），把 job 用参数传过去。
 * 助手会等 DESKTOP_RESTART_DELAY_MS 再杀 Electron 主进程并重新拉起 exe；host 自己不退出。
 * 起不来返回 false（调用方退回旧的 shell 流程）。
 */
export function startDesktopRestartHelper(plan, logPath) {
  const file = logPath || restartLogPath();
  const job = {
    exe: plan.exe,
    mainPid: plan.mainPid,
    hostPid: plan.hostPid || process.pid,
    logPath: file,
    delayMs: DESKTOP_RESTART_DELAY_MS,
    waitMs: DESKTOP_RESTART_WAIT_MS,
  };
  try {
    mkdirSync(dirname(file), { recursive: true });
    const helperPath = fileURLToPath(new URL("./restart-helper.cjs", import.meta.url));
    const env = Object.assign({}, process.env);
    /* 让助手以 Node 模式运行（host 本身就是 Electron 的 Node 模式）；拉起应用时会自己去掉这个变量 */
    if (process.versions && process.versions.electron) { env.ELECTRON_RUN_AS_NODE = "1"; }
    const helper = spawn(process.execPath, [helperPath, JSON.stringify(job)], {
      cwd: dirname(plan.exe), env, detached: true, stdio: "ignore", windowsHide: true,
    });
    helper.on("error", () => {});
    helper.unref();
    return helper.pid !== undefined;
  } catch (e) {
    try { appendFileSync(file, new Date().toISOString() + " desktop helper failed: " + String((e && e.message) || e) + "\n"); } catch { /* 日志写不了就算了 */ }
    return false;
  }
}

/**
 * 执行方案：
 *   app      —— 起桌面助手；起不来退回旧的 shell 流程（0.4s 后退出，外壳弹官方对话框）
 *   shell    —— 0.4s 后退出（够响应写回浏览器），让外壳的对话框接管
 *   relaunch —— 起重拉助手后 0.4s 退出；起不了助手 → manual（进程留在原地）
 *   manual   —— 什么都不做
 * runtime 只为隔离测试注入（默认就是真的起助手 / 真的退出）。
 */
export function performRestart(plan, runtime) {
  const rt = runtime || {};
  if (plan.mode === "manual") { return "manual"; }
  if (plan.mode === "app") {
    const start = rt.startDesktopHelper || ((p) => startDesktopRestartHelper(p));
    if (plan.exe && plan.hostPid && start(plan)) { return "app"; }
    const schedule = rt.schedule || ((run, ms) => { setTimeout(run, ms); });
    const exit = rt.exit || (() => { process.exit(0); });
    schedule(exit, 400);
    return "shell";
  }
  if (plan.mode === "relaunch") {
    const start = rt.startHelper || ((command) => startRelaunchHelper(command));
    if (!plan.command || !start(plan.command)) { return "manual"; }
  }
  const schedule = rt.schedule || ((run, ms) => { setTimeout(run, ms); });
  const exit = rt.exit || (() => { process.exit(0); });
  schedule(exit, 400);
  return plan.mode;
}

/** 本进程自己的启动事实（只读，每次请求现取） */
function liveRestartFacts() {
  return {
    desktop: isDesktopRuntime(process.env),
    interactive: process.stdin.isTTY === true || process.stdout.isTTY === true,
    execPath: process.execPath,
    argv: process.argv.slice(1),
    execArgv: process.execArgv,
    cwd: process.cwd(),
    env: process.env,
    mainPid: process.ppid,
    hostPid: process.pid,
  };
}

/* ---- PTC 模式（OPS）预设（features.ptcOpsPreset）----------------------------
 * 要求：预设要留在本地、卸载插件后仍在，去留由用户自己在预设界面决定。
 *
 * 做法：首次启动把一行声明**写进 profile 的 patch**（configEditor.insert），即
 *   - id: preset-ptc-ops
 *     name: '@deepseek-ai/dsh-agent-preset'
 *     config: { id: ptc-ops, ... }
 * 这一行属于 profile 而不属于 bundle，所以卸载本插件它也不会消失；用户在预设界面
 * （或 cordis.patch.yml）里删掉它之后，我们不再写回。
 *
 * 之后每次启动都做一次"同步"（不是无条件覆盖）：
 *   - 行不在（用户删了）        → 什么都不做
 *   - 行在、内容 == 我们上次写的 → 与当前版本不同就 editRow 原地更新（这就是自动跟随新版定义）
 *   - 行在、内容 ≠ 我们上次写的 → 视为用户改过，从此不再自动更新
 * 上次写入的内容记在 ui-tweaks/preset-seeded.json，比较用 stableStringify。
 *
 * 定义 = 0.3.0 内置 ptc 预设 + 一段工具无关的批量调用指导；同时留一份 JSON 归档在
 * profiles/<profile>/ui-tweaks/presets/ 以便手工恢复。
 *
 * 只读依赖：configEditor.insert（首选）、agentPresets.register/list（仅旧版 DSH 的退化路径）。
 * 上游改签名时走 catch + console.warn，不影响其它模块。
 */
function agentPresetSkillsDir() {
  /* 快照里的 customSkillDirs 指向「@deepseek-ai/dsh-agent-preset 包目录 + /skills」。
     在本机安装目录里解析；解析不到就不带这一项，技能目录退化为默认。 */
  const roots = [];
  try { if (process.resourcesPath) { roots.push(join(process.resourcesPath, "app.asar")); } } catch { /* 非 Electron */ }
  try { roots.push(dirname(process.execPath)); } catch { /* 忽略 */ }
  for (const root of roots) {
    try {
      const req = createRequire(join(root, "package.json"));
      return join(dirname(req.resolve("@deepseek-ai/dsh-agent-preset/package.json")), "skills");
    } catch { /* 试下一个根 */ }
  }
  return undefined;
}

function presetEnvOf(ctx) {
  return {
    platform: process.platform,
    hasService: (name) => { try { return !!ctx.get(name); } catch { return false; } },
    agentPresetSkillsDir,
  };
}

function archivePresetDefinition(def) {
  const dir = findProfileDir();
  if (!dir) { return false; }
  try {
    const file = join(dir, "ui-tweaks", "presets", String(def.id) + ".json");
    const next = JSON.stringify(def, null, 2) + "\n";
    let prev = null;
    try { prev = readFileSync(file, "utf8"); } catch { prev = null; }
    if (prev === next) { return true; }
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, next, "utf8");
    return true;
  } catch { return false; }
}

const PRESET_ROW_ID = "preset-ptc-ops";
const PRESET_PLUGIN = "@deepseek-ai/dsh-agent-preset";
/* 同步逻辑的版本号：升级比较方式后，旧记录里由旧逻辑写下的 userModified 会被忽略一次，
   免得上一版的误判把自动更新永久锁死。 */
const PRESET_SYNC_ENGINE = 2;

function presetWarn(message, error) {
  try { console.warn("[dsh-ui-tweaks] " + message, error && (error.message || error) || ""); } catch { /* 忽略 */ }
}

function presetSeedFile() {
  const dir = findProfileDir();
  return dir ? join(dir, "ui-tweaks", "preset-seeded.json") : null;
}

function readPresetSeed() {
  const file = presetSeedFile();
  if (!file) { return null; }
  try { return JSON.parse(readFileSync(file, "utf8")); } catch { return null; }
}

/* 比较失败时留一份现场：两边的前后文 + 首个差异位置，便于事后定位（只在失败时写） */
function dumpPresetMismatch(liveText, seedText) {
  const dir = findProfileDir();
  if (!dir) { return; }
  try {
    let at = 0;
    while (at < Math.min(liveText.length, seedText.length) && liveText[at] === seedText[at]) { at += 1; }
    const from = Math.max(0, at - 160);
    const report = {
      at: Date.now(),
      liveLength: liveText.length,
      seedLength: seedText.length,
      firstDiffAt: at,
      live: liveText.slice(from, at + 240),
      seed: seedText.slice(from, at + 240),
    };
    const file = join(dir, "ui-tweaks", "preset-sync-mismatch.json");
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, JSON.stringify(report, null, 2) + "\n", "utf8");
  } catch { /* 诊断写不进去就算了 */ }
}

function writePresetSeed(value) {
  const file = presetSeedFile();
  if (!file) { return false; }
  try {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, JSON.stringify(value, null, 2) + "\n", "utf8");
    return true;
  } catch { return false; }
}

function stableStringify(value) {
  if (Array.isArray(value)) { return "[" + value.map(stableStringify).join(",") + "]"; }
  if (value && typeof value === "object") {
    const keys = Object.keys(value).sort();
    return "{" + keys.map((key) => JSON.stringify(key) + ":" + stableStringify(value[key])).join(",") + "}";
  }
  return JSON.stringify(value === undefined ? null : value);
}

function deferPreset(fn, delayMs) {
  const timer = setTimeout(fn, delayMs);
  if (timer && typeof timer.unref === "function") { timer.unref(); }
  return timer;
}

/* profile 的 patch 里属于本插件的那一行；ok=false 表示读不出来（本次什么都不做） */
function findPresetRow(editor) {
  try {
    const rows = typeof editor.configuration === "function" ? editor.configuration() : null;
    if (!Array.isArray(rows)) { return { ok: false, row: null }; }
    for (const item of rows) {
      const id = item && item.entry && item.entry.options && item.entry.options.id;
      if (id === PRESET_ROW_ID) { return { ok: true, row: item }; }
    }
    return { ok: true, row: null };
  } catch (error) {
    presetWarn("读取 profile 行失败:", error);
    return { ok: false, row: null };
  }
}

/* 没有 configEditor 的旧版 DSH：退回运行期注册（预设随插件生命周期）。 */
function registerPtcOpsAtRuntime(ctx, service, def) {
  const registry = service("agentPresets");
  if (!registry || typeof registry.register !== "function" || typeof registry.list !== "function") {
    presetWarn("既没有 configEditor 也没有 agentPresets，预设无法提供");
    return false;
  }
  presetWarn("当前 DSH 没有 configEditor：预设改为运行期注册，卸载本插件后会随之消失");
  deferPreset(() => {
    Promise.resolve()
      .then(() => registry.list())
      .then((list) => {
        const have = new Set((Array.isArray(list) ? list : []).map((it) => it && it.id).filter(Boolean));
        if (have.has(def.id)) { return null; }
        return registry.register(def);
      })
      .then((disposer) => {
        if (typeof disposer !== "function") { return; }
        try { ctx.effect(() => () => { try { return disposer(); } catch { return undefined; } }); } catch { /* 保留到进程结束 */ }
      })
      .catch((error) => { presetWarn("运行期注册失败:", error); });
  }, 2500);
  return true;
}

function syncPtcOpsPreset(ctx) {
  const def = resolvePresetDefinition(OPS_PTC_DEFINITION, presetEnvOf(ctx));
  if (!def) { presetWarn("预设定义解析失败，跳过"); return false; }
  archivePresetDefinition(def);
  const target = stableStringify(def);

  const service = (name) => {
    try { return (typeof ctx.get === "function" && ctx.get(name)) || null; } catch { return null; }
  };

  const editor = service("configEditor");
  if (!editor || typeof editor.insert !== "function") {
    return registerPtcOpsAtRuntime(ctx, service, def);
  }

  const state = readPresetSeed();
  const found = findPresetRow(editor);

  /* 还没播种过：首次把声明写进 profile（这一行属于 profile，卸载本插件也不会消失）。 */
  if (!state) {
    if (found.ok && found.row) {
      /* 已经有这一行了（用户手工加的，或别的提供者留下的）：不去碰，交给用户。 */
      writePresetSeed({ rowId: PRESET_ROW_ID, seeded: true, managed: false, at: Date.now() });
      return false;
    }
    deferPreset(() => {
      /* 4 秒里可能发生：插件热重载后又排了第二个定时器、或用户手工加了同名行。
         落笔前再确认一次，避免重复 insert 抛错刷日志。 */
      if (readPresetSeed()) { return; }
      const again = findPresetRow(editor);
      if (again.ok && again.row) {
        writePresetSeed({ rowId: PRESET_ROW_ID, seeded: true, managed: false, engine: PRESET_SYNC_ENGINE, at: Date.now() });
        return;
      }
      editor.insert({ id: PRESET_ROW_ID, name: PRESET_PLUGIN, config: def })
        .then(() => {
      writePresetSeed({ rowId: PRESET_ROW_ID, seeded: true, managed: true, config: def, engine: PRESET_SYNC_ENGINE, at: Date.now() });
          presetWarn("已把「PTC 模式（OPS）」写入 profile：" + PRESET_ROW_ID);
        })
        .catch((error) => { presetWarn("写入 profile 失败（下次启动会重试）:", error); });
    }, 4000);
    return true;
  }

  /* 播种过：只在「行还在 + 内容仍是上次写入的样子」时自动跟随新版定义。
     行被删了就不写回（尊重用户），被改过就停止自动更新。
     注意 inserted 行没有 override 层：它的配置在 inherited（composed）里，
     override 恒为空对象——拿 override 比较会永远判成“被改过”。 */
  if (!found.ok || !found.row) { return false; }
  if (state.managed === false) { return false; }
  /* insert 出来的行没有更新 API：editRow 的 matchesOverride 要求 patch.insert === undefined，
     对 insert 块里的条目永远匹配不到（config-editor 源码），结果每次都在顶层 document.add
     新建一份重复条目 —— 实测 profile 里出现过两份 preset-ptc-ops。所以播种后不再自动更新，
     保持播种时的内容；用户想改就自己改 profile。 */
  if (found.row.inserted) { return false; }
  const live = found.row.inserted ? found.row.inherited : found.row.override;
  const current = stableStringify(live || {});
  if (current !== stableStringify(state.config || {})) {
    dumpPresetMismatch(current, stableStringify(state.config || {}));
    const staleJudgement = state.userModified === true && state.engine !== PRESET_SYNC_ENGINE;
    if (state.userModified !== true || staleJudgement) {
      writePresetSeed(Object.assign({}, state, { userModified: true, engine: PRESET_SYNC_ENGINE }));
      presetWarn("预设行内容与写入时不同（可能被改过），停止自动更新：" + PRESET_ROW_ID +
        (staleJudgement ? "（旧版判定的，本条已按新比较方式复核一次）" : ""));
    }
    return false;
  }
  if (current === target) { return false; }

  deferPreset(() => {
    editor.editRow(found.row.entry, () => def)
      .then(() => {
        writePresetSeed({ rowId: PRESET_ROW_ID, seeded: true, managed: true, config: def, engine: PRESET_SYNC_ENGINE, at: Date.now() });
        presetWarn("预设已按当前版本自动更新：" + PRESET_ROW_ID);
      })
      .catch((error) => { presetWarn("预设自动更新失败（下次启动重试）:", error); });
  }, 4000);
  return true;
}

export function apply(ctx) {
  /* 窗口记忆 helper 越早拉起越好：它会等到主窗口出现后立刻套用保存的位置，
     排在后面的路由注册/豁免表归并之前启动，能省掉那几百毫秒的空窗。 */
  try {
    if (readPrefs().features.layoutMemory !== false) { startWindowState(ctx); }
  } catch { try { startWindowState(ctx); } catch { /* 非桌面环境自动 no-op */ } }

  /* PTC 模式（OPS）预设：首次启动写进 profile，之后按版本自动跟随（用户改过就停手）。 */
  try { if (readPrefs().features.ptcOpsPreset !== false) { syncPtcOpsPreset(ctx); } } catch { /* 忽略 */ }

  const respond = (res) => (code, body) => {
    res.writeHead(code, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
    res.end(body);
  };
  const isLoopback = (req) => LOOPBACK_RE.test(String((req.socket && req.socket.remoteAddress) || ""));

  /* 从宿主 ctx 取服务：优先 ctx.get(name)，拿不到再退 ctx[name]。任何异常都当不存在。 */
  const getService = (ctx, name) => {
    let svc = null;
    try { svc = typeof ctx.get === "function" ? ctx.get(name) : null; } catch { svc = null; }
    if (!svc) { try { svc = ctx[name] || null; } catch { svc = null; } }
    return svc;
  };
  const readSessionQuery = (ctx) => getService(ctx, "sessionQuery");
  const readSessionProjections = (ctx) => getService(ctx, "sessionProjections");
  const readArchivedIds = (ctx) => {
    try {
      const registry = getService(ctx, "workspaceRegistry");
      if (registry && registry.archivedSessionIds) { return Array.from(registry.archivedSessionIds); }
    } catch { /* 忽略 */ }
    return [];
  };

  // 小体积 JSON body 读取（回环路由共用；上限默认 8KB，超了当非法）
  const readJsonBody = (req, cb, maxBytes) => {
    const limit = Number(maxBytes) > 0 ? Number(maxBytes) : 8192;
    let buf = "";
    let bad = false;
    req.on("data", (c) => { if (bad) { return; } buf += c; if (buf.length > limit) { bad = true; } });
    req.on("end", () => {
      if (bad) { cb({}); return; }
      try { cb(buf ? JSON.parse(buf) : {}); } catch { cb({}); }
    });
    req.on("error", () => cb({}));
  };


  const routes = [
    {
      kind: "exact",
      path: "/api/ui-tweaks/local-plugins",
      handler: (req, res) => {
        const done = respond(res);
        try {
          if (!isLoopback(req)) { done(403, JSON.stringify({ ok: false, code: "forbidden" })); return; }
          if (req.method !== "GET") { done(405, JSON.stringify({ ok: false, code: "method not allowed" })); return; }
          const dir = findProfileDir();
          const manifest = dir ? readJson(join(dir, "package.json")) : null;
          const deps = (manifest && manifest.dependencies) || {};
          const local = [];   // link:/file: —— 本地路径
          const remote = [];  // git/github/http —— 仓库或 URL 直装
          for (const [n, spec] of Object.entries(deps)) {
            const s = String(spec);
            if (LOCAL_SPEC_RE.test(s)) { local.push(n); }
            else if (REMOTE_SPEC_RE.test(s)) { remote.push(n); }
          }
          done(200, JSON.stringify({ ok: true, local, remote, profile: (manifest && manifest.name) || "", dsh: dshVersionOf(ctx) || "", selfUpdate: selfUpdateInfo() }));
        } catch (e) {
          done(500, JSON.stringify({ ok: false, code: String((e && e.message) || e) }));
        }
      }
    },
    {
      kind: "exact",
      path: "/api/ui-tweaks/normalize-excludes",
      handler: (req, res) => {
        const done = respond(res);
        try {
          if (!isLoopback(req)) { done(403, JSON.stringify({ ok: false, code: "forbidden" })); return; }
          if (req.method !== "POST") { done(405, JSON.stringify({ ok: false, code: "method not allowed" })); return; }
          const r = normalizeReleaseAgeExcludes();
          if (!r.ok) { done(500, JSON.stringify({ ok: false, code: r.code })); return; }
          done(200, JSON.stringify({ ok: true, changed: r.changed, kept: r.kept, removed: r.removed }));
        } catch (e) {
          done(500, JSON.stringify({ ok: false, code: String((e && e.message) || e) }));
        }
      }
    },
    {
      /* DSH 更新渠道与「该渠道下的最新版本」（更新面板选版用）：
         stable 渠道的用户不该被 alpha 版插件报「版本不符」—— 拿渠道基准版本当兼容上限，
         在符合渠道的版本里挑最高的。读 app-update.yml + npm dist-tags，读不到退回本机版本。 */
      kind: "exact",
      path: "/api/ui-tweaks/dsh-channel",
      handler: (req, res) => {
        const done = respond(res);
        if (!isLoopback(req)) { done(403, JSON.stringify({ ok: false, code: "forbidden" })); return; }
        if (req.method !== "GET") { done(405, JSON.stringify({ ok: false, code: "method not allowed" })); return; }
        resolveDshChannel({ ctx }).then((r) => {
          done(200, JSON.stringify(r));
        }).catch((e) => {
          done(200, JSON.stringify({ ok: false, code: String((e && e.message) || e) }));
        });
      }
    },
    {
      /* 供应链门禁的事前预检（点「检查更新」前调用）：只读 lockfile + 查 registry 发布时间，
         判断整个 profile 是否会被 minimumReleaseAge 卡住。**不跑 pnpm install --dry-run**
         —— 那个会联网、慢、还可能触发其它副作用；纯读盘 + 有限并发查 registry。
         读不到时间进 unknown（不误判 blocked），registry 全失败回 ok:false。 */
      kind: "exact",
      path: "/api/ui-tweaks/check-policy",
      handler: (req, res) => {
        const done = respond(res);
        if (!isLoopback(req)) { done(403, JSON.stringify({ ok: false, code: "forbidden" })); return; }
        if (req.method !== "POST") { done(405, JSON.stringify({ ok: false, code: "method not allowed" })); return; }
        readJsonBody(req, () => {
          checkReleaseAgePolicy({ ctx }).then((r) => {
            /* 诊断：门禁预检结果落 client-log.jsonl（与 search-path 同款），便于真机核对。 */
            try {
              appendFileSync(join(findProfileDir() || "", "ui-tweaks", "client-log.jsonl"), JSON.stringify({
                at: new Date().toISOString(), tag: "check-policy",
                data: {
                  blocked: !!(r && r.blocked),
                  blockers: (r && r.blockers && r.blockers.length) || 0,
                  exempted: (r && r.exempted && r.exempted.length) || 0,
                  checked: (r && r.checked) || 0,
                  unknown: (r && r.unknown && r.unknown.length) || 0,
                  elapsedMs: (r && r.elapsedMs) || 0,
                },
              }) + "\n");
            } catch { /* 诊断失败不影响预检 */ }
            done(r && r.ok ? 200 : 500, JSON.stringify(r));
          }, (e) => done(500, JSON.stringify({ ok: false, code: String((e && e.message) || e) })));
        });
      }
    },
    {
      /* 改动卡补位的「打开 / 显示位置 / 选择应用」：会话释放后官方 /api/changes.open
         只回 404，这里交给 Host 桌面接手（官方 native-command 优先，见 openNativeTarget）。
         action 还可以是 "probe"：只诊断子进程能不能跑，不弹任何窗口。 */
      kind: "exact",
      path: "/api/ui-tweaks/open-path",
      handler: (req, res) => {
        const done = respond(res);
        if (!isLoopback(req)) { done(403, JSON.stringify({ ok: false, code: "forbidden" })); return; }
        if (req.method !== "POST") { done(405, JSON.stringify({ ok: false, code: "method not allowed" })); return; }
        readJsonBody(req, (body) => {
          const target = body && typeof body.path === "string" ? body.path : "";
          const action = body && (body.action === "reveal" || body.action === "probe") ? body.action : "open";
          const application = body && typeof body.application === "string" ? body.application : "";
          if (action === "probe") {
            probeNativeLaunch().then(
              (r) => done(200, JSON.stringify(r)),
              (e) => done(500, JSON.stringify({ ok: false, code: String((e && e.message) || e) })));
            return;
          }
          openNativeTarget(target, action, application).then((r) => {
            if (r.ok) { done(200, JSON.stringify(r)); return; }
            const status = r.code === "path-not-found" ? 404
              : (r.code === "path required" || r.code === "absolute-path required") ? 400 : 500;
            done(status, JSON.stringify(r));
          }, (e) => done(500, JSON.stringify({ ok: false, code: String((e && e.message) || e) })));
        });
      }
    },
    {
      /* 读文本文件（只读、限大小）：补位 diff 想知道片段在文件里的真实行号时用。
         回 {ok, text, bytes} 或 {ok:false, code}（not-a-file / too-large / ENOENT …）。 */
      kind: "exact",
      path: "/api/ui-tweaks/read-text",
      handler: (req, res) => {
        const done = respond(res);
        if (!isLoopback(req)) { done(403, JSON.stringify({ ok: false, code: "forbidden" })); return; }
        if (req.method !== "POST") { done(405, JSON.stringify({ ok: false, code: "method not allowed" })); return; }
        readJsonBody(req, (body) => {
          const target = body && typeof body.path === "string" ? body.path : "";
          const maxBytes = Math.min(8 * 1024 * 1024, Math.max(4096, Number(body && body.maxBytes) || 4 * 1024 * 1024));
          if (!target) { done(200, JSON.stringify({ ok: false, code: "path-required" })); return; }
          (async () => {
            try {
              const { readFile, stat } = await import("node:fs/promises");
              const st = await stat(target);
              if (!st.isFile()) { return { ok: false, code: "not-a-file" }; }
              if (st.size > maxBytes) { return { ok: false, code: "too-large", bytes: st.size }; }
              const text = await readFile(target, "utf8");
              return { ok: true, text, bytes: st.size };
            } catch (e) {
              return { ok: false, code: String((e && e.code) || (e && e.message) || e) };
            }
          })().then((r) => done(200, JSON.stringify(r)),
            (e) => done(500, JSON.stringify({ ok: false, code: String((e && e.message) || e) })));
        });
      }
    },
    {
      /* 更新前连通性预检：两步法（先卸载再安装）之前，先确认目标版本可下载。
         回 {ok, code, version, tarball, detail}；网络不通/版本不存在都回 ok:false。 */
      kind: "exact",
      path: "/api/ui-tweaks/preflight-source",
      handler: (req, res) => {
        const done = respond(res);
        if (!isLoopback(req)) { done(403, JSON.stringify({ ok: false, code: "forbidden" })); return; }
        if (req.method !== "POST") { done(405, JSON.stringify({ ok: false, code: "method not allowed" })); return; }
        readJsonBody(req, (body) => {
          const name = body && typeof body.name === "string" ? body.name : "";
          const version = body && typeof body.version === "string" ? body.version : "";
          preflightSource(name, version).then(
            (r) => done(200, JSON.stringify(r)),
            (e) => done(500, JSON.stringify({ ok: false, code: String((e && e.message) || e) })));
        });
      }
    },
    {
      /* 官方 /api/changes.open 的 GET（应用列表）补位：复用官方 native-command 枚举系统关联 */
      kind: "exact",
      path: "/api/ui-tweaks/open-apps",
      handler: (req, res) => {
        const done = respond(res);
        if (!isLoopback(req)) { done(403, JSON.stringify({ ok: false, code: "forbidden" })); return; }
        if (req.method !== "POST") { done(405, JSON.stringify({ ok: false, code: "method not allowed" })); return; }
        readJsonBody(req, (body) => {
          const target = body && typeof body.path === "string" ? body.path : "";
          listOpenApplications(target).then(
            (r) => done(200, JSON.stringify(r)),
            (e) => done(500, JSON.stringify({ ok: false, code: String((e && e.message) || e) })));
        });
      }
    },
    {
      /* 立即重启：GET 只读方案（无副作用），POST 才执行；无法重拉时如实回 manual */
      kind: "exact",
      path: "/api/ui-tweaks/restart",
      handler: (req, res) => {
        const done = respond(res);
        if (!isLoopback(req)) { done(403, JSON.stringify({ ok: false, code: "forbidden" })); return; }
        try {
          const plan = planRestart(liveRestartFacts());
          if (req.method === "GET" || req.method === "HEAD") { done(200, JSON.stringify({ ok: true, mode: plan.mode })); return; }
          if (req.method !== "POST") { done(405, JSON.stringify({ ok: false, code: "method not allowed" })); return; }
          const mode = performRestart(plan);
          done(202, JSON.stringify({ ok: true, mode }));
        } catch (e) {
          done(500, JSON.stringify({ ok: false, code: String((e && e.message) || e) }));
        }
      }
    },
    {
      /* 客户端诊断落盘：只接受回环、只追加 JSONL，排障时直接读文件，不用用户贴控制台 */
      kind: "exact",
      path: "/api/ui-tweaks/client-log",
      handler: (req, res) => {
        const done = respond(res);
        if (!isLoopback(req)) { done(403, JSON.stringify({ ok: false, code: "forbidden" })); return; }
        if (req.method !== "POST") { done(405, JSON.stringify({ ok: false, code: "method not allowed" })); return; }
        readJsonBody(req, (body) => {
          try {
            const dir = findProfileDir();
            if (!dir) { done(500, JSON.stringify({ ok: false, code: "profile not found" })); return; }
            const outDir = join(dir, "ui-tweaks");
            mkdirSync(outDir, { recursive: true });
            const file = join(outDir, "client-log.jsonl");
            try { if (statSync(file).size > 4 * 1024 * 1024) { renameSync(file, file + ".old"); } } catch { }
            appendFileSync(file, JSON.stringify({ at: new Date().toISOString(), tag: body && body.tag, data: body && body.data }) + "\n");
            done(200, JSON.stringify({ ok: true }));
          } catch (e) {
            done(500, JSON.stringify({ ok: false, code: String((e && e.message) || e) }));
          }
        });
      }
    },
    {
      /* 插件配置：排序增强的开关 + 是否把配置区置顶。GET 读、POST 合并写。 */
      kind: "exact",
      path: "/api/ui-tweaks/prefs",
      handler: (req, res) => {
        const done = respond(res);
        if (!isLoopback(req)) { done(403, JSON.stringify({ ok: false, code: "forbidden" })); return; }
        if (req.method === "GET" || req.method === "HEAD") {
          try { done(200, JSON.stringify({ ok: true, prefs: readPrefs() })); }
          catch (e) { done(500, JSON.stringify({ ok: false, code: String((e && e.message) || e) })); }
          return;
        }
        if (req.method !== "POST") { done(405, JSON.stringify({ ok: false, code: "method not allowed" })); return; }
        readJsonBody(req, (body) => {
          try {
            done(200, JSON.stringify({ ok: true, prefs: writePrefs(body && body.patch ? body.patch : body) }));
          } catch (e) {
            done(500, JSON.stringify({ ok: false, code: String((e && e.message) || e) }));
          }
        });
      }
    },
    {
      /* 搜索面板「选会话」多选下拉的候选清单（0.6.1）：只读 listSessions + readTitleSnapshots。 */
      kind: "exact",
      path: "/api/ui-tweaks/search-sessions",
      handler: (req, res) => {
        const done = respond(res);
        try {
          if (!isLoopback(req)) { done(403, JSON.stringify({ ok: false, code: "forbidden" })); return; }
          if (req.method !== "GET") { done(405, JSON.stringify({ ok: false, code: "method not allowed" })); return; }
          const controller = typeof AbortController === "function" ? new AbortController() : null;
          const onClose = () => { if (controller && !res.writableEnded) { try { controller.abort(); } catch { /* 已关 */ } } };
          try { res.on("close", onClose); } catch { /* 忽略 */ }
          let service = null;
          try { service = typeof ctx.get === "function" ? ctx.get("sessionQuery") : null; } catch { service = null; }
          if (!service) { try { service = ctx.sessionQuery || null; } catch { service = null; } }
          let archivedIds = [];
          try {
            const registry = typeof ctx.get === "function" ? ctx.get("workspaceRegistry") : null;
            if (registry && registry.archivedSessionIds) { archivedIds = Array.from(registry.archivedSessionIds); }
          } catch { archivedIds = []; }
          let projections = null;
          try { projections = typeof ctx.get === "function" ? ctx.get("sessionProjections") : null; } catch { projections = null; }
          Promise.resolve()
            .then(() => listSearchCandidates(service, { archivedIds, projections, signal: controller ? controller.signal : undefined }))
            .catch((error) => ({ ok: false, code: "search-failed", message: String((error && error.message) || error || "未知错误") }))
            .then((result) => {
              try { if (!res.writableEnded && !res.destroyed) { done(result && result.ok ? 200 : 200, JSON.stringify(result)); } } catch { /* 连接已断 */ }
              try { res.removeListener("close", onClose); } catch { /* 忽略 */ }
            });
        } catch (e) {
          try { done(500, JSON.stringify({ ok: false, code: String((e && e.message) || e) })); } catch { /* 忽略 */ }
        }
      }
    },
    {
      /* 内置全文会话搜索（0.6.0）：优先走 DSH 0.4.0+ 的官方 FTS5 索引 ctx.sessionSearch
         （亚毫秒级），服务缺失/未启用/出错时回退到逐会话 sessionQuery 扫描（旧路径，大语料慢且
         吃内存）。任何能力缺失或出错都回结构化 JSON，由客户端给可读提示，不影响其它路由与模块。
         查询与正文不落盘、不写日志。 */
      kind: "exact",
      path: "/api/ui-tweaks/search",
      handler: (req, res) => {
        const done = respond(res);
        try {
          if (!isLoopback(req)) { done(403, JSON.stringify({ ok: false, code: "forbidden" })); return; }
          if (req.method !== "POST") { done(405, JSON.stringify({ ok: false, code: "method not allowed" })); return; }
          readJsonBody(req, (body) => {
            const controller = typeof AbortController === "function" ? new AbortController() : null;
            const onClose = () => { if (controller && !res.writableEnded) { try { controller.abort(); } catch { /* 已关 */ } } };
            try { res.on("close", onClose); } catch { /* 忽略 */ }
            const archivedIds = readArchivedIds(ctx);
            const query = body && body.query;
            const sessionIds = body && body.sessionIds;
            const signal = controller ? controller.signal : undefined;
            /* 先探官方索引：可用则走索引，不可用（absent/error/disabled）或索引阶段失败
               （index-failed）都落到旧的逐会话扫描路径——旧路径自己会判 sessionQuery 可用性。 */
            const indexed = detectIndexSearch(ctx);
            const t0 = Date.now();
            Promise.resolve()
              .then(() => indexed.ok
                ? searchViaIndex(indexed.service, query, { sessionIds, archivedIds, signal })
                : null)
              .then((indexResult) => {
                if (indexResult && indexResult.ok) { return indexResult; }
                /* 索引路径给出 index-failed 才回退；cancelled / invalid-query 是终态，别覆盖。 */
                const fellBack = indexResult === null || (indexResult && indexResult.code === "index-failed");
                if (!fellBack) { return indexResult; }
                const service = readSessionQuery(ctx);
                return searchSavedSessions(service, query, {
                  offset: body && body.offset,
                  sessionIds,
                  archivedIds,
                  projections: readSessionProjections(ctx),
                  signal,
                });
              })
              .then((result) => {
                /* 诊断：哪条路径 + 耗时，落 client-log.jsonl，便于真机核对索引是否真的生效。 */
                try {
                  const path = result && result.indexed ? "index" : (indexed.ok ? "scan(回退)" : "scan(无索引)");
                  const file = join(findProfileDir() || "", "ui-tweaks", "client-log.jsonl");
                  appendFileSync(file, JSON.stringify({
                    at: new Date().toISOString(), tag: "search-path",
                    data: { path, ms: Date.now() - t0, ok: !!(result && result.ok), items: (result && result.items && result.items.length) || 0 },
                  }) + "\n");
                } catch { /* 诊断失败不影响搜索 */ }
                return result;
              })
              .catch((error) => ({ ok: false, code: "search-failed", message: String((error && error.message) || error || "未知错误") }))
              .then((result) => {
                try {
                  if (!res.writableEnded && !res.destroyed) {
                    const code = result && result.ok ? 200 : (result && result.code === "invalid-query" ? 400 : 200);
                    done(code, JSON.stringify(result));
                  }
                } catch { /* 连接已断 */ }
                try { res.removeListener("close", onClose); } catch { /* 忽略 */ }
              });
          }, 256 * 1024);
        } catch (e) {
          try { done(500, JSON.stringify({ ok: false, code: String((e && e.message) || e) })); } catch { /* 忽略 */ }
        }
      }
    },
    {
      /* 客户端路径选择器（模块 16）：只读列目录；其它插件的浏览按钮也走这里 */
      kind: "exact",
      path: "/api/ui-tweaks/list-dir",
      handler: (req, res) => {
        const done = respond(res);
        try {
          if (!isLoopback(req)) { done(403, JSON.stringify({ ok: false, code: "forbidden" })); return; }
          if (req.method !== "GET") { done(405, JSON.stringify({ ok: false, code: "method not allowed" })); return; }
          const url = new URL(req.url ?? "/", "http://localhost");
          const want = url.searchParams.get("files") === "1";
          const exts = String(url.searchParams.get("ext") ?? "")
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean);
          done(200, JSON.stringify({ ok: true, ...listDirectory(url.searchParams.get("path") ?? "", want, exts) }));
        } catch (e) {
          done(400, JSON.stringify({ ok: false, error: "读不到这个目录：" + String((e && e.message) || e) }));
        }
      }
    }
  ];

  ctx.effect(() => {
    const disposes = routes.map((r) => ctx.webServer.register(r));
    return () => { for (const d of disposes) { try { d(); } catch { /* 已释放 */ } } };
  }, "ui-tweaks: loopback routes");

  // 加载时静默收敛一次（fire-and-forget：异常绝不影响插件加载）
  try { normalizeReleaseAgeExcludes(); } catch { /* 归并自身已吞异常，这里只兜底 */ }
  try { cleanupLegacyRow(); } catch { /* 老 row 清理失败不影响插件 */ }


}
