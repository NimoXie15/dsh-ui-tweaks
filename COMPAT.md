# 兼容性验收记录

> 规则见 `.dsh/skills/deepseek-harness.md` 的「兼容声明与低耦合」：`dsh.engines.dsh` / peer 范围只是**允许安装**的门禁，不是兼容证明。要声称支持某个 DSH 版本，必须在该确切版本上跑过验收并记在这里；没跑过的写「未验证」。
>
> 本表从 0.6.0 起逐条登记；更早版本（0.5.6 输入法、0.5.7 桌面重启等）的真机验收记录散落在 `DEVELOPMENT.md` 版本要点里，没有统一成表格。

| DSH 版本 | 插件版本 | 验收日期 | 验收范围 | 未验证 / 边界 |
| --- | --- | --- | --- | --- |
| 0.3.0-rc.5 | 0.6.0 | 2026-12-25 | 见下 | 见下 |
| 0.3.0-rc.5 | 0.7.0 | 2026-12-25 | 见下 | 见下 |
| 0.4.0-rc.1 | 0.7.0 | 2026-12-30 | 搜索索引路径 | **未完整验收**：只验了 `ctx.sessionSearch` 可用性与索引查询；插件整体在 0.4.0-rc.1 上未做全量冒烟 |
| 0.4.0-rc.2 | 0.7.1 | 2027-01-01 | 部分：搜索索引路径 + 渠道路由 + 门禁预检 + 豁免归并器 | 见下 |
| 0.4.0-rc.2 | 0.7.1（未发版改动） | 2027-01-02 | 待验收：点搜索结果定位命中处；更新面板 HMR 僵尸实例修复（仅离线验证） | 见下 |

## 0.4.0-rc.2 × 0.7.1（未发版改动）· 2027-01-02

**尚未做真机验收**（需完全重启 DSH 让 `lib/search.js` 生效，再在 UI 里点搜索结果实测）。已完成：

- `lib/search.js` 桩测试 11/11：索引路径 response 命中 `seq=12027 / field="response"`，title 命中 `seq=null / field="title"`；扫描路径正文命中 `seq=42 / field="response"`，仅标题命中 `seq=null / field="title"`。
- `node --check lib/search.js`、`node --check lib/client.js` 通过。
- 桌面端 `client-log.jsonl` 00:0x 里有新 BUILD `0.7.1-20270101-2345` 的 boot 行，说明前端已 HMR 热载；但 host（pid 18024，01-01 09:49 启动）仍是旧进程 → 改 `lib/search.js` 后必须完全重启才会带 `seq`/`field`。
- 更新面板僵尸实例修复：仅代码通读 + 语法检查；用户重启后确认界面恢复正常。

**待验收（真机 UI）**：

- Ctrl+Shift+F 搜一个词，点一条正文命中的结果 → 跳到该会话、命中处滚到视野内、`dshuiw-hit` 高亮约 8 秒。
- 标题命中只打开会话；更早历史里的命中按需 `loadThrough` 后能定位；折叠的思考/工具自动展开后定位；从底部出发不被拽回底部；连点两条结果不打架。

## 0.4.0-rc.2 × 0.7.1 · 2027-01-01

环境：Windows / DSH `0.4.0-rc.2`（stable 渠道）/ desktop profile `link:` 自仓库。

**已验证**（真机：运行中的 host 进程 pid 18024，通过 host 自带 inspector 127.0.0.1:9230 直接调用其 webServer 上已注册的插件路由 handler，不是模拟）：

- `POST /api/ui-tweaks/search {"query":"滚动条"}` → 200，`ok:true`，`indexed:true`，items=5，耗时 227ms；client-log 新增一条 `search-path`：`{"path":"index","ms":227,"ok":true,"items":5}`。
- 字段范围对比（直接调官方 `sessionSearch.stream`）：3 字段（title/prompt/response）= 7 个会话；5 字段（+thinking+tool-call）= 11 个；不传 fields（官方默认）= 11 个。本插件走 5 字段，与官方默认一致。插件返回 5 条是因为排除了 15 个归档会话（11 条命中里有 6 条属于归档会话）。
- `GET /api/ui-tweaks/dsh-channel` → 200，`{"ok":true,"channel":"stable","channelVersion":"0.4.0-rc.2","running":"0.4.0-rc.2","source":"app-update.yml+dist-tags"}`。
- `POST /api/ui-tweaks/check-policy` → 200，`ok:true, blocked:false, blockers:[], exempted:9, checked:7, unknown:0`，耗时约 5.3s；client-log 新增 `check-policy` 诊断条。
- `POST /api/ui-tweaks/normalize-excludes` → 200，`ok:true, changed:false, kept:19 条, removed:[]`（真实 profile 副本跑也是 changed:false / removed:[]）。
- 真实 profile 的 dry-run（`pnpm install --lockfile-only --dry-run`，pnpm 12.9.1）→ `✓ Lockfile passes supply-chain policies (133 entries)`。
- 归并器回归测试 16 项全过（事故场景、合并写法 `'pkg@v1 || v2'`、预发布方向、裸名、锁文件缺失/停旧版、重复组 locked+newer、全旧组保守保留、真实 profile 副本）。

**未验证**：

