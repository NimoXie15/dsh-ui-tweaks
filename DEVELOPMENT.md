# 开发笔记

面向改这个插件的人；用户文档见 [README.md](./README.md)。文中 `<安装目录>`、`<会话 id>` 等尖括号内容是占位符。

## 骨架

- `lib/index.js`：host 半区，回环路由统一前缀 `/api/ui-tweaks/`：`local-plugins`（本地来源 + DSH 版本）、`normalize-excludes`（豁免表归并）、`precheck-exempt` / `force-exempt`、`schedule-exempt-cleanup`、`open-path`、`open-apps`、`read-text`、`preflight-source`、`restart`、`list-dir`（客户端路径选择器的列目录，只读）。
- `lib/client.js`：浏览器半区，`module.exports = { name, apply, inject }`，`apply(ctx)` 由客户端 cordis 调用。
  客户端模块 16（`installPathPicker`）把选择器挂到 `window.__DSHUIW_PICK__`，供其它插件调用；纯 DOM、无 React 依赖，与 `/api/ui-tweaks/list-dir` 配套。
上次位置存 `dshuiw-lastdir`（选文件 / 选目录共用；读不到时回退到旧的 `dshuiw-lastdir-<mode>` 键）。文件行单击只选中（`.dshuiw-row.sel`），双击或点右下角「选择这个文件」才返回；目录单击进入，目录模式按钮为「选择这个目录」。开关为 `features.pathPicker`（默认开，改动后需重启）；关掉后不安装该模块，`window.__DSHUIW_PICK__` 不存在。
- `cordis.patch.yml`：`insert: [{id: ui-tweaks, name: '@nimoxie/dsh-ui-tweaks'}]`；profile 必须声明 `dsh.bundle.patch`，`insert.name` 必须写全 scope。
- `package.json`：`exports["./client"]` 指 client bundle；`dsh.client.platform: "web"`；`inject` 只需 `@deepseek-ai/dsh-api-remotes`。标识要同步四处：package.json、cordis.patch.yml、两个 profile 的依赖键 + `dsh.profile.bundles`、桌面 profile 的 lockfile 与软链。

## 本地开发

- **`file:` 是打包快照，`link:` 才是符号链接**：`file:` 时改仓库不生效。
- **桌面 profile 由 Electron 独占管理**：PATH 上的 `dsh` 被拒；用客户端自带的 `<安装目录>/resources/runtime/cli/bin/dsh.cmd`（与「插件管理」页同实现），或直接在插件页填 `link:<路径>`。
- 生效方式：**Web 端 `Ctrl+Shift+R`**（bundle 带 `Cache-Control: immutable`）；**桌面客户端重启**（没有硬刷新入口）；装卸插件都要重启服务/客户端；host 半区改动必须完全退出再开。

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

### PTC 模式（OPS）预设（host 半区，`features.opsPtcPreset`）

- 预设的两种存在形式：bundle patch 里的声明行，或插件在运行期调 `ctx.get('agentPresets').register(definition)`（`PresetDefinition = {id, name?, description?, order?, plugins}`）。**两者都随插件生命周期**：bundle 卸载/禁用即消失，运行期注册会随上下文销毁被注销。`ops-ptc` 原先由 dsh-ops 运行期注册，所以插件一停用预设就跟着没。
- 要"卸载插件后仍在"，只能把声明写进 **profile 的 patch**：`ctx.get('configEditor').insert({ id: 'preset-ops-ptc', name: '@deepseek-ai/dsh-agent-preset', config })`。这一行属于 profile 而非 bundle，卸载本插件也不会消失；`insert` 会等 Loader 重算并确认该行真的启动，失败时把文件回滚——所以 insert 成功本身就是一次可用性验证。
- 每次启动做一次**受控同步**，而不是无条件覆盖：读 `configEditor.configuration()` 找 `entry.options.id === 'preset-ops-ptc'` 的那一行，`override` 就是 profile patch 里写的 config。三种情况——行不在（用户删了）→ 什么都不做；`override` 等于上次写入的内容 → 与当前定义不同就 `editRow` 原地更新（**自动跟随新版**）；不等 → 视为用户改过，写入 `userModified` 后永久停手。上次写入的内容记在 `ui-tweaks/preset-seeded.json`，比较用 `stableStringify`（键排序后比较）。
- **坑（0.5.0 首版踩过）**：`configuration()` 里 **insert 行的 `override` 恒为空对象**，真正的配置在 `inherited`（composed 结果）。拿 `override` 比较会永远判成"用户改过"，于是第一次启动就写死 `userModified`、再也不更新。现在按 `inserted` 决定取 `inherited` 还是 `override`；旧记录由 `PRESET_SYNC_ENGINE` 版本号触发一次复核，不会被历史误判永久锁死。
- 失败时落 `ui-tweaks/preset-sync-mismatch.json`（两边文本 + 首个差异位置），下次排查不用再靠猜。
- `insert` 落笔前二次确认（重读 seed 与 `configuration()`）：4 秒延迟里可能发生插件热重载重排定时器、或用户手加同名行。
- 这套判断刻意保守：任何读不到的异常都只 warn 并跳过，绝不在不确定的情况下覆盖用户配置。
- 会话头 `agentPreset` 记的是预设 id（本机实测：ops-ptc 30 / ptc 26 / cordis 4 / standard 3），**预设缺席时这些会话组不出 agent**——这是必须让它落在 profile 里的根本原因。
- `$DSH_HOME/.agent-presets/<id>/` 是**旧格式**，0.3.0 已不读（官方 dsh-doc 原话 "Nothing reads that directory any more"）；要恢复老预设必须做成声明或运行期注册。
- 快照 `lib/presets/ops-ptc.mjs` 取自**本机 0.3.0 内置 ptc 预设**（不是 dsh-ops 那份从 0.2.3-alpha.2 生成的旧拷贝——后者还引用已删除的 `dsh-tool-executor-ptc`），只改 id/name/description/order，并把 dsh-ops 的批量调用指导改写成工具无关版本（它原文档大量引用 `ops_*` 与 `__DSH_OUTPUT__`）挂到 `persona.config.prefix`——这是预设声明里唯一不需要额外插件就能注入提示的位置。**DSH 升级后重跑生成脚本再 diff**：
  `node scripts/build-preset-snapshot.cjs "<安装目录>\resources\app.asar"`
