/**
 * 内置全文会话搜索（v0.6.0）—— 两条路径，调用方按能力探测结果择一执行：
 * ① 官方索引路径（首选，DSH 0.4.0+）：ctx.sessionSearch（包 @deepseek-ai/dsh-session-search-sqlite），
 *    FTS5 全文索引，查询亚毫秒级。用 detectIndexSearch 探测、searchViaIndex 执行；
 *    服务缺失（absent）/ capabilities 报错（error）/ 未启用（disabled）时回退到 ②。
 * ② 逐会话扫描路径（回退）：只碰官方 sessionQuery 的公开读方法 listSessions /
 *    readTitle（或 readTitleSnapshot）/ filterEvents；不解析 Session 日志、不建索引、不落盘。
 *    filterEvents 的 text 谓词是官方提供的字面、大小写不敏感、空白灵活的语义文档扫描，
 *    但它内部每次都重载整个会话日志（SessionCorpus.load 无缓存：读盘 + zstd 解压 +
 *    structuredClone 全量事件），大语料下慢且峰值内存高，故仅作回退。
 * 任何一个方法缺失 → { ok:false, code:"unavailable" }，由调用方提示；不影响其它模块。
 */

export const SEARCH_MAX_QUERY = 200;
export const SEARCH_MAX_RESULTS = 40;
export const SEARCH_BUDGET_MS = 1500;
export const SEARCH_MAX_CANDIDATES = 2000;
const FILTER_TYPES = ["user/message", "assistant/message"];

/** 校验并规范化查询串（trim 后非空、≤200 个 UTF-16 单元）。 */
export function normalizeQuery(raw) {
  if (typeof raw !== "string") { return { ok: false, code: "invalid-query", message: "查询必须是文本" }; }
  const query = raw.trim();
  if (!query) { return { ok: false, code: "invalid-query", message: "请输入关键字" }; }
  if (query.length > SEARCH_MAX_QUERY) { return { ok: false, code: "invalid-query", message: "关键字最多 " + SEARCH_MAX_QUERY + " 个字符" }; }
  return { ok: true, query };
}

/**
 * 与官方 compileSessionTextFilter 同语义：查询按空白切成若干段，段内转义所有正则元字符，
 * 段间用 \s+ 连接；`iu` → 大小写不敏感。查询本身就是数据，永不成为可执行正则/SQL。
 */