- 桌面 Electron 窗口里真按 `Ctrl+Shift+F` 打开面板、在 UI 里搜一次（本轮验证是直接调 host 路由 handler + 日志能对上，没走按键→面板→UI 渲染）。
- stable 渠道过滤在**真实待更新列表 UI**里的表现（选版函数 `pickVersionForChannel` / `meetsChannel` 用真实 registry 数据单测过：alpha 版本被筛、全筛空退回全候选，但没在面板上真实看到「已按 stable 渠道限制选版」那行文案；本轮扫了已装 13 个第三方包的 registry 版本，当前没有哪个已装包存在「要求高于 0.4.0-rc.2 的版本」可筛）。
- 归并器修完后的新一轮安装/卸载（新 BUILD 需重启后才生效；本轮只验证了归并器函数与路由）。

## 0.4.0-rc.1 × 0.7.0 · 2026-12-30

环境：Windows / DSH `0.4.0-rc.1` / desktop profile `link:` 自仓库。

**验证范围**（仅此，不代表整体兼容）：

- `ctx.get("sessionSearch")` 可用，`capabilities()` 返回 `{enabled:true, indexedFields:[title,prompt,response,thinking,tool-call], maxLimit:100}`。
- 索引位于 `%DSH_HOME%/cache/session-search/*.sqlite`（本机 216MB，120 个会话 / 118,685 条文档），DSH 启动后由 `dsh-base` 默认挂载的 `session-search-sqlite`（`warmup:false`）维护。
- 索引查询实测：`cjk_fts MATCH` 约 0.3 ms；同一份语料用 `docs.text LIKE` 全表扫描 92–115 ms。对照旧路径（逐会话 `sessionQuery.filterEvents`，每次 `corpus.load` 无缓存）全量约 2.5 秒、单会话峰值可能 600MB。

**未验证**：

- 插件其余模块（更新面板、调宽条、查找条、预设、配置面板等）在 0.4.0-rc.1 上均未做冒烟。
- `engines.dsh` 已放宽到 `<0.5.0`，但这是「允许安装」的门禁放宽，**不等于兼容证明**。0.4.0 正式发布前不承诺完整支持。

## 0.3.0-rc.5 × 0.7.0 · 2026-12-25
> 注：本节较早的「完整会话」档验证记录（`loadThrough(1)` / `session-find`）对应已删除的功能；用户要求整体移除该档及其宿主查询链路（2026-12-28），历史记录仅作存档。



环境同上（Windows / DSH `0.3.0-rc.5` / desktop profile `link:` 自仓库 / DSH Web GUI + agent Chromium）。0.7.0 在 0.6.0 基础上加「选会话」多选下拉、Ctrl+F 当前会话查找，并修了三个真机问题：下拉被裁切、右侧栏打开时滚动条消失、**滚动条拖动触发 DSH 自动加载历史**（最后一个改了五版才定案，过程见 `DEVELOPMENT.md`）。

**跑过的**