- 快照里的 `!!js` 表达式保留成 `{ "__js": "表达式" }`，由 `lib/presets/resolve.mjs` 在注册前求值：平台判断、`!ctx.get('服务')`、`createRequire(baseUrl).resolve(...)` 三种形态；认不出的值整条丢弃（宁可少一行，也不注册字段类型错误的预设）。
- `insert` 延后 4s：避免在 host 启动的 apply 阶段就去触发 Loader 重算。定义同时写进 `profiles/<profile>/ui-tweaks/presets/ops-ptc.json`（灾难恢复用，可手工对照）。
- 迁移 dsh-ops 时必须同时清掉 profile patch 里 `- id: dsh-ops-shell` / `dsh-ops-file`（`name: dsh-ops/shell`、`dsh-ops/file`）两条 insert 行：它们不随 bundle 停用而消失，包一旦卸载/被门禁挡住就是悬空引用——这是本机「会话消失、工作区无法新建会话」那次崩溃的直接嫌疑。
- 退化路径：没有 `configEditor` 的旧版 DSH 退回 `agentPresets.register()`（此时预设随插件生命周期，卸载即消失），并 `console.warn` 说明。任何失败都只 warn，不拖垮其它模块。

### 更新检查（模块 3）

- pnpm 的 `minimumReleaseAge` 有两条独立路径：**门禁**（校验磁盘上已有 lockfile，任一未成熟条目 → 整个 profile 安装失败，写精确版本也救不了）与**解析**（显式 `name@版本` 会写入 `minimumReleaseAgeExclude` 并照常安装，只绕开解析）。排查必须用客户端自带的 pnpm 复现。
- 豁免表同包多条时只有**靠前那条生效**（非并集），陈旧条会静默遮蔽新条 → host 的 `normalizeReleaseAgeExcludes()` 收敛成每包一条（结果恒为原条目子集），写前备份、原子替换、写后重读、幂等。
- **不做冷静期**（0.7.0 起，以官方逻辑为准）：官方插件页不检查 `minimumReleaseAge`，只看版本号；且我们用精确版本 spec，pnpm 会自动写豁免并照常安装。原来那套「未成熟标 cooling、标签不可点」已整体移除，避免「官方能升、我们显示要等」。`policyWindowMs` 只保留给「强制更新」这条显式路径。
- **版本比对走官方 `listVersions`**（0.7.0 起）：`ctx.remote.pluginManager.listVersions(name, {})` 返回全部版本（含预发布），每个版本自带 `bundle` / `deprecated` / `incompatible`（后者就是「与当前 DSH 不兼容」，官方已算好）。筛法同官方 `updateCandidate`，但**不排除 prerelease**。拿不到该接口时退回 registry `/latest`。比对**限并发 4 路**，每个查完立刻刷 UI（官方是串行但逐个 patch，用户看到的是「陆续出现」）。
- **强制更新**三段式：入口 → `precheck-exempt` 只读预检（只扫 profile 直连依赖）→ 拦路者清单/二次确认 → `force-exempt` 写豁免（目标插块首）→ 安装；`enqueue(name,{force:true})` 是唯一放行入口。
- **成熟期硬闸已移除**（0.7.0 起）：`guardMaturity` 现在直接放行。
- **更新 = 原地覆盖优先**：HMR 运行时 `installBundle` 对已装包必报 `already-installed`（判据是包名在 profile 依赖里，与版本无关）→ 退回 `removeBundle` → `waitBundlesGone()`（10s 上限，400ms 间隔）→ `installRetrying()`（3 次 × 1.5s）。**装新版失败时用 `name@卸载前版本` 装回**（0.7.0 起对齐官方 `updateBundle` 的 `restore` 步骤；此前没有回滚，新版装不上插件就丢了），返回 `restored` / `restoreError` 供上层提示。`unknown` 不回滚，改为复查并尽量装回。桌面端还会把失败包成 `{ok:true, value:{application:"failed", error}}`，判定必须看 `application`，不能只看 `ok`。
- **两步前先验来源**：`preflight-source` 查 registry 目标版本存在且 tarball 可下载（`Range: bytes=0-0`），失败**不卸载**，落「更新失败」+ 悬停技术原因；host 未重启时按「无法预检」放行。
- **自更新只走 CLI**：`removeBundle` 在 HMR 下会先卸载本插件，后续步骤永远跑不到 → `enqueue`/`startOne` 对 SELF 短路，标「手动更新」并给一条 CLI 命令。
- **看门狗按进度判活**：订阅 `plugin-manager/install-*` 心跳，无输出 90s 只提示「仍在运行」，单项 15 分钟才判超时；`releaseBusy()` 要求底层链收尾 + 终态已判定。取消只作用于目标项，排队项继续。
- **registry / host 请求必须有超时**（`/latest` 12s、来源名单 8s）：串行比对里一个挂起请求会让全部行停在「正在比对」。
- 豁免表写 YAML 必须经 `yamlScalar()`（scoped 包名裸写会让整个 `pnpm-workspace.yaml` 解析失败）；强制写的豁免要**到期才删**（`schedule-exempt-cleanup`），提前删会让后续所有 pnpm 操作被整体拒绝。
- **版本门禁**：取法与官方判定同序 —— `dsh.engines.dsh` → 顶层 `engines.dsh`（有任何一个就只看它）→ 否则 `peerDependencies` 里**所有** `@deepseek-ai/dsh` 与 `@deepseek-ai/dsh-*` 都要满足。`meetsDsh()` 支持 `||` 分支（任一分支的 AND 子句全满足即通过），无法解析返回 `null`（不拦）；文案由 `dshRequirementText()` 生成。目标版本判为不满足 → 行状态 `dsh`，`enqueue` 直接拒绝、**连卸载都不做**（0.3.0 上 find-all 曾因旧门禁读不到这类 peer 被卸了却装不回来）。
- **更新结果要认 `application`**（0.3.x）：安装结果的 `application` 是 `applied`（热重载已生效，多数情况）或 `restart-required`（要重启，带 `restartReason`：no-hmr / package-moved / host-module / unmanaged-plugin / module-comparison）。`applied` 的行落 `current`、不进待重启名单、横幅说「已生效」不催重启；`restart-required` 的行落新状态 `restart`（标签「重启生效」+ why 里写原因）、记进 `updatedRestartReasons`，只有它们才让横幅/重启弹窗说「需重启后生效」。认不出的 `application` 仍走原来的 `unknown` 路径（不猜、不催重启）。不要把两者混成一句「重启后生效」——那会让用户在热重载已经生效的情况下白重启一次。
- 「Auto review」提醒条只读检测（含 `auto` 预设的驻留会话），不写设置、不拦操作。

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