export function compileLiteralQuery(query) {
  const parts = String(query).trim().split(/\s+/u).map((part) => part.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&"));
  return new RegExp(parts.join("\\s+"), "iu");
}

/** 官方 sessionQuery 上做这次搜索所必需的方法（缺什么列什么）。 */
export function missingSearchMethods(service) {
  if (!service) { return ["sessionQuery"]; }
  const missing = [];
  for (const name of ["listSessions", "filterEvents"]) {
    if (typeof service[name] !== "function") { missing.push(name); }
  }
  if (typeof service.readTitle !== "function" && typeof service.readTitleSnapshot !== "function") { missing.push("readTitle"); }
  return missing;
}

/**
 * 探测官方 FTS5 会话索引（DSH 0.4.0+ 的 ctx.sessionSearch，包 @deepseek-ai/dsh-session-search-sqlite）
 * 是否可用。服务缺失 → absent；capabilities() 抛错 → error；enabled !== true → disabled。
 * 可用时返回 { ok:true, service, fields, maxLimit }，调用方据此走 searchViaIndex；
 * 不可用时回退 searchSavedSessions 的逐会话扫描路径。
 */
export function detectIndexSearch(ctx) {
  if (!ctx || typeof ctx !== "object") { return { ok: false, reason: "absent" }; }
  let service = null;
  if (typeof ctx.get === "function") {
    try { service = ctx.get("sessionSearch"); } catch { service = null; }
  }
  if (!service) { service = ctx.sessionSearch; }
  if (!service || typeof service !== "object") { return { ok: false, reason: "absent" }; }
  if (typeof service.capabilities !== "function") { return { ok: false, reason: "absent" }; }
  let caps;
  try { caps = service.capabilities(); } catch { return { ok: false, reason: "error" }; }
  if (!caps || caps.enabled !== true) { return { ok: false, reason: "disabled" }; }
  return {
    ok: true,
    service,
    fields: Array.isArray(caps.indexedFields) ? caps.indexedFields : [],
    maxLimit: Number.isFinite(Number(caps.maxLimit)) ? Number(caps.maxLimit) : 20,
  };
}

/** 可搜索的会话：普通会话（有 cwd、不是 subagent）；归档由调用方另行排除。 */
export function isSearchableRecord(record) {
  const header = record && record.header;
  return !!(header && typeof header.cwd === "string" && header.cwd && header.origin !== "subagent");
}

/** 事件文档是否是用户可见的聊天文字：用户消息接受 current/shadowed，助手回复只接受 current。 */
export function isVisibleChatDocument(doc) {
  if (!doc || typeof doc.text !== "string" || !doc.text) { return false; }
  if (doc.type === "assistant/message") { return doc.surface === "current"; }
  if (doc.type === "user/message") { return doc.surface === "current" || doc.surface === "shadowed"; }
  return false;
}

/** 从一份语义文档列表里挑第一条可展示的命中。 */
export function pickBodyDocument(docs) {
  if (!Array.isArray(docs)) { return null; }
  for (const doc of docs) { if (isVisibleChatDocument(doc)) { return doc; } }
  return null;
}

/**
 * 读会话列表元数据投影（`sessionListMetadata`，含 `blank`）。零 I/O：只读持久化缓存，
 * 不打开日志。拿不到（服务缺失 / 该会话还没有缓存行 / 键没注册）返回 null，调用方不过滤。
 */
export function listMetadataOf(projections, header) {
  if (!projections || !header) { return null; }
  try {
    if (typeof projections.getProjectionsFromCache !== "function") { return null; }
    const snap = projections.getProjectionsFromCache(header, ["sessionListMetadata"]);
    const value = snap && snap.values ? snap.values.sessionListMetadata : null;
    return value && typeof value === "object" ? value : null;
  } catch { return null; }
}

/** 从 listSessions 的结果里挑出可搜索会话（保持顺序；排除归档与空白会话；超上限截断）。 */
export function buildSearchCandidateIds(records, archivedIds, projections) {
  const archived = new Set(Array.isArray(archivedIds) ? archivedIds : []);
  const ids = [];
  let truncated = false;
  let blankSkipped = 0;
  for (const record of Array.isArray(records) ? records : []) {
    if (!isSearchableRecord(record)) { continue; }
    const id = record.header.id;
    if (archived.has(id)) { continue; }
    /* 空白会话（建了没用过：0 回合、没有标题）永远不可能命中，直接不进候选。 */
    const meta = listMetadataOf(projections, record.header);
    if (meta && meta.blank === true) { blankSkipped++; continue; }
    if (ids.length >= SEARCH_MAX_CANDIDATES) { truncated = true; break; }
    ids.push(id);
  }
  return { ids, truncated, blankSkipped };
}

/** readTitle / readTitleSnapshot 的返回值形状都容忍。 */
export function titleTextOf(snapshot) {
  if (!snapshot) { return ""; }
  if (typeof snapshot === "string") { return snapshot; }
  if (typeof snapshot.title === "string") { return snapshot.title; }
  if (snapshot.title && typeof snapshot.title.title === "string") { return snapshot.title.title; }
  return "";
}

/**
 * 用同一个官方语义去文档 text 里找命中，截一段摘要并给出高亮区间。
 * 摘要里把换行/多个空白折叠为单空格（只影响显示，不参与是否命中的判断）。
 */
export function makeSnippet(text, pattern, before = 64, after = 96) {
  let flat;
  try { flat = String(text).replace(/\s+/gu, " ").trim(); } catch { return null; }
  const m = pattern.exec(flat);
  if (!m) { return null; }
  const start = Math.max(0, m.index - before);
  const end = Math.min(flat.length, m.index + m[0].length + after);
  const prefix = start > 0 ? "…" : "";
  const suffix = end < flat.length ? "…" : "";
  const snippet = prefix + flat.slice(start, end) + suffix;
  const hitStart = prefix.length + (m.index - start);
  const hitEnd = hitStart + m[0].length;
  return { snippet, hlStart: hitStart, hlEnd: hitEnd };
}

async function readTitleFor(service, sessionId, signal) {
  const snap = typeof service.readTitle === "function"
    ? await service.readTitle(sessionId, signal)
    : await service.readTitleSnapshot(sessionId, signal);
  return titleTextOf(snap);
}

function isAbortError(error, signal) {
  if (signal && signal.aborted) { return true; }
  return !!(error && (error.name === "AbortError" || error.code === "ABORT_ERR"));
}

function messageOf(error) { return String((error && error.message) || error || "未知错误"); }

/**
 * 搜一段：从 listSessions 的顺序里取 offset 之后的候选（默认全部、最多几千个），
 * 逐个会话判标题 + 用官方 filterEvents 判正文；受结果数、软时间预算与调用方 signal 约束。
 * 一次只做一段，返回 { scanned, total, hasMore }，客户端可带 offset=scanned 继续。
 */
export async function searchSavedSessions(service, rawQuery, options) {
  const opts = options || {};
  const q = normalizeQuery(rawQuery);
  if (!q.ok) { return q; }
  const missing = missingSearchMethods(service);
  if (missing.length) {
    return { ok: false, code: "unavailable", message: "当前 DSH 未提供所需的会话查询能力", missing };
  }
  const signal = opts.signal;
  if (signal && signal.aborted) { return { ok: false, code: "cancelled" }; }

  let records;
  try { records = await service.listSessions(signal); } catch (error) {
    if (isAbortError(error, signal)) { return { ok: false, code: "cancelled" }; }
    return { ok: false, code: "list-failed", message: messageOf(error) };
  }
  if (!Array.isArray(records)) { try { records = Array.from(records || []); } catch { records = []; } }

  const built = buildSearchCandidateIds(records, opts.archivedIds, opts.projections);
  let allowed = null;
  if (Array.isArray(opts.sessionIds)) {
    allowed = new Set(opts.sessionIds.filter((id) => typeof id === "string"));
  }
  const candidates = built.ids.filter((id) => allowed === null || allowed.has(id)).map((id) => ({ id }));
  const truncated = built.truncated;

  const numericOffset = Number(opts.offset);
  const requestedOffset = Number.isFinite(numericOffset) ? Math.max(0, Math.floor(numericOffset)) : 0;
  const numericLimit = Number(opts.limit);
  const limit = Number.isFinite(numericLimit) ? Math.max(1, Math.min(200, Math.floor(numericLimit))) : SEARCH_MAX_RESULTS;
  const budgetMs = Number.isFinite(Number(opts.budgetMs)) ? Math.max(0, Number(opts.budgetMs)) : SEARCH_BUDGET_MS;

  const pattern = compileLiteralQuery(q.query);
  const items = [];
  let scanned = Math.min(requestedOffset, candidates.length);
  let failed = 0;
  let budgetHit = false;
  const startedAt = Date.now();

  for (let i = scanned; i < candidates.length; i++) {
    if (signal && signal.aborted) { return { ok: false, code: "cancelled" }; }
    if (items.length >= limit) { break; }
    if (Date.now() - startedAt >= budgetMs) { budgetHit = true; break; }
    const id = candidates[i].id;
    scanned = i + 1;
    let title = "";
    let titleMatch = false;
    let bodyDoc = null;
    let thisFailed = false;

    try {
      title = await readTitleFor(service, id, signal);
      if (signal && signal.aborted) { return { ok: false, code: "cancelled" }; }
      titleMatch = !!(title && pattern.test(title));
    } catch (error) {
      if (isAbortError(error, signal)) { return { ok: false, code: "cancelled" }; }
      thisFailed = true;
    }

    if (!titleMatch) {
      try {
        const docs = await service.filterEvents(id, [
          { kind: "type", values: FILTER_TYPES.slice() },
          { kind: "text", text: q.query },
        ]);
        if (signal && signal.aborted) { return { ok: false, code: "cancelled" }; }
        bodyDoc = pickBodyDocument(docs);
      } catch (error) {
        if (isAbortError(error, signal)) { return { ok: false, code: "cancelled" }; }
        thisFailed = true;
      }
    }

    if (thisFailed) { failed++; }
    if (titleMatch || bodyDoc) {
      const sn = bodyDoc ? makeSnippet(bodyDoc.text, pattern) : null;
      items.push({
        sessionId: id,
        title: title || "（未命名会话）",
        titleMatch,
        bodyMatch: !!bodyDoc,
        snippet: sn ? sn.snippet : "",
        hlStart: sn ? sn.hlStart : -1,
        hlEnd: sn ? sn.hlEnd : -1,
        /* 命中定位：seq 供前端点开会话后滚动到该事件；field 标识命中的正文字段 */
        seq: bodyDoc && Number.isFinite(Number(bodyDoc.seq)) ? Number(bodyDoc.seq) : null,
        field: titleMatch && !bodyDoc ? "title" : bodyDoc && bodyDoc.type === "user/message" ? "prompt" : bodyDoc && bodyDoc.type === "assistant/message" ? "response" : "",
      });
    }
  }

  const hasMore = scanned < candidates.length;
  return {
    ok: true,
    query: q.query,
    items,
    scanned,
    total: candidates.length,
    failed,
    hasMore,
    truncated,
    budgetHit,
    partial: failed > 0 || hasMore || truncated,
    complete: !hasMore && failed === 0 && !truncated,
  };
}

/** 取官方 match.highlights 第一段的 UTF-16 区间；没有高亮返回 -1/-1。 */
function firstHighlightOf(match) {
  const hs = match && Array.isArray(match.highlights) ? match.highlights : [];
  if (!hs.length) { return { start: -1, end: -1 }; }
  const h = hs[0] || {};
  const start = Number.isFinite(Number(h.start)) ? Number(h.start) : -1;
  const end = Number.isFinite(Number(h.end)) ? Number(h.end) : -1;
  return { start, end };
}

/** 索引路径的“空结果”形状（多会话白名单为空数组时短路：官方语义是零命中）。 */
function emptyIndexResult(query) {
  return {
    ok: true,
    query,
    items: [],
    scanned: 0,
    total: 0,
    failed: 0,
    hasMore: false,
    truncated: false,
    budgetHit: false,
    partial: false,
    complete: true,
  };
}

/**
 * 搜一段（官方索引路径）：走 ctx.sessionSearch 的跨会话 FTS5 查询，亚毫秒级，
 * 替代逐会话 filterEvents 扫描（后者每次都重载整个会话日志、无缓存，大语料下慢且吃内存）。
 * 返回结构与 searchSavedSessions 对齐（前端渲染依赖这些字段）；失败时返回
 * { ok:false, code:"index-failed" }，由调用方回退到旧路径（不吞错误）。
 * 索引不可用/未启用应由 detectIndexSearch 先行拦截，这里再兜底一次。
 */
export async function searchViaIndex(indexSvc, rawQuery, options) {
  const opts = options || {};
  const q = normalizeQuery(rawQuery);
  if (!q.ok) { return q; }
  const signal = opts.signal;
  if (signal && signal.aborted) { return { ok: false, code: "cancelled" }; }

  let caps = null;
  try { caps = typeof indexSvc.capabilities === "function" ? indexSvc.capabilities() : null; } catch { caps = null; }
  const indexedFields = caps && Array.isArray(caps.indexedFields) ? caps.indexedFields : [];
  const maxLimit = caps && Number.isFinite(Number(caps.maxLimit)) ? Number(caps.maxLimit) : 20;
  if (caps && caps.enabled !== true) {
    return { ok: false, code: "index-failed", message: "会话索引未启用" };
  }

  // limit 沿用旧路径默认（SEARCH_MAX_RESULTS），并夹到索引上限。
  const numericLimit = Number(opts.limit);
  const limit = Math.max(1, Math.min(
    Number.isFinite(numericLimit) ? Math.floor(numericLimit) : SEARCH_MAX_RESULTS,
    maxLimit,
  ));

  // 与官方侧边栏「搜索会话」一致：官方 searchStream 调 service.stream 时不传 fields，
  // 服务用 defaultFields = title/prompt/response/thinking/tool-call
  // （dsh-session-search-sqlite 的 Config 默认值）。之前显式传 3 个正文字段（title/prompt/response），
  // 少了 thinking / tool-call，导致同一查询比官方少命中只在思考/工具调用里出现的会话
  // （实测「滚动条」：官方 5 个会话，我们只有 3 个）。修正为官方的 5 个字段：
  // indexedFields 有值时只传索引实际覆盖的（防御剔除）；缺失（旧版/不可用）时不传 fields，
  // 让服务用自己的 defaultFields，自动跟随官方默认值变化。
  const wantedFields = ["title", "prompt", "response", "thinking", "tool-call"];
  let fields = null;
  if (indexedFields.length) {
    fields = wantedFields.filter((f) => indexedFields.indexOf(f) !== -1);
    if (!fields.length) { fields = indexedFields.slice(); } // 极端：索引不含这 5 个字段，退回搜它实际覆盖的字段
  }

  // 多会话白名单：空数组在官方语义里是“零命中”，直接短路返回空结果。
  const whitelist = Array.isArray(opts.sessionIds)
    ? opts.sessionIds.filter((id) => typeof id === "string")
    : null;
  if (whitelist !== null && whitelist.length === 0) { return emptyIndexResult(q.query); }

  // 归档会话排除；白名单存在时只排除白名单之外的归档会话（白名单优先）。
  let excludeSessionIds = [];
  if (Array.isArray(opts.archivedIds)) {
    excludeSessionIds = whitelist === null
      ? opts.archivedIds.filter((id) => typeof id === "string")
      : opts.archivedIds.filter((id) => typeof id === "string" && whitelist.indexOf(id) === -1);
  }

  const queryObj = {
    query: q.query,
    limit,
    origins: [null, "rewind"], // 只搜主会话（排除 subagent），照官方侧边栏的做法
    requireCwd: true,          // 只搜普通会话（有工作目录），对齐 isSearchableRecord
    excludeSessionIds,
  };
  if (fields) { queryObj.fields = fields; }
  if (whitelist !== null) { queryObj.includeSessionIds = whitelist; }

  const items = [];
  const seen = new Set(); // 同一会话可能多条命中（不同字段/seq），按 sessionId 去重，保留排序最靠前的一条
  let hasMore = false;
  let complete = false;
  try {
    for await (const frame of indexSvc.stream(queryObj, { signal, preferContentExcerpt: true })) {
      if (signal && signal.aborted) { return { ok: false, code: "cancelled" }; }
      if (frame && frame.type === "matches" && Array.isArray(frame.items)) {
        for (const hit of frame.items) {
          if (!hit || typeof hit.sessionId !== "string" || seen.has(hit.sessionId)) { continue; }
          seen.add(hit.sessionId);
          const match = hit.match || {};
          const hl = firstHighlightOf(match);
          items.push({
            sessionId: hit.sessionId,
            title: typeof hit.title === "string" && hit.title ? hit.title : "（未命名会话）",
            titleMatch: match.field === "title",
            bodyMatch: match.field !== "title",
            snippet: typeof match.snippet === "string" ? match.snippet : "",
            hlStart: hl.start,
            hlEnd: hl.end,
            /* 命中定位：title 命中 seq 为 null；field 取官方 match.field */
            seq: match.seq !== null && match.seq !== undefined && Number.isFinite(Number(match.seq)) ? Number(match.seq) : null,
            field: typeof match.field === "string" ? match.field : "",
          });
          if (items.length >= limit) { break; }
        }
      } else if (frame && frame.type === "done") {
        hasMore = !!frame.hasMore;
        complete = frame.complete !== false;
      }
      if (items.length >= limit) { break; }
    }
  } catch (error) {
    if (isAbortError(error, signal)) { return { ok: false, code: "cancelled" }; }
    const code = error && (error.code || error.name);
    if (code === "SESSION_SEARCH_ABORTED" || code === "SESSION_SEARCH_CLOSED") {
      return { ok: false, code: "cancelled" }; // CLOSED 也算取消，不上报错误
    }
    return { ok: false, code: "index-failed", message: messageOf(error) };
  }

  return {
    ok: true,
    indexed: true, // 走的是官方索引（无 offset 分页）；客户端据此隐藏「继续搜索」
    query: q.query,
    items,
    scanned: items.length, // 索引路径没有“扫描数”，用命中数
    total: items.length,
    failed: 0,
    hasMore,
    truncated: false,
    budgetHit: false,
    partial: hasMore || !complete,
    complete,
  };
}

/**
 * 供搜索面板的「选会话」多选下拉用：返回可搜索会话的 id + 标题（顺序与搜索结果一致）。
 * 标题优先用官方批量接口 readTitleSnapshots（逐条 fulfilled/rejected），没有就逐个 readTitle。
 * 失败/缺方法的会话仍会列出（标题空 → 前端显示「（未命名会话）」），不因标题读取失败丢掉候选。
 */
export async function listSearchCandidates(service, options) {
  const opts = options || {};
  const signal = opts.signal;
  const missing = missingSearchMethods(service);
  if (missing.length) {
    return { ok: false, code: "unavailable", message: "当前 DSH 未提供所需的会话查询能力", missing };
  }
  let records;
  try { records = await service.listSessions(signal); } catch (error) {
    if (isAbortError(error, signal)) { return { ok: false, code: "cancelled" }; }
    return { ok: false, code: "list-failed", message: messageOf(error) };
  }
  const built = buildSearchCandidateIds(records, opts.archivedIds, opts.projections);
  const ids = built.ids;
  const titles = new Map();
  let batchOk = false;
  if (typeof service.readTitleSnapshots === "function") {
    try {
      const results = await service.readTitleSnapshots(ids, signal);
      if (Array.isArray(results)) {
        batchOk = true;
        for (let i = 0; i < ids.length && i < results.length; i++) {
          const r = results[i];
          if (r && r.status === "fulfilled") { titles.set(ids[i], titleTextOf(r.value)); }
        }
      }
    } catch (error) {
      if (isAbortError(error, signal)) { return { ok: false, code: "cancelled" }; }
    }
  }
  if (!batchOk) {
    for (const id of ids) {
      if (signal && signal.aborted) { return { ok: false, code: "cancelled" }; }
      try { titles.set(id, await readTitleFor(service, id, signal)); } catch (error) {
        if (isAbortError(error, signal)) { return { ok: false, code: "cancelled" }; }
      }
    }
  }
  return {
    ok: true,
    sessions: ids.map((id) => ({ sessionId: id, title: titles.get(id) || "" })),
    total: ids.length,
    truncated: built.truncated,
    blankSkipped: built.blankSkipped,
  };
}