- 搜索面板「选会话」：`GET /api/ui-tweaks/search-sessions` 真实返回 36 个候选（32 个有标题）；面板默认「会话：全部（36）」、下拉 36 项全勾；取消 1 项 → 「已选 35 / 36」；搜索状态「已扫描 7 / 35 个会话」（`total` 随选择变化，`sessionIds` 白名单生效）；全选/清空切换清掉旧结果并提示重搜；0 选提示「请至少选择一个会话」且不发请求；下拉 `document.body` + `position:fixed`，rect 202→492（290px 高 / 654 宽 / 36 项）完整可见（修前会被对话框 `overflow:hidden` 裁成一条）。
- 空白会话过滤（0.7.0 追加）：`/search-sessions` 由 36 → **32**（`blankSkipped: 4`，`untitled: 0`）；`POST /search` 的 `total` 同步变 32；下拉不再出现「（未命名会话）」。被排除的 4 个会话在磁盘上都是 `blank: true / turns: 0 / title: null`（`session-796957d8…`、`514b95be…`、`776e4ee3…`、`d3d37fc6…`）。
- Ctrl+F 当前会话查找（31k 事件会话）：打开聚焦、`范围：完整会话`；输入「输入法」触发 `loadThrough(1)`（计数「加载历史…」）→ `1 / 23`，`dshuiw-find`/`dshuiw-find-active` 两层高亮存在；「下一个」→ `2 / 23`，命中矩形落在滚动区内；切「已加载」→ 0 命中「无结果」且不触发加载；切回「完整会话」→ 复用已加载历史直接 `1 / 23`；Esc 关闭并清高亮。
- 滚动条拖动不再无限循环（0.7.0 第 4 版方案，已被最终方案取代）：增量映射把「拖到一半自动展开」的死循环消除了 —— 按住指针停在顶部 5 秒，`scrollHeight` / 轮次不再变化（修前 8,456 → 76,385、281 → 1,798 轮）。
- Ctrl+F 不再整段加载（0.7.0 追加，最终形态）：`/session-find` 对当前会话「输入法」返回 `total 10 / docs 8 / firstSeq 10`；输入后窗口仍是 114 轮、`scrollHeight` 4,322（**没有自动加载**），计数 `0 / 10`、按钮「加载更早」；点一次只 `loadOlder()` 一页（早期 `loadThrough(firstSeq)` 一次拉 3 万条的版本已废弃）。查找条计数区固定 88px、「加载更早」用 `visibility` 占位，按钮长度不再跳。
- 右侧栏打开时滚动条不再消失（0.7.0 追加）：侧栏关闭时宿主 1098..1112（与旧位置一致）；打开后官方调宽条 `width:0`、`left` 挪到 830，旧代码会 `display:none`；现在宿主 665..679（列右缘 652 + 13），thumb 可见（t 553 / h 72），拖动仍生效（scrollTop 0 → 1977）。
- 拖动不再触发自动加载、可一路到顶（0.7.0 最终，真机）：dsh-web-shell（140 轮 / `scrollHeight` 7,486 / `clientHeight` 725）从 thumb 连续拖到 `scrollTop = 0`（拇指 76..133 = 轨道顶端），`scrollHeight` 全程保持 7,486、轮次保持 **140**；松手后 3 秒仍 0 / 7,486 / 140，`[data-chat-history]` 的 `getBoundingClientRect` 覆盖已 `delete`（`patched = false`）。修前同一操作是 140 → 298 轮、`scrollHeight` 7,486 → 26,527，`scrollTop` 被弹到 19,041。
- **原生滚动条拖到顶不加载**（0.7.0 对照，真机）：直接拖 x≈1252 的原生滚动条到 `scrollTop=0`，按住期间 8 个 `scroll`、**0 个 `scrollend`**，`scrollHeight` 保持 7,486、轮次保持 140；松手后才有一次 `scrollend`，仍 140 轮。这解释了「官方不会自动加载」的真正原因。（**2026-12-28 复测推翻**：同一 Web GUI 路径下原生滚动条拖到顶松手后 DSH 会立即加载一页，见下一节。）
- 真实滚轮也会自动加载（0.7.0 对照，真机）：CDP `mouseWheel` 向上滚 2,400px，`scroll` 到 1,335 → `scrollend` → `hist-loading` → `hist-pendingConsumption` → `hist-idle`，140 → **298 轮**、`scrollHeight` 7,486 → 26,527。说明自动加载与输入方式无关，只取决于 `confirmHistoryStart()`。
- 手动「加载更早」不受 shield 影响（0.7.0，真机）：拖到 `scrollTop=0` 松手（140 轮不变）后点官方按钮，仍正常加载到 298 轮 / 26,527。
- 「加载更早」按钮拖动期间可见（0.7.0 追加，真机）：第一版用 `transform: translateY(-20000px)` 移动元素，按钮跟着消失在屏幕外（`edgeTop = -19908`）。改为只覆盖 `getBoundingClientRect`（报 `bottom ≈ -19882`）后，元素真实位置 `edgeTop = 92`，拖到顶时截图确认按钮清晰可见；松手 3 秒后 `patched = false`（已还原）、`scrollTop` 仍 0、轮次仍 140。
- 拖到底与切会话回归（0.7.0，真机）：dsh-web-shell 拖到底 `scrollTop = 6761 = max`、拇指 610..667 = 轨道底端；切到 dsh-db-console（99 轮 / 2,807）`patched` 无残留，拖到顶 `scrollTop = 0`、99 轮不变、松手 3 秒后仍 0 / 99。
- 查找条两行布局 + 范围下拉三档（0.7.0，真机）：面板 `rect` 300×72、`rows = 2`；`select` 三项 `loaded:已加载` / `page:单次展开` / `full:完整会话`，默认 `full`；搜索框宽 253px（`flex:1`，不再固定 180px）。
- 查找焦点跟随居中（0.7.0，真机）：dsh-web-shell 查「dsh」→ `1 / 11`、`scrollTop` 0（首个命中在顶部，target 为负被 clamp 到 0）；按「▼」→ `2 / 11`、`scrollTop` 1382，命中矩形中心 **438** vs 视口中心 **439**（差 1px）；两次轮次都保持 140（未触发自动加载）。
- 程序化滚动不再触发自动加载（0.7.0，真机）：修前查「的」会 `scrollTop` 写入后被 DSH 判成滚到顶部，99 → **492 轮**；加 `shieldAutoLoad` 后查「的」为 `1 / 26`、99 轮不变。
- 更新按钮（0.7.0，用户真机确认「不错」，当前形态）：插件页工具栏「刷新」左边两枚「检查更新」「重启」；对话页「重启」在标题栏右侧按钮组最左（`conversation.session.header.utilities`，`order: -20`），文案统一「重启」，红色危险字、样式与插件页（官方 Button outline + `_addButton`，32px）一致。旧版（紧跟「费用明细」、`cm-*` 类、22px 高、文案「立即重启」）已删除；旧真机记录（`headText = …立即重启`、`h=22`）作废。
- 单次展开档导航与计数（0.7.0，真机）：查「dsh」→ `1 / 11（已加载）`，「上一个」可点（`disabled=false`）；点「上一个」（已在第 1 个命中）→ `1 / 115（已加载）`、140 → 405 轮（加载了一页）。
- 离线：`lib/search.js` 0.6.0 的 46 条 + 0.7.0 新增 13 条（候选/批量标题/兜底/白名单/空数组/未知 id/兼容）全过；`node --check` 三个文件通过；closing check 通过。