- v0.6.0 起自研，**不依赖 `@ryuu-64/dsh-find-all`**：不调用它的命令，也不按 aria-label 点它的侧栏按钮。命令仍是 `ui-tweaks.global-search`，默认只在 desktop 三平台绑 Ctrl+Shift+F（`regions: page/editable`）；快捷键服务晚就绪时仍用 inject + 轮询兜底。
- 数据通路：客户端面板 → `POST /api/ui-tweaks/search {query, offset, sessionIds?}`（回环、仅 POST、0.7.0 起 body 上限 256KB 以容纳多选 id 数组）→ `lib/search.js` 的 `searchSavedSessions` → 官方 `sessionQuery` 的**公开读方法**：`listSessions()`（候选：有字符串 cwd、`origin !== 'subagent'`，并按 `workspaceRegistry.archivedSessionIds` 排除归档）→ `readTitle()`（缺则 `readTitleSnapshot()`；标题命中）→ `filterEvents(id, [{kind:'type',values:['user/message','assistant/message']},{kind:'text',text:query}])`（正文命中 + 摘要）。不读数据库/日志、不建索引、不需要 FTS 后端、不落盘、不写日志。
- 语义：与官方 `compileSessionTextFilter` 同——查询整串按空白切词后作为**字面量**匹配（元字符转义），词间 `\s+`，`iu` 大小写不敏感；不是任意顺序多词、不是正则/模糊。用户消息接受 `current`/`shadowed`；助手消息只接受 `current`（排除重试留下的旧回复）。摘要把空白折成单空格并回传 `hlStart/hlEnd` 给面板画 `<mark>`。`readTitle` 的三种形状都容忍。
- 预算与状态：单页最多 40 条；每个候选人之前检查 1.5s 软时间预算、`signal`；没扫完/结果满都返回 `{scanned,total,hasMore,truncated,budgetHit,partial,complete}`，面板给「继续搜索」（带 `offset=scanned` 再请求；候选每次重列，期间变化允许轻微漂移）。单会话 `readTitle`/`filterEvents` 抛错只计入 `failed`（面板说「N 个会话读取失败，结果可能不全」）；`listSessions` 抛错 → `list-failed`；查询 trim 后 1..200 个 UTF-16 单元，空/超长 → `invalid-query`（400）。没有 `sessionQuery` 或缺 `listSessions`/`filterEvents`/`readTitle` 任一 → `unavailable`（200 + ok:false；面板显示「搜索不可用」，其它模块照常）。
- 能力探测与解耦：不按版本号判断，host 在每次请求时 `ctx.get('sessionQuery')` 并 `typeof` 检查；`workspaceRegistry` 取不到就不排除归档。返回值只用普通 JSON；客户端 `seq` 递增丢弃晚到的旧回包；`res.on('close')` 时 abort（`AbortController` 传给 `listSessions`/`readTitle`；`filterEvents` 官方签名没有 signal，超大单个会话的这次调用无法瞬时打断，只在会话之间检查预算/取消）。查询不持久化，只记住本次页面内存的 `lastQuery`。
- 界面（原生 DOM，无 React）：`dshuiw-sr-*` 样式（深浅按页面背景亮度 `themeOf()`），输入框 autofocus，Enter 提交，Esc 关，点遮罩关，关闭后把焦点还给打开前的元素；状态区分别呈现：进行中 / 有结果（数量、已扫 x/y）/ 部分（失败数、未扫完）/ 无结果 / 不可用 / 失败 / 超时。点结果调 `uiWorkspace.openSession(sessionId)`（先 `rootCtx.get('uiWorkspace')`，再 `uiWorkspaceService` 兜底）；失败时面板内提示「打不开会话：当前 DSH 未提供 uiWorkspace.openSession」，不静默吞。
- 只读依赖与失败面：`sessionQuery`（listSessions / readTitle 或 readTitleSnapshot / filterEvents）、`workspaceRegistry.archivedSessionIds`、`uiWorkspace.openSession`、`shortcuts`；官方改方法名/签名或去掉任一服务 → 对应功能降级为可读提示（不抛到 apply 外面）；模块由 `guard("global-search-shortcut", …)` 独立包住，`onDispose` 清掉轮询、已注册命令、打开的面板、CSS。
- 已知限制：只搜标题 + 已保存的用户/助手正文（不搜思考、工具、子代理、附件文字）；归档默认排除；大历史要「继续搜索」；点结果只打开会话，不跳消息内位置；不提供多词任意顺序/正则/模糊/拼音。

