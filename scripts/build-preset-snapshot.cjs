/* 生成 lib/presets/ptc-ops.mjs —— 把 DSH 内置 ptc 预设（app.asar 里的
 * @deepseek-ai/dsh-web-app/presets/ptc.patch.yml）转成我们仓库里的 ESM 定义快照。
 *
 * 用法（在仓库根目录）：
 *   node scripts/build-preset-snapshot.cjs "E:\tools\DeepSeek Harness\resources\app.asar"
 *   node scripts/build-preset-snapshot.cjs <asar> <preset 在 asar 内的路径> <输出文件>
 *
 * 为什么需要脚本：ptc 预设会随 DSH 升级变化（0.3.0 就把 tool-executor-ptc 换成了
 * tool-registry-ptc）。升级 DSH 后重新生成一次，再用 git diff 看待确认的差异。
 *
 * asar 里的转换依赖 js-yaml：脚本自己从 asar 抽出 node_modules/js-yaml/dist/js-yaml.js，
 * 不引入任何新依赖，也不把 js-yaml 变成本包的文件。
 */
const fs = require("fs");
const os = require("os");
const path = require("path");
const { pathToFileURL } = require("url");

const asarPath = process.argv[2];
const presetInside = process.argv[3] || "dsh/node_modules/@deepseek-ai/dsh-web-app/presets/ptc.patch.yml";
const outFile = process.argv[4] || path.join(process.cwd(), "lib", "presets", "ptc-ops.mjs");

if (!asarPath) {
  console.error("用法: node scripts/build-preset-snapshot.cjs <app.asar> [preset路径] [输出文件]");
  process.exit(2);
}

/* ---- 1. 读 asar 头，按需抽文件 ---- */
const fd = fs.openSync(asarPath, "r");
const head = Buffer.alloc(16);
fs.readSync(fd, head, 0, 16, 0);
const headerStringSize = head.readUInt32LE(12);
const headerPayloadSize = head.readUInt32LE(8);
const headerJson = Buffer.alloc(headerStringSize);
fs.readSync(fd, headerJson, 0, headerStringSize, 16);
const header = JSON.parse(headerJson.toString("utf8"));
const dataOffset = 8 + 4 + headerPayloadSize;

function extract(wanted) {
  let hit = null;
  (function walk(node, prefix) {
    for (const name of Object.keys(node.files || {})) {
      const child = node.files[name];
      const full = prefix ? prefix + "/" + name : name;
      if (child.files) { walk(child, full); continue; }
      if (full === wanted) { hit = child; }
    }
  })(header, "");
  if (!hit) { return null; }
  const buf = Buffer.alloc(Number(hit.size));
  fs.readSync(fd, buf, 0, Number(hit.size), dataOffset + Number(hit.offset));
  return buf;
}

const yamlSource = extract(presetInside);
const yamlLib = extract("dsh/node_modules/js-yaml/dist/js-yaml.js");
fs.closeSync(fd);
if (!yamlSource) { console.error("asar 里找不到预设:", presetInside); process.exit(3); }
if (!yamlLib) { console.error("asar 里找不到 js-yaml"); process.exit(3); }

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-preset-"));
const yamlLibPath = path.join(tmpDir, "js-yaml.js");
fs.writeFileSync(yamlLibPath, yamlLib);
const yaml = require(yamlLibPath);

/* ---- 2. 解析 YAML，`!!js` 标量保留成 { __js } ---- */
const JsTag = new yaml.Type("tag:yaml.org,2002:js", {
  kind: "scalar",
  resolve: (d) => typeof d === "string" && d.length > 0,
  construct: (d) => ({ __js: String(d) }),
});
const schema = (yaml.Schema && typeof yaml.Schema.create === "function")
  ? yaml.Schema.create([JsTag])
  : yaml.DEFAULT_SCHEMA.extend([JsTag]);

const doc = yaml.load(yamlSource.toString("utf8"), { schema });
const row = doc[0].insert[0];
const def = row.config;

/* ---- 3. 换成 ptc-ops 身份 ---- */
def.id = "ptc-ops";
def.name = "PTC 模式（PTC-OPS）";
def.description = "PTC 工具面 + 批量调用指导。";
def.order = 6;

/* ---- 4. 批量调用指导 ----
 * dsh-ops 的 ptc-ops 相对官方 ptc 只多了一件事：把 `prompts/batching-guidance.md`
 * 作为提示段发布出去（MODE_PLANS['ptc-ops'].section，以及 applyResolvedMode 里的
 * promptPolicy）。它那份文档大量引用 ops_* 工具与 __DSH_OUTPUT__，脱离 dsh-ops 就不成立；
 * 这里改成工具无关的等价约定，挂在 persona 前缀后面（预设声明里唯一不需要额外插件就能
 * 注入提示的位置）。 */
const BATCHING_GUIDANCE = [
  "# Batch tool calls",
  "",
  "Group independent calls into one run_code program; keep dependencies explicit.",
  "",
  "1. Call tools from inside run_code: `await tools.<name>(args)`.",
  "2. No dependency between calls → `Promise.all`. A call that needs an earlier result → await it first.",
  "3. Every call can fail on its own: check its status / error field instead of letting one failure abort the batch.",
  "4. Show only the summary the next step needs, through an output API this runtime actually documents (a returned value, `inspect(...)`, `console.log(...)`). Never call an output API the host does not provide.",
  "5. The shell starts processes and reads environment facts. It is not a shortcut around the file tools: those carry the path policy and the audit trail.",
  "6. Re-read what the SDK exposes after a mode or tool change, and call only names that exist.",
].join("\n");

const persona = def.plugins.find((plugin) => plugin && plugin.id === "persona");
if (!persona || !persona.config || typeof persona.config.prefix !== "string") {
  console.error("上游 ptc 预设里没有 persona.config.prefix，无法注入批量调用指导");
  process.exit(4);
}
persona.config.prefix = persona.config.prefix.replace(/\s+$/, "") + "\n\n" + BATCHING_GUIDANCE;

const texts = [
  "/* 自动生成，请勿手改。来源：DSH 内置 ptc 预设（@deepseek-ai/dsh-web-app/presets/ptc.patch.yml）",
  "   + ptc-ops 身份 + 一段工具无关的批量调用指导（等价于 dsh-ops 的 batching-guidance，不引用 ops_*）。",
  "   重新生成：node scripts/build-preset-snapshot.cjs <app.asar>",
  "   __js 标量由 lib/presets/resolve.mjs 在注册前按本机平台/服务解析。 */",
  "export const PRESET_DEFINITION = " + JSON.stringify(def, null, 2) + ";",
  "",
];
fs.mkdirSync(path.dirname(outFile), { recursive: true });
fs.writeFileSync(outFile, texts.join("\n"), "utf8");

console.log("源预设:", presetInside);
console.log("产物 id:", def.id, "| name:", def.name, "| order:", def.order, "| 顶层条目:", def.plugins.length);
console.log("已写入:", outFile, fs.statSync(outFile).size, "bytes");
fs.rmSync(tmpDir, { recursive: true, force: true });
console.log("persona 前缀长度:", persona.config.prefix.length, "字符（含批量调用指导）");