**未验证 / 边界**

- 桌面 Electron 客户端的原生 `Ctrl+Shift+F` / `Ctrl+F` 键位本轮未按（Web 端用临时 `web:windows` 键位与 CDP `Input.dispatchKeyEvent` 触达，测完已清理 `dsh.keybindings.v1`）。
- 浅色主题、macOS/Linux、超大历史下 `loadThrough` 的内存占用与取消延迟、`filterEvents` 的失败路径 UI 未验。
- 桌面 Electron 客户端的原生滚动条拖动**未验**（本轮全部在 Web GUI 61010 上做，用 CDP `Input.dispatchMouseEvent` 驱动）；桌面端如表现不同需按同样步骤复测。
- 拖动期间屏蔽自动加载用的是覆盖 `[data-chat-history].getBoundingClientRect`，若 DSH 后续版本改读别的属性（如 `offsetTop` / `getClientRects`）会失效，表现为拖到顶又自动加载。

### 2026-12-28 追加：滚动条「松手 / 悬停」触发加载的排查（build `0.7.0-20261228-1256`；**方向已被用户否决，见下一节**）

环境：Windows / DSH `0.3.0-rc.5` / desktop profile `link:` 自仓库 / DSH Web GUI `http://127.0.0.1:59975`（agent 浏览器，`window.__DSHUIW_BUILD__` 确认 1256）+ CDP `Input.dispatchMouseEvent`。会话 `dsh-db-console`（`scrollHeight` 2,929 / `clientHeight` 723 / `scrollTop` 2,206 = 底部；`hasMore` 为真，边缘按钮 `[data-chat-history]` 在顶部）。

**复测与推翻**

- 原生滚动条（x≈1251，宽 5px）从底部拖到顶：按住期间不展开；松手后 `[data-chat-history]` 立即 `idle → pendingConsumption`，约 +300ms `scrollHeight` 2,929 → 6,368、`scrollTop` 0 → 3,439、状态回 `idle`。即**官方滚动条拖到顶松手会自动加载一页**（上一节「原生拖到顶不加载」的旧结论作废）。
- 按住原生滚动条停在 `scrollTop=212`（顶部加载区内）1.5 秒：按住期间 DSH 已把状态置为 `pendingConsumption`（已请求 `loadOlder`），但页面在按住期间没有展开。
- 旧 build 1235 复现用户报告（带 800ms 延迟还原 + `transitionend` 拦截）：自绘滚动条拖到 `scrollTop=0` 松手，等 1.3 秒仍 `scrollHeight` 2,929 / `scrollTop` 0；随后鼠标移到普通段落（`P`）无反应；移到官方带 0.1s `color` 过渡的按钮（`BUTTON.hE4tRW_root`「已完成，用时 3分20秒」）→ 该按钮 `transitionend` 后立刻 `scrollHeight` 2,929 → 6,368、`scrollTop` 0 → 3,439。
- 同步实测：拇指 hover 的 `transitionend/transitioncancel` 只在我们的 shadowRoot 内触发，**到不了 document**（document 捕获段一条没收到）；因此 `c6e66ea` 的 `blockHoverTransitionEnd` 无效且多余，已删除。真正触发链路是 **DSH 自己按钮的 `transitionend`** → DSH 注册在 document 捕获段的 `onHistoryRelease`（不校验 target）→ `events.history()` → `requestHistoryCheck()` → `checkHistory()`。
- 根因：原生滚动条松手会发 `scrollend` → DSH 立刻检查并加载；我们的盾把拖动期间每次 `scrollTop` 写入产生的 `scrollend` 引发的检查都挡了，松手后又延迟 800ms 才还原，松手那次检查落空；800ms 后已没有检查，之后任意一次 `transitionend`（悬停官方带过渡按钮）触发的检查就在顶部区执行了 `loadOlder` —— 表现为「拖到顶后鼠标经过上部才自动加载」，与原生不一致。

**修复（build 1256）**

- 拖动期间保留 `shieldHistoryEdge`（覆盖 `[data-chat-history].getBoundingClientRect`，防我们写 `scrollTop` 产生的即时 `scrollend` 让拇指还没到顶就加载）；**松手立即还原**，并在 `release()` 里补发一次 `scrollend`（`new Event("scrollend", { bubbles: true })` 派发到滚动区），让 DSH 走 `onScrollEnd → events.history() → requestHistoryCheck()` —— 与原生滚动条松手同一条路径。删掉 800ms 延迟与 `blockHoverTransitionEnd`。

**修后验证（build 1256，同环境）**

1. 拖到 `scrollTop=0` 松手：+0ms `[data-chat-history]` 变 `loading`（已触发自动加载）；+100ms `scrollHeight` 2,929 → 6,368、`scrollTop` 0 → 3,439、状态 `idle`。之后把鼠标移到带过渡的 `BUTTON.hE4tRW_root` 并停留 1.6 秒：`scrollHeight` 仍 6,368、不再加载。
2. 拖到 `scrollTop=1,996`（顶部加载区外：边缘 `bottom=-1,876`，距滚动区顶 1,954 > 2×723）：松手后 1.5 秒不加载；悬停带过渡按钮 1.5 秒仍不加载。
3. 从 1,996 继续拖到 `scrollTop=519`（进入顶部加载区）松手：+0ms `loading`；+120ms `scrollHeight` 6,368 → 9,579、`scrollTop` 3,730、状态 `idle`；之后无悬停误触发。
4. 手动点「加载更早」按钮：`scrollHeight` 9,579 → 14,157，仍正常加载一页。