### 搜索面板「选会话」多选下拉（0.7.0，模块 18 内）

- 候选：新增 `GET /api/ui-tweaks/search-sessions`（回环、仅 GET）→ `lib/search.js` 的 `listSearchCandidates(service, {archivedIds, signal})`：复用 `buildSearchCandidateIds`（与搜索同一候选/顺序/归档规则）→ `readTitleSnapshots(ids, signal)`（逐条 fulfilled/rejected，rejected 的标题留空，前端显示「（未命名会话）」）；无此方法或批量抛错时逐个 `readTitleFor` 兜底。不因单个标题失败丢候选。
- **空白会话过滤（0.7.0 追加）**：`buildSearchCandidateIds(records, archivedIds, projections)` 多接一个 `sessionProjections` 服务，用官方 `getProjectionsFromCache(header, ["sessionListMetadata"])` 零 I/O 读 `blank`，`blank === true` 的会话（建了没用过：0 回合、无标题）直接不进候选——它们永远不可能命中，还会在下拉里显示成「（未命名会话）」。服务缺失 / 该会话还没有缓存行 / 键没注册时 `listMetadataOf` 返回 null，**不过滤**（宁可多列，不可漏搜）。搜索路由与候选路由共用同一规则，所以「全部（N）」与搜索的 `total` 一致。
- 搜索白名单：`searchSavedSessions` 的 `opts.sessionIds` 是可选数组（空数组合法 → 0 候选；非数组忽略 → 全部，兼容旧客户端）；在候选集上按 Set 过滤，`total` 是选中候选数，`offset` 在选中范围内续扫。未知 id 被忽略。旧 8KB `readJsonBody` 改成可选第三参 `maxBytes`，搜索路由传 256KB，其它路由仍 8KB。
- 客户端：打开面板时异步 GET 候选（可 abort；`candSeq` 防晚到）；状态 `sessions/selected/cand*` 都在 `st` 内，关闭即丢。按钮 `会话：加载中…` / `会话：全部（N）▾` / `会话：已选 k / N ▾` / `会话：未选（0 / N）▾` / `会话：全部（列表不可用）`（失败不阻塞搜索，按全部候选继续）。下拉（锚在 filter 行上、`hidden` 切换、点外面关）里是 `全选` checkbox（支持 indeterminate）+ 计数 + 标题 checkbox 列表；默认全选。
- `pickAll` 变更：选中 → 全选；未选 → 清空；任何勾选变化走 `markRangeChanged`：递增 `seq`、abort 当前搜索、清空已有结果和分页，若之前搜过/在搜 → 状态「会话范围已改，按 Enter 重新搜索。」（不每勾一下自动重搜）。`startSearch`：全选/未加载 → 不传 `sessionIds`（=全部）；部分选中 → 传数组；0 个 → 面板提示「请至少选择一个会话」不发请求。
- 验证：离线 `dsh-070-search-test.cjs` 13 条（候选过滤/批量标题/兜底/错误/白名单/空数组/未知 id/兼容无 sessionIds）。真机 UI 用 fetch 打桩（运行中的 host 尚未重载新路由）验过：默认全选 2/2、取消 →「已选 1 / 2」、搜索请求带 `sessionIds:["session-aaa"]`、全选切换清结果并提示、清空后不发请求提示至少要选一个。**真实 `/search-sessions` 路由与真实 sessionIds 过滤待 DSH 重启后验收**。
- 真机（0.7.0，重启后真实路由）：`/api/ui-tweaks/search-sessions` 返回 36 个候选（32 个有标题，未命名的显示「（未命名会话）」）；面板默认「会话：全部（36）」、下拉 36 项全勾；取消 1 个 → 「已选 35 / 36」，搜索状态显示「已扫描 7 / 35 个会话」（`total` 随选择变化）；全选/清空切换会清掉旧结果并提示「会话范围已改，按 Enter 重新搜索。」；0 选时提示「请至少选择一个会话」且不发请求。下拉位置：`document.body` 下 `position:fixed`，实测 rect 202→492（290px 高、654 宽、36 项）完整可见，不再被对话框裁切；提交搜索时自动收起。

### 当前会话查找 Ctrl+F（模块 20，`features.inConversationFind`，v0.7.0）

