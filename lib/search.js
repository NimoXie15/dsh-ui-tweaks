/**
 * 内置全文会话搜索（v0.6.0）—— 宿主半区只碰官方 sessionQuery 的公开读方法：
 *   listSessions / readTitle（或 readTitleSnapshot）/ filterEvents
 * 不解析 Session 日志、不建索引、不落盘，也不需要 FTS 后端：filterEvents 的 text 谓词
 * 本身就是官方提供的字面、大小写不敏感、空白灵活的语义文档扫描。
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

/**
 * 当前会话内查找（供 Ctrl+F 的「完整会话」档用）：只读官方 filterEvents，返回命中事件的
 * seq + 摘要。**不加载任何客户端历史**——客户端据此只把历史加载到最早命中的那一处，
 * 而不是像 loadThrough(1) 那样把整段会话拉进事件窗口（31k 事件的会话会直接卡死）。
 */
export async function findInSession(service, sessionId, rawQuery, options) {
  const opts = options || {};
  const q = normalizeQuery(rawQuery);
  if (!q.ok) { return q; }
  if (!sessionId || typeof sessionId !== "string") {
    return { ok: false, code: "invalid-query", message: "缺少会话 id" };
  }
  if (!service || typeof service.filterEvents !== "function") {
    return { ok: false, code: "unavailable", message: "当前 DSH 未提供会话查询能力" };
  }
  const numericLimit = Number(opts.limit);
  const limit = Number.isFinite(numericLimit) ? Math.max(1, Math.min(500, Math.floor(numericLimit))) : 200;
  let docs;
  try {
    docs = await service.filterEvents(sessionId, [
      { kind: "type", values: FILTER_TYPES.slice() },
      { kind: "text", text: q.query },
    ]);
  } catch (error) {
    if (isAbortError(error, opts.signal)) { return { ok: false, code: "cancelled" }; }
    return { ok: false, code: "search-failed", message: messageOf(error) };
  }
  const pattern = compileLiteralQuery(q.query);
  const matches = [];
  let truncated = false;
  let occurrences = 0;
  const list = Array.isArray(docs) ? docs : [];
  for (const doc of list) {
    if (!isVisibleChatDocument(doc)) { continue; }
    const sn = makeSnippet(doc.text, pattern);
    /* 一处命中 = 文档里的一处文本出现；与客户端 DOM 计数的口径尽量一致（客户端按文本节点数）。 */
    let count = 0;
    try {
      /* 计数要全局匹配：compileLiteralQuery 只给 iu，这里补 g，否则 exec 永远停在同一处 */
      const flags = pattern.flags.indexOf("g") >= 0 ? pattern.flags : pattern.flags + "g";
      const re = new RegExp(pattern.source, flags);
      re.lastIndex = 0;
      var m;
      while ((m = re.exec(doc.text)) !== null) {
        count++;
        if (!m[0].length) { re.lastIndex++; }
        if (count > 10000) { break; }
      }
    } catch (eCount) { count = 1; }
    occurrences += count;
    if (matches.length >= limit) { truncated = true; continue; }
    matches.push({
      seq: doc.seq,
      type: doc.type,
      surface: doc.surface,
      count,
      snippet: sn ? sn.snippet : "",
      hlStart: sn ? sn.hlStart : -1,
      hlEnd: sn ? sn.hlEnd : -1,
    });
  }
  return {
    ok: true,
    query: q.query,
    matches,
    total: occurrences,
    docs: matches.length,
    truncated,
    /* 最早命中的 seq：客户端只加载到它，而不是整段历史。 */
    firstSeq: matches.length ? matches[0].seq : null,
  };
}