**未验证**：桌面 Electron 客户端本轮桌面会话锁定，未用真鼠标复测（Web GUI + CDP 真实指针事件与 DSH 源码路径一致）；原生滚动条按住 1.5 秒后松手未等到 `pendingConsumption` 被消费（CDP 驱动原生滚动条时 `pointerup` 行为可能与真实鼠标不同），不影响自绘滚动条的结论。

### 2026-12-28 追加二：拖到顶**不自动加载**（build `0.7.0-20261228-1338`，当前形态）

用户反馈（对 1256）：「滚动条问题你还是没解决啊，你理解问题是什么了吗？」——1256 让自绘滚动条松手立即加载一页，等于把「拖到顶会自动加载更早」做得更快，仍不是用户要的。**用户要的是：拖到顶就停在顶，不自动加载「加载更早」，也不要在之后鼠标经过上部时突然加载；要更早历史时自己点 DSH 的「加载更早」按钮。** 上一节关于「原生松手会自动加载」的对照记录仅作存档，不再作为目标行为。

**修复（build 1338）**

- `shieldHistoryEdge(on)` 的 `off` 分支不再直接还原；松手时调 `settleShieldAfterDrag()`：用**原始 rect**（`edgeOriginalRect`，不受盾影响）按 DSH 的 `confirmHistoryStart` 判据判断当前位置是否仍在顶部加载区（`scroller.top - edge.bottom <= clientHeight * 2`，`inHistoryStartZone()`）。**在区内就保持盾** —— 此后 DSH 的松手检查、500ms 抽样、`ResizeObserver`、任意 `transitionend`（悬停带过渡按钮）触发的 `requestHistoryCheck()` 都因 `confirmHistoryStart()` 返回 false 而不会 `loadOlder`。离开顶部区（`onDocScroll`，且不在拖动中）、在对话内容上滚轮（`onDocWheel`，仅作用于 `sp` 内的事件，排除我们的滚动条宿主）、切会话或宿主移除（`ensure`）时立即还原。`ensure()` 每 700ms 调 `maintainShield()`：React 换掉 `[data-chat-history]` 节点时把盾挪到新节点；若位置已出区则清盾。手点 DSH「加载更早」走 `loadEarlier → historyIntent="manual"`，`checkHistory()` 跳过 `confirmHistoryStart()`，不还原也能正常加载；加载后滚动锚点把 `scrollTop` 推离顶部区，`onDocScroll` 随即将盾还原。
- 删掉 1256 的 `notifyHistoryRelease()`（补发 scrollend）。`blockHoverTransitionEnd`、800ms 延迟、TEMP-DIAG 均已在上一轮删除，本轮保持删除。

**修后验证（build 1338，Web GUI 59975，`dsh-db-console`，`scrollHeight` 初始 2,929 / `clientHeight` 723 / 底部 `scrollTop` 2,206）**

1. 自绘滚动条拖到 `scrollTop=0` 松手：`[data-chat-history]` 的 `getBoundingClientRect` 覆盖仍在（own property `patched=true`，`edge.top` 读数 -19,906）；松手后 2 秒内 `scrollHeight` 始终 2,929、`scrollTop` 0、状态 `idle`，**不再在松手时加载**。
2. 接着把鼠标依次移到 3 个带 0.1s `color` 过渡的官方按钮（`BUTTON.hE4tRW_root` @ 600/700/800,420）并各停留 450ms，再等 1.2 秒：`scrollHeight` 仍 2,929、`scrollTop` 0、状态 `idle`，**悬停不再触发加载**。
3. 保持上述状态，用真实鼠标点击 DSH 顶部「加载更早」按钮（按钮 rect 716.5..812.5 × 94..120）：+0ms `idle→loading`；+120ms `scrollHeight` 2,929 → 6,368、`scrollTop` 0 → 3,439、状态 `idle`；+400ms `patched=false`（已离开顶部区自动还原盾）。手动加载正常。
4. 重新加载页面回到 2,206；把自绘滚动条拖到 `scrollTop=600`（顶部区内）松手：+600ms 仍 600 / 2,929 / `patched=true`；鼠标移到带过渡按钮并停留 700ms 仍 600 / 2,929 / `idle`（悬停不加载）；随后在对话内容区 (600,300) 用 `Input.dispatchMouseEvent(type=mouseWheel, deltaY=-300)` 滚轮：+100ms `scrollTop` 3,739、`scrollHeight` 6,368、状态 `idle`、`patched=false` —— 滚轮立即还原盾并走 DSH 自己的自动加载，正常生效。

**同轮：Ctrl+F 查找条去掉「加载更早」按钮与范围档（build 1338；范围档已在 1351 恢复，见下节）**

