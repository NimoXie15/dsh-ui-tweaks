# 开发笔记

面向改这个插件的人；用户文档见 [README.md](./README.md)。文中 `<安装目录>`、`<会话 id>` 等尖括号内容是占位符。

## 骨架

- `lib/index.js`：host 半区，回环路由统一前缀 `/api/ui-tweaks/`：`local-plugins`（本地来源 + DSH 版本）、`normalize-excludes`（豁免表归并）、`open-path`、`open-apps`、`read-text`、`preflight-source`、`restart`、`list-dir`（客户端路径选择器的列目录，只读）。
- `lib/client.js`：浏览器半区，`module.exports = { name, apply, inject }`，`apply(ctx)` 由客户端 cordis 调用。
  客户端模块 16（`installPathPicker`）把选择器挂到 `window.__DSHUIW_PICK__`，供其它插件调用；纯 DOM、无 React 依赖，与 `/api/ui-tweaks/list-dir` 配套。
上次位置存 `dshuiw-lastdir`（选文件 / 选目录共用；读不到时回退到旧的 `dshuiw-lastdir-<mode>` 键）。文件行单击只选中（`.dshuiw-row.sel`），双击或点右下角「选择这个文件」才返回；目录单击进入，目录模式按钮为「选择这个目录」。开关为 `features.pathPicker`（默认开，改动后需重启）；关掉后不安装该模块，`window.__DSHUIW_PICK__` 不存在。
- `cordis.patch.yml`：`insert: [{id: ui-tweaks, name: '@nimoxie/dsh-ui-tweaks'}]`；profile 必须声明 `dsh.bundle.patch`，`insert.name` 必须写全 scope。
- `package.json`：`exports["./client"]` 指 client bundle；`dsh.client.platform: "web"`；`inject` 只需 `@deepseek-ai/dsh-api-remotes`。标识要同步四处：package.json、cordis.patch.yml、两个 profile 的依赖键 + `dsh.profile.bundles`、桌面 profile 的 lockfile 与软链。

## 本地开发

- **`file:` 是打包快照，`link:` 才是符号链接**：`file:` 时改仓库不生效。
- **桌面 profile 由 Electron 独占管理**：PATH 上的 `dsh` 被拒；用客户端自带的 `<安装目录>/resources/runtime/cli/bin/dsh.cmd`（与「插件管理」页同实现），或直接在插件页填 `link:<路径>`。
- **生效方式（按改动所在半区判断，不要一律说「重启」）**：
  - **`lib/client.js`（浏览器半区）→ 不需要重启、也不需要刷新页面**。`@deepseek-ai/dsh-client-hmr` 每 `pollIntervalMs`（默认 500ms）对客户端 bundle 做一次 `statSync`，比较 `mtimeMs/ctimeMs/size`；任一变化就 `clientModules.rebuilt(id)` → 广播 `rebuilt` 帧 → 客户端 `entries.reload(id, rev)` 重新拉取该包并重新 `apply()`。**实测（2026-12-28，桌面端）**：往 `lib/client.js` 末尾追加一行注释（05:22:41Z），`tag:"boot"` 在 05:22:44.891Z 出现 → **约 3.9 秒自动重载，期间没有重启**；随后去掉误加的 BOM（约 05:23:03Z）又触发一次（05:23:07.076Z）。即轮询 500ms + chokidar `awaitWriteFinish` 2s 窗口 + 重新加载，**通常 4 秒内生效**。
  - **`lib/index.js` / `lib/search.js`（host 半区）→ 必须完全退出客户端再开**。`dsh-base` 给 `hmr` 条目配的是 `root: []`（见 `dsh-base/cordis.patch.yml`），即「只保留显式注册的配置监听」，不监听源码模块；`dsh-hmr` README 也写明 `root: []` 时源码改动要重启。
  - **`lib/client.js` 里「启动时注入」的模块**（宽表格、对话区滚动条、改动卡、动画修复、窗口与栏宽记忆、侧栏折叠记忆等）：客户端重载会重新 `apply()`，但上一轮已经改进 DOM 的补丁不会回滚（我们的 `onDispose` 只摘定时器/观察器，不还原 DOM 结构），**这类改动仍建议重启客户端**，否则会看到叠加或半新半旧的状态。
  - **验证手段**：`lib/client.js` 顶部 `BUILD` 常量（带时间戳）+ `window.__DSHUIW_BUILD__`；每次改完前端都更新它，控制台值变了才算新代码。实测记录见 `profiles/<profile>/ui-tweaks/client-log.jsonl` 的 `tag:"boot"` 行。

## 已知坑

- `ctx.inject([...])` 里有一个服务名不存在，回调就永不执行且不报错——升级 DSH 后先 grep 注入的服务名。
- 每个模块各套 `guard()`：失败只 `console.warn`，不拖垮同文件其它模块。
- 官方 CSS-module 类名是「哈希_原名」：锚定一律用属性前缀（`[class*="tableScroll"]`），绝不硬编码 hash；`data-dsh-part` 在 0.2.0-rc.1 已移除。
- Shadow DOM 里的 `position: fixed` 会被困在堆叠上下文：浮层挂 body 的 shadow root。
- 定时器 / 观察器 / 全局哨兵必须登记 `onDispose()`，由 `apply()` 末尾的 `ctx.effect` 统一回收；否则 HMR 重载会叠加扫描与按钮。
- 派生快照类补丁（如 `sessions.list.getSnapshot`）必须按源快照缓存，否则 React 的 `useSyncExternalStore` 会无限重渲染。
- 不要搬 React 管理的 DOM 节点：真机验证会导致归档后行不消失、右键菜单失效（0.2.9 的教训）。

- 跨版本端点签名：`remote.*` 的 client api 在 `prepareInvocation` 里硬校验「实参个数 === 形参个数」，显式传 `undefined` 算一个实参、省略就是 0 个。官方改签名后老写法必抛 `expected N argument(s), got M`（如 0.3.0 把 `pluginManager.listBundles` 从 0 参改成 1 参），且**两版不能共用一个调用形态** → 走运行期 arity 探测（见 `callListBundles()`）。

## 模块要点

### PTC 模式（OPS）预设（host 半区，`features.ptcOpsPreset`）

- 预设的两种存在形式：bundle patch 里的声明行，或插件在运行期调 `ctx.get('agentPresets').register(definition)`（`PresetDefinition = {id, name?, description?, order?, plugins}`）。**两者都随插件生命周期**：bundle 卸载/禁用即消失，运行期注册会随上下文销毁被注销。`ptc-ops` 原先由 dsh-ops 运行期注册，所以插件一停用预设就跟着没。
- 要"卸载插件后仍在"，只能把声明写进 **profile 的 patch**：`ctx.get('configEditor').insert({ id: 'preset-ptc-ops', name: '@deepseek-ai/dsh-agent-preset', config })`。这一行属于 profile 而非 bundle，卸载本插件也不会消失；`insert` 会等 Loader 重算并确认该行真的启动，失败时把文件回滚——所以 insert 成功本身就是一次可用性验证。
- **播种后不再自动更新（2026-12-28）**：`configEditor.editRow()` 的 `matchesOverride` 要求 `patch.insert === undefined`，对 `insert` 块里的条目**永远匹配不到**，于是每次都在顶层 `document.add` 新建一份 —— 实测 profile 里出现过两份 `preset-ptc-ops`（一份 insert、一份顶层 id）。修复：`syncPtcOpsPreset` 里 `found.row.inserted` 为真时直接 `return false`，播种后保持原样。代价：改 `PTC_OPS_DEFINITION` 不会自动同步到已有 profile。**教训：`config-editor` 只有 `insert` / `remove` / `edit` / `editRow`，没有「更新 insert 条目」的 API。**
- 每次启动做一次**受控同步**，而不是无条件覆盖：读 `configEditor.configuration()` 找 `entry.options.id === 'preset-ptc-ops'` 的那一行，`override` 就是 profile patch 里写的 config。三种情况——行不在（用户删了）→ 什么都不做；`override` 等于上次写入的内容 → 与当前定义不同就 `editRow` 原地更新（**自动跟随新版**）（**已废弃**：2026-12-28 起因 editRow 对 insert 条目无效而停止，见上一条）；不等 → 视为用户改过，写入 `userModified` 后永久停手。上次写入的内容记在 `ui-tweaks/preset-seeded.json`，比较用 `stableStringify`（键排序后比较）。
- **坑（0.5.0 首版踩过）**：`configuration()` 里 **insert 行的 `override` 恒为空对象**，真正的配置在 `inherited`（composed 结果）。拿 `override` 比较会永远判成"用户改过"，于是第一次启动就写死 `userModified`、再也不更新。现在按 `inserted` 决定取 `inherited` 还是 `override`；旧记录由 `PRESET_SYNC_ENGINE` 版本号触发一次复核，不会被历史误判永久锁死。
- 失败时落 `ui-tweaks/preset-sync-mismatch.json`（两边文本 + 首个差异位置），下次排查不用再靠猜。
- `insert` 落笔前二次确认（重读 seed 与 `configuration()`）：4 秒延迟里可能发生插件热重载重排定时器、或用户手加同名行。
- 这套判断刻意保守：任何读不到的异常都只 warn 并跳过，绝不在不确定的情况下覆盖用户配置。
- 会话头 `agentPreset` 记的是预设 id（本机实测：ptc-ops 28 / ptc 23 / cordis 30 / standard 4），**预设缺席时这些会话组不出 agent**——这是必须让它落在 profile 里的根本原因。
- `$DSH_HOME/.agent-presets/<id>/` 是**旧格式**，0.3.0 已不读（官方 dsh-doc 原话 "Nothing reads that directory any more"）；要恢复老预设必须做成声明或运行期注册。
- 快照 `lib/presets/ptc-ops.mjs` 取自**本机 0.3.0 内置 ptc 预设**（不是 dsh-ops 那份从 0.2.3-alpha.2 生成的旧拷贝——后者还引用已删除的 `dsh-tool-executor-ptc`），只改 id/name/description/order，并把 dsh-ops 的批量调用指导改写成工具无关版本（它原文档大量引用 `ops_*` 与 `__DSH_OUTPUT__`）挂到 `persona.config.prefix`——这是预设声明里唯一不需要额外插件就能注入提示的位置。**DSH 升级后重跑生成脚本再 diff**：
  `node scripts/build-preset-snapshot.cjs "<安装目录>\resources\app.asar"`