- 注册方式：`installFindInSession(rootCtx)`；在 `document` capture `keydown` 上自己拦截 Ctrl/Cmd+F（`!alt/!shift/!composing`，且当前存在可见 `[data-conversation-content][data-conversation-session]`，且 `.dshuiw-sr-mask`/`.dshuiw-mask` 不存在；`preventDefault + stopImmediatePropagation`）。没有用 `shortcuts` 服务：Ctrl+F 要给 Web 还原生浏览器默认，关开关就不拦。Esc 在 document capture 统一关（焦点不在输入框也有效）。`onDispose` 去掉 keydown、关条、清高亮、删 `<style id="dshuiw-find-css">`。
- 当前会话 id：读可见对话根元素的官方 data 属性 `data-conversation-session`（不读 localStorage）。`sessions` 服务通过 `rootCtx.inject(["sessions"], …)` 拿；`sessions.binding(id).session` 必须同时有 `loadThrough` 与 `getSnapshot`。
- 状态/两档：默认 `完整会话`；`lastFindScope` 只在本次页面内存记住（下次打开沿用，初始 full）。`recompute` 只做 DOM 侧（收集命中/高亮/计数 + 刷新 `hostOutside`），不触发加载。`完整会话` 且 query 非空 → `POST /api/ui-tweaks/session-find`（宿主 `filterEvents`，返回命中 seq/摘要/出现次数）→ 用 `binding.eventSource.getSnapshot().entries[0].event.seq` 算「不在当前窗口里的命中数」`hostOutside`：为 0 就只重算；>0 则显示「加载更早」按钮，**不自动加载**。点按钮 → `loadOnePage()`：`sess.loadOlder()` **只加载一页**，完成后再 `recompute`（`hostOutside` 随之下降，按钮继续可用，可再点）。宿主不可用/查询失败 → `hostError`，退回「只搜已加载」，计数显示「…（仅已加载）」。
- 查找条布局稳定：计数区固定 88px 宽（`0 / 0`、`1 / 23`、`无结果`、`加载中…` 之间切换不推挤按钮）；「加载更早」按钮文案固定、用 `visibility` 而不是 `hidden` 控制显隐（始终占位），细节只放 `title`。
- **为什么不再 `loadThrough(1)`**：0.7.0 初版在输入关键字后无条件 `loadThrough(1)`，把整段会话（本机 31k 事件 / 3,845 轮）拉进事件窗口并全部渲染，内存飙升、界面卡死、连接断开。现在改成「宿主先查、客户端只加载到最早命中处」，且加载是显式动作。
- 计数口径：宿主 `total` 是**文本出现次数**（同一消息里出现多次算多次，与客户端 DOM 计数口径接近），`docs` 是命中的消息数；按钮文案用 `total`。
- DOM 查找：对 `[data-conversation-content]` 做 TreeWalker(SHOW_TEXT)，跳过 `script/style/noscript/textarea/select/button/[role=button]/[aria-hidden=true]/.katex-mathml/.sr-only/[data-find-skip]` 及 `getClientRects().length===0` 的隐藏节点；字面转义、`giu`（大小写不敏感，不折叠空白）；`MAX_MATCHES=1000` 截断 → 计数带 `+`。高亮：CSS Custom Highlight API，两层 `dshuiw-find`/`dshuiw-find-active` + `::highlight(...)` 规则（不写 DOM；API 缺失时只计数/滚动、无高亮）；当前命中的父元素 `scrollIntoView({block:"center"})`。`MutationObserver`（childList/subtree/characterData，220ms 防抖）在加载/流式更新后重算；input 160ms 防抖；重新计算时保留 active（越界回退），新输入从第 0 个开始；Enter/Shift+Enter/▲/▼ 循环切换；count 显示 `x / y`、`无结果`、`加载历史…`、`加载失败`/`…（仅已加载）`；`title` 放完整加载错误。
- 只读依赖 / 降级：`POST /api/ui-tweaks/session-find`（宿主 `sessionQuery.filterEvents`）、`sessions.binding(id).session.loadThrough(seq)`、`binding.eventSource.getSnapshot().entries`（只读窗口首 seq，拿不到就退回「显示加载按钮」）、`[data-conversation-content][data-conversation-session]`、DOM 文本/`getClientRects`。若 `sessions` 注入晚就绪，`loadEarliest` 会重试 `get` + `inject`；没有 binding 或方法 → 显示「加载失败」但仍搜已加载内容，其余模块不受影响。
- 已知限制：完整会话模式加载整个历史（本机 31k 事件的会话约 6~15 秒，期间主线程忙、计数显示「加载历史…」），不提供取消；搜的是加载后的**渲染文本**，不是保存原文（Markdown 标记、被折叠隐藏的思考/工具/部分内容不会按原文搜到/高亮）；不搜侧栏设置；上限 1000 命中；浏览器不支持 CSS Highlights 时无高亮；只对当前可见 `main` 对话容器。
- 真机（0.7.0，Web GUI，31k 事件会话）：`Ctrl+F` 打开查找条（输入框聚焦、`范围：完整会话`、计数 `0 / 0`）；输入「输入法」→ 触发 `loadThrough(1)`（计数显示「加载历史…」）→ 完成后 `1 / 23`、高亮层 `dshuiw-find`/`dshuiw-find-active` 存在、命中区间文本为「输入法」；点「下一个」→ `2 / 23` 且命中矩形落在对话滚动区内（top 428，滚动区 76–801）；切「范围：已加载」→ 只搜当前 DOM（0 命中，计数「无结果」）、不触发加载；切回「完整会话」→ 复用已加载历史直接 `1 / 23`；Esc 关闭并清掉两层高亮。注：`Ctrl+F` 的默认键位在 Web 端由浏览器占用，本轮用 CDP `Input.dispatchKeyEvent`（`modifiers:2` + `code:KeyF`）模拟，避免浏览器自带查找框抢键；桌面端原生键位未验。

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