- 用户质问截图里查找条下行的「加载更早」按钮：「你这加载更早的按钮何意味？什么时候让你加了？」——该按钮是之前「单次加载」档带的 `moreBtn`（`loadOnePage()` 的入口），并非 DSH 的功能，用户从未要求。整块删除：范围下拉 `scopeSel`、`loaded/page` 两档状态、localStorage `dshuiw-find-scope` 读写、`sessions` 服务注入、`loadOnePage()`、`updateMoreBtn()`、`updateScopeLabel()`、加载态/失败态文案与样式；查找条现在只有：上行搜索框 + ✕，下行计数 + ▲ + ▼，只搜当前已加载 DOM。
- 验证（build 1338，同页面）：CDP `Input.dispatchKeyEvent` Ctrl+F 打开 → `.dshuiw-fb` 存在，按钮仅 `["✕","▲","▼"]`，`selects=[]`，两行子元素数 `[2,3]`，宽 300 / 高 68.19；`Input.insertText("条")` 后计数 `1 / 1`、`CSS.highlights` 的 `dshuiw-find` 与 `dshuiw-find-active` 都存在；点击 ▲/▼ 正常（单命中保持 1/1）；Esc 后查找条消失（`b` 不存在）。源码扫描：`installFindInSession` 内已无 `moreBtn/scopeSel/loadOnePage/loadError/loadFailed/loadSeq/addedCount/...` 引用。

### 2026-12-28 追加三：恢复查找条范围两档（build `0.7.0-20261228-1351`，当前形态）

- 用户追问：「选择范围模式咋没了？之前不是还有已加载和单次加载两个模式吗？」——1338 把范围档和按钮一起删过头了。**恢复**（从 `7f3b196` 的模块原样接回，再摘掉按钮）：范围下拉（`已加载` / `单次加载`，默认 `page`）、`loaded/page` 状态与按会话 localStorage 记忆、`sessions` 注入、`loadOnePage()`、`updateScopeLabel()`、`updateCount` 的「（已加载）」文案与 title 提示、`moveMatch` 在第一处/无命中时按「上一个」加载一页、`focusOn` 的 `afterLoad` 定位。**保持删除：查找条里的「加载更早」按钮（`moreBtn`/`updateMoreBtn`）**——用户只反对那个按钮；`page` 档加载一页的入口是第一处/无命中时按「上一个」（▲）。源码扫描：`installFindInSession` 内无 `moreBtn`/`updateMoreBtn` 引用，有 `scopeSel/loadOnePage` 等。
- 验证（build `0.7.0-20261228-1351`，Web GUI 59975，`dsh-db-console` 重新打开后 `scrollHeight` 2,929 / `scrollTop` 2,206）：CDP Ctrl+F 打开 → `.dshuiw-fb` 存在，按钮 `["✕","▲","▼"]`（没有「加载更早」），`select` 值 `page`、选项 `["已加载","单次加载"]`，两行子元素 `[2,4]`；`Input.insertText("条")` → `0 / 0（已加载）`，title「当前已加载内容里没有命中；点『上一个』（▲）往上加载一页」；切「已加载」→ `无结果`、title 为空；切回「单次加载」→ `0 / 0（已加载）`。点 ▲ → `loadOnePage` 生效：`scrollHeight` 2,929 → 6,368、计数 `1 / 1（已加载）`、`dshuiw-find` 高亮存在、定位到命中（`scrollTop` 2,324）；Esc 后查找条消失。

### 2026-12-28 追加四：两套「屏蔽自动加载」合并成共享盾（build `0.7.0-20261228-1415`，当前形态）

用户追问「你收尾这么快？收尾的定义是什么？」，复查发现上一轮漏了一处真实缺陷：自绘滚动条与 Ctrl+F 查找条**各自**实现了一套覆盖 `[data-chat-history].getBoundingClientRect` 的盾，并且各自 `delete` 还原，互相抹掉。

**缺陷复现**（build 1351）：拖到顶（滚动条持盾，`ownRect=true` / `edgeTop=-19906`）→ 开查找条输入「已完成」（计数 `1 / 4`，查找条也持盾）→ 查找条 800ms 延迟释放把滚动条的盾 `delete` 掉（`ownRect=false` / `edgeTop=94`）→ 悬停 DSH 带 0.1s `color` 过渡的 `BUTTON.hE4tRW_root` → `scrollHeight` 2,929 → 6,368、`scrollTop` 0 → 3,439，「拖到顶后悬停就自动加载」老毛病回归。

**修复（build 1415）**：新增模块级 `historyShield`（引用计数 `acquire/release(owner)` + `maintain()` + `rect()`）；滚动条侧改为 `sbShieldOn` 布尔 + `acquire/release("scrollbar")`，查找条侧改为 `findShieldHeld` + `acquire/release("find")`，计数归零才真正还原；`maintain()` 在 React 换节点时把盾挪到新节点；`rect(edge)` 返回不受盾影响的真实矩形供「是否仍在顶部加载区」判断。查找条 `closeFindBar` 仍延迟 800ms 释放，`onDispose` 立即释放。

**修后验证（build 1415，Web GUI 59975，`dsh-db-console`，`scrollHeight` 初始 2,929）**

