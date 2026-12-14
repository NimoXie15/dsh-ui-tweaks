/* agent preset 定义的运行期求值器。
 *
 * DSH 的预设声明里允许 `disabled: !!js <表达式>` 与列表项里的 `!!js` 表达式；这些表达式在
 * 加载器里是拿 preset 自己的 ctx / baseUrl 求值的。我们把预设快照固化进本插件后（见
 * ops-ptc.mjs），需要在注册前把这类表达式变成具体值，否则注册表收到的是对象而不是布尔值。
 *
 * 只支持本仓库快照里实际出现过的三种形态，认不出的表达式一律返回 undefined：
 *   process.platform ===|!== '<平台>'
 *   !ctx.get('<服务名>')
 *   ... createRequire(baseUrl).resolve('@deepseek-ai/dsh-agent-preset/package.json') ...
 * 认不出的值如果是对象键就整条丢掉、如果是列表项就从数组里去掉——宁可少一行，也不要注册
 * 一个字段类型错误、激活即失败的预设。
 */

const PLATFORM_RE = /^process\.platform\s*(===|!==)\s*['"]([a-z0-9]+)['"]$/;
const SERVICE_RE = /^!ctx\.get\(['"]([A-Za-z0-9_.-]+)['"]\)$/;

/* 把一条 !!js 表达式求成具体值；env 提供 platform / hasService / agentPresetSkillsDir。 */
export function evaluatePresetExpr(expression, env) {
  const src = String(expression == null ? "" : expression).trim();
  let m = PLATFORM_RE.exec(src);
  if (m) {
    const eq = env.platform === m[2];
    return m[1] === "===" ? eq : !eq;
  }
  m = SERVICE_RE.exec(src);
  if (m) {
    return !env.hasService(m[1]);
  }
  if (src.indexOf("createRequire(baseUrl).resolve(") >= 0) {
    return env.agentPresetSkillsDir();
  }
  return undefined;
}

/* 递归求值：__js 标量 → 具体值；值解析不出的对象键 / 列表项直接丢弃。 */
export function resolvePresetValue(value, env) {
  if (Array.isArray(value)) {
    const out = [];
    for (const item of value) {
      const next = resolvePresetValue(item, env);
      if (next !== undefined) { out.push(next); }
    }
    /* 整条列表都解析不出来 → 当作这项不存在（保留原本就显式写死的空数组）。 */
    return (value.length > 0 && out.length === 0) ? undefined : out;
  }
  if (value && typeof value === "object") {
    if (typeof value.__js === "string") { return evaluatePresetExpr(value.__js, env); }
    const out = {};
    for (const key of Object.keys(value)) {
      const next = resolvePresetValue(value[key], env);
      if (next !== undefined) { out[key] = next; }
    }
    return out;
  }
  return value;
}

/* 校验求值后的定义形状；不合格返回 null，调用方据此跳过注册。 */
export function resolvePresetDefinition(definition, env) {
  try {
    const def = resolvePresetValue(definition, env);
    if (!def || typeof def !== "object") { return null; }
    if (typeof def.id !== "string" || !def.id) { return null; }
    if (!Array.isArray(def.plugins) || !def.plugins.length) { return null; }
    for (const row of def.plugins) {
      if (!row || typeof row !== "object" || typeof row.name !== "string") { return null; }
    }
    return def;
  } catch {
    return null;
  }
}