- 0.5.0：新增预设「PTC 模式（OPS）」（`id: ops-ptc`，`features.opsPtcPreset` 默认开）——首次启动用 `configEditor.insert()` 把声明**写进 profile patch**，因此卸载本插件后仍然存在，用户在预设界面可自行删除且不会被写回；定义快照取自本机 0.3.0 内置 ptc 预设 + 一段工具无关的批量调用指导，另存 `profiles/<profile>/ui-tweaks/presets/`。起因：0.3.0 的版本门禁把 dsh-ops 挡下后，本机 62 个会话里有 30 个绑在 `ops-ptc` 上却组不出 agent；dsh-ops 自身也不再兼容，其配置行（`dsh-ops/shell`、`dsh-ops/file`）已从 profile patch 清掉，插件随后卸载。
- 0.5.1：修 0.5.0 更新流程的两处 bug —— ① 版本门禁读不到「只有 `@deepseek-ai/dsh-*` peer、且范围用 `||` 分支」的声明（`dsh-find-all` 就是这样被放行 → 安装器以 `incompatible-version` 拒绝 → 回滚也被拒 → 包被删）；现在按官方同序取全部 `@deepseek-ai/dsh*` peer 并支持 `||`，且判为不满足时 `enqueue` 直接拒绝、不再先卸载。② 回滚/报错消息的异步续体读的是会被下一项覆盖的 `busyBefore/busyLatest`（把同批 dsh-context 的 `0.95.0` 拼成了 find-all 的版本号）→ 改为 `startOne` 时的不可变快照 `itemBefore/itemLatest`。
- 0.5.2：更新结果认 `application`：`applied`（0.3.x 多数是热重载）→ 行落 `current`、横幅说「已生效」不催重启；只有 `restart-required` 的才落新状态 `restart`（标签「重启生效」+ 原因）并计入待重启名单。重启弹窗的「已更新 N 个插件…」也只在有待重启项时出现。认不出的 `application` 仍走原来的 `unknown` 路径（不猜、不催重启）。
- 0.5.3：模块 19 `ime-selection-fix`（`features.imeSelectionFix`，默认开）——选中文字后用中文输入法打字会多吞选区后的字符（Lexical 0.49 contenteditable 的 composition 双重删除）：keydown 229 时先 `execCommand('delete')` 把选区删掉、光标折叠，再让输入法组字。
- 0.5.4：0.5.3 的绕过真机复测无效；加 `ime-trace` 诊断（见模块 19）确认真实输入法下的事件序列（keyCode、isComposing、先后顺序）、是否真走到 `acted`。诊断版先不发布。
- 0.5.5：真机诊断给出结论（微软拼音正常 / 搜狗复现；搜狗常不发 keydown 229 直接 compositionstart，data 还带 Lexical 插的 ZW）→ 绕过触发点从 keydown 改到 `compositionstart` 捕获阶段（Lexical 的 root 监听之前）做同样的预删选区。保留了 `ime-trace`（加入 text 片段），因为这一版仍要真机确认。
- 0.5.6：预删选区被真机否决（搜狗仍按旧选区替换）。改为 `compositionstart` 非折叠选区时 `stopImmediatePropagation()`，不让 Lexical 收到 start、由浏览器原生替换选区；Lexical 靠 input/compositionend 同步。仍带 `ime-trace`。**用户真机确认（2026-12-20）通过**：选中文字后用搜狗打字不再多吞。
- 0.5.7：桌面端重启改为 `app` 模式（模块 7）：host 起 detached 助手 `lib/restart-helper.cjs`，助手杀 Electron 主进程（按 PID，不 `/T`）→ 等 host 退 → 按镜像名清残留 → 用去掉 `ELECTRON_RUN_AS_NODE` 的干净环境重新拉起原 exe；不再走官方的「应用无法启动或已意外停止」对话框。助手起不来退回旧 `shell` 流程。客户端加 `app` 的确认/进行中文案。**用户真机确认（2026-12-20）通过**：重启后应用自动回来。
- 0.6.0：模块 18 改自研内置全文会话搜索：新增 `lib/search.js` + host `POST /api/ui-tweaks/search` + 客户端 `dshuiw-sr-*` 面板；Ctrl+Shift+F 打开自己的面板，不再依赖/调用 `@ryuu-64/dsh-find-all`；只走官方 `sessionQuery` 的 `listSessions`/`readTitle`/`filterEvents`。规则与验收记录见 `COMPAT.md`。
- 0.7.0：① 模块 18 加「选会话」多选下拉（默认全选、全选/清空/取消、改范围清旧结果并提示重搜、0 选拦截）；host 新增 `GET /api/ui-tweaks/search-sessions`、搜索请求支持 `sessionIds` 白名单、body 上限 256KB。② 新增模块 20 `find-in-session`：Ctrl+F 当前会话查找条，`完整会话` 用官方 client `sessions.binding().session.loadThrough(1)` 加载历史后做渲染文本查找（默认），`已加载` 不加载；高亮、上下条、计数、Esc。③ `features.inConversationFind` 新开关（默认开）。
- 0.7.0（同版修的两个真机问题）：① **模块 2 滚动条边界锁** —— 拖到轨道顶端/底端且指针不动时不再每帧强写 `scrollTop`。旧实现会陷入循环：写 `scrollTop=0` → DSH 预置一页历史 → 滚动锚点把 `scrollTop` 推回去 → 下一帧又写 0 → 再加载一页；真机实测在顶端停 3 秒 `scrollHeight` 从 8,456 涨到 76,385、渲染轮次 281 → 1,798（新渲染的回合默认展开，用户看到的就是「折叠的上下文自己展开了」）。现在锁在边界时只渲染拇指、不写 `scrollTop`，指针移动超过 2px 才解锁；修后同样操作只加载一页（8,456、281 轮）。② **搜索面板「选会话」下拉被裁切** —— 对话框 `overflow:hidden` 会把绝对定位的下拉裁掉；改为挂到 `document.body`、`position:fixed` 定位（`placePicker` 按按钮/对话框矩形算 left/width/top，下方空间 <150px 时向上展开并限制 `max-height`，resize 时重摆位），关闭/卸载时从 body 摘掉。
- 0.7.0（追加）：**空白会话不进候选** —— `buildSearchCandidateIds` 用 `sessionProjections.getProjectionsFromCache(header, ["sessionListMetadata"])` 读 `blank`，空白会话（0 回合、无标题）直接排除；服务缺失/无缓存行时不过滤。真机：候选 36 → 32、`blankSkipped: 4`、下拉不再出现「（未命名会话）」。
- 0.7.0（再追加，修卡死）：**Ctrl+F 不再整段加载历史** —— 新增 `POST /api/ui-tweaks/session-find`（宿主 `filterEvents` 返回命中 seq/出现次数），客户端只显示「加载更早」按钮，**点一次只 `loadOlder()` 一页**（早期版本是 `loadThrough(firstSeq)`，一次拉 3 万条，仍然卡）。查找条计数区固定 88px、「加载更早」用 `visibility` 占位，按钮长度不再跳。
- 0.7.0（再追加，修拖动打架）：**滚动条拖动不再与 DSH 的「加载更早」互相拉扯** —— 删掉 rAF 循环与 `onDocScroll` 里的回写，`scrollTop` 只在 `pointermove` 里写一次；`onDocScroll` 只 `render()` 同步拇指。旧实现每帧回写会与 DSH 预置历史/滚动锚点来回拉锯（表现为拖到一半内容突然展开、疯狂加载）。
- 0.7.0（再追加，修拖动跳变）：**拖动期间冻结几何** —— 按下时快照 `dragMaxTop / dragRange / dragThumbH`，拖动中 DSH 预置历史（`scrollHeight` 变大、拇指变矮）也不重算，拇指不会缩一下/跳一下；松手后恢复实时几何。
- 0.7.0（**最终方案，推翻前两版的护栏思路**）：**拖动改为增量映射** —— `applyDrag(dy)` 只把「本次指针位移 × 行程比例」叠到**当时的真实 `scrollTop`** 上，不再用指针位置反算绝对 `scrollTop`。
  - **真正的 bug 是绝对位置映射**：指针停在靠上位置时，每次都算出同一个绝对 `scrollTop`。DSH 预置历史后内容变长、滚动锚点把 `scrollTop` 推大，下一帧我们又写回那个小值 → 又落进自动加载区 → 再加载一页 → 无限循环（真机 8,456 → 76,385、281 → 1,798 轮）。增量叠加后基准跟着 DSH 的锚点走，不会被拽回去。
  - **「拖到顶会自动加载历史」不是插件 bug，是 DSH 的设计**。对照实验：直接拖截图里标红的**官方原生滚动条**到顶部，536 → 741 → 849 → 949 → **1,446 轮**、`scrollHeight` 38,072 → 88,711，同样连续加载；点官方「加载更早」按钮也是 298 → 405 轮、`scrollTop` 20,244 → 25,783 被推大。所以「官方不会」指的是官方能一路拖到顶、不卡住，不是官方不加载。
  - 之前三版护栏（夹在 `2*clientHeight`、`2*clientHeight+edgeOffset+32`、夹住拇指）全部删除：它们只是把 `scrollTop` 卡在自动加载区外，代价是**永远拖不到顶**（dsh-db-console 行程 2,082 被卡在 1,524，只到 73%），而且并没有消除循环。
  - 松手不再写回任何值（拖动中每一步都写在真实 `scrollTop` 上）；拇指也不再跟指针走，直接按真实 `scrollTop` 反算，避免内容被预置时「拇指和指针错位」。
  - 顺带清掉死变量 `dragOffsetY` / `dragRaf` / `dragWantReal` / `dragClamped` / `dragFixedTop` / `dragGuardTop` / `historyGuardTop`。