- 快照里的 `!!js` 表达式保留成 `{ "__js": "表达式" }`，由 `lib/presets/resolve.mjs` 在注册前求值：平台判断、`!ctx.get('服务')`、`createRequire(baseUrl).resolve(...)` 三种形态；认不出的值整条丢弃（宁可少一行，也不注册字段类型错误的预设）。
- `insert` 延后 4s：避免在 host 启动的 apply 阶段就去触发 Loader 重算。定义同时写进 `profiles/<profile>/ui-tweaks/presets/ptc-ops.json`（灾难恢复用，可手工对照）。
- 迁移 dsh-ops 时必须同时清掉 profile patch 里 `- id: dsh-ops-shell` / `dsh-ops-file`（`name: dsh-ops/shell`、`dsh-ops/file`）两条 insert 行：它们不随 bundle 停用而消失，包一旦卸载/被门禁挡住就是悬空引用——这是本机「会话消失、工作区无法新建会话」那次崩溃的直接嫌疑。
- 退化路径：没有 `configEditor` 的旧版 DSH 退回 `agentPresets.register()`（此时预设随插件生命周期，卸载即消失），并 `console.warn` 说明。任何失败都只 warn，不拖垮其它模块。
- **迁移已完成（2026-12-28）**：id 从 `ops-ptc` 改为 `ptc-ops`（显示名保持「PTC 模式（OPS）」）；profile patch 行 `preset-ptc-ops`、`selectedDefault: ptc-ops`、`preset-seeded.json`、`ui-tweaks/presets/ptc-ops.json`、28 个会话文件全部同步。用 Electron node v24 逐帧重打包并验证（帧数/行数/解压内容与原始备份逐行比对），用户重启后确认正常；`%TEMP%` 迁移备份已按约定清理，`ptc-ops-migration-*` 不再存在。
- **改会话头里的 `agentPreset`（`ops-ptc` → `ptc-ops`）会丢数据，按下面的来（2026-12-28 两次事故）**：`<DSH_HOME>/sessions/<workspace>/<id>/session.v4.jsonl.zstd` 是**多帧拼接 zstd**——
  1. **第一帧必须恰好是一行 header JSON + `\n`**（DSH 读取时校验 `first frame is not exactly one header line`），后续帧放事件批；写帧用 `{ params: { [zlib.constants.ZSTD_c_checksumFlag]: 1 } }`，不开 contentSizeFlag。
  2. **不要用系统 node 的 `zlib.zstdDecompressSync` 处理会话文件**：本机系统 node 是 v22.23.1，对多帧 zstd **只解出第一帧**（11MB 的会话只返回 204 字节的 header）；替换字段后再压缩写回就成了 ~170 字节的「只剩头」文件，整个会话被静默截断，而用同一个 node 的「解压无异常、0 个旧引用」自检根本发现不了。要用 Electron 自带 node v24（`ELECTRON_RUN_AS_NODE=1 "E:\tools\DeepSeek Harness\DeepSeek Harness.exe" script.cjs`）或流式 `createZstdDecompress`，并**断言解压后的总字节数 / 行数**（不能只看「没报错」）。
  3. 重打包 = header 单独一帧 + 事件文本按行切块分别 `zstdCompressSync` 再 `Buffer.concat`。写回前先完全退出桌面端，且只在目标文件当前 <4KB（被截断）时才覆盖；写回后删 `storages/session_projcache/sessions/<id>.json`（缓存身份校验不含内容哈希，不清会继续吐旧投影）。
  4. 验证：宿主 stdout 有 `dsh web: http://127.0.0.1:<port>/?token=…`，拿它换 cookie（`dsh-auth-*`），POST `api/session/projections`（`{args:{request:{sessionId}}}`）看 `sessionStats.turns` 非零且 `agentPreset` 正确；`api/agentPresets/list` 看预设无 `broken`；`session/state` 可读。
  5. **一次性迁移脚本用完即删，别留在 `%TEMP%`**（2026-12-28 19:55 另一个会话又把 Temp 里的 `migrate3.cjs` 跑了一遍，用同一个 v22 node 把刚恢复的 28 个会话二次截断）；脚本里写死防呆检查（目标尺寸 + 必须用 Electron node）。原始备份在 `%TEMP%\ptc-ops-migration-20261228-190727\sessions\`（28 个文件）。

### 更新检查（模块 3）

- pnpm 的 `minimumReleaseAge` 有两条独立路径：**门禁**（校验磁盘上已有 lockfile，任一未成熟条目 → 整个 profile 的 install/remove 全部失败，写精确版本也救不了）与**解析**（显式 `name@版本` 会写入 `minimumReleaseAgeExclude` 并照常安装，只绕开解析）。排查必须用客户端自带的 pnpm 复现。
- **「能看到更新」和「能装上更新」走两条不同的路**：`listVersions` 跑的是 `pnpm view <包> versions --json`，只读 registry、不读 lockfile → 永远不被门禁拦；`installBundle`/`removeBundle` 跑 `pnpm install`/`remove`，先校验整个 lockfile → 被门禁拦。所以面板和官方页面都能显示新版，点下去都会失败。实测（2026-12-28）：`pnpm view dsh-cost-meter versions` exit 0；`pnpm install --lockfile-only --dry-run` 报 `ERR_PNPM_MINIMUM_RELEASE_AGE_VIOLATION` exit 1。
- **门禁期间任何更新都做不了，且不是我们或官方页面的问题**：pnpm 自己会把显式版本写进 `minimumReleaseAgeExclude`（日志里见过 `Added 1 entry to minimumReleaseAgeExclude in pnpm-workspace.yaml: dsh-context@0.103.0`），但没有自助豁免机制；我们的归并器也**只删条目、不新增**。卸载失败时我们只把 pnpm 的**原文**给用户（`policyGateLines()` 摘出 violation 行与包名行），不自己转述、不算到期时刻 —— 报错文本可能是几分钟前产生的，反推窗口不准。
- 豁免表**同包多条 = 并集**（pnpm 11.9.0+，DSH 自带 pnpm 11.28.5；「靠前者生效」是旧 pnpm 的行为，已不是现行约束）。host 的 `normalizeReleaseAgeExcludes()`（2027-01-01 重写）只剪「**严格旧于** lockfile 锁定版本」的陈旧条目：`workspace 条目==locked`、`>locked`、lockfile 里没有该包、裸名（全版本豁免）一律保留；合并写法 `pkg@v1 || v2` 逐段判定，任一段 `==locked` 或 `>locked` 就保留。同包多条（≥2）保留所有覆盖 locked 或比 locked 新的，只剪严格旧于 locked 的；锁文件里没有该包或整组都严格旧时整组保留（无依据剪）。写前备份（留最近 3 份）、原子替换、写后重读校验、幂等，无变化不写盘；剪除时写一条 `normalize-excludes` 诊断到 `profile/ui-tweaks/client-log.jsonl`（removed / kept / path）。
- **为什么保守**：pnpm 先写 workspace 白名单、后写 lockfile，中间窗口里 lockfile 还是旧版或没有该包；按「版本不等就剪」会把 pnpm 刚写的豁免当陈旧删掉，之后 pnpm 再装任何插件都报 `ERR_PNPM_MINIMUM_RELEASE_AGE_VIOLATION`，整个 profile 锁死（2026-12-31 两次 + 2027-01-01 两次同类事故）。
- **双候选选版本（2026-12-30 定稿）**：选「已过冷静期的最高版本」作默认安装目标，同时把真正的最新版一并带回。若还有更新的版本在冷静期，面板说明行给一个「仍要更新」入口（`forceupd`，点击装未成熟版）。**不用「只看版本号」的纯官方策略，也不用「跳过未成熟版本」的旧策略** —— 前者会让用户看到最新版却装不上（pnpm 门禁锁整个 profile），后者会漏报能装的更新（`@linxin666/dsh-session-archive` 0.4.43 发布 9h 被我们过滤，面板报「已是最新」，而官方页能装）。
  - 核心函数 `pickMatureCandidates(list)` 返回 `{version, publishedAt, prerelease, newestVersion, newestPublishedAt, hasMatureAlternative, noMature}`；`hasImmatureNewer(row)` 判定「还有未成熟的新版」（**不依赖行状态**，因为已装版本正好等于成熟版时 `newerState` 会判 `current`）。
  - **按 DSH 更新渠道选版**（2026-12-30）：host 新增 `GET /api/ui-tweaks/dsh-channel`，从 `resources/app-update.yml` 读 `channel`（`stable` / `alpha` / `rc`），渠道基准版本取 npm `@deepseek-ai/dsh` 的 `dist-tags`（`stable→latest`、`alpha→alpha`、`rc→next`），本机版本比 dist-tags 还新时用本机更准。客户端 `meetsChannel()` / `meetsChannelAll()` 用渠道基准判兼容，`filterCandidatesByChannel()` 拿 registry 完整文档逐版本筛掉「要求 > 渠道基准」的（**全被筛掉时不筛**，退回原候选）。说明行提示「已按 stable 渠道限制选版（DSH ≤ 0.4.0-rc.2）；更高版本要求更新的 DSH」。
  - 为什么需要渠道：跑 stable 的用户（本机 `0.4.0-rc.2`）看到一堆「版本不符」，因为插件有 `0.4.1-alpha.1` 这种为 alpha 渠道准备的版本（要求 DSH ≥ `0.4.1-alpha.1`）—— 那不是 stable 用户该装的版本。
- **版本比对走官方 `listVersions`**（0.7.0 起）：`ctx.remote.pluginManager.listVersions(name, {})` 返回全部版本（含预发布），每个版本自带 `bundle` / `deprecated` / `incompatible`（后者就是「与当前 DSH 不兼容」，官方已算好）。筛法同官方 `updateCandidate`，但**不排除 prerelease**。拿不到该接口时退回 registry `/latest`。比对**限并发 4 路**，每个查完立刻刷 UI（官方是串行但逐个 patch，用户看到的是「陆续出现」）。
- **更新 = 原地覆盖优先**：HMR 运行时 `installBundle` 对已装包必报 `already-installed`（判据是包名在 profile 依赖里，与版本无关）→ 退回 `removeBundle` → `waitBundlesGone()`（10s 上限，400ms 间隔）→ `installRetrying()`（3 次 × 1.5s）。**装新版失败时用 `name@卸载前版本` 装回**（0.7.0 起对齐官方 `updateBundle` 的 `restore` 步骤；此前没有回滚，新版装不上插件就丢了），返回 `restored` / `restoreError` 供上层提示。`unknown` 不回滚，改为复查并尽量装回。桌面端还会把失败包成 `{ok:true, value:{application:"failed", error}}`，判定必须看 `application`，不能只看 `ok`。
- **两步前先验来源**：`preflight-source` 查 registry 目标版本存在且 tarball 可下载（`Range: bytes=0-0`），失败**不卸载**，落「更新失败」+ 悬停技术原因；host 未重启时按「无法预检」放行。
- **自更新只走 CLI**：`removeBundle` 在 HMR 下会先卸载本插件，后续步骤永远跑不到 → `enqueue`/`startOne` 对 SELF 短路，标「手动更新」并给一条 CLI 命令。
- **看门狗按进度判活**：订阅 `plugin-manager/install-*` 心跳，无输出 90s 只提示「仍在运行」，单项 15 分钟才判超时；`releaseBusy()` 要求底层链收尾 + 终态已判定。取消只作用于目标项，排队项继续。
- **兜底查版本对齐 pnpm 的源（2026-12-28）**：`fetchLatestFromHost` 拿不到时，`fetchLatestFromRegistry` 不再写死 `https://registry.npmjs.org/`，改为先调 `pluginManager.registries()`（返回 `{registry, fallbackRegistries, resolved}`，`resolved` 是 `pnpm config get registry` 的输出），按官方 `registryPlan` 的顺序归一化去重成候选列表（缓存 60s），再**依次尝试**每个源；404 / 网络错 / 超时 / 返回体无 version 都换下一个（官方行为：一个源不响应时，配置在它后面的源当重试）。全部试完：有最后错误抛它（带源信息），否则抛 `notFound`（本地直装 / 未发布）。拿不到 `registries()` 时退回 npmjs。
  - 真机依据：同一包 `@ryuu-64/dsh-find-all` 的 `/latest`，`registry.npmjs.org` → HTTP 200 `0.1.26`，`registry.npmmirror.com` → **404** —— 镜像不总是 npmjs 的完整副本，写死 npmjs 在配镜像的环境里会漏判。
  - 面板实测（build `0.7.0-20261228-1449`）：所有行都有终态、无「正在比对」卡住；3 个本地包（`@nimoxie/*`）正确显示「本地链接」——这条路径必须走完新兜底（各源 404 → notFound）才会出现，证明换源逻辑真跑通。
  - 换源分支目前只在单测覆盖（本机 profile 未配镜像，`registries()` 只返回 npmjs）。