1. 拖到顶（`top 0`）松手 → 滚动条持盾（`ownRect=true` / `edgeTop=-19906`）；开查找条输入「已完成」（`1 / 4`）→ 2.2s 后盾**仍在**；Esc 后 1.5s 仍持盾；悬停 `BUTTON.hE4tRW_root`（0.1s color 过渡）→ 仍 `top 0` / `sh 2,929`，**不再加载**。
2. 拖到 `top 0` 松手持盾，在内容区滚轮 `deltaY=-300` → +200ms 盾释放（`ownRect=false` / `edgeTop=94`）、走 DSH 自己的自动加载（`sh 6,368` / `top 3,440`）。
3. 拖到 `top 401`（仍在顶部加载区）松手持盾 → 内容区滚轮 `deltaY=-400` → 盾释放 + 自动加载（`sh 6,368` / `top 3,440`）。
4. 拖到 `top 0` 松手持盾 → 点 DSH「加载更早」→ +900ms `sh 6,368` / `top 3,439` / 盾已释放。
5. 查找条单独使用（无滚动条持盾）：拖到顶 → 滚轮（盾释放）→ 开查找条输入「已完成」→ Esc +1.5s：`ownRect=false`（查找条的盾已正常释放，无泄漏）。
6. 源码扫描：`shieldedEdge` / `edgeOriginalRect` / `maintainShield(` / `findShieldEdge` / `__dshuiwRect` 全部 0 处；`shieldAutoLoad` 调用点仅剩 1 处 `true` + 1 处 `false`（`closeFindBar`），`onDispose` 走 `releaseFindShield(0)`。

**未验证**：桌面 Electron 真机（桌面会话锁定）；Web GUI + CDP 真实指针/滚轮事件验收。

### 2026-12-28 追加五：兜底查版本对齐 pnpm 的源（build `0.7.0-20261228-1449`）

**问题**：更新面板查版本时，宿主 `listVersions` 拿不到就退回浏览器直连 `https://registry.npmjs.org/<包>/latest`（写死）。profile 配了 npm 镜像时，官方插件页走镜像、我们只问 npmjs，两边答案可能不同。

**真机依据**：同一包 `@ryuu-64/dsh-find-all` 的 `/latest`，在 Web GUI 里实测 `registry.npmjs.org` → HTTP 200 `version=0.1.26`，`registry.npmmirror.com` → **HTTP 404**。镜像不总是 npmjs 的完整副本，写死 npmjs 会漏判。

**修复**：新增 `resolveRegistries()` —— 调 `pluginManager.registries()`（返回 `{registry, fallbackRegistries, resolved}`），按官方 `registryPlan` 顺序归一化去重成候选源（缓存 60s），拿不到该接口时退回 npmjs；`fetchLatestFromRegistry()` 改为按列表**依次尝试**，404 / 网络错 / 超时 / 返回体无 version 都换下一个源（官方行为：一个源不响应时，配置在它后面的源当重试）；全部试完才判定（有最后错误抛它并带源，否则 `notFound` = 本地直装 / 未发布）。

**验证（build 1449，Web GUI 59975）**

1. 抽离逻辑单测 9 例：单源命中、首源 404 换源命中、首源网络错换源命中、首源超时换源命中、全 404 → `notFound`、404+500 → 抛 `HTTP 500（源）`、超时+500 → 抛最后错误、返回体无 version 换源、scoped 包路径 —— 8 例通过；scoped 那条为测试脚本期望写错，已用真实 registry 验证两种编码都 200。`normalizeRegistryUrl` 9/9 通过。
2. 面板实测：点「检查更新」后所有行都有终态、无「正在比对」卡住；3 个本地包（`@nimoxie/*`）显示「本地链接」（必须走完各源 404 → `notFound` 才会出现，证明换源逻辑真跑通）；`@ryuu-64/dsh-find-all` 0.1.23 → 0.1.26（版本不符，门禁拦）；其余 npm 包「已是最新」。
3. `node --check lib/client.js` 通过。

**未验证**：本机 profile 未配镜像，`registries()` 只返回 npmjs，「多源依次尝试」的换源分支只在单测覆盖；桌面 Electron 真机未验（桌面会话锁定）。

### 2026-12-28 追加六：i18n 完成（build `0.7.0-20261228-1758`）

**范围**：接入 DSH 官方 locale 服务，中英双语。覆盖模块 3（更新检查面板）、5（改动卡）、5b（适配层）、14（detail-order）、15（配置面板）、16（路径选择器）、18（全局搜索面板）、20（Ctrl+F 查找条）。未翻译的只有 console 与诊断日志。

**技术**：`locale.register("uiTweaks", {zh, en})` + `locale.bind` + `tr(key, fallback, params)` 包装（locale 服务缺失或缺少词条时回落中文）。词典内联在 `lib/client.js`（无构建步骤，require JSON 不可靠）。语言切换靠 `locale.subscribe` → `localeRerenderers` 手动重画。

**体积（实测）**：

| 项 | i18n 前 | 后 | 变化 |
|---|---|---|---|
| `lib/client.js` | 463,362 | 523,900 | +60,538（+13.06%） |
| gzip 后 | 142,860 | 160,289 | +17,429（+12.20%） |
| npm packed | — | 256,478 | — |
| DICT | — | 293 key / 36,851 字节 | 占文件 7.03% |

**验证**：