- 0.7.0（**再更正，护栏结论也推翻**）：增量映射本身不够，仍需阻止 DSH 的自动加载。真正原因（本机实测）：
  - 原生滚动条拖动时，按住期间只有 `scroll`、**没有 `scrollend`**（实测 8 个 scroll、0 个 scrollend），走不到 `checkHistory`；松手后才有一次 `scrollend`。所以原生拖到 `scrollTop=0` 时 `scrollHeight` 仍是 7,486、轮次仍是 140，**不加载**。
  - 我们写 `scrollTop` 会**立刻**产生 `scroll` + `scrollend`（实测 1ms 内），加上 `ChatReading` 的 500ms 抽样（`SCROLL_SAMPLE_INTERVAL_MS`）→ 必然检查 → 一进入「顶部 2 个视口」就 `loadOlder`，内容当场展开。
  - 用真实 CDP `mouseWheel` 滚到顶部也一样会加载（140 → 298 轮），说明自动加载与输入方式无关，**只要 `confirmHistoryStart()` 为真就会发生**。
  - 解法（**最终形态**）：拖动期间覆盖 `[data-chat-history].getBoundingClientRect`，把 `bottom` 报成 `-20000` 量级，让 `scroller.top - edge.bottom` 恒为正、`confirmHistoryStart()` 返回 false。元素本身不动（见下面「不能移动元素本身」）。松手后延迟 800ms（> 500ms 抽样周期）再还原，避免还原那一刻 `scrollTop` 还在加载区而被抽样命中。
  - 手动点「加载更早」不受影响（shield 只挡自动路径）：实测松手后点按钮仍 140 → 298 轮。
  - `applyDrag` 的行程比例改为**每次 pointermove 现算**（`range/maxTop`），不再用按下时的快照 —— 旧快照在 DSH 预置历史后失真，指针到顶却滚不到顶，表现为「拖到一半卡住，还得再拖一次」。
  - **不能移动元素本身**：第一版用 `transform: translateY(-20000px)` 把 `[data-chat-history]` 挪出判定范围，结果按钮也一起消失在屏幕外 —— 拖到顶时看不到「加载更早」（官方滚动条拖到顶是一直可见的）。改为只覆盖该节点的 `getBoundingClientRect`，把 `bottom` 报成 `-20000` 量级，元素本身不动、按钮照常显示；还原时 `delete` 掉覆盖的方法。
- 0.7.0（**定案**）：滚动条拖动最终形态 = **增量映射 + 拖动期间覆盖 `[data-chat-history].getBoundingClientRect` + 松手 800ms 后还原 + 行程比例每次 pointermove 现算**。真机（Web GUI 61010 / dsh-web-shell 140 轮）：
  - 连续拖到 `scrollTop = 0`，`scrollHeight` 全程 7,486、轮次全程 **140**，按钮 `edgeTop = 92` 可见；
  - 松手 3 秒后 `patched = false`、仍 0 / 7,486 / 140；
  - 手动点「加载更早」仍正常 140 → 298；滚轮正常；拖到底 `scrollTop = 6761 = max`；切会话无残留。
  - **中间试过的三个方案都已废弃**：① 边界锁（拖到端点不再写 `scrollTop`）；② 护栏夹住 `scrollTop`（`2*clientHeight` → `2*clientHeight+edgeOffset+32`）；③ `transform` 移动元素。它们要么拖不到顶，要么把按钮移出屏幕，要么没消除循环。