- **registry / host 请求必须有超时**（`/latest` 12s、来源名单 8s）：串行比对里一个挂起请求会让全部行停在「正在比对」。
- 豁免表写 YAML 必须经 `yamlScalar()`（scoped 包名裸写会让整个 `pnpm-workspace.yaml` 解析失败）。
- **版本门禁**：取法与官方判定同序 —— `dsh.engines.dsh` → 顶层 `engines.dsh`（有任何一个就只看它）→ 否则 `peerDependencies` 里**所有** `@deepseek-ai/dsh` 与 `@deepseek-ai/dsh-*` 都要满足。`meetsDsh()` 支持 `||` 分支（任一分支的 AND 子句全满足即通过），无法解析返回 `null`（不拦）；文案由 `dshRequirementText()` 生成。目标版本判为不满足 → 行状态 `dsh`，`enqueue` 直接拒绝、**连卸载都不做**（0.3.0 上 find-all 曾因旧门禁读不到这类 peer 被卸了却装不回来）。
- **更新结果要认 `application`**（0.3.x）：安装结果的 `application` 是 `applied`（热重载已生效，多数情况）或 `restart-required`（要重启，带 `restartReason`：no-hmr / package-moved / host-module / unmanaged-plugin / module-comparison）。`applied` 的行落 `current`、不进待重启名单、横幅说「已生效」不催重启；`restart-required` 的行落新状态 `restart`（标签「重启生效」+ why 里写原因）、记进 `updatedRestartReasons`，只有它们才让横幅/重启弹窗说「需重启后生效」。认不出的 `application` 仍走原来的 `unknown` 路径（不猜、不催重启）。不要把两者混成一句「重启后生效」——那会让用户在热重载已经生效的情况下白重启一次。
- 「Auto review」提醒条只读检测（含 `auto` 预设的驻留会话），不写设置、不拦操作。
- **pnpm 的 `minimumReleaseAge` 门禁会阻塞整个 profile（2026-12-29 实测）**：pnpm 在执行 install/remove 前会校验**整个 `pnpm-lock.yaml`**（本机 141 条包条目），只要有一条的发布时间 < 24 小时，**整个操作失败**（`ERR_PNPM_MINIMUM_RELEASE_AGE_VIOLATION`，报错里写的是那条未成熟条目，不是你要装的那个包）。两条路径要分清：
  - **解析**：显式 `name@版本` 会自动写进 `minimumReleaseAgeExclude` 并照常安装 —— 这是官方 `checkRegistryUpdate` 返回 `saveExact: true` 的原因；
  - **门禁**：校验磁盘上已有 lockfile，任一未成熟条目 → 全部失败，**写精确版本也救不了**。
  - 读 `installBundle(spec, options)` 源码确认：官方**没有自助绕过手段**（显式精确版本走 pnpm 自动写豁免的解析路径），官方插件页遇到同样情况会报一样的错。
  - 事故记录：更新 `dsh-cost-meter` 失败，真凶是 `dsh-context@0.101.3`（发布于 07:54Z，仅比报错早 11 分钟，但已被写进 lockfile 与 node_modules）。等它满 24h（次日 07:54Z）后自动解除，期间所有插件的 install/remove 都会失败。
  - **选版本用双候选 + 渠道基准**（2026-12-30 定稿）：默认装「已过冷静期的最高版本」，同时把真正的最新版一并带回；若有更新的版本在冷静期，面板说明行给「仍要更新」入口。**两条极端都不对**：纯官方「只看版本号」会让用户看到最新版却装不上（pnpm 门禁锁整个 profile）；「跳过未成熟版本」（`30f5e53`）会漏报能装的更新（`@linxin666/dsh-session-archive` 0.4.43 发布 9h 被过滤，面板报「已是最新」而官方页能装）。另按渠道基准筛（`0.4.1-alpha.1` 这种 alpha 版不推给 stable 用户）。整个 profile 会不会被门禁卡住，由 host 的 `/api/ui-tweaks/check-policy` 事前预检回答（不跑 pnpm，纯读 lockfile + 查 registry 发布时间）。
  - 手动解法：往 profile 的 `pnpm-workspace.yaml` 的 `minimumReleaseAgeExclude` 加 `包名@版本`（改前先备份）。
- **HMR 重载 / 卸载后旧实例立即作废（2027-01-02）**：更新面板的状态（rows / busyName / queue / updated* / enable*）全在 `installPluginUpdates` 闭包里，而本插件 `lib/client.js` 被 HMR 500ms 轮询热载 → 编辑 client.js 若正好有插件在更新，旧实例的安装 Promise 永不返回（remote 随旧 ctx 失效），watchdog 与迟到回调还会按同一 DOM id 把旧状态画进新实例的面板（真机：`dsh-cost-meter` 更新中撞上 HMR，面板永远「正在更新」、点「启用已更新的插件」无反应、点重新检查又被旧实例盖回去）。现在每个实例带 `alive` 标记：新实例开头调旧实例的 `window.__DSHUIW_UPDATES_CLEANUP__`（首行 `alive = false` 再摘三处 DOM）；`onDispose` 同样置 false 并停 `busyWatchdog`；`emit` / `paint` / `panelWrap` / `checkNow` / `enqueue` / `pump` / `releaseBusy` / `startOne` / `finishOne` / `enableUpdated` / `mount` 与 watchdog 回调开头 `if (!alive)` 早返（`panelWrap` 返 null，`paint` 判空）。`bindPmEvents` 里 `root.$on(...)` 的返回值若是函数则收集、`onDispose` 里调用。取舍：已发出的那次安装仍在宿主侧跑完（磁盘结果是对的），但旧实例不再驱动队列，剩下没装的项重新检查后仍显示「有新版本」，再点一次即可。
- 提示栏「重启 dsh」按钮（2027-01-02）：本次会话有 application=restart-required 的更新时，更新结果提示栏在「启用已更新的」旁给一枚 `fbtn fgo rstart` 按钮，点击走已有的 `onRestartClick(anchor)`（重启确认弹窗照旧列出在跑会话并在确认后重启）；rstWrap 的点外部 pointerdown 对 `rstart` 例外，免得再点一次变成「先关后开」。

### 动画修复（模块 4）

DSH 的 CSS 全经 `<style>` 注入：递归 `deleteRule` 掉 `prefers-reduced-motion: reduce` 规则；chat 包 3 处 `matchMedia` 用包装覆盖 `matches`；懒加载/换肤重建样式靠 `MutationObserver(head)` + 2s 轮询重扫。

### 回合尾改动卡（模块 5）

- 官方卡数据只在 Host 内存，Session 释放即 404；持久的那份在文件工具事件的 `meta.diffs: [{path, oldText, newText}]` 里，随会话日志永久保存（本模块不新增持久化）。
- `ctx.uiConversation.events.register({kind,match,start,update})` + 槽位 `conversation.chat.turnTail`（order 30）。**必须实现 `buildLocationData(context,scope,previous)`** 并满足 `data.kind === scope`、`data.key === kind`、`data.turn` 为安全整数，否则 `turn.data.get(kind)` 恒为 null（0.2.0 的坑）；状态未变时返回 `previous` 本身以避免重发布。
- `tool/ptc-dispatch` 没有 `turn` 字段：用 `tool/call` 建 `rootCallId → turn` 映射挂回去。
- 补位条件：`configForms.developerTools.enabled`（「显示编码工具视图」）为假**或**该回合无 `workspace/changes` 公告 → 直接补位；两者都成立才探测 `api/changes.summary`，200 让位、只有 404 才画，其它状态不画。探测结果只在本次连接内缓存。

### 官方改动卡数据适配层（模块 5b）

- 包装 `window.fetch`，只对索引里的 `(sessionId, seq)` 喂 summary/diff，其余透传；坐标必须在卡片**渲染期**登记（官方请求在 useEffect 里发，effect 里登记就是竞态）。
- 活会话先走官方原路，404 才重建；turn 取 slot props 的 `owner.turn.turn`，取不到不拦。
- 补位 diff **逐段成 hunk**（一个 `meta.diff` 一段），新侧找「连续相同的最长非空区间」锚定：≥3 行；失败再退化到「2 行且首行 ≥8 字符」「1 行且 ≥24 字符且全文件唯一」；仍失败标「（片段内行号）」，绝不猜第 1 行。旧行号是推算值。
- `changes.open`（打开 / 显示位置 / 打开方式）同样先官方、404 才由 host 复用官方 `dsh-native-command` 补位。数据只含文件工具改动，按净变化计。
- 自画卡骨架照官方：60px 卡头 + 40×40 图标 + 统计；类名从 `ChangedFiles.module.css` 运行时取 hash 前缀，读不到退回内置近似样式。

### 改动审查默认单栏（模块 8）

官方新标签写死 `split:true`，且 store 私有。做法：`MutationObserver` 盯 `[data-changes-review]`，新标签仍是 `split` 就点一次官方切换按钮 `[data-review-tool="split"]`，用 `data-dshuiw-unified` 防重复，`150ms × 4` 重试应付外层先挂。开关 `dshuiw.reviewUnified`。

### 分叉跟随 / 运行中置顶（模块 9 / 13）

- fork 子会话 header **不带** `parentSession`（只有 subagent 有）→ 包装 `sessions.fork` 记录 parent→child（localStorage，上限 500）；记录丢失时按标题「父标题 (n)」补推断。
- **关键结论**：手动排序的界面顺序来自客户端视图缓存 `sessionOrderByAccount`（`dsh.workspace.view.v5`），不是服务端 `workspace.sessionIds`；服务端 `insertSessionBefore()` 改完界面不动。
- 写缓存：`ctx.inject(["uiWorkspace"])` → `uiWorkspace.view.setSessionOrder(key, order, initialOrders)`。`initialOrders` 必须传**当前已保存的 sessionOrderByAccount**（该 action 会整体 `Object.assign`，传服务端顺序会把其它工作区一起重置）。编辑采用最小改动：只挪父会话名下的分叉，其它不动；新分叉强制加入；用 `lastWritten` 比对判断缓存是否被用户拖过。
- 「按更新时间」模式靠派生快照微调子 `updatedAt`（父 − 0.001×序号，链式递归、防环、父缺失跳过）。服务端 `insertSessionBefore` 仅作兜底。
- 启动只统计、不批量重排（会覆盖用户手动顺序）。运行中置顶：每 1.2s 查 `running`，把运行中的会话挪到组内最前；**结束后留在原位，不回落**（`runHome` 机制已删）。面板开关 `dshuiw.runningPin`。
- **不要用 DOM 搬行**：会破坏 React 节点假设（归档失效、菜单点不动）。

### 插件详情页（模块 14 / 15）

- 官方组件行右侧的开关是**启用/停用该 loader 条目**。组件行只适合“宿主侧可插拔模块”：浏览器半区只挂在**包名那条 row** 上，兄弟条目被禁用时 client bundle 不会卸载，对纯前端功能没有原生开关效果。
- **不要用 `remote.pluginInventory` 读开关**：浏览器端 `ctx.inject` 的回调在依赖就绪后不补发，`pickService` 拿不到服务。
- 功能开关改为**插件配置**：host 提供 `GET/POST /api/ui-tweaks/prefs`，存 `profiles/<profile>/ui-tweaks/prefs.json`；客户端每 2.5 秒读一次。默认值：`{order:{enabled:true,forkFollow:true,pinRunning:true}, ui:{configOnTop:true}}`。
- 配置区 UI 由本插件注册到官方 `plugins.bundle.config` 槽（`key` 必须是包名，插件页才认为 `configured`），用 React 渲染三个开关；改动立即本地生效并 POST 回 host。
- 插件列表排序：`ui.pluginListSort`（默认开）。插件管理页每个 `ul[class*="cards"]` 里的 `li` 按 `data-plugin-package` / `data-plugin-item` 排序，只写 `style.order`，不动 DOM（React 安全）；即时生效。
- 其它功能开关：`prefs.features`（9 个布尔）由配置面板写入；启动时客户端从 `localStorage["dshuiw.features"]` 同步镜像读取并决定是否 `guard()` 安装对应模块——这些是注入式补丁，运行中卸载会破坏 React，所以改动后需重启生效。
- 排序增强三项：`order.enabled` =「手动排序 + 当前会话置顶」（关 = 不再写顺序，且只在本次运行曾开启过时回切一次官方 `updated`，切前备份到 `dshuiw.orderBackup`）；`order.forkFollow` 分叉跟随（独立，关掉手动排序后走 `updatedAt` 派生）；`ui.configOnTop` 配置区置顶。`order.pinRunning` 与 `order.enabled` 由同一开关同写。
- 配置区置顶与「隐藏自身组件行」对**所有**包详情页生效（`[data-plugin-detail]`），只把「组件区提前」保留给本插件（避免改别人布局）。
- 「包含的组件」和「配置区」默认都排在 README 之后。两者都是 `detailSections` 的 flex 子项，用 `order` 提上去：组件区 `order:-1`，配置区 `order:-2`（由 `ui.configOnTop` 控制是否加这条规则）；不搬 DOM。
- 工作区行没有官方 action 槽（`Slots.listSubTree` 里只有 `sidebar.session.*`，没有 workspace 级）。顺序重置按钮因此是**往 `[data-row-key^="workspace:"]` 的 `rowActions` 里插一个叶子 `<span>`**：不动任何 React 管理的节点，`MutationObserver` 在重渲染后补回；点击 `stopPropagation` 避免折叠工作区。