1. `node --check lib/client.js` 通过。
2. DICT zh/en 各 293 个 key，集合完全相同；`tr()` 调用 322 处去重 293 key，无缺失；320+ 处 fallback 与 `DICT.zh` 零不一致；自引用条目 0。
3. 中文环境真机（Web GUI 59975，`navigator zh-CN`）：`localeProbe()` = `{hasT:true, active:"zh", dictKeys:293}`；Ctrl+F 查找条 placeholder「在当前会话中查找…」、aria「关闭会话查找 / 上一个匹配 / 下一个匹配」、下拉「已加载 / 单次加载」、scope title 完整中文。
4. 英文环境真机（CDP `Page.addScriptToEvaluateOnNewDocument` 覆盖 `navigator.languages=['en-US','en']` 后重载）：`localeProbe()` = `{hasT:true, active:"en", dictKeys:293}`；查找条 placeholder「Find in current session…」、aria「Close session find / Previous match / Next match」、下拉「Loaded / Load one page」、scope title 完整英文。
5. 测完已清理注入（关掉那个 tab 重开），环境恢复 `zh-CN / active:"zh"`。

**未验证**：

- 更新检查面板与全局搜索面板的**真机中英对照**未验（Web GUI 无法触发：更新面板需点开、搜索面板的快捷键只给桌面端绑了默认键）。
- 其余 6 种语言（ja/es/fr/de/ru/pt）**未做**，只做了中英；缺词条时回落中文。
- 桌面 Electron 真机未验（桌面会话锁定）。

## 0.3.0-rc.5 × 0.6.0 · 2026-12-25

环境：Windows，DSH `0.3.0-rc.5`（运行时 `Runtime.getVersion` 与 app.asar 包版本一致），desktop profile（本插件 `link:` 自仓库），通过 DSH Web GUI 在 Chromium（agent 浏览器）里验收。桌面 Electron 客户端的窗口本轮没有单独点测。

**跑过的**

- 插件加载：页面 `window.__DSHUIW_BUILD__ === "0.6.0"`；未出现 `skipping profile bundle`/兼容门禁；新客户端模块的快捷键命令已注册（通过临时放宽的 Web 键位触达）。
- host 新路由（页面内已鉴权的 `fetch`）：`POST /api/ui-tweaks/search {"query":"输入法"}` → 200、`ok:true`、返回带标题/摘要/高亮的会话结果（当次扫描 36 个候选中的 9 个、`hasMore:true`、因 1.5s 软预算 `budgetHit:true`）；随后 UI 内同一查询返回结果。
- UI（临时在 `localStorage["dsh.keybindings.v1"]` 给 `ui-tweaks.global-search` 加了 `web:windows` 的 `Ctrl+Shift+F` 绑定并刷新，测完已删除该键并刷新）：
  - `Ctrl+Shift+F` 打开面板；输入框自动聚焦、`aria-label="全文会话搜索"`、深浅主题取到 `dark`、独有 CSS 节点存在。
  - 输入「输入法」→ Enter → 结果出现，摘要带 `<mark>输入法</mark>`；状态「找到 1 条（已扫描 8 / 36 个会话） 还有会话没扫完，可继续搜索。」，底部出现「继续搜索」。
  - 点「继续搜索」→ 状态变为「已扫描 13 / 36…」、结果增至 2 条（续扫 `offset=scanned` 生效）。
  - 点第一条结果 → 面板关闭，会话被打开（页面标题变为 `better-obsidian — DeepSeek Harness`）；`uiWorkspace.openSession` 生效。
  - 再次 `Ctrl+Shift+F` → 面板打开，上次查询仍在输入框；Esc 关闭。
  - 空查询 Enter → 状态「请输入关键字」。
  - 无命中查询 → 「这一批没有命中，还有会话没搜完。 还有会话没扫完，可继续搜索。」（未误报完整）。
  - 把 `window.fetch` 临时打桩返回 `{ok:false,code:"unavailable"}` → 面板显示「搜索不可用：当前 DSH 未提供所需的会话查询能力（sessionQuery）。」，恢复 `fetch` 后无残留。
- 离线断言（`lib/search.js` + 桩 `sessionQuery`）：46 条全过（normalize、正则转义/空白/大小写、能力探测、候选/文档可见性、snippet 高亮、标题命中、正文命中、归档排除、title 读取失败计数、limit/offset、budget、list-failed、不可用）。`node --check lib/client.js lib/index.js lib/search.js` 通过。

**未验证 / 边界**

- 桌面 Electron 客户端里 **原生键位 `Ctrl+Shift+F`** 本身没有在本轮按（它是 desktop-only 默认键；本轮验证 UI 用的是临时 web 键位）；0.3.0-rc.4 及更早版本未对 0.6.0 复测。
- 真实（非打桩）的 `unavailable` / `list-failed` / 单个会话读取失败（`failed` 计数）UI 路径未单独触发；只有离线桩断言与 fetch 打桩的 unavailable 路径。
- 浅色主题（只验了 dark）、macOS/Linux、超大历史/取消延迟（`filterEvents` 无 signal，单次调用不能瞬时打断）未验。
- 归档排除、`user/message` 的 `shadowed` 接受 / `assistant/message` 只收 `current` 的语义靠官方 `documents.ts`/`extraction.ts` 源码与离线桩确认，未逐类构造真实会话验证。