- 0.7.0（查找条改版，用户提的四点）：
  1. **焦点不跟随** —— 原 `scrollIntoView` 会把整条消息拉进视野。改为按 `Range.getBoundingClientRect()` 算 `scrollTop` 并居中；矩形要**延后一帧**读（`requestAnimationFrame`），否则 `recompute` 刚跑完布局未落定，读到的是旧值（实测 target 算出 -249 而实际应为 0）。
  2. **一行太长** —— 七个控件一行挤成很长一条。改两行：上行搜索框 + 关闭，下行计数 + 上下 + 范围 + 加载更早；面板固定 300px。
  3. **范围按钮太长** —— 「范围：完整会话」整句塞按钮里。改 `<select>` 下拉，三项。
  4. **缺「单次展开」** —— 新增第三档 `page`：不预先查宿主日志（`runFind` 里 `scope !== 'full'` 直接 `recompute`），`updateMoreBtn` 只要有查询词就给按钮，点一次 `loadOlder()` 翻一页。
- 0.7.0（查找条连带修）：**程序化写 `scrollTop` 会触发 DSH 自动加载历史**。查找条滚动到命中时也会踩到（实测查「的」把 99 轮拉到 492 轮）。加 `shieldAutoLoad()`（与滚动条拖动同一手法：覆盖 `[data-chat-history].getBoundingClientRect`，延时 800ms 还原）。
  - **踩坑**：第一版把 `shieldAutoLoad` 插到了 `installGlobalSearchShortcut`（模块 18）里，而调用点在 `installFindInSession`（模块 20），运行时报 `shieldAutoLoad is not defined`，`try/catch` 把错误吞了，表现为「函数被调用但 `scrollTop` 没变」。**两个模块各自独立闭包，不能跨模块引用。**
- 0.7.0（插件详情页重启）：`findDetailTabSeat()` 认 `role=tab` 且命中「对话/轨迹/上下文/编队/统计」中至少 3 个的 tablist，作为详情页挂载点；详情页只挂「立即重启」（那里不是插件列表，放「检查更新」会误导）。
  - **挂载位置踩了三次坑**（用户连续纠正）：① 塞进 `tablist` 本身 → 破坏 tab 等宽、跟着标签滚、垂直对齐跟着走（「歪到哪里去了」）；② 改挂 `tablist` 的父容器 + `margin-left:auto` → 跑到 `headerActions` 最右端（「又跑最右边去了」）；③ **最终**：紧跟官方「费用明细」按钮（`button.cm-stat-header`）之后，用 `insertBefore` 插在它那个 div 的后面，并去掉 `margin-left:auto`。
  - **尺寸也要对齐**：只改位置不够，按钮比旁边的「费用明细」高（26 vs 22）、`top` 差 2px，看着还是歪。对齐到官方 `.cm-btn`：`height:22px; font-size:11px; line-height:20px; border-radius:6px; padding:0 8px`。实测两者 `top` 都是 14、`h` 都是 22。
  - **不要按页面类型限制挂载**：`button.cm-stat-header`（「PTC 模式 / 费用明细」那排）在会话视图里也有，用户要的就是挂在那儿；加 `[data-plugin-panel]` 判据会把它整个关掉（用户：「你刚刚搞对了位置，怎么又搞回去了」）。
- 0.7.0（再追加，修消失）：**右侧栏打开时滚动条不再消失** —— 官方右侧调宽条在侧栏打开时被压成宽度 0（`left` 还挪到侧栏边界 830），旧 `place()` 因 `hb.width <= 0` 直接 `setHostVisible(false)`。改为按**对话列右缘**算位置：优先 `[data-conversation-content] [data-chat-flow]` 的 `right`，退回 `--dsh-chat-content-width` 公式，再退回调宽条/滚动区右缘；外扩 `COLUMN_INSET = 27`（实测 1112-1085）。真机：侧栏关闭 1098..1112（与旧位置一致），打开 665..679（列右缘 652+13），拖动仍生效（scrollTop 0→1977）。
- 0.7.0（源码佐证）：「按住指针 DSH 就不会自动加载」的假设**不成立**。DSH 里 `historyInputHeld` 只喂给「加载更早」按钮的文案（`more`/`processing`），`checkHistory()` 的判定是
  `if (!input.hasMore || (this.historyIntent !== 'manual' && (this.reading.followingTail || !this.viewport.confirmHistoryStart()))) return;`
  —— **完全不看 `historyInputHeld`**。`onHistoryPointerDown` 挂在 `[data-conversation-scroll]` 上（capture），而自绘滚动条的指针事件发生在 `document.body` 下 shadow DOM 的 track 上，DSH 收不到 `pointerdown`。这也是为什么「让 DSH 以为用户在拖」走不通 —— 但既然自动加载本来就是 DSH 的正常行为，这一点不影响最终方案。

## 待办

- [ ] 入口按钮常驻侧栏 `sidebar.footer.action`（有更新时加角标）。
- [ ] i18n（`ctx.locale.register`）。
- [ ] registry 对齐（面板查 npmjs、安装走 `.npmrc` 镜像）；`pluginManager.registries()`。
- [ ] `pendingBuilds` 的「允许脚本并重试」入口；`removable === false` 的行隐藏或标注。
- [ ] 窗口记忆「零闪现」需要常驻 watcher（未采纳，待确认）。

## 发布

- npm 不允许覆盖已发布版本：**先升版本、再提交、最后发布**；发版前 `npm pack --dry-run` 核对 `files`。
- 版本号在两处：`package.json` 的 `version` 与 `lib/client.js` 的 `BUILD`，必须同步。
- Token：账号不开 2FA，用 granular token（All Packages + Read/Write）；`npm config set //registry.npmjs.org/:_authToken=…`（`.npmrc` 已 gitignore）。token 失效表现是 `npm whoami` 直接 E401。
- 包是 scoped，`publishConfig.access: "public"` 已配置。