### 一次全展开（模块 12）

官方「展开其余 N 个」每次固定 +5（`SESSION_WATERMARK_BASE`），收起才一次全收。捕获阶段拦 `click`（Shift）/`dblclick`，对 `[data-row-key^="overflow:"]` 循环点官方按钮直到 `aria-expanded="true"`（上限 80 次）；只替用户多点几下，不碰 DOM/数据。

### 窗口位置与侧边栏宽度记忆（模块 6 + 10）

布局 store 是 transient（`sidebar:280`、`rightbar:null`，首次按视口 45%，300~70% clamp），`ctx.layout` 没有写接口。做法：对 `<div data-side="rightbar">` 派发合成 `pointerdown/move/up` 走官方路径；宽度从帧根节点 inline style 的第三轨回读。两个坑：`setPointerCapture` 对不存在的 pointerId 会抛（需临时 try/catch 包装）；move 与 up 必须隔至少一帧（32ms + 48ms）。只在真拖时记录，`MutationObserver` 盯 style 下一帧对齐以消除弹回。

### 侧栏「更多」折叠记忆（模块 11）

官方 `createPanelPins()` 纯内存。做法：侧栏一行两个 button（面板名 / 「取消固定」+面板名），用**互为子串**判定（不写死语言）；点第二个即收起并记 `dshuiw.foldedPanels`，启动后 1.2s/3s/6s 重放（幂等）；在「更多」菜单点图钉固定回来时删记录。侧栏收起成图标条时行里没有按钮，那次启动不重放。

### 窗口记忆（模块 6，仅 host 半区；与栏宽共用 features.layoutMemory 开关）

- 官方主窗口无持久化，渲染层隔离 → 进程外方案：host spawn 隐藏 PowerShell（`lib/window-helper.ps1`），Win32 互操作来自预编译 `window-helper.dll`（PowerShell 内 `Assembly.Load(byte[])` 字节流加载，避免云盘 `0x80131515`）。
- 找宿主：进程链四层全叫 `DeepSeek Harness.exe`，必须**沿父链走到最后一个同名进程**（ntdll + .NET，不用 WMI）。
- 归位用「隐藏 → 移动 → 显示」三明治；最小化窗口用 `GetWindowPlacement.rcNormalPosition`（`GetWindowRect` 返回 -32000 会误判窗口消失）。
- 识别窗口：宿主 PID 顶层窗口 + `Chrome_WidgetWin_1` + `WS_THICKFRAME` + ≥400×300 取最大。1s 一拍、按值签名比对、原子写；恢复前 `MonitorFromRect` 校验仍在显示器上。
- **两个 helper 文件必须纯 ASCII**（PS 5.1 对无 BOM 脚本按 ANSI 解析，中文注释会吞换行）；看门狗盯运行时可执行与 Electron 主进程 PID；状态在 profile `ui-tweaks/`，删 `window-state.json` 即重置。
- 360 报「PowerShell 执行攻击命令」是误报，不要靠改参数绕。

### 立即重启（模块 7）

- `GET /restart` 只读方案 → 确认 → `POST` 才执行；非回环 403。
- 四种模式（`planRestart` 纯函数）：
  - `app`（桌面客户端，0.5.7 起）：`POST` 后起 detached 助手 `lib/restart-helper.cjs`（`process.execPath` + Node 模式，job 走 argv），host **自己不退出**；助手等 1.5s → `taskkill /PID <Electron 主进程(process.ppid)> /F`（只按 PID，**不带 `/T`**——助手是 host 的子进程，`/T` 会把它自己带走）→ 等 host 随 IPC 断开自退（最多 15s，退不了就 `taskkill /PID <hostPid> /F`）→ 按镜像名清掉剩余同 exe 进程（tasklist CSV，排除助手自己）→ 用原 exe、无参数、去掉 `ELECTRON_RUN_AS_NODE` / `DSH_DESKTOP_NODE_EXECUTABLE` 的干净环境 detached 重新拉起。日志写 `ui-tweaks-restart.log`，前缀 `[desktop-restart-helper:pid]`。
  - `shell`：桌面客户端但助手起不来（`startDesktopRestartHelper` 返回 false / 抛错）→ 回退旧流程：0.4s 后退出，由外壳弹官方「应用无法启动或已意外停止」对话框，在其中点「重启」。
  - `relaunch`：TTY 里的 dsh → detached 助手按原命令行重拉，剔除 `--inspect*`；起不了助手退 `manual`。
  - `manual`：无 TTY/被监督 → 不给重启按钮。
- 真机确认（2026-12-20）：简单 detached 助手可行 —— 日志 `start → kill main … taskkill exit 0 → relaunch spawned pid=… → relaunch alive=true`，整个应用自动回来。Electron 主进程与 host 都在 Windows job 对象里（`IsProcessInJob=true`），但该 job 不是 kill-on-close，助手没被连坐；若将来官方改成 kill-on-close（日志停在 `kill main` 之后、没有 `relaunch spawned`），再按 Fyue7 的办法用 schtasks/WMI 在 job 外建一次性任务 + wscript 隐藏启动。
- 执行前并行读会话运行态，三类结果都落同一确认面板；任何情况都要用户确认。确认后页面蒙皮 + `inert` + 锁滚动键。
- 弹窗定位 `placeNear()`：贴按钮、优先下方、放不下翻上方；宽度/高度用 `getBoundingClientRect` 实测（Shadow DOM 没有官方 box-sizing 复位）。

### 中文输入法选区修复（模块 19，`features.imeSelectionFix`）

- 现象（DSH 0.3.0-rc.4 / Lexical 0.49.0）：在对话输入框里选中文字、直接用中文输入法打字，有概率连带吞掉选中内容后面一截（大约等于选区长度）；英文直接打字不复现。
- 输入框是 Lexical 0.49.0 的 contenteditable（`dsh-client-ui-conversation` 的 `[data-composer-input]`）。非折叠选区开始时 Lexical 会在 `compositionstart` 里插 `COMPOSITION_START_CHAR` 零宽字符，浏览器还会按旧选区做 `deleteByComposition` —— 两次删除叠加。官方包不能改（升级 Lexical 是上游的事；0.50–0.54 的 changelog 里没看到这一场景的修复）。
- 三轮真机实测：0.5.3（keydown 229 时预删选区）无效——搜狗常常**不发 keydown 229** 就直接 `compositionstart`（微软拼音会发，而微软拼音本来正常）；0.5.5（compositionstart 捕获时先 `execCommand('delete')` 预删选区）也无效——搜狗仍按旧选区再替换一次（5 → 删 2 剩 3 → 又被替换掉 2 字，最终 4 字 + ZW），说明它的组字区间在 `compositionstart` 时已经定死，之后再改 DOM 只会错位。
- 0.5.6 的绕法：`document` 捕获阶段的 `compositionstart`，选区非折叠且落在 `[data-composer-input]` 内 → `event.stopImmediatePropagation()`，不让 Lexical 的 root 监听收到这次事件。`$handleCompositionStart` 就不会为「非折叠选区」发 `CONTROLLED_TEXT_INSERTION_COMMAND(COMPOSITION_START_CHAR)` 把选区换成零宽字符；由浏览器原生完成「替换选区」。Lexical 随后靠 `input`（`$updateSelectedTextFromDOM`）与 `compositionend`（`$onCompositionEndImpl` 末尾总会 `$updateSelectedTextFromDOM(true, …)`，即使 compositionKey 为 null）同步，并在收尾时清掉零宽字符。普通折叠光标下的组字照旧走 Lexical 原路（不拦）。
- 只读依赖：`data-composer-input` 这个官方 DOM 属性（`ComposerContentEditable.tsx` 的 data 属性）——上游改名后本修复静默失效（不破坏输入）；顶层假设是 Lexical 0.49 的 `$handleCompositionStart` 在非折叠选区分支的行为（`LexicalEvents.ts`，0.54 仍未改）以及 `onCompositionEnd` 的收尾同步。
- 已知取舍：拦下 `compositionstart` 后，DSH 自己在 root 上的 composition 监听（keymap.ts 的 composing 标志 / `data-composer-composing` 属性）也收不到 start（它和 Lexical 都挂在 root 冒泡阶段）；compositionend 仍会到。组字期间占位符抑制可能少一块；Enter/Space 守卫靠 `event.isComposing || keyCode === 229` 仍成立。textarea 型输入不受此问题影响，所以只作用于 composer。
- 验证限制：CDP `Input.imeSetComposition` 的合成路径复刻不出这个偶发 bug，自动化只能证明「绕过后的输入结果正确」；是否真的修好要 Windows 真机中文输入法复测。
- 真机诊断（0.5.4）：`installImeSelectionFix` 在 composer 内记录 `keydown` / `composition*` / `beforeinput` / `input` / `acted` 事件序列（keyCode、isComposing、inputType、data、选区文本与草稿长度），最后事件后空闲 800ms 以 tag **`ime-trace`** 上送 `client-log`；组字前最近 8 次 composer keydown 也一并带上（不要求 keyCode 是 229）。

### 内置全文会话搜索（模块 18，`features.globalSearchShortcut`）

- v0.6.0 起自研。命令仍是 `ui-tweaks.global-search`，默认只在 desktop 三平台绑 Ctrl+Shift+F（`regions: page/editable`）；快捷键服务晚就绪时仍用 inject + 轮询兜底。
- 数据通路：客户端面板 → `POST /api/ui-tweaks/search {query, offset, sessionIds?}`（回环、仅 POST、0.7.0 起 body 上限 256KB 以容纳多选 id 数组）→ `lib/search.js` 的 `searchSavedSessions` → 官方 `sessionQuery` 的**公开读方法**：`listSessions()`（候选：有字符串 cwd、`origin !== 'subagent'`，并按 `workspaceRegistry.archivedSessionIds` 排除归档）→ `readTitle()`（缺则 `readTitleSnapshot()`；标题命中）→ `filterEvents(id, [{kind:'type',values:['user/message','assistant/message']},{kind:'text',text:query}])`（正文命中 + 摘要）。不读数据库/日志、不建索引、不需要 FTS 后端、不落盘、不写日志。
- 语义：与官方 `compileSessionTextFilter` 同——查询整串按空白切词后作为**字面量**匹配（元字符转义），词间 `\s+`，`iu` 大小写不敏感；不是任意顺序多词、不是正则/模糊。用户消息接受 `current`/`shadowed`；助手消息只接受 `current`（排除重试留下的旧回复）。摘要把空白折成单空格并回传 `hlStart/hlEnd` 给面板画 `<mark>`。`readTitle` 的三种形状都容忍。
- 预算与状态：单页最多 40 条；每个候选人之前检查 1.5s 软时间预算、`signal`；没扫完/结果满都返回 `{scanned,total,hasMore,truncated,budgetHit,partial,complete}`，面板给「继续搜索」（带 `offset=scanned` 再请求；候选每次重列，期间变化允许轻微漂移）。单会话 `readTitle`/`filterEvents` 抛错只计入 `failed`（面板说「N 个会话读取失败，结果可能不全」）；`listSessions` 抛错 → `list-failed`；查询 trim 后 1..200 个 UTF-16 单元，空/超长 → `invalid-query`（400）。没有 `sessionQuery` 或缺 `listSessions`/`filterEvents`/`readTitle` 任一 → `unavailable`（200 + ok:false；面板显示「搜索不可用」，其它模块照常）。
- 能力探测与解耦：不按版本号判断，host 在每次请求时 `ctx.get('sessionQuery')` 并 `typeof` 检查；`workspaceRegistry` 取不到就不排除归档。返回值只用普通 JSON；客户端 `seq` 递增丢弃晚到的旧回包；`res.on('close')` 时 abort（`AbortController` 传给 `listSessions`/`readTitle`；`filterEvents` 官方签名没有 signal，超大单个会话的这次调用无法瞬时打断，只在会话之间检查预算/取消）。查询不持久化，只记住本次页面内存的 `lastQuery`。
- 界面（原生 DOM，无 React）：`dshuiw-sr-*` 样式（深浅按页面背景亮度 `themeOf()`），输入框 autofocus，Enter 提交，Esc 关，点遮罩关，关闭后把焦点还给打开前的元素；状态区分别呈现：进行中 / 有结果（数量、已扫 x/y）/ 部分（失败数、未扫完）/ 无结果 / 不可用 / 失败 / 超时。点结果调 `uiWorkspace.openSession(sessionId)`（先 `rootCtx.get('uiWorkspace')`，再 `uiWorkspaceService` 兜底）；失败时面板内提示「打不开会话：当前 DSH 未提供 uiWorkspace.openSession」，不静默吞。
- 只读依赖与失败面：`sessionQuery`（listSessions / readTitle 或 readTitleSnapshot / filterEvents）、`workspaceRegistry.archivedSessionIds`、`uiWorkspace.openSession`、`shortcuts`；官方改方法名/签名或去掉任一服务 → 对应功能降级为可读提示（不抛到 apply 外面）；模块由 `guard("global-search-shortcut", …)` 独立包住，`onDispose` 清掉轮询、已注册命令、打开的面板、CSS。
- 已知限制：搜 `title / prompt / response / thinking / tool-call`（与官方侧边栏一致；不搜 tool-result、子代理、附件文字）；归档默认排除；大历史要「继续搜索」；点正文命中的结果会打开会话、按需加载历史并滚动到命中处、短暂高亮（~8s）；标题命中只开会话；拿不到轮次或目标行时不滚；不提供多词任意顺序/正则/模糊/拼音。

### 点搜索结果定位到命中处（未发版，验收通过后随 0.7.2 发）

- 背景：官方侧边栏搜索结果点击也只 `uiWorkspace.openSession`（不定位）；官方 `sessionSearch` 每条命中带 `match.seq`（事件日志序号；title 命中为 null）与 `match.field`。`lib/search.js` 两条路径的 item 都透传 `seq` / `field`（索引路径取 `match.seq` / `match.field`，缺失为 `null` / `""`；扫描路径取 `bodyDoc.seq`，field 按 title / user-message→prompt / assistant-message→response 归类）。
- 客户端（模块 18，`startHitJump` 开头的一串 `hit*` 函数；全 setTimeout 轮询，无 rAF / Promise / async）：点结果 → `openSessionInUi` → `closeSearch` → `seq` 不是有限数字则止（标题命中只开会话）→ 等 `sessions.binding(sid).session` 的 `openState === 'open' && !loadingOlder`（6s）→ 等 `[data-conversation-content][data-conversation-session=sid]`（3s）→ `turnOutline` 投影取最后一个 `entry.seq <= seq` 的 turn（`session.projections.get('turnOutline')`，不行时 `faceOf().getSnapshot()`；拿不到为 null）。
- 脱开「跟随尾部」：若 `floor - scrollTop ∈ [0,25]`，先持 `historyShield("search-hit")` 盾把 `scrollTop` 上挪 40px、等 650ms（DSH 的 ChatReading 500ms 采样才把 followingTail 置 false；不脱开，loadThrough/展开内容触发的 onResize→followTail 会把视图拽回底）。不在底部不花这 650ms。
- `hasMore` 时调一次 `session.loadThrough(seq)`（它自己负责翻页），每 50ms 轮询 `[data-chat-turn="N"][data-chat-flow-kind]` 出现，6s 超时；等不到就停住不动。
- `locateHit`：按 `field` 筛 `data-chat-flow-kind`（response = assistant-step 且 group-part 为 "" 或 response；thinking = assistant-step + group-part=reasoning；prompt = user/steering；tool-call = tool-call），TreeWalker 找文本（整串空白灵活优先，再逐词），跳过按钮/aria-hidden/.katex-mathml 等；整轮找不到文字则落该轮首行；turn 为 null 时**不扫全会话、不滚**（宁可不动）。
- 滚动：`hidden` 祖先派发 `beforematch` 展开折叠（官方 useSearchableHidden），等行有宽高后按 Range 矩形居中（高命中放上 1/4 处）写 `scrollTop`（持盾，写完 800ms 释放）；`CSS.highlights` 层 `dshuiw-hit`（`ensureCss` 里一行 `::highlight(dshuiw-hit)`）高亮 8s 后删。模块 18 的 `onDispose` 里 token++、清定时器、删高亮、释放盾。
- 降级：sessions 服务缺失/拿不到 binding 直接不跳；loadThrough 不可用则只在已渲染内容里找；任何一步失败都安静停在会话里，不弹提示。旧 host（item 无 seq）行为不变：只开会话。
- 验证状态：离线单测 11/11（`lib/search.js` 桩测试：索引 response `seq=12027/field=response`、title `seq=null/field=title`；扫描正文 `seq=42/field=response`、仅标题 `seq=null/field=title`）；**真机 UI 未验**（需完全重启 DSH 后点结果实测）。

### 搜索面板「选会话」多选下拉（0.7.0，模块 18 内）

- 候选：新增 `GET /api/ui-tweaks/search-sessions`（回环、仅 GET）→ `lib/search.js` 的 `listSearchCandidates(service, {archivedIds, signal})`：复用 `buildSearchCandidateIds`（与搜索同一候选/顺序/归档规则）→ `readTitleSnapshots(ids, signal)`（逐条 fulfilled/rejected，rejected 的标题留空，前端显示「（未命名会话）」）；无此方法或批量抛错时逐个 `readTitleFor` 兜底。不因单个标题失败丢候选。
- **空白会话过滤（0.7.0 追加）**：`buildSearchCandidateIds(records, archivedIds, projections)` 多接一个 `sessionProjections` 服务，用官方 `getProjectionsFromCache(header, ["sessionListMetadata"])` 零 I/O 读 `blank`，`blank === true` 的会话（建了没用过：0 回合、无标题）直接不进候选——它们永远不可能命中，还会在下拉里显示成「（未命名会话）」。服务缺失 / 该会话还没有缓存行 / 键没注册时 `listMetadataOf` 返回 null，**不过滤**（宁可多列，不可漏搜）。搜索路由与候选路由共用同一规则，所以「全部（N）」与搜索的 `total` 一致。
- 搜索白名单：`searchSavedSessions` 的 `opts.sessionIds` 是可选数组（空数组合法 → 0 候选；非数组忽略 → 全部，兼容旧客户端）；在候选集上按 Set 过滤，`total` 是选中候选数，`offset` 在选中范围内续扫。未知 id 被忽略。旧 8KB `readJsonBody` 改成可选第三参 `maxBytes`，搜索路由传 256KB，其它路由仍 8KB。
- 客户端：打开面板时异步 GET 候选（可 abort；`candSeq` 防晚到）；状态 `sessions/selected/cand*` 都在 `st` 内，关闭即丢。按钮 `会话：加载中…` / `会话：全部（N）▾` / `会话：已选 k / N ▾` / `会话：未选（0 / N）▾` / `会话：全部（列表不可用）`（失败不阻塞搜索，按全部候选继续）。下拉（锚在 filter 行上、`hidden` 切换、点外面关）里是 `全选` checkbox（支持 indeterminate）+ 计数 + 标题 checkbox 列表；默认全选。
- `pickAll` 变更：选中 → 全选；未选 → 清空；任何勾选变化走 `markRangeChanged`：递增 `seq`、abort 当前搜索、清空已有结果和分页，若之前搜过/在搜 → 状态「会话范围已改，按 Enter 重新搜索。」（不每勾一下自动重搜）。`startSearch`：全选/未加载 → 不传 `sessionIds`（=全部）；部分选中 → 传数组；0 个 → 面板提示「请至少选择一个会话」不发请求。
- 验证：离线 `dsh-070-search-test.cjs` 13 条（候选过滤/批量标题/兜底/错误/白名单/空数组/未知 id/兼容无 sessionIds）。真机 UI 用 fetch 打桩（运行中的 host 尚未重载新路由）验过：默认全选 2/2、取消 →「已选 1 / 2」、搜索请求带 `sessionIds:["session-aaa"]`、全选切换清结果并提示、清空后不发请求提示至少要选一个。**真实 `/search-sessions` 路由与真实 sessionIds 过滤待 DSH 重启后验收**。
- 真机（0.7.0，重启后真实路由）：`/api/ui-tweaks/search-sessions` 返回 36 个候选（32 个有标题，未命名的显示「（未命名会话）」）；面板默认「会话：全部（36）」、下拉 36 项全勾；取消 1 个 → 「已选 35 / 36」，搜索状态显示「已扫描 7 / 35 个会话」（`total` 随选择变化）；全选/清空切换会清掉旧结果并提示「会话范围已改，按 Enter 重新搜索。」；0 选时提示「请至少选择一个会话」且不发请求。下拉位置：`document.body` 下 `position:fixed`，实测 rect 202→492（290px 高、654 宽、36 项）完整可见，不再被对话框裁切；提交搜索时自动收起。

### i18n（2026-12-28，已完成）

- **接入方式**：DSH 官方 `ctx.locale` 服务。`ctx.inject(["locale"], scope => ...)` 拿服务（`scope.locale` 直接是 LocaleRuntime 实例，无包装）；`locale.register("uiTweaks", DICT)` 注册词典；`locale.bind("uiTweaks")` 得到 `t()`。
- **API 硬约束（读 `@deepseek-ai/dsh-client-locale` 源码实证）**：
  - 词典 key 是**扁平 dotted string**，**不支持嵌套对象**（`lookup` 一次直取 `dict[locale][key]`）。
  - 插值**只支持 `{name}` 占位符**（正则 `/\{(\w+)\}/g`），不支持 `t("x", name)` 单参形式。
  - 缺 key 回退链：**当前语言 → en → key 字符串本身**。**zh 不兜底**，所以 zh 必须自己注册完整。
  - 语言列表内建只有 zh / en；用户切语言走 `locale.setLocale` → `publish` → `emit("locale/change")` + 通知 `subscribe`。
- **包装函数 `tr(key, fallback, params)`**：T（bind 结果）未就绪、或返回 key 本身时，返回 fallback（调用方传原中文串）。**所以 locale 服务缺失时界面完全不变**。
- **词典内联**：`var DICT = { zh: {...}, en: {...} }` 直接写在 `lib/client.js` 里。原因：本插件无构建步骤、靠 `window.__ModuleLoader__` 装载，`require("./locale/zh.json")` 不可靠。
- **语言切换重画**：命令式 DOM 面板不会像 React 那样自动重渲染，所以需要 `locale.subscribe` → 遍历 `localeRerenderers` 手动重画。已注册的模块：Ctrl+F 查找条、路径选择器（打开时注册、关闭时 splice 移除）。配置面板每次打开重新渲染，无需注册。
- **体积代价（实测）**：`lib/client.js` 463,362 → 523,900 字节（+13.06%），gzip 142,860 → 160,289（+12.20%），npm packed 256,478 字节。DICT 占文件 7.03%（293 key / 36,851 字节）。
- **未翻译（有意）**：`console.warn` / `console.error` / `presetWarn` / 诊断日志 / `]` 前缀的 fork-order 输出 —— 不面向用户。
- **踩过的坑（勿重犯）**：
  1. **批量替换会污染 DICT**：如果某个中文字符串恰好也是 DICT 里某个条目的值（如 `"插件更新检查"`），批量替换会把 DICT 的值改成 `tr(...)` 调用。**替换时必须先算好 DICT 区间并跳过它。**
  2. **HTML 模板字符串会被破坏**：`title="..."><span>手动更新</span>` 这种模板片段不能用 `tr()` 包裹整个片段，要改成 `"<span>" + tr("key", "手动更新") + "</span>"`。
  3. **同一 key 不能有两个不同 fallback**：`tr("x", "A")` 与 `tr("x", "B")` 会导致 fallback 校验失败，必须拆成两个 key（如 `m3.title` / `m3.titleShort`）。
  4. **行尾必须是 LF**：用 `git show` 取回文件时可能变成 CRLF，导致基于 `\n` 的正则匹配失败。

### 当前会话查找 Ctrl+F（模块 20，`features.inConversationFind`，v0.7.0）

- 注册方式：`installFindInSession(rootCtx)`；在 `document` capture `keydown` 上自己拦截 Ctrl/Cmd+F（`!alt/!shift/!composing`，且当前存在可见 `[data-conversation-content][data-conversation-session]`，且 `.dshuiw-sr-mask`/`.dshuiw-mask` 不存在；`preventDefault + stopImmediatePropagation`）。Esc 在 document capture 统一关（焦点不在输入框也有效）。`onDispose` 去掉 keydown、关条、清高亮、删 `<style id="dshuiw-find-css">`。
- 当前会话 id：读可见对话根元素的官方 data 属性 `data-conversation-session`（不读 localStorage），用于按会话记住范围档（`localStorage["dshuiw-find-scope"]`）与切会话自动关条。`sessions` 服务经 `rootCtx.inject(["sessions"], …)` 拿，`sessions.binding(id).session.loadOlder()` 可用。
- 状态/两档：`loaded`（已加载）/ `page`（单次加载，默认）；`lastFindScope` 只在本次页面内存记住；旧值 `full` 读到时落回 `page`。`recompute` 只做 DOM 侧（收集命中/高亮/计数），`runFind` 重算并定位第一处；`page` 档在**第一处**（`active <= 0`）或没有命中时点「上一个」（▲，`moveMatch(st,-1)`）→ `loadOnePage()`：`sess.loadOlder()` **只加载一页**，等 `scrollHeight` 变高（最多 20 帧）后 recompute，落在新页里最靠近原来那处（n/n+5）。**不再有查找条里的「加载更早」按钮**（2026-12-28 曾整体删除范围档与 loadOnePage，用户随即要求恢复范围选择 —— 恢复两档与按 ▲ 加载一页，按钮保持删除）。
- 查找条布局：两行，上行搜索框 + 关闭，下行计数（flex 占满、超长省略）+ ▲ + ▼ + 范围下拉（`loaded:已加载` / `page:单次加载`）。**没有「加载更早」按钮**（用户明确不要）。
- 计数口径：按当前 DOM 计数（`X / N`、`无结果`）；`page` 档后缀「（已加载）」，无命中显示 `0 / 0（已加载）` 并在 title 提示按「上一个」加载；上限 1000 个命中（超出显示 `+`）。
- DOM 查找：对 `[data-conversation-content]` 做 TreeWalker(SHOW_TEXT)，跳过 `script/style/noscript/textarea/select/button/[role=button]/[aria-hidden=true]/.katex-mathml/.sr-only/[data-find-skip]` 的文本节点；字面转义、`giu`（大小写不敏感）；比较文本长度做廉价预筛；**不调用 getClientRects()**（每个文本节点一次布局查询，大会话里几万次强制布局 → 卡顿）。高亮：CSS Custom Highlight API，两层 `dshuiw-find`/`dshuiw-find-active`，`paintMatches` 用 `highlightKey()` 缓存（命中数 + 首尾位置 + active 没变就跳过重建）；`MutationObserver` 只监听 `childList`（不监听 characterData），400ms 去抖后 recompute；input 200ms 防抖；Enter/Shift+Enter/▲/▼ 循环切换。
- 定位：按 `Range.getBoundingClientRect()` 算 `scrollTop` 居中；`scrollStep` 等布局稳定、舒适区（上下各留 40px）内不滚、只纠偏最多 2 次；程序化写 `scrollTop` 前调 `shieldAutoLoad(true/false)`（临时覆盖 `[data-chat-history].getBoundingClientRect` 800ms，避开 DSH 500ms 抽样）。`shieldAutoLoad` 与滚动条各自独立闭包，不能跨模块引用。
- 只读依赖 / 降级：`sessions.binding(id).session.loadOlder()`、`[data-conversation-content][data-conversation-session]`。缺服务/加载失败 → `loadFailed`，计数区显示「加载失败」；切会话自动关闭条；不改其它模块。
- 已知限制：`单次加载` 每次按 ▲ 只加载一页（没有「加载更早」按钮；命中很多且分布很散时要多按几次）；只作用于当前已加载 DOM；搜的是加载后的**渲染文本**，不是保存原文（Markdown 标记、被折叠隐藏的思考/工具/部分内容不会按原文搜到/高亮）；不搜侧栏设置；上限 1000 命中；浏览器不支持 CSS Highlights 时无高亮；只对当前可见 `main` 对话容器。
- **已移除（2026-12-28）**：①「完整会话」档及整套宿主查询链路（`POST /api/ui-tweaks/session-find`、`lib/search.js` 的 `findInSession`、`loadThrough`、`waitForFullSettle`、`holdFollowing`/`releaseFollowing`、`fullNavToken`、宿主总数显示）；②查找条的「加载更早」按钮（`moreBtn`、`updateMoreBtn`）—— 用户明确问「加载更早的按钮何意味？什么时候让你加了？」。曾一并删掉范围档/`loadOnePage`/`sessions` 注入，用户随后追问「选择范围模式咋没了？之前不是还有已加载和单次加载两个模式吗？」→ 已恢复两档与按 ▲ 加载一页，仅去掉按钮。
## 验证手法

1. 求值 `sr.innerHTML` 里那段 `<style>`，用真实 CSS + 手写 markup 在无头 Edge 里量间距；
2. 无头 Edge 必须**每次唯一 user-data-dir**（否则会移交旧实例、页面不加载），页面自己 `fetch("/report")` POST 回来（该环境 `--dump-dom` 不可靠）；
3. `.why` 是 `white-space:pre-wrap`，markup 必须紧凑拼接，否则量出的间距全假；
4. 服务/纯函数优先写离线单测（真 client.js + 桩），比真机重启快得多。

## 版本要点

- 0.1.3 / 0.1.4：`installBundle` 终态读 `value`；取消不清队列；`checkNow` 回填 busy。
- 0.1.5：cooling + 豁免表归并器；0.1.6：窗口记忆、强制更新、到期重查；0.1.7：立即重启、兼容门禁；0.1.8：弹窗定位实测、键盘与焦点。
- 0.2.0 / 0.2.1：回合尾补位卡 + 数据适配层（`buildLocationData` 必须实现）。
- 0.2.2：看门狗按进度、unknown 复查装回、请求超时、`yamlScalar`、豁免到期清理、面板滚动条。
- 0.2.3：自更新改走 CLI；审查默认单栏。0.2.4：适配层「先官方、404 才补位」+ 行号对齐 + 预检来源。
- 0.2.5：逐段 hunk；0.2.6：标签统一 4 汉字；0.2.7：路径守卫、坐标上限、packument 缓存、合成 seq。
- 0.2.8：锚点自适应退化、卡片头部背景、类名提取重试；0.2.9：分叉跟随（视图缓存写入；DOM 方案废弃）。
- 0.3.0：右侧栏宽度 / 侧栏折叠记忆；0.3.1：一次全展开、运行中置顶；0.3.2：置顶开关、版本门禁收紧到 `<0.3.0`。
- 0.3.3：`features/running-pin` 独立组件（空 Host 模块 + 自己的 locale，客户端按条目 enabled 门控）；主组件仍用包根 specifier（子路径会导致客户端 bundle 不加载）；整包描述同步更新。
- 0.3.4：排序增强改为插件配置（`plugins.bundle.config` 槽 + `profiles/<profile>/ui-tweaks/prefs.json`），三个开关：手动排序 + 当前会话置顶 / 分叉跟随 / 配置区置顶；服务改用 `ctx.get` 惰性解析；关闭前备份手动顺序；客户端诊断落盘 `profiles/<profile>/ui-tweaks/client-log.jsonl`。
- 0.3.5：配置区置顶与「隐藏自身组件行」扩展到所有插件页；插件管理页列表可按字典序（`ui.pluginListSort`）；README 精简。
- 0.3.6：窗口记忆与右侧栏宽度记忆合并为一个开关「窗口位置与侧边栏宽度记忆」（`features.layoutMemory`，host 与客户端共用；关掉后 host 不再拉起窗口 helper）；「插件页整理」拆成 `ui.configOnTop` 与 `ui.hideSelfRow` 两个开关；README 同步。
- 0.3.7：修复「最大化退出、重启后变窗口」：宿主恢复后 DSH 可能又套用自己的 placement，窗口 helper 现在在恢复后 20 秒内持续核对并重新套用保存的状态（期间不落盘，避免把过渡态写成新状态）；REAME 无变化。
- 0.4.0：应用内路径选择器（`window.__DSHUIW_PICK__` + host `GET /list-dir`，文件/目录两种模式、按扩展名过滤）；开关 `features.pathPicker`（默认开，改动后需重启）；文件单击选中，双击或右下角「选择这个文件」确认；宿主对非 JSON 响应给出可操作提示。
- 0.4.1：路径选择器选文件与选目录共用「上次位置」。
- 0.4.3：拖动调宽条发涩 —— 把我们自己的周期性开销压下去：动画修复的全表 CSSOM 遍历由 2s 降到「1.5s 只比数量 + 30s 全表」，更新按钮的挂载 observer 合并到 300ms，详情页整理在非插件页直接跳过，对话区滚动条不再在 pointermove 里跑全文档选择器与强制布局（rAF 合并 + 缓存节点 + 常量宽度）。
- 0.4.4：动画修复不再周期性遍历样式表（启动洗一次 + `head` 的 childList/characterData 增量只洗被改动的那张，60s 只比数量兜底）；窗口 helper 改到 `apply()` 最前面拉起、接管旧 helper 的等待 400→120ms；把 `setPointerCapture`/`releasePointerCapture` 的全局包装收窄为「仅合成拖拽期间」，不再影响页面上其它真实拖拽；对话区滚动条增加自检 `__dshuiw.scrollbarPerf()`。
- 0.4.5：模块 17 `width-handle-hover`（`features.handleHover`）——官方只在按住时才更新 `--dsh-width-handle-pointer-y`，悬停时指示线停在上次位置；本模块在 `pointerenter` 缓存 rect、`pointermove` 只做一次减法 + `setProperty`（不读布局），让 hover 阶段也跟随。
- 0.4.6：修复 0.4.4 引入的回归 —— `withCaptureTolerance` 被误放进 `installLayoutMemory` 内部，模块级的 `fireSyntheticPointer` 调用它时抛 ReferenceError 被吞掉，合成拖拽全部静默失败（右侧栏宽度记忆失效）。现已挪回模块级，并在合成 pointerdown 失败时往 layoutLog 记一条 `synthetic-pointer-failed`。
- 0.4.7：模块 18 `global-search-shortcut`（`features.globalSearchShortcut`）——给 `@ryuu-64/dsh-find-all` 注册一个默认绑 Ctrl+Shift+F 的命令，`resolve` 时调它已注册的 `dsh-find-all.search-conversations`（`shortcuts.registry.invoke`）；拿不到就退回点它的侧栏按钮；它没装时返回 pass，不吞按键。README 补「搭配的插件」。**只读依赖**：`@ryuu-64/dsh-find-all` 的命令 id `dsh-find-all.search-conversations`（首选）与它侧栏入口按钮的 aria-label 文案（兜底）；上游改 id 或改文案时表现为“按键无反应”（软失败，不报错）；它没装时命令 resolve 返回 pass，不吞按键。
- 0.4.8：窗口位置要等几秒才生效 —— 日志拆开看：`host found → helper start` 5.1s（单实例认领里的`Test-Path/Get-Content/Set-Content` 在云同步盘上卡住）、`window found → restore` 2.2s（位置已经对了、只差最大化，却仍走 Hide→MoveTo→Maximize→Show 四连，同步打到还在启动的消息循环上）。改法：认领挪到首次还原之后补做；只差最大化时直接 `Maximize` 一次；lock 读写换 `[IO.File]`。另：`.ps1` 源文件必须带 UTF-8 BOM —— PS 5.1 无 BOM 当 ANSI 读，中文注释会吞掉换行导致语法错。
- 置顶时必须**先把 `workspace.sessionIds` 里缺失的成员补进顺序**再判 running：`sessionOrderByAccount` 是旧快照，新建会话不在其中，直接扫会永远 `running: 0`（这是“置顶时灵时不灵”的真凶）。host 启动时会清掉 profile patch 里遗留的 `ui-tweaks-running-pin` override。

- 0.4.9：适配 DSH 0.3.0 —— `pluginManager.listBundles` 改为 1 参（`{ names?: string[] } | undefined`），网关按**实参个数**严格校验，原来 0 实参的写法在 0.3.x 上必抛 `expected 1 argument(s), got 0`：表现为「检查更新」直接红字「读取插件清单失败」（`checkNow` 的 catch），而卸载轮询 `bundleStillListed`、超时复查 `recoverAfterUnknown`、装完回读 `attempt` 三处是静默降级。新增 `callListBundles(pm)` 收敛 4 处调用，运行期探测 arity 并缓存，0.2.x / 0.3.x 共存；`engines.dsh` 放宽到 `>=0.2.0-rc.1 <0.4.0`（0.3.0 的 `listPlugins` / `installBundle` / `removeBundle` / `waitForInstall` / `cancelInstall` 实参个数均已核对仍然匹配）。

- 0.5.0：新增预设「PTC 模式（OPS）」（`id: ptc-ops`，`features.ptcOpsPreset` 默认开）——首次启动用 `configEditor.insert()` 把声明**写进 profile patch**，因此卸载本插件后仍然存在，用户在预设界面可自行删除且不会被写回；定义快照取自本机 0.3.0 内置 ptc 预设 + 一段工具无关的批量调用指导，另存 `profiles/<profile>/ui-tweaks/presets/`。起因：0.3.0 的版本门禁把 dsh-ops 挡下后，本机 62 个会话里有 30 个绑在 `ptc-ops` 上却组不出 agent；dsh-ops 自身也不再兼容，其配置行（`dsh-ops/shell`、`dsh-ops/file`）已从 profile patch 清掉，插件随后卸载。
- 0.5.1：修 0.5.0 更新流程的两处 bug —— ① 版本门禁读不到「只有 `@deepseek-ai/dsh-*` peer、且范围用 `||` 分支」的声明（`dsh-find-all` 就是这样被放行 → 安装器以 `incompatible-version` 拒绝 → 回滚也被拒 → 包被删）；现在按官方同序取全部 `@deepseek-ai/dsh*` peer 并支持 `||`，且判为不满足时 `enqueue` 直接拒绝、不再先卸载。② 回滚/报错消息的异步续体读的是会被下一项覆盖的 `busyBefore/busyLatest`（把同批 dsh-context 的 `0.95.0` 拼成了 find-all 的版本号）→ 改为 `startOne` 时的不可变快照 `itemBefore/itemLatest`。
- 0.5.2：更新结果认 `application`：`applied`（0.3.x 多数是热重载）→ 行落 `current`、横幅说「已生效」不催重启；只有 `restart-required` 的才落新状态 `restart`（标签「重启生效」+ 原因）并计入待重启名单。重启弹窗的「已更新 N 个插件…」也只在有待重启项时出现。认不出的 `application` 仍走原来的 `unknown` 路径（不猜、不催重启）。
- 0.5.3：模块 19 `ime-selection-fix`（`features.imeSelectionFix`，默认开）——选中文字后用中文输入法打字会多吞选区后的字符（Lexical 0.49 contenteditable 的 composition 双重删除）：keydown 229 时先 `execCommand('delete')` 把选区删掉、光标折叠，再让输入法组字。
- 0.5.4：0.5.3 的绕过真机复测无效；加 `ime-trace` 诊断（见模块 19）确认真实输入法下的事件序列（keyCode、isComposing、先后顺序）、是否真走到 `acted`。诊断版先不发布。
- 0.5.5：真机诊断给出结论（微软拼音正常 / 搜狗复现；搜狗常不发 keydown 229 直接 compositionstart，data 还带 Lexical 插的 ZW）→ 绕过触发点从 keydown 改到 `compositionstart` 捕获阶段（Lexical 的 root 监听之前）做同样的预删选区。保留了 `ime-trace`（加入 text 片段），因为这一版仍要真机确认。
- 0.5.6：预删选区被真机否决（搜狗仍按旧选区替换）。改为 `compositionstart` 非折叠选区时 `stopImmediatePropagation()`，不让 Lexical 收到 start、由浏览器原生替换选区；Lexical 靠 input/compositionend 同步。仍带 `ime-trace`。**用户真机确认（2026-12-20）通过**：选中文字后用搜狗打字不再多吞。
- 0.5.7：桌面端重启改为 `app` 模式（模块 7）：host 起 detached 助手 `lib/restart-helper.cjs`，助手杀 Electron 主进程（按 PID，不 `/T`）→ 等 host 退 → 按镜像名清残留 → 用去掉 `ELECTRON_RUN_AS_NODE` 的干净环境重新拉起原 exe；不再走官方的「应用无法启动或已意外停止」对话框。助手起不来退回旧 `shell` 流程。客户端加 `app` 的确认/进行中文案。**用户真机确认（2026-12-20）通过**：重启后应用自动回来。
- 0.6.0：模块 18 改自研内置全文会话搜索：新增 `lib/search.js` + host `POST /api/ui-tweaks/search` + 客户端 `dshuiw-sr-*` 面板；Ctrl+Shift+F 打开自己的面板，不再依赖/调用 `@ryuu-64/dsh-find-all`；只走官方 `sessionQuery` 的 `listSessions`/`readTitle`/`filterEvents`。规则与验收记录见 `COMPAT.md`。
- 0.7.0：① 模块 18 加「选会话」多选下拉（默认全选、全选/清空/取消、改范围清旧结果并提示重搜、0 选拦截）；host 新增 `GET /api/ui-tweaks/search-sessions`、搜索请求支持 `sessionIds` 白名单、body 上限 256KB。② 新增模块 20 `find-in-session`：Ctrl+F 当前会话查找条，`完整会话` 用官方 client `sessions.binding().session.loadThrough(1)` 加载历史后做渲染文本查找（默认），`已加载` 不加载；高亮、上下条、计数、Esc。③ `features.inConversationFind` 新开关（默认开）。
- 0.7.0（滚动条 + 查找条共用盾，当前形态；真机验收见 COMPAT）：DSH 的自动加载判定 `confirmHistoryStart()` 读 `scroller.top - [data-chat-history].bottom`，我们写 `scrollTop`（拖动 / 查找条定位命中）会立刻产生 `scroll`+`scrollend` 触发它，所以两处都要临时把该节点 `getBoundingClientRect` 报成「很远」。**这两套盾必须共用一份**（模块级 `historyShield`，带引用计数 `acquire/release(owner)`、`maintain()`、`rect()`）：曾各自 `delete` 覆盖，拖到顶后开查找条时查找条 800ms 延迟释放把滚动条的盾抹掉，悬停 DSH 带过渡的按钮（`transitionend` 在 document 捕获段被 `onHistoryRelease` 当成历史检查）立刻 `loadOlder`。
  - 滚动条侧：拖动期间 + 松手后仍停在顶部加载区时持盾（`settleShieldAfterDrag()`），离开顶部区（`onDocScroll`）、在对话内容上滚轮（`onDocWheel`）、切会话或宿主移除时释放；手点 DSH「加载更早」走 manual 路径不查 `confirmHistoryStart()`，不受影响。
  - 查找条侧：`shieldAutoLoad(true/false)` → `historyShield.acquire/release("find")`，`closeFindBar` 仍延迟 800ms 释放（避开 500ms 抽样），`onDispose` 立即释放。
  - 拖到顶**不自动加载**（用户要求）：拖到顶就停在顶，松手、悬停、之后的历史检查都不加载；要更早历史自己点 DSH 的「加载更早」按钮或用滚轮。
  - 细节与废弃方案见下一条（保留追溯）。
- 0.7.0（滚动条，当前形态；真机验收见 COMPAT）：自绘滚动条拖动 = **增量映射**（`applyDrag(dy)` 只把本次指针位移 × 行程比例叠到当时的真实 `scrollTop`，比例每次 pointermove 现算）+ 拖动期间覆盖 `[data-chat-history].getBoundingClientRect`（`bottom` 报 -20000 量级，让 `confirmHistoryStart()` 返回 false）；**松手后若仍停在 DSH 的顶部加载区（`inHistoryStartZone()`：`scroller.top - edge.bottom <= clientHeight * 2`，用原始 rect 算）就继续屏蔽**（`settleShieldAfterDrag()`）—— 拖到顶就停在顶、**不自动加载**，之后鼠标悬停 DSH 自己带过渡的按钮（DSH 把 `onHistoryRelease` 挂在 document 捕获段、不校验 target，任何 `transitionend` 都会触发 `requestHistoryCheck()`）也不会误加载。离开顶部区（`onDocScroll` 检测）、在对话内容上滚轮（`onDocWheel` 立即还原，交还 DSH 自己的滚轮自动加载）、切会话或宿主移除时立即还原；手点 DSH「加载更早」走 manual 路径不查 `confirmHistoryStart()`，仍正常一页页加载。原因：我们写 `scrollTop` 会立刻产生 `scroll`+`scrollend`，不加盾拇指还没到顶就 `loadOlder`、锚点把 `scrollTop` 推走（「拖到一半卡住」）。已废弃勿重走：边界锁 / 护栏夹 scrollTop / `transform` 移元素 / 绝对位置映射 / 松手延迟 800ms 还原 / 拦 `transitionend`（实测拇指 hover 的过渡事件只在 shadowRoot 内、到不了 document）/ 松手补发 `scrollend` 让 DSH 立刻加载（1256 曾这么做，用户反馈仍不对）；「按住指针 DSH 就不加载」不成立（`historyInputHeld` 只喂按钮文案，`checkHistory` 看 `confirmHistoryStart()`）。
- 0.7.0（搜索面板）：`选会话`多选下拉默认全选；下拉被对话框裁切 → 挂 `document.body` + `position:fixed`（`placePicker`，下方 <150px 向上）；空白会话不进候选（`buildSearchCandidateIds` 读 `blank`，真机 36→32）。
- 0.7.0（Ctrl+F 查找条，当前形态）：两行布局（上行搜索框 + 关闭，下行计数 + ▲ + ▼ + 范围下拉），范围两档 `loaded`（已加载）/ `page`（单次加载，默认）；`page` 档在第一处或没有命中时按「上一个」（▲）触发 `loadOnePage()` 一页（`loadOlder`，最多等 20 帧 scrollHeight 变化）。定位按 `Range.getBoundingClientRect()` 算 `scrollTop` 居中；程序化写 `scrollTop` 前调 `shieldAutoLoad()`（独立闭包，不能跨模块引用）。**「完整会话」档（宿主查日志 + loadThrough + 总数 + session-find 路由 + findInSession）已整体移除；查找条里的「加载更早」按钮（moreBtn）也已删除**（2026-12-28 用户要求；范围档与按 ▲ 加载一页保留/恢复）。
- 0.7.0（更新按钮，当前形态）：**插件页**两枚（「检查更新」「重启」）由 `mountButton` 插在 `[data-plugin-toolbar]` 的「刷新」之前；**对话页**的「重启」注册进官方槽位 `conversation.session.header.utilities`（`id: ui-tweaks-restart`, `order: -20`，右侧按钮组第一个），由 React 渲染在标题栏右侧按钮组最左，不再手插 DOM，也不依赖「费用明细」或 `cm-*` 类。
  - 样式：两处按钮用**同一串官方 Button 类名**——插件页在场时读「刷新」的 className（`<prefix>_button <prefix>_outline <prefix>_sm <page>_addButton`）；对话页冷启动时从 CSSOM 反推同一组（`officialClassFromStyleSheets`：同前缀的 `button / outline / sm` + `_addButton`）。尺寸 / 圆角 / 描边都来自官方 CSS，本插件只补危险色（`--dsw-alias-label-danger`）和焦点环。
  - 文案统一为「重启」（列表页另有「检查更新」）；点击时把被点的按钮记为 `rstBtn`，重启弹窗贴着它定位。
  - CSSOM 反推要认对样式表：只有 `style[data-path$="PluginManagerPage.module.css"]` 里的 `_addButton` 才是插件页那枚 32px 的尺寸类；`settings-models` 里也有 `jrmgQW_addButton`（36px、白字、带边框），全局乱抓会选中它（真机踩过）。`ensureListCss` 每次都重写 `<style>` 内容（HMR 后旧节点还在，早退会让新规则整段不生效）。
  - 只用 `#id` 覆盖危险色（`--dsw-alias-label-danger`）与焦点环；尺寸 / 圆角 / 描边全交给官方类名。
- 0.7.0（再追加，修消失）：**右侧栏打开时滚动条不再消失** —— 官方右侧调宽条在侧栏打开时被压成宽度 0（`left` 还挪到侧栏边界 830），旧 `place()` 因 `hb.width <= 0` 直接 `setHostVisible(false)`。改为按**对话列右缘**算位置：优先 `[data-conversation-content] [data-chat-flow]` 的 `right`，退回 `--dsh-chat-content-width` 公式，再退回调宽条/滚动区右缘；外扩 `COLUMN_INSET = 27`（实测 1112-1085）。真机：侧栏关闭 1098..1112（与旧位置一致），打开 665..679（列右缘 652+13），拖动仍生效（scrollTop 0→1977）。
- 0.7.1：修 0.7.0 发布后连续踩到的「归并器误删 `minimumReleaseAgeExclude` 条目 → 整个 profile 门禁锁死」一类事故共五处（`d419cff` 竞态误删、`16bcdba` 预发布方向判反 + 重复折叠缺守卫、`1db4250` 不懂 pnpm 合并写法 `pkg@v1 || v2`、`fb89fb6` 重复组只留 newer 把 locked 条目删掉、`de21b8e` 裸名被当「不覆盖 locked」剪掉 + 全旧组 removed 误报）。现行规则见「更新检查（模块 3）」。同时：搜索字段对齐官方 5 个字段（`31d2a34`，之前只搜 3 个）、选版规则统一成 `pickVersionForChannel`（`1b0d602`）、渠道过滤补到 registry 兜底路径（`3ebbd8f`）。0.7.1 在 DSH 0.4.0-rc.2 上做过部分验收，见 `COMPAT.md`。
- 未发版（基于 0.7.1，真机验收通过后升 0.7.2）：① 更新面板 HMR 僵尸实例修复（alive 标记 + 各处早返，见「更新检查（模块 3）」）；② 点全局搜索结果定位到命中处（`seq`/`field` 透传 + `loadThrough` + `turnOutline` + `beforematch` + `dshuiw-hit` 高亮，见「点搜索结果定位到命中处」）。

## 待办

**未完成（待决定 / 待做）**

（暂无）

**已结束 / 不做（2026-12-30 更新）**

- 调研官方「全量搜索 + 精准定位」：已完成（2027-01-02）—— 官方侧边栏点搜索结果同样只 `openSession`、不定位；`match.seq` 与会话日志的 `seek`/`turnOutline.seq` 同一套（可直接 `loadThrough(seq)`）；官方轮次导航只 `scrollToTurn` 到轮次顶部，不充分且会和我们的 `scrollTop` 打架，不用。落地方式见「点搜索结果定位到命中处」小节。
- 「冷静期未成熟条目」自助提示：已完成（`cc0f83c`）—— 报 `ERR_PNPM_MINIMUM_RELEASE_AGE_VIOLATION` 时，在 pnpm 原文后面补一句中文：哪个包卡住、发布于何时、何时满 24h、这期间整个 profile 都不能操作（跟要更新的包无关）。纯展示，无预检、无写配置。
- 官方插件预发布版本检测与更新：已完成（`f823700` + `4722d20` + `ee346b4`）—— 面板现在显示 20 行（11 第三方 + 6 官方连接器 + 3 本地链接），按包名字典序；DSH 自带组件与官方按需包已按 `availability` + 官方隐藏名单排除。
- pnpm `minimumReleaseAge` 门禁：选版本策略经三次迭代后于 2026-12-30 定稿 —— ① `30f5e53` 跳过未成熟版本（漏报能装的更新）→ ② `9ca06fe` 只看版本号（看到最新版却装不上）→ ③ 双候选（默认装成熟版 + 未成熟版给「仍要更新」入口）+ 渠道基准筛。机制与「官方也无法绕过」已记入「更新检查（模块 3）」小节（`21c2675`）。lockfile 里已有未成熟条目时只能等它满 24h，或手动加 `minimumReleaseAgeExclude`（**裸包名比精确版本更持久**：精确版本每次升级都会失效，裸包名对所有版本生效）。
- i18n：已完成（293 key，覆盖模块 3/5/5b/14/15/16/18/20，中英双语）。
- registry 对齐：已完成（兜底查版本按 `pluginManager.registries()` 的源列表依次尝试，不写死 npmjs）。
- 自绘滚动条误触发加载更早：已修（拖到顶停住不加载，悬停不触发）。
- 入口按钮常驻侧栏：不做（用户判定不需要额外按钮）。
- `pendingBuilds` 的「允许脚本并重试」入口：不做（多余）。
- 窗口记忆「零闪现」：不做（需常驻 watcher，公开 npm 包不可接受）。
- 未答提问的「待答」入口：不做（用户 2026-12-29 决定先观察）—— 侦察纠正了最初的判断：提问卡片不在消息流里，而是挂在底部 composer 区（`conversation.composer` 槽，答完即卸载；答过的题以只读气泡 `[data-question-reply]` 永久留在历史流），所以「被回复顶开、翻不到」不成立。另外官方已覆盖：侧边栏会话列表会显示 `status.waitingAnswer`（「等待回答」/ compact 形式「待回答」），且公开数据源 `ctx.get("uiSession").pendingInteractions.getSnapshot()` 跨会话可读到 `kind`（approval / plan-review / question）。`data-question-scroll` 与滚动无关（是答题区 focus-hold 标记，用于暂停超时计时），官方无「滚动到卡片」机制可复用。用户遇到真问题再议。
- 改用官方 `sessionSearch` 服务：已迁移（2026-12-30，`8512a62`）—— 最初 2026-12-29 评估结论是「不做」（当时理由：`ctx.sessionSearch` 由 `@deepseek-ai/dsh-session-search-sqlite` 提供，查 npm registry 的 `@deepseek-ai/dsh-base` 版本历史，该依赖**只在 0.4.0-alpha.2 起存在**（0.2.x / 0.3.x 全部没有），而本插件 `dsh.engines.dsh` 声明 `>=0.2.0-rc.1 <0.4.0`、COMPAT.md 只在 0.3.0-rc.5 真机验收过，迁移等于宣布放弃现有支持版本）。同日稍后重新评估并实际迁移：`lib/search.js` 改为**双路径** —— ① 首选官方 FTS5 索引（DSH 0.4.0+，`ctx.sessionSearch`，`detectIndexSearch` 探测 + `searchViaIndex` 执行，服务缺失 / capabilities 报错 / 未启用时回退）；② 回退逐会话扫描（`sessionQuery.filterEvents`，只碰官方公开读方法，不解析日志、不建索引、不落盘）。`package.json` 的 `engines.dsh` 放宽到 `>=0.2.0-rc.1 <0.5.0`（原 `<0.4.0` 是错的，实际已跑在 0.4.0-rc.1）；COMPAT.md 新增 0.4.0-rc.1 一节，标注「未完整验收」（只验了索引可用性与查询性能）。**实测数据**：cjk_fts 查询 0.3ms vs 旧路径全量扫描 2.5s（122 会话、压缩 451MB / 解压约 1.7GB；旧路径单会话峰值可达 600MB）；索引文件在 `%DSH_HOME%/cache/session-search/*.sqlite`（本机约 225MB，当日仍在增量更新）。**绕过 host 层限制**：`dsh-api-session-controller` 的 `searchStream` 硬编码 `requireCwd: true`、`origins: [null, "rewind"]`、`limit: 20`，多会话白名单 `includeSessionIds` 在服务层有但 host 层不暴露；插件有宿主代码（`lib/index.js`），可绕过 host 直连 service，取 `fields: title/prompt/response/thinking/tool-call` 并按 `indexedFields` 过滤防御。
- 更新面板的「冷静期预过滤」：已撤销（2026-12-30）—— 曾在选版本时跳过发布未满 24h 的版本，理由是「装上去也过不了 pnpm 门禁」。实际是缺陷：① 安装用精确版本 spec，pnpm 会自动写 minimumReleaseAgeExclude 并放行，根本能装；② 官方插件页完全不查成熟度（`updateCandidate` = `versions.find(v => installable(v) && !v.deprecated && !v.prerelease)`），我们比官方更保守；③ 制造假阴性——`@linxin666/dsh-session-archive` 0.4.43 发布 9.2h，被我们过滤后剩下的最高成熟版本正好等于已装版本，面板报「已是最新」，而官方页能正常装。**但撤销后也不能退回纯官方策略**（用户看到最新版却装不上），最终定稿是双候选 + 渠道基准（见「更新检查（模块 3）」小节）。真正的防线是 `/check-policy` 预检（事前算整个 profile 会不会被门禁卡住），不是靠猜。

## 发布

- npm 不允许覆盖已发布版本：**先升版本、再提交、最后发布**；发版前 `npm pack --dry-run` 核对 `files`。
- 版本号在两处：`package.json` 的 `version` 与 `lib/client.js` 的 `BUILD`，必须同步。
- Token：账号不开 2FA，用 granular token（All Packages + Read/Write）；`npm config set //registry.npmjs.org/:_authToken=…`（`.npmrc` 已 gitignore）。token 失效表现是 `npm whoami` 直接 E401。
- 包是 scoped，`publishConfig.access: "public"` 已配置。
