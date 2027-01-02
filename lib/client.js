/* dsh-ui-tweaks browser half.
 *
 * 客户端模块各自 guard，任一失败都不得拖垮其它（编号沿用历史：host 的 6/7
 * 先定，后加的客户端模块排 8）：
 *   1. tablefix   —— 宽表格越界修复（纯 CSS 覆盖）
 *   2. scrollbar  —— 对话区左侧自绘滚动条（从 dsh-web-shell 移植，选择器适配 0.2.x）
 *   3. updates    —— 插件更新检查面板（不含 dsh 本体；remote.pluginManager/pluginInventory）
 *   4. anim       —— 动画修复（忽略 prefers-reduced-motion，恢复界面动画）
 *   5. changes    —— 回合尾改动卡：日志聚合 + 模块 5b 数据适配层（喂数据给官方卡）
 *   8. review-unified —— 侧边栏「改动审查」默认单栏（官方新标签写死双栏）
 *   9. fork-order —— 分叉跟随父会话 + 运行中置顶 + 手动排序（模块 13）
 *  10. layout-memory —— 右侧栏宽度记忆（与 host 窗口记忆共用 features.layoutMemory）
 *  11. sidebar-pins  —— 侧栏「更多」折叠记忆（官方图钉状态只在内存里）
 *  12. expand-all    —— Shift/双击「展开其余 N 个会话」一次全展开
 *  14. detail-order  —— 插件详情页整理（配置区置顶、隐藏自身组件行、列表字典序）
 *  15. config-panel  —— 插件页配置区（官方 plugins.bundle.config 槽）
 *  16. path-picker  —— 应用内路径选择器（window.__DSHUIW_PICK__，供其它插件调用）
 *  17. width-handle-hover —— 调宽条悬停时指示线跟随指针（官方仅按住时更新）
 *  18. global-search —— Ctrl+Shift+F 打开内置「全文会话搜索」面板（v0.6.0 起自研）
 *  20. find-in-session —— Ctrl+F 当前会话查找条（v0.7.0；已加载 / 单次加载两档，无「加载更早」按钮）
 * host 半区（lib/index.js）另有：窗口记忆（模块 6）、立即重启路由（模块 7）、
 * 配置读写 / 客户端诊断落盘 / 改动卡与更新支撑路由。
 *
 * 装载机制：shell 的 window.__ModuleLoader__.load + factory(require)；
 * apply(ctx) 由客户端 cordis 上下文调用（同 dsh-model-organizer 的结构）。
 */
window.__ModuleLoader__.load({
  id: "@nimoxie/dsh-ui-tweaks",
  factory: (require) => {
    const module = { exports: {} };
    const exports = module.exports;

/* 构建号带时间戳：光看版本号分不清「客户端有没有加载新代码」——
   之前改了十几轮样式都没生效，就是因为在控制台看到 0.7.0 以为已经更新了。
   每次改完前端，把这里的时间戳改一下，控制台 __DSHUIW_BUILD__ 变了才算加载成功。 */
const BUILD = "0.7.1-20270102-1900";
    /* 运行中置顶的开关已改由插件页组件（loader 条目）控制，不再用 localStorage */

    /* 每个模块的注册各套一层 guard：失败只记 warn（座位/模块失败模式是「静默消失」，
       必须主动吭声；但不能让一个模块的异常打断同文件里其它模块的 apply）。 */
    function guard(name, fn) {
      try {
        return fn();
      } catch (e) {
        try { console.warn("[dsh-ui-tweaks:" + BUILD + "]", name, e); } catch (_) {}
        return null;
      }
    }

    /* 卸载清理：client 插件被 HMR 重载时，旧实例的定时器 / 观察器 / 全局监听
       必须停掉，否则每重载一次就多一份（重复扫描、重复挂按钮、闭包不回收）。
       apply() 把它们收进 ctx.effect，插件卸载时逐个执行。 */
    var disposers = [];
    function onDispose(fn) { if (typeof fn === "function") { disposers.push(fn); } }

    /* 本机回环请求（host 半区 /api/ui-tweaks/*）——更新面板与改动卡适配层共用。
       全部必须带超时：回包丢了不能让面板永远停在「正在写入豁免表…」（真机遇到过
       响应没回来、写盘其实已成功）。失败统一收敛成 {ok:false, code}，不抛。 */
    function hostJson(method, route, body, timeoutMs) {
      var ms = Math.max(1000, Number(timeoutMs) || (method === "POST" ? 15000 : 10000));
      var opts = { method: method, cache: "no-store" };
      if (method === "POST") {
        opts.headers = { "Content-Type": "application/json" };
        opts.body = JSON.stringify(body || {});
      }
      return fetchWithTimeout("/api/ui-tweaks/" + route, opts, ms)
        .then(function (r) {
          return r.json().then(function (j) { return j; }, function () { return { ok: false, code: "HTTP " + r.status }; });
        })
        .catch(function (e) {
          return { ok: false, code: e && e.dshTimeout ? "timeout" : String((e && e.message) || e) };
        });
    }
    function hostPost(route, body, timeoutMs) { return hostJson("POST", route, body, timeoutMs); }
    function hostGet(route, timeoutMs) { return hostJson("GET", route, undefined, timeoutMs); }

    /* 诊断上送：把客户端状态写到 profile/ui-tweaks/client-log.jsonl，排障时直接读文件。
       静默失败、1.5s 节流；调用方只在状态变化时调用。 */
    var beaconAt = 0;
    function hostBeacon(tag, data) {
      try {
        var now = Date.now();
        if (now - beaconAt < 300) { return; }
        beaconAt = now;
        hostPost("client-log", { tag: tag, data: data }, 4000);
      } catch (e) {}
    }

    /* 带超时的 fetch：到点 abort，失败时给错误打 `dshTimeout` 标记，由调用方翻译文案。
       只统一「取消/计时」，不改变 HTTP 状态语义（404 / 非 2xx 仍由调用方判断）。 */
    function fetchWithTimeout(url, opts, timeoutMs) {
      var ms = Math.max(1, Number(timeoutMs) || 0);
      var ctl = null, timer = null;
      try { if (typeof AbortController === "function") { ctl = new AbortController(); } } catch (e0) {}
      var init = opts || {};
      if (ctl) {
        init.signal = ctl.signal;
        timer = setTimeout(function () { try { ctl.abort(); } catch (e2) {} }, ms);
      }
      function stop() { if (timer) { clearTimeout(timer); timer = null; } }
      var req;
      try { req = fetch(url, init); } catch (e0) { stop(); return Promise.reject(e0); }
      return req.then(function (r) {
        stop();
        return r;
      }, function (e) {
        stop();
        var x = e instanceof Error ? e : new Error(String(e));
        try { x.dshTimeout = !!(ctl && ctl.signal && ctl.signal.aborted); } catch (e3) {}
        throw x;
      });
    }

    /* ======================================================================
     * 模块 1：宽表格越界修复（对 dsh 本体的只读样式补丁）
     *
     * 缺陷（0.2.0-rc.1 实测仍在）：@deepseek-ai/dsh-client-ui-chat 给
     * .md-table-wide（≥4 列且不在引用块内）做了「出血」布局（width 加宽 +
     * margin-left 负值左移 + padding-left 推回），而 primitives 的
     * .tableScroll{max-width:100%} 管不住内部 width:max-content 的表格，
     * overflow-x:hidden 之下内容直接被裁（实测右沿超出可视区约 280px）。
     *
     * 修法：放弃出血，收敛回正文列 —— 同时中和 width / margin-left /
     * padding-left 三件套并放开 overflow-x（三者缺一不可，只改宽度会留下
     * 负 margin，只去 margin 不约束宽度则继续越界）。
     *
     * 防失效设计：
     *   ① 选择器用属性前缀 [class*="tableScroll"]（CSS modules「哈希_原名」，
     *      dsh 换版本改哈希也不失效，绝不硬编码 hash）；
     *   ② 全部声明带 !important 压过 dsh 自己的规则；
     *   ③ 单一 <style id> + 存在性检查，删除节点即完全回滚。
     * ==================================================================== */
    function installTableWidthFix() {
      var STYLE_ID = "dshuiw-table-width-fix";
      if (document.getElementById(STYLE_ID)) { return; }
      var st = document.createElement("style");
      st.id = STYLE_ID;
      st.setAttribute("data-dshuiw", "table-width-fix");
      st.textContent =
        "[class*=\"tableScroll\"]{" +
          "width:100%!important;" +
          "max-width:100%!important;" +
          "margin-left:0!important;" +
          "padding-left:0!important;" +
          "padding-bottom:0!important;" +
          "overflow-x:auto!important;" +
        "}" +
        /* 内部表格：允许按内容排布（保留列宽语义），宽度交给包裹层约束 */
        "[class*=\"tableScroll\"]>table{" +
          "max-width:none!important;" +
          "min-width:max-content;" +
        "}" +
        /* 滚动条尽量细、贴近 dsh 的视觉语言 */
        "[class*=\"tableScroll\"]{scrollbar-width:thin}";
      (document.head || document.documentElement).appendChild(st);
    }

    /* ======================================================================
     * 共享：临时屏蔽 DSH 的「加载更早」自动加载判定
     *
     * DSH 的 ChatViewport.confirmHistoryStart() 读
     *   scroller.getBoundingClientRect().top - [data-chat-history].getBoundingClientRect().bottom
     * 只要这个差值 <= clientHeight*2，它就会在下次历史检查时 loadOlder()。
     * 我们写 scrollTop（自绘滚动条拖动、查找条定位命中）会立刻产生 scroll + scrollend，
     * 于是必须在这段时间里把 historyEdge 的矩形报成「很远」。
     *
     * 滚动条与查找条**可能同时**需要这层盾（拖到顶后开查找条定位命中），而它们各自
     * `delete edge.getBoundingClientRect` 会互相抹掉 —— 实测 0.7.0 里拖到顶再开查找条，
     * 查找条 800ms 延迟释放把滚动条的盾删掉，之后悬停 DSH 带过渡的按钮立刻触发加载。
     * 所以这里做成一个带引用计数的共享盾：谁需要就 acquire(owner)，计数归零才真正还原；
     * React 换掉 [data-chat-history] 节点时由 maintain() 挪到新节点。
     * ==================================================================== */
    var historyShield = (function () {
      var attached = null;   /* 当前被覆盖的节点 */
      var origRect = null;   /* 该节点原始的 getBoundingClientRect */
      var owners = {};       /* owner 名 -> 持有次数 */
      var count = 0;

      function findEdge() {
        try { return document.querySelector("[data-chat-history]"); } catch (e) { return null; }
      }
      function attach(edge) {
        if (!edge) { return; }
        origRect = edge.getBoundingClientRect;
        edge.getBoundingClientRect = function () {
          var r = origRect.call(this);
          return {
            x: r.x, y: r.y - 20000,
            top: r.top - 20000, bottom: r.bottom - 20000,
            left: r.left, right: r.right,
            width: r.width, height: r.height,
            toJSON: function () {}
          };
        };
        attached = edge;
      }
      function detach() {
        if (attached) {
          try { delete attached.getBoundingClientRect; } catch (e) {}
          /* delete 不生效（极少数宿主环境）时退回赋值原始方法 */
          try {
            if (origRect && Object.prototype.hasOwnProperty.call(attached, "getBoundingClientRect")) {
              attached.getBoundingClientRect = origRect;
            }
          } catch (e2) {}
        }
        attached = null; origRect = null;
      }
      return {
        acquire: function (owner) {
          owners[owner] = (owners[owner] || 0) + 1;
          count++;
          this.maintain();
        },
        release: function (owner) {
          if (!owners[owner]) { return; }
          owners[owner]--;
          count--;
          if (count <= 0) { owners = {}; count = 0; detach(); }
        },
        /* React 重渲染换了节点：把盾挪到新节点（旧节点先还原） */
        maintain: function () {
          if (count <= 0) { return; }
          var edge = findEdge();
          if (!edge) { return; }
          if (attached === edge) { return; }
          if (attached) { detach(); }
          attach(edge);
        },
        /* 该节点真实的矩形（不受盾影响） */
        rect: function (edge) {
          try {
            if (!edge) { return null; }
            if (attached === edge && origRect) { return origRect.call(edge); }
            return edge.getBoundingClientRect();
          } catch (e) { return null; }
        },
        /* 自检用：当前是否正被覆盖、有几个持有者（__dshuiw 调试接口） */
        active: function () { return !!attached; },
        count: function () { return count; }
      };
    })();

    /* ======================================================================
     * 模块 2：对话区左侧自绘滚动条（自绘拇指）
     *
     * 从 dsh-web-shell 的注入脚本移植（该实现经过 A/B 实测）：
     *   · 宿主挂 document.body + position:fixed —— 挂进 React 管的容器会被
     *     「加载更早」等重渲染抹掉；fixed 还让滚动区自己滚时宿主纹丝不动。
     *   · 拖动 = PointerCapture 下的纯函数：sp.scrollTop 由拇指位置一步算出；
     *     pointermove 同步写 + scroll 捕获段回纠 + rAF 兜底（三层防御）。
     *   · 「加载更早」后 dsh 会钉阅读锚点，只有 wheel/pointerdown 等读者意图
     *     事件会解除 —— 宿主在滚动区外，pointerdown 到不了 dsh 的监听器，
     *     所以按下/滚轮时补发一个零位移 synthetic wheel（notifyReaderIntent）。
     *   · 只在「会话视图」显示：scrollport + 右侧调宽条 + 有实际高度三者齐备
     *     才保留宿主，切到插件页等非会话页自动移除。
     *   · 高度裁到输入框（composerSeat，sticky 浮在底部）上沿 −4px。
     *
     * 0.2.x 选择器适配（0.1.x 的 data-dsh-part 标记已被 dsh 全部移除）：
     *   滚动区  [data-conversation-scroll]
     *   调宽条  [class*="widthHandle"][data-side="right"]
     *   输入框  [class*="composerSeat"]
     * ==================================================================== */
    function installLeftScrollbar() {
      var HOST_ID = "dshuiw-scrollbar-host";
      /* HMR 重载会在同一页面再 apply 一次：先摘掉上一实例留下的宿主，
         否则会出现两条滚动条（定时器/监听已由 ctx.effect 回收）。 */
      try { var oldHost = document.getElementById(HOST_ID); if (oldHost && oldHost.remove) { oldHost.remove(); } } catch (e0) {}

      function findScroller() {
        return document.querySelector('[data-dsh-part="scrollport"]') ||
               document.querySelector("[data-conversation-scroll]");
      }
      function findRightHandle() {
        var hs = document.querySelectorAll('[data-dsh-part="resize-handle"]');
        for (var i = 0; i < hs.length; i++) {
          if (hs[i].getAttribute("data-side") === "right") { return hs[i]; }
        }
        /* dsh 0.2.x：宽度调整条 = widthHandle 类 + data-side（无 data-dsh-part） */
        return document.querySelector('[class*="widthHandle"][data-side="right"]');
      }
      function findComposer() {
        var c = document.querySelector('[data-dsh-part="composer-input"]');
        if (c) { return c.closest('[class*="composerSeat"]') || c; }
        return document.querySelector('[class*="composerSeat"]');
      }

      var sp = null, handle = null, host = null, track = null, thumb = null;
      var rafEnsure = 0;
      function scheduleEnsure() {
        if (rafEnsure) { return; }
        rafEnsure = requestAnimationFrame(function () { rafEnsure = 0; ensure(); });
      }
      var composerEl = null, ro = null;
      if (window.ResizeObserver) {
        ro = new ResizeObserver(function () { scheduleEnsure(); });
      }
      var dragging = false;
      var curThumbH = 40, curThumbTop = 0, curTrackH = 0;
      var trRect = null;
      var lastPointerY = 0;
      /* 拖动期间冻结的几何（见 applyDrag 注释） */
      var dragMaxTop = 0, dragRange = 0;
      var dragThumbH = 0;
      /* 增量拖动：pointermove 只把「指针位移」折算成滚动增量，叠加到**当前** scrollTop 上。
         不用指针位置反算绝对 scrollTop —— 那是「拖到一半内容自己展开」的真正原因，见 applyDrag。 */
      /* 屏蔽 DSH 的「加载更早」判定（共享盾，见 historyShield）。
         本模块只在「拖动期间 + 松手后仍停在顶部加载区」持盾：
           · 拖动期间：我们写 scrollTop 会立刻产生 scroll+scrollend，DSH 随即检查历史，
             一进入「顶部 2 个视口」就 loadOlder —— 拇指还没到顶内容就展开、锚点把
             scrollTop 推走（「拖到一半卡住」）。
           · 松手后：用户要的是「拖到顶就停在顶，不自动加载」。继续持盾，直到滚出顶部区
             （onDocScroll）、在对话内容上滚轮（onDocWheel，交还 DSH 自己的滚轮自动加载）、
             切会话或宿主移除。手点「加载更早」走 manual 路径不查 confirmHistoryStart()，
             不受影响。
           查找条的程序化滚动也需要这层盾（模块 20 的 shieldAutoLoad），两者共用
           historyShield 的引用计数，任何一方释放都不会把另一方抹掉。 */
      var sbShieldOn = false;
      function shieldHistoryEdge(on) {
        try {
          if (on) {
            if (!sbShieldOn) { historyShield.acquire("scrollbar"); sbShieldOn = true; }
          } else if (sbShieldOn) {
            sbShieldOn = false;
            historyShield.release("scrollbar");
          }
        } catch (e) {}
      }
      /* 立即释放（切会话、宿主销毁等场景） */
      function unshieldHistoryEdge() { shieldHistoryEdge(false); }
      /* 当前位置是否在 DSH 的顶部加载区（用原始 rect 算，别被盾自己骗到）。 */
      function inHistoryStartZone() {
        try {
          if (!sp) { return false; }
          var edge = document.querySelector("[data-chat-history]");
          var er = edge ? historyShield.rect(edge) : null;
          if (!er) { return false; }
          return sp.getBoundingClientRect().top - er.bottom <= sp.clientHeight * 2;
        } catch (e) { return false; }
      }
      /* 松手收尾：还在顶部加载区就保持持盾并返回 true；离开了就释放返回 false。 */
      function settleShieldAfterDrag() {
        if (sbShieldOn && sp && inHistoryStartZone()) { return true; }
        unshieldHistoryEdge();
        return false;
      }

      /* 「加载更早」、切会话等操作可能换掉 scrollport 节点：交互点先校验节点
         身份，变了就重绑，否则写入落在旧节点上 —— 拖动没反应、松手弹回。 */
      function rebindIfScrollerChanged() {
        if (sp && findScroller() !== sp) { ensure(); return true; }
        return false;
      }

      function visibleHeight() {
        if (!sp) { return 0; }
        /* 用 ensure() 缓存下来的节点：拖动调宽条时 pointermove 每帧都会走到这里，
           再跑一次 document.querySelector('[class*="composerSeat"]') 会明显掉帧 */
        var c = composerEl || findComposer();
        if (!c) { return sp.clientHeight; }
        var cr = c.getBoundingClientRect();
        var sr = sp.getBoundingClientRect();
        if (cr.top >= sr.bottom - 2) { return sp.clientHeight; }
        var v = cr.top - sr.top - 4;
        return (v > 80 && v < sp.clientHeight) ? v : sp.clientHeight;
      }

      function build() {
        host = document.createElement("div");
        host.id = HOST_ID;
        host.style.width = "14px";
        var sr = host.attachShadow({ mode: "open" });
        sr.innerHTML = "<style>" +
          ":host{position:fixed;z-index:6;pointer-events:none}" +
          ".track{position:absolute;top:0;right:0;width:100%;height:100%;pointer-events:auto;" +
          "user-select:none;-webkit-user-select:none;touch-action:none}" +
          ".track[hidden]{display:none}" +
          ".thumb{position:absolute;right:0;width:100%;background:transparent}" +
          ".thumb::after{content:\"\";position:absolute;top:0;bottom:0;right:3px;width:7px;border-radius:4px;" +
          "background:rgba(128,128,128,.4);" +
          "background:color-mix(in srgb,currentColor 32%,transparent);" +
          "transition:width .12s,right .12s,background .12s}" +
          ".track:hover .thumb::after,.thumb.drag::after{right:2px;width:9px;" +
          "background:rgba(128,128,128,.62);" +
          "background:color-mix(in srgb,currentColor 55%,transparent)}" +
          "</style><div class=\"track\" hidden><div class=\"thumb\"></div></div>";
        track = sr.querySelector(".track");
        thumb = sr.querySelector(".thumb");
        wireEvents();
        document.body.appendChild(host);
      }

      /* thumb 几何：高 = 轨道 × 可见比；位置 = 可滚动行程内的比例（不是 scrollTop/scrollHeight，
         因为 thumb 有 28px 下限，用 scrollHeight 作分母会让「拖到底」永远差一点）。 */
      function render() {
        if (!sp || !track || !thumb) { return; }
        track.hidden = false;
        var range = sp.scrollHeight - sp.clientHeight;
        var th = track.clientHeight;
        if (range <= 0 || th <= 0) { track.hidden = true; return; }
        curTrackH = th;
        curThumbH = Math.round(th * sp.clientHeight / sp.scrollHeight);
        if (curThumbH < 28) { curThumbH = 28; }
        if (curThumbH > th) { curThumbH = th; }
        /* 拖动期间冻结拇指高度：DSH 预置历史会让 scrollHeight 变大、拇指变矮，
           跟着变会让拇指在手里「缩一下」，看起来像内容自己展开。 */
        if (dragging && dragThumbH > 0) { curThumbH = dragThumbH; }
        /* 拇指位置按「可滚动行程」归一化：thumb 有 28px 下限，若仍用 scrollHeight 作分母，
           拖到轨道底部会算不到真正的 scrollTop 末值（松手回跳一点）。
           拖动中也走这个分支（不再跟指针走）：增量拖动下 thumb 就是真实 scrollTop 的镜像，
           指针和拇指的偏差只会在内容被 DSH 预置/锚点推动时出现，跟指针反而会跳。 */
        var maxTopR = th - curThumbH;
        var normRange = (dragging && dragRange > 0) ? dragRange : range;
        curThumbTop = maxTopR <= 0 ? 0 : Math.round(maxTopR * sp.scrollTop / normRange);
        if (curThumbTop > th - curThumbH) { curThumbTop = th - curThumbH; }
        if (curThumbTop < 0) { curThumbTop = 0; }
        if (thumb.style.height !== curThumbH + "px") { thumb.style.height = curThumbH + "px"; }
        if (thumb.style.top !== curThumbTop + "px") { thumb.style.top = curThumbTop + "px"; }
      }

      /* 补发零位移 wheel 作纯阅读意图：解除 dsh 的阅读锚点保留（stopPreserving），
         否则「加载更早」后拖动会被判成程序化滚动、松手弹回锚点。 */
      function notifyReaderIntent() {
        if (!sp) { return; }
        var targets = [sp];
        try {
          var outer = sp.closest("[data-conversation-scroll]");
          if (outer && outer !== sp) { targets.push(outer); }
        } catch (e) {}
        for (var i = 0; i < targets.length; i++) {
          try {
            targets[i].dispatchEvent(new WheelEvent("wheel", { deltaY: 0, bubbles: false, cancelable: true }));
          } catch (e) {}
        }
      }

      /* 拖动映射：**增量**，不是绝对位置。

         旧实现把指针位置线性映射成绝对 scrollTop（want = top/maxTop * range），这正是
         「拖到一半内容自己展开」的真正原因，而且靠护栏救不回来：
           1. 我们写 scrollTop = 某个小值 → 落进 DSH 的自动加载区（顶部 2 个视口）
           2. DSH loadOlder() 预置一页历史，内容变长、滚动锚点把 scrollTop 推大
           3. 下一帧 pointermove 又按**同一个指针位置**算出同一个绝对值 → 又被拽回顶部
           4. 又落进自动加载区 → 再加载一页 ……
         指针只要停在靠上位置不动，第 3 步就会无限重复：实测 scrollHeight 8,456 → 76,385、
         渲染轮次 281 → 1,798。官方滚动条是原生的、增量拖动，所以没有这个问题。

         现在改成：每次 pointermove 只把「指针这次移动了多少像素」按拖动行程折算成滚动增量，
         叠加到**当时的真实 scrollTop** 上。内容被预置变长后，基准跟着 DSH 的锚点走，
         不会被拽回顶部；顶到 0 就是 0，也不会像绝对映射那样被反复「弹回去」。
         行程比例每次 pointermove 现算（range/maxTop），拖动中 scrollHeight 变了也不会失真。 */
      function applyDrag(dy) {
        if (!dragging || !sp || !track) { return; }
        /* 行程比例实时算，不用按下时的快照：拖动中一旦 DSH 预置过历史（scrollHeight 变大），
           旧比例会偏小，指针拖到顶却滚不到顶 —— 表现为「拖到一半卡住」，还得再拖一次。 */
        var maxTopNow = Math.max(0, curTrackH - curThumbH);
        var rangeNow = sp.scrollHeight - sp.clientHeight;
        var ratio = (maxTopNow > 0 && rangeNow > 0) ? rangeNow / maxTopNow : 1;
        var delta = dy * ratio;
        if (!delta) { render(); return; }
        var next = sp.scrollTop + delta;
        var max = sp.scrollHeight - sp.clientHeight;
        if (max < 0) { max = 0; }
        if (next < 0) { next = 0; }
        if (next > max) { next = max; }
        if (Math.abs(sp.scrollTop - next) > 0.5) { sp.scrollTop = next; }
        render();
      }

      /* 拖动收尾：track 上的 pointerup 是主路径；document 捕获段再兜一层 ——
         setPointerCapture 失败、或拖动中宿主被 ensure() 重建时，指针松开也一定落得到这里，
         免得 dragging 卡住、thumb 一直停在 drag 态、rAF 空转。 */
      function release(e) {
        if (!dragging) { return; }
        dragging = false;
        /* 增量拖动没有「松手落回」这回事：拖动中每一步都写在真实 scrollTop 上，
           松手不需要再写任何值（旧实现落回绝对位置，正好会再触发一次自动加载）。 */
        trRect = null;
        dragMaxTop = 0; dragRange = 0; dragThumbH = 0;
        if (thumb) { try { thumb.classList.remove("drag"); } catch (err0) {} }
        try { if (track && e) { track.releasePointerCapture(e.pointerId); } } catch (err) {}
        /* 松手：还在顶部加载区就继续屏蔽（不自动加载、悬停也不触发）；离开则还原。 */
        settleShieldAfterDrag();
        /* 松手后按真实 scrollTop 重新摆拇指 */
        try { render(); } catch (errR) {}
      }
      function wireEvents() {
        track.addEventListener("pointerdown", function (e) {
          if (!sp || !track) { return; }
          rebindIfScrollerChanged();
          if (!sp || !track) { return; }
          trRect = track.getBoundingClientRect();
          dragMaxTop = Math.max(0, curTrackH - curThumbH);
          dragRange = Math.max(0, sp.scrollHeight - sp.clientHeight);
          dragThumbH = curThumbH;
          var tR = thumb.getBoundingClientRect();
          if (e.clientY >= tR.top && e.clientY <= tR.bottom) {
            dragging = true;
          } else {
            /* 点轨道 = 标准翻页：拇指中心跳到点击处，顺势进入拖动 */
            var top0 = e.clientY - trRect.top - curThumbH / 2;
            var maxTop0 = curTrackH - curThumbH;
            if (top0 < 0) { top0 = 0; }
            if (top0 > maxTop0) { top0 = maxTop0; }
            var range0 = sp.scrollHeight - sp.clientHeight;
            sp.scrollTop = (maxTop0 <= 0 || range0 <= 0) ? 0 : top0 / maxTop0 * range0;
            curThumbTop = top0;
            dragging = true;
          }
          lastPointerY = e.clientY;
          notifyReaderIntent();
          /* 拖动期间不让 DSH 自动加载历史（见 shieldHistoryEdge 注释） */
          shieldHistoryEdge(true);
          thumb.classList.add("drag");
          try { track.setPointerCapture(e.pointerId); } catch (err) {}
          e.preventDefault();
          render();
        });
        track.addEventListener("pointermove", function (e) {
          if (!dragging || !sp || !track || !trRect) { return; }
          var dy = e.clientY - lastPointerY;
          lastPointerY = e.clientY;
          if (rebindIfScrollerChanged()) { trRect = track.getBoundingClientRect(); }
          applyDrag(dy);
        });
        track.addEventListener("pointerup", release);
        track.addEventListener("pointercancel", release);
        /* 悬停在条上时滚轮转发给真容器（同样补发阅读意图） */
        host.addEventListener("wheel", function (e) {
          if (!sp) { return; }
          rebindIfScrollerChanged();
          if (!sp) { return; }
          e.preventDefault();
          notifyReaderIntent();
          sp.scrollTop += e.deltaY;
          render();
        }, { passive: false });
      }

      /* 宿主显示开关：调宽条收起、滚动区不可见时整块隐藏 ——
         否则会留下一条 14px 的透明层吃掉右缘点击（「有时拖不动」的成因之一）。 */
      function setHostVisible(v) {
        if (!host) { return; }
        var want = v ? "" : "none";
        if (host.style.display !== want) { host.style.display = want; }
      }

      var HOST_W = 14;   /* 与 build() 里的 width 保持一致，省掉 offsetWidth 的强制布局 */
      var COLUMN_INSET = 27;   /* 官方调宽条相对对话列右缘的外扩（实测 1112-1085；见 place() 注释） */
      var rafPlace = 0;

      /* 对话列右缘：官方调宽条自己的公式是 50% + --dsh-chat-content-width/2（+24px 外扩），
         这里用同一个几何算，避免依赖那条会被右侧栏压成 0 宽的调宽条。 */
      function columnAnchorRight() {
        try {
          var content = document.querySelector('[data-conversation-content][data-conversation-variant="main"]') ||
                        document.querySelector('[data-conversation-content]');
          if (!content) { return null; }
          /* 优先用真实的对话列元素（官方 data-chat-flow）：它跟着布局走，右侧栏打开时也准。 */
          var col = content.querySelector("[data-chat-flow]");
          if (col) {
            var cr = col.getBoundingClientRect();
            if (cr.width > 0) { return cr.right; }
          }
          var r = content.getBoundingClientRect();
          if (!r.width) { return null; }
          var w = parseFloat(window.getComputedStyle(content).getPropertyValue("--dsh-chat-content-width"));
          if (!isFinite(w) || w <= 0) { return null; }
          return r.left + r.width / 2 + w / 2;
        } catch (e) { return null; }
      }

      /* 自检：记录我们在调宽条拖动里耽误的时间，出问题时用 __dshuiw.scrollbarPerf() 一眼看清 */
      var perfCount = 0, perfMax = 0, perfSum = 0;
      function schedulePlace() {
        if (rafPlace) { return; }
        var t0 = (window.performance && performance.now) ? performance.now() : 0;
        rafPlace = requestAnimationFrame(function () {
          rafPlace = 0;
          try { place(); } finally {
            if (t0) {
              var dt = ((window.performance && performance.now) ? performance.now() : t0) - t0;
              perfCount++; perfSum += dt;
              if (dt > perfMax) { perfMax = dt; }
            }
          }
        });
      }
      function place() {
        if (!host || !sp) { return; }
        var q = sp.getBoundingClientRect();
        var h = Math.round(visibleHeight());
        /* 滚动区不可见：不摆位，也不吃事件 */
        if (!q.width || q.height <= 0 || h <= 0) {
          setHostVisible(false);
          return;
        }
        /* 锚点优先用「对话列右缘 + 24px」（官方调宽条自己的公式：50% + --dsh-chat-content-width/2 + 24px）。
           官方那条调宽条在右侧栏打开时会被压成宽度 0、甚至挪到侧栏边界，拿它当锚点会让我们的
           滚动条消失或跑到侧栏里；对话列自己的几何不受影响。 */
        var anchor = columnAnchorRight();
        var hb = handle ? handle.getBoundingClientRect() : null;
        var left;
        if (anchor != null) { left = Math.round(anchor + COLUMN_INSET - HOST_W); }
        else if (hb && hb.width > 0) { left = Math.round(hb.left - HOST_W); }
        else { left = Math.round(q.right - HOST_W); }
        var top = Math.round(q.top);
        setHostVisible(true);
        if (host.style.top !== top + "px") { host.style.top = top + "px"; }
        if (host.style.height !== h + "px") { host.style.height = h + "px"; }
        if (host.style.left !== left + "px") { host.style.left = left + "px"; }
      }

      /* scroll 捕获段监听（scroll 不冒泡但下传捕获段），对节点替换天然免疫；
         只同步拇指位置，**不再回写 scrollTop**：拖动时回写会与 DSH 的「加载更早」打架
         （我们写目标值 → 它预置历史 → 锚点把 scrollTop 推回去 → 下一帧又写……），
         表现为拖到一半内容突然「展开」/疯狂加载。写只发生在 pointermove 里。 */
      function onDocScroll(e) {
        if (!sp || e.target !== sp) { return; }
        if (sbShieldOn && !dragging && !inHistoryStartZone()) { unshieldHistoryEdge(); }
        render();
      }
      document.addEventListener("scroll", onDocScroll, { capture: true, passive: true });
      /* 在对话内容上滚轮 = 用户明确要滚动 / 加载更早：还原盾，交还 DSH 自己的滚轮自动加载。
         我们滚动条宿主上的滚轮由宿主自己的监听处理（会 preventDefault，DSH 看不到），不还原。 */
      function onDocWheel(e) {
        if (!sbShieldOn || dragging || !sp) { return; }
        var t = e.target;
        if (t === host || (host && typeof host.contains === "function" && t && host.contains(t))) { return; }
        if (t === sp || (t && typeof sp.contains === "function" && sp.contains(t))) { unshieldHistoryEdge(); }
      }
      document.addEventListener("wheel", onDocWheel, { capture: true, passive: true });
      /* pointerup/pointercancel 的兜底（捕获段，先于任何元素监听器）：
         宿主被重建、指针捕获丢失时，track 收不到事件，靠这里收尾。 */
      var releaseGlobal = function (e) { if (dragging) { release(e); } };
      document.addEventListener("pointerup", releaseGlobal, true);
      document.addEventListener("pointercancel", releaseGlobal, true);
      onDispose(function () {
        try { document.removeEventListener("scroll", onDocScroll, { capture: true }); } catch (e) {}
        try { document.removeEventListener("wheel", onDocWheel, { capture: true }); } catch (e) {}
        try { document.removeEventListener("pointerup", releaseGlobal, true); } catch (e) {}
        try { document.removeEventListener("pointercancel", releaseGlobal, true); } catch (e) {}
        /* 模块卸载时释放共享盾，避免 HMR 重载后旧实例的盾永久挂着 */
        try { unshieldHistoryEdge(); } catch (e) {}
      });

      function ensure() {
        var found = findScroller();
        if (found !== sp) { sp = found; }
        var hFound = findRightHandle();
        if (hFound !== handle) {
          if (handle) { try { handle.removeEventListener("pointermove", schedulePlace); } catch (e) {} }
          handle = hFound;
          if (handle) { try { handle.addEventListener("pointermove", schedulePlace, { passive: true }); } catch (e) {} }
        }
        /* 只在会话视图显示：scrollport + 调宽条 + 实际高度三者齐备；
           否则移除宿主（切到插件页等非会话页不留残影）。 */
        var spVisible = !!(sp && sp.isConnected && sp.getBoundingClientRect().height > 0);
        if (!spVisible || !handle) {
          if (host) {
            try { host.remove(); } catch (e) {}
            host = null; track = null; thumb = null;
            dragging = false;
            unshieldHistoryEdge();
          }
          return;
        }
        if (!host || !host.isConnected) {
          if (host) { try { host.remove(); } catch (e) {} }
          host = null; track = null; thumb = null;
          build();
        }
        var ce = findComposer();
        if (ce !== composerEl) {
          if (ro && composerEl) { try { ro.unobserve(composerEl); } catch (e) {} }
          composerEl = ce;
          if (ro && composerEl) { try { ro.observe(composerEl); } catch (e) {} }
        }
        if (ro) { try { ro.observe(sp); } catch (e) {} }
        if (dragging && track) { trRect = track.getBoundingClientRect(); }
        historyShield.maintain();
        /* 切会话、布局变化把位置带出顶部加载区时，别把盾留在原地。 */
        if (sbShieldOn && !dragging && !inHistoryStartZone()) { unshieldHistoryEdge(); }
        place();
        render();
      }

      ensure();
      try {
        var dbgSc = window.__dshuiw || (window.__dshuiw = {});
        dbgSc.scrollbarPerf = function () {
          return { count: perfCount, maxMs: Math.round(perfMax * 100) / 100, avgMs: perfCount ? Math.round(perfSum / perfCount * 100) / 100 : 0 };
        };
        /* 共享盾状态：排查「拖到顶后悬停又自动加载」时看这里（owners 见 count） */
        dbgSc.historyShield = function () {
          return { active: historyShield.active(), owners: historyShield.count(), scrollbar: sbShieldOn };
        };
      } catch (eDbg) {}
      /* 700ms 兜底轮询：补挂 / 高度 / 落点；不用全文档 MutationObserver
         （流式输出每帧都有 mutation，ensure 读 rect 会强制布局）。 */
      var ensureTick = setInterval(ensure, 700);
      window.addEventListener("resize", ensure);
      onDispose(function () {
        clearInterval(ensureTick);
        try { window.removeEventListener("resize", ensure); } catch (e) {}
        try { if (ro) { ro.disconnect(); } } catch (e) {}
        try { if (rafEnsure) { cancelAnimationFrame(rafEnsure); rafEnsure = 0; } } catch (e) {}
        try { if (rafPlace) { cancelAnimationFrame(rafPlace); rafPlace = 0; } } catch (e) {}
        /* 兜底：宿主被移除时也释放盾（切会话/插件页） */
        try { unshieldHistoryEdge(); } catch (e) {}
        try { if (host && host.remove) { host.remove(); } } catch (e) {}
        host = null; track = null; thumb = null;
      });
    }

    /* ======================================================================
     * 模块 3：插件更新检查面板（不含 dsh 本体 —— 桌面端自带更新器，
     * web 端本体升级走 npm，都不归这个插件管）
     *
     * 清单与安装走官方 remote API，来源识别 / 豁免表预检与写入走本机回环路由
     * （见 lib/index.js 的 /api/ui-tweaks/*）：
     *   remote.pluginManager.listBundles()   → 已装插件包（name/version/installed）
     *   remote.pluginManager.installBundle(spec, {enabled, requestId}) → 更新
     *     （开着 HMR 的运行时里，安装**已装过**的包会被拒 already-installed —— 与版本无关；
     *       此时退回"先 removeBundle 再 installBundle"，见 installBundleEx。
     *       **本插件自己例外**：自更新绝不卸载，见 SELF_NAME / 手动更新。）
     *   remote.pluginManager.removeBundle(包名)        → 卸载（两步更新时用）
     *   remote.pluginManager.waitForInstall(requestId) → 安装进度轮询
     *   remote.pluginManager.cancelInstall(requestId)  → 取消
     *   GET  /api/ui-tweaks/local-plugins              → 本地来源清单 + DSH 版本 + selfUpdate
     *   POST /api/ui-tweaks/normalize-excludes           → 归并豁免表
     * 版本比对优先走宿主 remote.pluginManager.listVersions（能拿预发布 + 官方已判兼容性）；
     * 兜底按 pluginManager.registries() 的源列表依次尝试（首个可返回的源胜出，
     * 对齐 pnpm 实际在用的 registry，profile 配了镜像就走镜像），没有该接口时退回 npmjs。
     *
     * 更新严格串行（pnpm 对 profile 的 package.json 有文件锁，并发只会在锁上
     * 排队）；安装 spec 用面板解析出的**精确版本**（`name@版本`，不是 @latest），
     * 装完仍回读实际版本兜底（registry 与 pnpm 解析可能不一致），版本没变才是
     * 「暂缓更新」。
     *
     * minimumReleaseAge（DSH 自带 pnpm 11 注入的默认值 1440 分钟）——两条独立路径，别混：
     *   ① 门禁：pnpm 拿磁盘上的 lockfile 做发布时长校验，命中就报
     *      ERR_PNPM_MINIMUM_RELEASE_AGE_VIOLATION（exit 1）。实测（自带 pnpm 11.7.0）：
     *      无事可做时开头就整体失败、磁盘零改动；但安装若有活要干，改动照常落地、
     *      门禁在结尾才报错 —— 所以"先试一下看报什么错"会把 profile 留在「装上了但
     *      命令报错」的混乱态（本插件不再在装前预判/拦截冷却期，以官方逻辑为准）。
     *   ② 解析/豁免：显式写 `name@版本` 时 pnpm 会**自动**把该版本写进
     *      minimumReleaseAgeExclude 并照常安装（实测）—— 精确版本 spec 反而是"绕过"
     *      的途径 —— 精确版本 spec 会直接绕过冷却期。
     *   豁免表本身：**同一个包名出现多条时只有文件中靠前的那条生效**（实测
     *   [0.69.0, 0.61.0] 通过、[0.61.0, 0.69.0] 失败，只差顺序）——陈旧条会静默遮蔽新条。
     *   这张表由 host 半边自动归并成「每包一条」（POST /api/ui-tweaks/normalize-excludes）；
     *   client 在安装成功后 / 面板重新检查时尽力而为地触发一次归并。
     *   面板不再有「冷静期中」状态、也不拦截：以官方逻辑为准。
     * ==================================================================== */
    function installPluginUpdates(ctx) {
      /* HMR 重载会重新 apply：旧实例的按钮/面板还挂在 DOM 里。先让它把 DOM 摘掉，
         否则新实例被哨兵挡住、界面永久消失（旧实例的定时器已随 ctx 卸载停掉）。 */
      if (typeof window.__DSHUIW_UPDATES_CLEANUP__ === "function") {
        try { window.__DSHUIW_UPDATES_CLEANUP__(); } catch (e0) {}
      }
      /* 实例存活标记：HMR 重载/卸载后置 false。旧实例的 watchdog/定时器/
         安装 Promise 回调会继续存活，但一律作废——不得再建 DOM、改面板或
         驱动队列，否则会用同一 DOM id 盖掉新实例刚建的面板。 */
      var alive = true;
      var BTN_ID = "dshuiw-updates-btn-host";
      var RBTN_ID = "dshuiw-restart-btn-host";
      var PANEL_ID = "dshuiw-updates-panel-host";
      /* 用户是否主动收起了面板。paint() 只负责重画，**不负责把面板弹出来** ——
         否则后台一有动静（装完一个包、超时兜底等）就会把用户
         刚收起来的面板又弹回来。显示只由「打开」路径决定，隐藏只由「收起」路径决定。 */
      var panelClosed = false;
      /* 弹窗里的控件都是自绘 span（渲染结构与 CSS 都不动），键盘得自己接：
         可点的补 role=button/tabindex=0（KBD），Enter/Space 派发一次 click，
         走同一套点击委托，行为与鼠标完全一致。 */
      var KBD = ' role="button" tabindex="0"';
      /* 焦点环用官方自己的令牌（app 里有 237 条 :focus-visible，主题变量就是
         --dsw-focus-ring-*），与原生控件的焦点样式同色同宽，不自造灰色。
         三处使用点：两个 shadow 样式 + 页面级那两枚按钮。 */
      var FOCUS_RING = "outline:var(--dsw-focus-ring-width,2px) solid " +
        "var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary,rgba(120,170,255,.9)));outline-offset:2px";

      /* DSH 自己定义为「隐藏 / 按需提供 / 可选」的包（取自
         @deepseek-ai/dsh-official-bundles 的 HIDDEN_BUNDLES / ON_DEMAND_BUNDLES /
         OPTIONAL_BUNDLES）。官方插件页也不显示它们，更新面板同理。
         名单是上游固化的常量，升级 DSH 时若新增需要同步（漏了只会多显示几行，不会出错）。 */
      var OFFICIAL_HIDDEN_NAMES = (function () {
        /* HIDDEN_BUNDLES（官方插件页也隐藏） */
        var list = [
          "@deepseek-ai/dsh-base", "@deepseek-ai/dsh-web-app", "@deepseek-ai/dsh-desktop-host",
          "@deepseek-ai/dsh-headless", "@deepseek-ai/dsh-sdk-app", "@deepseek-ai/dsh-sdk-preset",
          "@deepseek-ai/dsh-acp-app", "@deepseek-ai/dsh-sdk-minimal", "@deepseek-ai/dsh-cua-mcp",
          "@deepseek-ai/dsh-experimental-tool-worktree", "@deepseek-ai/dsh-client-ui-exec-host",
          /* ON_DEMAND_BUNDLES（官方目录提供但本机未安装） */
          "@deepseek-ai/dsh-subagent-claude-code", "@deepseek-ai/dsh-subagent-codex",
          /* OPTIONAL_BUNDLES（可选增强，未启用） */
          "@deepseek-ai/dsh-timeline", "@deepseek-ai/dsh-office-frame-forwarding-bundle",
          "@deepseek-ai/dsh-experimental-session-search", "@deepseek-ai/dsh-experimental-terminal-bundle",
          "@deepseek-ai/dsh-experimental-badge-skill-bundle", "@deepseek-ai/dsh-experimental-session-titles-bundle",
          "@deepseek-ai/dsh-experimental-voice-input-bundle", "@deepseek-ai/dsh-read-aloud-bundle",
          "@deepseek-ai/dsh-experimental-cot-translation-bundle", "@deepseek-ai/dsh-experimental-auto-review",
          "@deepseek-ai/dsh-experimental-inspector-profile", "@deepseek-ai/dsh-experimental-liveshare",
          "@deepseek-ai/dsh-experimental-plugin-market-bundle", "@deepseek-ai/dsh-experimental-forge-bundle",
          "@deepseek-ai/dsh-session-auto-resume", "@deepseek-ai/dsh-client-ui-connectors"
        ];
        var map = {};
        for (var i = 0; i < list.length; i++) { map[list[i]] = true; }
        return map;
      })();

      /* ---- semver 比较（rc 比数字/字母、正式版 > 预发布版；字符串比会把
         rc.9 判成大于 rc.10，必须自己实现）---- */
      function cmpSemver(a, b) {
        function parse(v) {
          var m = String(v == null ? "" : v).trim().replace(/^v/, "")
            .match(/^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/);
          if (!m) { return null; }
          return { core: [+m[1], +m[2], +m[3]], pre: m[4] ? m[4].split(".") : null };
        }
        var pa = parse(a), pb = parse(b);
        if (!pa || !pb) { return String(a) === String(b) ? 0 : (String(a) < String(b) ? -1 : 1); }
        for (var i = 0; i < 3; i++) {
          if (pa.core[i] !== pb.core[i]) { return pa.core[i] < pb.core[i] ? -1 : 1; }
        }
        var ha = pa.pre === null, hb = pb.pre === null;
        if (ha && hb) { return 0; }
        if (ha) { return 1; }
        if (hb) { return -1; }
        for (var j = 0; j < Math.max(pa.pre.length, pb.pre.length); j++) {
          var x = pa.pre[j], y = pb.pre[j];
          if (x === undefined) { return -1; }
          if (y === undefined) { return 1; }
          var xn = /^\d+$/.test(x), yn = /^\d+$/.test(y);
          if (xn && yn) { var d = +x - +y; if (d) { return d < 0 ? -1 : 1; } }
          else if (xn) { return -1; }
          else if (yn) { return 1; }
          else if (x !== y) { return x < y ? -1 : 1; }
        }
        return 0;
      }

      function uuid() {
        try { if (crypto && crypto.randomUUID) { return crypto.randomUUID(); } } catch (e) {}
        return "req-" + Date.now() + "-" + Math.random().toString(36).slice(2);
      }
      function esc(s) {
        return String(s == null ? "" : s).replace(/[&<>"]/g, function (c) {
          return { "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;" }[c];
        });
      }

      /* ---- 报错文案 / 纯函数区 ------------------------------------------------ */

      /* pnpm 输出带 ANSI 转义（CSI 色码 / OSC 超链接）与不可打印控制字符，直接渲染
         就是用户第一屏看到的「鈺?」「鉁?」这类残渣；这里统一剥掉（保留 \n \t），
         并把 CRLF 归一成 \n（pnpm 日志是 CRLF）。 */
      function stripAnsi(s) {
        return String(s == null ? "" : s)
          .replace(/\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)?/g, "")     /* OSC */
          .replace(/\u001b\[[0-9;?]*[ -\/]*[@-~]/g, "")                     /* CSI */
          .replace(/\u001b[@-Z\\-_]/g, "")                                  /* 其它两字节转义 */
          .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "")   /* 控制字符 */
          .replace(/\r\n?/g, "\n");
      }


      /* 失败原因必须落到面板上：旧实现只回一句「安装失败」，把 pnpm 的真实报错
         （如 ERR_PNPM_UNEXPECTED_STORE）连同 logPath 一起丢掉，用户只看到「超时」。
         diagnostic 与 packageResult.output 常是同一份 pnpm 输出的两段（dsh 摘的尾部
         vs 原始输出），两段都贴会让同一段报错在气泡里出现两遍：一段被另一段包含时
         只留更完整的那份；渲染前先剥掉转义与控制字符。 */
      function failureText(st, codeText) {
        var tbl = codeText || {};
        var parts = [];
        var code = st && st.error && st.error.code;
        parts.push(tr("m3.fail.install", "安装失败") + (code ? "：" + (tbl[code] || code) : ""));
        var diag = stripAnsi(st && st.error && st.error.diagnostic).replace(/^\s+|\s+$/g, "");
        var pr = st && st.packageResult;
        var out = stripAnsi(pr && pr.output).replace(/^\s+|\s+$/g, "");
        if (diag && out && (diag.indexOf(out) >= 0 || out.indexOf(diag) >= 0)) {
          if (out.length > diag.length) { diag = ""; } else { out = ""; }
        }
        if (diag) { parts.push(diag); }
        if (pr) {
          if (pr.kind) { parts.push(tr("m3.fail.kind", "分类：") + pr.kind); }
          if (pr.exitCode) { parts.push(tr("m3.fail.exitCode", "pnpm 退出码 ") + pr.exitCode); }
          if (out) { parts.push(tr("m3.fail.output", "输出：") + out.slice(-800)); }
          if (pr.logPath) { parts.push(tr("m3.fail.logPath", "日志：") + pr.logPath); }
        }
        var pend = st && st.pendingBuilds;
        if (pend && pend.length) { parts.push(tr("m3.fail.pendingBuilds", "待授权的构建脚本：") + pend.join("、") + tr("m3.fail.approveHint", "（需在官方插件页授权后重试）")); }
        if (st && st.failedAt) { parts.push(tr("m3.fail.failedAt", "失败环节：") + st.failedAt); }
        return parts.join(" ｜ ");
      }

      /* ---- 纯函数区结束 ---- */


      /* ---- 立即重启：独立弹窗 ---------------------------------------------------
         重启不是「更新检查」的一个阶段，它的后果（中断会话）值得单独一块地方说清楚，
         所以给它自己一层 Shadow DOM 弹窗，挂在按钮下方。
         流程参考 plugin-manager 的三段式（只读方案 → 确认 → 执行），并加一条它没有的：
         **先问会话有没有在跑** —— 没有在跑的会话就直接执行，不打扰人；有才弹中断提示。
         宿主形态决定重启怎么做（shell / relaunch / manual），文案按形态给。 */
      var RST_PANEL_ID = 'dshuiw-restart-panel-host';
      var scrimShown = false; // 蒙皮是否正盖在页面上（键盘滚动锁的开关）
      var rstStage = '';     // '' | checking | auto | confirm | busy | done | error
      var rstMode = '';      // relaunch | app | shell | manual
      var rstNote = '';
      var rstActive = null;  // 正在运行的会话数；null = 问不到
      var rstNames = [];     // 正在运行的会话标题（最多列几条）
      var rstBtn = null;     // 顶栏那枚按钮，用来给弹窗定位
      var RST_KILL_WAIT_MS = 20000;   // 蒙皮兜底：这么久还没断线就把蒙皮撤掉

      /* 按宿主形态说清「点下去会发生什么」。桌面端尤其要说透：dsh 先退出，真正把它
         拉起来的是客户端自己的错误对话框 —— 用户得知道去那个对话框里点「重启」。 */
      function restartHowText(mode) {
        if (mode === 'app') {
          return '确认后 DeepSeek Harness 会整体退出，并自动重新打开（约几秒）。';
        }
        if (mode === 'shell') {
          return '确认后分两步：\n' +
            '① dsh 先退出（当前页面会断开）；\n' +
            '② 客户端随即弹出官方的「应用无法启动或已意外停止」对话框 —— 在对话框里点「重启」，dsh 才会被重新拉起。';
        }
        if (mode === 'manual') {
          return '当前运行方式下插件无法自动重启，请手动退出并重新打开。';
        }
        return '确认后 dsh 服务会重新拉起，服务恢复后刷新页面即可。';
      }
      function restartShellExtra() {
        return '那个对话框同时会写一份崩溃报告。';
      }
      function restartDoneText(mode) {
        if (mode === 'app') {
          return '正在退出并重新拉起，几秒后自动恢复。';
        }
        if (mode === 'shell') {
          return 'dsh 已退出。客户端会弹出「应用无法启动或已意外停止」对话框，在对话框里点「重启」即可。';
        }
        if (mode === 'manual') { return '当前运行方式下插件无法自动重启，请手动退出并重新打开。'; }
        return '已请求重启；dsh 服务恢复后刷新页面即可。';
      }

      /* 正在运行的会话数：问客户端 sessions 服务（GUI 自己的运行态来源）。刷新一次
         列表再读快照，900ms 内没回来就用现有快照；服务不在、形状不认识 → null
         （问不到），此时按保守处理：照旧弹确认。 */
      function sessionService() {
        var s = null;
        try { if (ctx && typeof ctx.get === 'function') { s = ctx.get('sessions'); } } catch (e) {}
        if (!s) { s = pickService(null, 'sessions'); }
        return s;
      }
      function runningSessions(cb) {
        var settled = false;
        var timer = setTimeout(function () { read(); }, 900);
        function done(n, names) {
          if (settled) { return; }
          settled = true; clearTimeout(timer);
          cb(n, names);
        }
        function read() {
          var svc = sessionService();
          var store = svc && svc.list;
          if (!store || typeof store.getSnapshot !== 'function') { done(null, []); return; }
          try {
            var snap = store.getSnapshot() || {};
            var byId = snap.byId || {};
            var n = 0, names = [];
            for (var k in byId) {
              if (byId[k] && byId[k].running) {
                n++;
                names.push(String(byId[k].displayTitle || byId[k].title || k));
              }
            }
            done(n, names.slice(0, 5));
          } catch (e) { done(null, []); }
        }
        var svc2 = sessionService();
        if (svc2 && typeof svc2.refresh === 'function') {
          try { Promise.resolve(svc2.refresh()).then(read, read); return; } catch (e) {}
        }
        read();
      }

      /* 弹窗本体：自己的 Shadow DOM；位置按按钮的屏幕矩形算（fixed，不受页面布局裁剪） */
      function rstWrap() {
        var host = document.getElementById(RST_PANEL_ID);
        if (host && host.shadowRoot) { return host.shadowRoot.querySelector('.rwrap'); }
        if (host) { host.remove(); }
        host = document.createElement('div');
        host.id = RST_PANEL_ID;
        document.body.appendChild(host);
        var sr = host.attachShadow({ mode: 'open' });
        sr.innerHTML = '<style>' +
          '.rwrap{position:fixed;z-index:2147483001;width:330px;border-radius:12px;padding:12px;overflow:auto;' +
          'border:1px solid var(--dsw-alias-border-l2,rgba(128,128,128,.32));' +
          'background:var(--dsw-alias-bg-base,#1b1d23);color:var(--dsw-alias-label-primary,#e8e9ec);' +
          'box-shadow:0 10px 30px rgba(0,0,0,.34);font:13px/1.55 system-ui,-apple-system,"Microsoft YaHei UI",sans-serif}' +
          '.rwrap[hidden]{display:none}' +
          '[role="button"]:focus-visible{' + FOCUS_RING + '}' +
          '.rt{font-weight:600;margin-bottom:6px}' +
          '.rb{font-size:12px;line-height:1.5;opacity:.85;white-space:pre-wrap;word-break:break-word}' +
          '.rl{margin:6px 0 0 10px;font-size:12px;opacity:.9}' +
          /* 确认态里「重启后会怎样」的说明：在会话列表下面，留一点上间距分隔 */
          '.rhow{margin-top:8px}' +
          '.rr{display:flex;justify-content:flex-end;gap:8px;margin-top:10px}' +
          '.rbtn{cursor:pointer;font-size:12px;padding:4px 12px;border-radius:999px;' +
          'border:1px solid var(--dsw-alias-border-l2,rgba(128,128,128,.4))}' +
          '.rbtn:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(128,128,128,.14))}' +
          '.rgo{background:rgba(255,80,80,.18);border-color:rgba(255,80,80,.55);color:#ff8a8a;font-weight:600}' +
          '.rgo:hover{background:rgba(255,80,80,.3)}' +
          /* 蒙皮：确认重启后整页进入不可用状态，用它挡住底下所有可点元素（z-index 比弹窗低 1，
             弹窗仍在最上层可交互）。轮子/触摸也拦掉，免得还能滚动下面的页面。 */
          '.rscrim{position:fixed;top:0;left:0;right:0;bottom:0;z-index:2147483000;cursor:progress;' +
          'background:rgba(8,10,14,.5);backdrop-filter:blur(1.5px);-webkit-backdrop-filter:blur(1.5px)}' +
          '.rscrim[hidden]{display:none}' +
          '</style><div class="rscrim" hidden></div><div class="rwrap" role="dialog" aria-modal="true" aria-label=tr("m3.restartDsh", "重启 dsh") hidden></div>';
        var scrim = sr.querySelector('.rscrim');
        try {
          scrim.addEventListener('wheel', function (e) { e.preventDefault(); }, { passive: false });
          scrim.addEventListener('touchmove', function (e) { e.preventDefault(); }, { passive: false });
        } catch (e) {}
        var wrap = sr.querySelector('.rwrap');
        wrap.addEventListener('click', function (e) {
          var t = e.target;
          if (!t || !t.classList) { return; }
          if (t.classList.contains('rgo')) { restartGo(); return; }
          if (t.classList.contains('rretry')) { restartOpen(); return; }
          if (t.classList.contains('rcancel') || t.classList.contains('rdismiss')) { restartClose(true); return; }
        });
        /* 点外部/Esc 收起；点自己那枚按钮不算外部（交给按钮做开关） */
        document.addEventListener('pointerdown', function (e) {
          var cur = host.shadowRoot.querySelector('.rwrap');
          if (!cur || cur.hidden || rstStage === 'busy') { return; }
          if (host.contains(e.target)) { return; }
          if (rstBtn && (rstBtn === e.target || rstBtn.contains(e.target))) { return; }
          /* 更新面板里的「重启 dsh」按钮：事件重定向成面板宿主，rstBtn 认不出，
             用 composedPath 认一下，免得再点一次变成「先关后开」 */
          if (typeof e.composedPath === 'function') {
            var ppath = e.composedPath();
            for (var ppi = 0; ppi < ppath.length; ppi++) {
              if (ppath[ppi] && ppath[ppi].classList && ppath[ppi].classList.contains('rstart')) { return; }
            }
          }
          restartClose();
        }, true);
        document.addEventListener('keydown', function (e) {
          if (e.key !== 'Escape' || rstStage === 'busy') { return; }
          var cur = host.shadowRoot.querySelector('.rwrap');
          if (cur && !cur.hidden) { restartClose(true); }
        });
        /* 蒙皮期间页面已 inert，但键盘仍可能滚动后面的文档（PageDown/空格/方向键）：
           在捕获段拦掉纯滚动键。焦点在弹窗里时 e.target 会被重定向成宿主，那时不拦 ——
           弹窗该能自己滚，按钮也该能用空格触发。 */
        document.addEventListener('keydown', function (e) {
          if (!scrimShown) { return; }
          var hostEl = document.getElementById(RST_PANEL_ID);
          if (hostEl && (e.target === hostEl || hostEl.contains(e.target))) { return; }
          var k = e.key;
          if (k === 'PageDown' || k === 'PageUp' || k === 'ArrowDown' || k === 'ArrowUp' ||
              k === 'Home' || k === 'End' || k === ' ' || k === 'Spacebar') {
            e.preventDefault();
          }
        }, true);
        wireKeyActivation(wrap);
        return wrap;
      }

      /* ---- 蒙皮：确认重启后把整页蒙住（客户端此时已不可用，界面元素不该还能点）---- */
      /* 蒙皮只挡指针。键盘仍能 Tab 到后面的元素并回车激活，所以同时把 body 的其它
         子树整块 inert 掉（Chromium 102+ 支持；弹窗自己的宿主除外）。关掉时如实还原。 */
      function setPageInert(on) {
        try {
          var kids = document.body.children;
          for (var i = 0; i < kids.length; i++) {
            var el = kids[i];
            if (!el || el.id === RST_PANEL_ID) { continue; }
            if (on) { el.setAttribute("inert", ""); } else { el.removeAttribute("inert"); }
          }
        } catch (e) {}
      }
      function showScrim(on) {
        try {
          rstWrap();   // 确保阴影根在（隐藏的弹窗也没关系）
          var host = document.getElementById(RST_PANEL_ID);
          var s = host && host.shadowRoot ? host.shadowRoot.querySelector('.rscrim') : null;
          if (s) { s.hidden = !on; }
          scrimShown = !!on;
          setPageInert(on);
        } catch (e) {}
      }
      var rstKillTimer = 0;
      function clearKillTimer() {
        if (rstKillTimer) { clearTimeout(rstKillTimer); rstKillTimer = 0; }
      }
      /* 兜底：等了 RST_KILL_WAIT_MS 页面还活着，说明重启没退成（或已重启完但连接没断），
         这时必须把蒙皮撤掉并给出可点的出口，别把人永远蒙在里面。 */
      function armKillTimer() {
        clearKillTimer();
        rstKillTimer = setTimeout(function () {
          rstKillTimer = 0;
          if (rstStage !== 'busy') { return; }
          showScrim(false);
          rstStage = 'error';
          rstNote = '等了 ' + Math.round(RST_KILL_WAIT_MS / 1000) + ' 秒 dsh 还没退出：重启可能已经完成但页面没断，先刷新页面看看；也可以手动退出 DeepSeek Harness 后重新打开。';
          rstRender();
        }, RST_KILL_WAIT_MS);
      }

      function rstRender() {
        var wrap = rstWrap();
        function btn(cls, label) { return '<span class="rbtn ' + cls + '"' + KBD + '>' + label + '</span>'; }
        var title = '重启 dsh';
        var body = '';
        var actions = '';
        var list = '';
        /* 确认态：说明文字（重启后会发生什么）放在会话列表**下面**，
           用户要求「移到运行中会话列表下面」——先看谁在跑，再看会发生什么。 */
        var how = '';
        if (rstStage === 'checking') {
          body = '正在读取重启方式、并检查有没有会话在运行…';
        } else if (rstStage === 'busy') {
          /* 标题已经是「重启 dsh」，正文不必再写一遍「正在重启…」 */
          body = restartDoneText(rstMode);
        } else if (rstStage === 'error') {
          title = '没能重启';
          body = rstNote;
          actions = btn('rretry', '重试') + btn('rdismiss', '知道了');
        } else if (rstStage === 'confirm') {
          /* 不论有没有会话在跑，都先弹出来等用户点确认 —— 重启是进程级动作，别自作主张 */
          title = '确认重启？';
          if (rstActive === null) {
            body = '问不到会话运行状态，按保守处理：重启会中断正在运行的任务。\n';
          } else if (rstActive === 0) {
            body = '没有会话在运行，现在重启不会打断任何任务。\n';
          } else {
            body = '有 ' + rstActive + ' 个会话正在运行，重启会中断它们：\n';
            list = rstNames.map(function (n) { return '<div class="rl">· ' + esc(n) + '</div>'; }).join('');
          }
          how = restartHowText(rstMode);
          /* manual 模式下没有可点的「重启」，给个按钮只是骗人 */
          actions = rstMode === 'manual' ? btn('rdismiss', '知道了') : (btn('rgo', '确认重启') + btn('rcancel', '取消'));
        } else {
          /* done 只在 manual 退化时出现（宿主没退出，页面还活着）：给一个点得到的收尾按钮。
             shell / relaunch 成功后停在 busy，不做这个状态 —— 那时页面已经要没了。 */
          body = restartDoneText(rstMode) + (rstNote ? '\n' + rstNote : '');
          actions = btn('rdismiss', '知道了');
        }
        /* 这两段也是「重启后会怎样」的说明，跟 how 放在一起（会话列表下方），
           不要夹在列表上方把「谁在跑」和说明割开。 */
        if (rstMode === 'shell' && rstStage !== 'checking' && rstStage !== 'error') {
          how = (how ? how + '\n' : '') + restartShellExtra();
        }
        var rstNeedRestart = pendingRestartNames().length;
        if (rstNeedRestart && rstStage !== 'checking') {
          how = (how ? how + '\n' : '') + '已更新 ' + updatedCount + ' 个插件，其中 ' + rstNeedRestart + ' 个重启后才会生效。';
        }
        var html = '<div class="rt">' + esc(title) + '</div><div class="rb">' + esc(body) + '</div>' + list +
          (how ? '<div class="rb rhow">' + esc(how) + '</div>' : '') +
          (actions ? '<div class="rr">' + actions + '</div>' : '');
        if (wrap.innerHTML !== html) { wrap.innerHTML = html; }
        wrap.hidden = false;
        placeNear(rstBtn, wrap, RST_WIDTH, 180);
        /* 键盘：确认/失败/收尾态把焦点交给主按钮；弹窗里已经有焦点就不抢 */
        if (rstStage === 'confirm' || rstStage === 'error' || rstStage === 'done') {
          try {
            var hostEl = document.getElementById(RST_PANEL_ID);
            var inside = hostEl && hostEl.shadowRoot ? hostEl.shadowRoot.activeElement : null;
            var primary = wrap.querySelector('.rgo, .rretry, .rdismiss, .rcancel');
            if (primary && !inside) { primary.focus(); }
          } catch (e) {}
        }
      }

      function restartClose(refocus) {
        showScrim(false);
        clearKillTimer();
        var wrap = rstWrap();
        wrap.hidden = true;
        rstStage = ''; rstNote = ''; rstActive = null; rstNames = [];
        /* 键盘：收起后把焦点还给「重启」。点外部收起的传 false */
        if (refocus) { try { if (rstBtn && document.contains(rstBtn)) { rstBtn.focus(); } } catch (e) {} }
      }

      /* 打开：并行读「重启方案」与「在跑的会话」，两者都回来再决定 */
      function restartOpen() {
        showScrim(false);
        clearKillTimer();
        rstStage = 'checking'; rstNote = ''; rstActive = null; rstNames = [];
        rstRender();
        var plan = null, running;
        function decide() {
          if (plan === null || running === undefined) { return; }
          if (rstStage !== 'checking') { return; }   // 期间被关掉了：迟到的结果不再把弹窗拉起来
          if (!plan.ok) {
            rstStage = 'error';
            rstNote = '读不到重启方案：' + String(plan.code || '未知原因') + '（host 半区可能还没重启）';
            rstRender(); return;
          }
          rstMode = String(plan.mode || '');
          /* 不论 0 / N / 问不到，都落到同一个确认面板等用户点「重启 dsh」 */
          rstActive = running;
          rstStage = 'confirm';
          rstRender();
        }
        hostGet('restart', 10000).then(function (j) { plan = j || { ok: false, code: 'empty' }; decide(); });
        runningSessions(function (n, names) { running = n; rstNames = names || []; decide(); });
      }

      function restartGo() {
        /* 用户已确认：整页进入不可用状态，先蒙住再执行 —— 底下任何元素都不该还能点 */
        rstStage = 'busy'; rstNote = '';
        showScrim(true);
        armKillTimer();
        rstRender();
        hostPost('restart', {}, 16000).then(function (j) {
          if (!j || !j.ok) {
            /* 回包中断多半就是宿主已经退出（连接先断是正常的），但"多半"不等于一定：
               如实报成失败并给可点的出口（重试 / 刷新页面看看），别留一个死状态。 */
            rstStage = 'error';
            rstNote = (rstMode === 'app' || rstMode === 'shell' || rstMode === 'relaunch')
              ? '没收到重启回包 —— 连接中断通常意味着 dsh 确实在重启，刷新页面看看服务是否回来；没回来的话再点一次。'
              : '重启请求失败：' + String((j && j.code) || '未知原因');
            showScrim(false); clearKillTimer();   // 页面还活着，把出口还给用户
            rstRender(); return;
          }
          rstMode = String(j.mode || rstMode);
          /* app / shell / relaunch：宿主/应用正在退出，这个弹窗马上随页面一起消失 ——
             停在「正在重启…」并说明下一步即可，**不给按钮**（给也点不到）。
             manual 是tr("m3.relaunchHelperFailed", "方案本来能重拉、但助手没起来")的退化结果：宿主不会退出，
             这时才需要一个能点的「知道了」。 */
          if (rstMode === 'manual') {
            showScrim(false); clearKillTimer();   // 宿主不会退出，得让用户能继续操作
            rstStage = 'done'; rstRender(); return;
          }
          rstStage = 'busy'; rstRender();   // app / shell / relaunch：蒙皮留着，等页面随宿主一起消失
        });
      }

      /* 「重启」按钮（插件页工具栏 / 对话页右侧按钮组）：弹窗开着＝收起，否则打开 */
      function onRestartClick(anchor) {
        if (anchor && anchor.nodeType === 1) { rstBtn = anchor; }   // 弹窗按被点的那枚按钮定位
        if (rstStage === 'busy') { return; }   // 已确认重启：蒙皮下不再响应
        var wrap = rstWrap();
        if (!wrap.hidden && rstStage !== 'checking' && rstStage !== 'busy') { restartClose(); return; }
        restartOpen();
      }


      /* 安装成功后 / 面板重新检查时，尽力而为地让 host 半边把 profile 的
         minimumReleaseAgeExclude 归并成「每包一条」：同一个包名出现多条时只有靠前的
         那条生效，陈旧条会静默遮蔽新条，让下一次安装继续撞门禁。
         fire-and-forget：不 await（不阻塞 UI）、失败不弹错、异常全吞
         （host 未重启时这个路由就是 404）。 */
      function normalizeExcludes() {
        try {
          fetch("/api/ui-tweaks/normalize-excludes", {
            method: "POST", cache: "no-store",
            headers: { "Content-Type": "application/json" },
            body: "{}"
          }).catch(function () {});
        } catch (e) {}
      }

      /* ---- remote 服务解析：ctx.inject 的 scope 优先（缓存复用），超时兜底直读 ctx ---- */
      var savedScope = null;
      var got = null;             // checkNow 的服务句柄缓存（{pm}）
      function pickService(scope, dotted) {
        var cands = [];
        var s = scope || savedScope;
        if (s) {
          cands.push(s[dotted]);
          var root = dotted.split(".")[0];
          if (s[root]) { cands.push(s[root][dotted.split(".")[1]]); }
        }
        cands.push(ctx && ctx[dotted]);
        if (ctx) {
          var root2 = dotted.split(".")[0];
          if (ctx[root2]) { cands.push(ctx[root2][dotted.split(".")[1]]); }
        }
        for (var i = 0; i < cands.length; i++) { if (cands[i]) { return cands[i]; } }
        return null;
      }

      /* ---- listBundles 跨版本 arity 兼容 ----
         0.2.x：pluginManager.listBundles() 不带参数。
         0.3.x：改成 listBundles({ names?: string[] } | undefined)，而 api-gateway 的
         prepareInvocation 校验的是「实参个数必须严格相等」——值允许是 undefined，实参不能
         省略，少传即 expected 1 argument(s), got 0；老版本上多传同理 expected 0, got 1。
         两版不可能用同一个调用形态同时成立，只能运行期探测：先按已知 arity 调，命中 arity
         报错才换另一种重试，成功一次就记住，本页面生命周期内不再试错。只在 arity 报错时
         重试，其它异常原样抛出，不掩盖真故障。 */
      var listBundlesArity = null;      // 0 | 1；null = 尚未探明
      function callListBundles(pm) {
        if (!pm || typeof pm.listBundles !== "function") {
          return Promise.reject(new Error(tr("m3.noListBundles", "pluginManager.listBundles 不可用")));
        }
        var first = listBundlesArity === null ? 0 : listBundlesArity;
        function attempt(n) {
          /* invoke 是 async：签名不符给的是已拒绝的 Promise；中间层也可能同步抛，两种都收 */
          try { return Promise.resolve(n === 0 ? pm.listBundles() : pm.listBundles(undefined)); }
          catch (e) { return Promise.reject(e); }
        }
        return attempt(first).then(function (r) {
          /* 首次就成功 = 这个 arity 是对的（信封 ok:false 也一样：被接受的是实参个数），锁定它 */
          if (listBundlesArity === null) { listBundlesArity = first; }
          return r;
        }, function (err) {
          var m = /expected (\d+) argument\(s\), got (\d+)/.exec(String((err && err.message) || err || ""));
          var other = first === 0 ? 1 : 0;
          if (!m || Number(m[1]) !== other) { throw err; }
          return attempt(other).then(function (r) { listBundlesArity = other; return r; });
        });
      }

      /* 安装进度心跳：pnpm 一次重链几十个包时可能好几分钟零输出，看门狗不能只按总时长
         判死。官方 client 用 remote.$on 订阅安装事件（plugin-manager/install-log 等），
         我们拿同一组事件当「还在动」的心跳；拿不到就退回按总时长兜底。 */
      var pmEventsBound = false;
      var lastPmProgressAt = 0;
      function bindPmEvents() {
        if (pmEventsBound) { return; }
        var root = null;
        try { root = (ctx && ctx.remote) || null; } catch (e0) { root = null; }
        if (!root) { try { root = pickService(null, "remote"); } catch (e1) { root = null; } }
        if (!root || typeof root.$on !== "function") { return; }
        pmEventsBound = true;
        function note() { lastPmProgressAt = Date.now(); }
        /* $on 的返回值若是释放函数就收集（同 dsh-model-organizer 的用法），
           ctx 卸载时逐个调用；返回 undefined 就什么都不做，不猜 API 形状 */
        var pmOffs = [];
        try {
          var o1 = root.$on("plugin-manager/install-log", note);
          if (typeof o1 === "function") { pmOffs.push(o1); }
          var o2 = root.$on("plugin-manager/install-state", note);
          if (typeof o2 === "function") { pmOffs.push(o2); }
          var o3 = root.$on("plugin-manager/changed", note);
          if (typeof o3 === "function") { pmOffs.push(o3); }
        } catch (e2) {}
        onDispose(function () {
          for (var i = 0; i < pmOffs.length; i++) {
            try { if (typeof pmOffs[i] === "function") { pmOffs[i](); } } catch (e3) {}
          }
        });
      }

      /* /latest 必须带超时：比对是**串行**的，一个请求挂住会让后面所有包永远停在
         「正在比对」（fetch 默认没有超时，网络半死/代理吞包时最容易撞上）。 */
      var REGISTRY_TIMEOUT_MS = 12000;
      /* 取「当前 DSH 能装的最新版本」。

         以前只查 registry 的 /latest 这个 dist-tag，实测有两个问题：
           ① 预发布版本查不到 —— @deepseek-ai/dsh-* 的 dist-tags 是
              { latest: "0.2.3-alpha.1", next: "0.4.0-rc.1", alpha: "0.4.0-alpha.3" }，
              装了 0.3.0-rc.4 时 /latest 反而更旧，于是永远判定「已是最新」。
           ② 兼容性要自己算 —— 得读 packument 的 engines/peerDependencies 再比对。

         现在改用 DSH 官方的 listVersions（和插件页「版本信息」用的是同一个接口）：
           · 它返回该包**全部**版本，含预发布，每个版本自带 bundle / deprecated /
             incompatible 标记 —— incompatible 就是「与当前 DSH 不兼容」，官方已算好。
           · 筛法与官方 updateCandidate 一致，只是**不排除 prerelease**（用户要求能检测预发布）：
               installable(v) = v.bundle && v.incompatible === undefined
               v.deprecated === undefined
           · 取版本号最高的那个。

          官方接口不可用（老版本 DSH / remote 未就绪）时退回 registry 直连兜底：
          源列表来自 pluginManager.registries()（对齐 pnpm 实际在用的 registry，
          profile 配了镜像就走镜像），按源依次尝试；registries() 也拿不到时退回 npmjs。

           选版本策略（冷静期双候选）：默认装「已过冷静期的最高版本」，同时带回真正的
           最新版 —— 最新版若未满 24h，行上另给一条「强制更新」入口（装的就是它，
           精确版本 spec 会被 pnpm 自动写 minimumReleaseAgeExclude 放行）；全部
           未成熟时默认版本就是最高那个，行上明说装它会触发门禁。默认行为不受影响：
           不指定版本时永远装成熟版。 */
        /* pnpm 的 minimumReleaseAge 默认 24 小时：发布未满 24h 的版本**可能被**门禁拦下。
           双候选策略（不事前藏更新，也不盲装最新）：
           · 默认装已过冷静期的最高版本 —— 多数时候它就是最新版，行为与以前一致；
           · 最新版比成熟版还新（未满 24h）→ 行上给「强制更新」入口，要不要装由用户定；
           · 全部未成熟 → 默认装最高那个，行上明说会触发门禁；
           · 整个 profile 会不会被门禁卡住，仍由 host 的 /check-policy 预检回答。 */
      var RELEASE_MATURITY_MS = 24 * 3600 * 1000;
      /* 发布时间是否已过冷静期 —— 双候选选版用它挑「默认要装的版本」。
         拿不到时间 → 返回 true（没时间可判，就当成熟，不拦）。 */
      function isReleaseMature(publishedAt) {
        if (!publishedAt) { return true; }
        var t = Date.parse(publishedAt);
        if (!isFinite(t)) { return true; }
        return Date.now() - t >= RELEASE_MATURITY_MS;
      }
      /* 冷静期双候选：从 [{version, publishedAt, prerelease}] 里挑两个 ——
         · 默认要装的：已过冷静期的最高版本（全未成熟时退化为最高版本）；
         · 真正的最新版：全部里最高的那个（可能未成熟）。
         返回 {version, publishedAt, prerelease, newestVersion, newestPublishedAt,
         hasMatureAlternative, noMature}；列表为空返回 null。cmpSemver 已有，直接复用。 */
      function pickMatureCandidates(list) {
        var newest = null, matureBest = null;
        for (var i = 0; i < list.length; i++) {
          var v = list[i];
          if (!v || !v.version) { continue; }
          if (!newest || cmpSemver(v.version, newest.version) > 0) { newest = v; }
          if (isReleaseMature(v.publishedAt) && (!matureBest || cmpSemver(v.version, matureBest.version) > 0)) { matureBest = v; }
        }
        if (!newest) { return null; }
        var def = matureBest || newest;
        return {
          version: String(def.version),
          publishedAt: def.publishedAt || undefined,
          prerelease: def.prerelease === true,
          newestVersion: String(newest.version),
          newestPublishedAt: newest.publishedAt || undefined,
          /* 存在比最新版低的成熟版本 —— 行上才给「强制更新」入口 */
          hasMatureAlternative: !!matureBest && String(matureBest.version) !== String(newest.version),
          noMature: !matureBest
        };
      }
      /* 渠道选版唯一实现（重构后 host / registry 两条数据路径都调它，不再各写一套 ——
         之前两条路径各实现一遍，出现过「host 路径渠道筛了、registry 路径没筛」以及
         返回的 dshRequirements 一个空一个实、newerState 判定随路径漂移的不一致）。
         输入：候选版本列表，每项需带**算好的** dshRequirements（数据来源各自补：
         host 路径查 packument，registry 路径就地取 j.versions）。
         规则：
         1. 筛掉「要求高于渠道基准」的版本（meetsChannelAll === false 才剔除；
            null = 没声明要求 / 声明看不懂 → 保留，宁可多给一个选项，不误杀）；
         2. 全被筛掉 → 退回全候选（不筛，避免一个都装不上）；
         3. 剩下的走冷静期双候选（pickMatureCandidates）。
         返回 pickMatureCandidates 的形状（version/publishedAt/prerelease/
         newestVersion/newestPublishedAt/hasMatureAlternative/noMature），
         额外带 channelFiltered（是否真的筛掉过版本）；无渠道信息时恒 false。
         为什么用渠道基准而不是本机版本：跑 stable 的用户看到「要求 0.4.1-alpha.1」的
         插件会报版本不符，但那不是他该装的版本 —— 渠道基准才是他真正能用的上限。 */
      function pickVersionForChannel(candidates) {
        var pool = candidates;
        var filtered = false;
        if (hostChannelVersion && candidates && candidates.length) {
          var keep = [];
          for (var i = 0; i < candidates.length; i++) {
            /* null = 该版本没声明要求 / 声明看不懂 → 保留（宁可多给一个选项，不误杀） */
            if (meetsChannelAll(candidates[i].dshRequirements) !== false) { keep.push(candidates[i]); }
          }
          if (keep.length) {
            pool = keep;
            filtered = keep.length < candidates.length;
          }
          /* keep.length === 0：全被筛掉 → 退回全候选（不筛，避免一个都装不上） */
        }
        var pick = pickMatureCandidates(pool);
        if (!pick) { return null; }
        pick.channelFiltered = filtered;
        return pick;
      }
      /* 取某包的完整 packument（带缓存），返回 { version → manifest }。失败返回 null。 */
      var packumentCache = {};
      var PACKUMENT_TTL_MS = 5 * 60 * 1000;
      function fetchPackumentMeta(name) {
        var now = Date.now();
        var hit = packumentCache[name];
        if (hit && now - hit.at < PACKUMENT_TTL_MS) { return Promise.resolve(hit.versions); }
        var path = String(name).split("/").map(encodeURIComponent).join("/");
        return resolveRegistries().then(function (list) {
          var i = 0;
          function attempt() {
            if (i >= list.length) { return null; }
            var url = list[i++] + path;
            return fetchWithTimeout(url, { cache: "no-store" }, REGISTRY_TIMEOUT_MS).then(function (r) {
              if (!r.ok) { return attempt(); }
              return r.json().then(function (j) {
                if (!j || !j.versions || typeof j.versions !== "object") { return attempt(); }
                packumentCache[name] = { at: now, versions: j.versions };
                return j.versions;
              }, function () { return attempt(); });
            }, function () { return attempt(); });
          }
          return attempt();
        }).catch(function () { return null; });
      }
      function fetchLatestFromHost(name) {
        var pm = null;
        try { pm = pickService(null, "remote.pluginManager"); } catch (e) { pm = null; }
        if (!pm || typeof pm.listVersions !== "function") { return Promise.resolve(null); }
        var answer = null;
        try { answer = pm.listVersions(name, {}); } catch (e0) { return Promise.resolve(null); }
        return Promise.resolve(answer).then(function (a) {
          if (!a || !a.ok) { return null; }
          var list = a.value;
          if (!list || list.status !== "listed" || !Array.isArray(list.versions)) { return null; }
          /* 官方判定：有 bundle 且没被标不兼容；排除已弃用。候选原样收集，
             成熟度交给 pickMatureCandidates 双候选选版（选版本仍只看版本号，
             不因发布未满 24h 而跳过 —— 对齐官方 updateCandidate）。 */
          var cand = [];
          for (var i = 0; i < list.versions.length; i++) {
            var v = list.versions[i];
            if (!v || !v.version) { continue; }
            if (!v.bundle || v.incompatible !== undefined || v.deprecated !== undefined) { continue; }
            cand.push({ version: String(v.version), publishedAt: v.publishedAt || undefined, prerelease: v.prerelease === true });
          }
          if (!cand.length) { return null; }
          /* 选版规则统一走 pickVersionForChannel（唯一实现）。官方 listVersions 只给
             「与**本机**是否兼容」（incompatible），不给每个版本的 engines.dsh 原文 ——
             所以要查一次 registry 完整文档，把每版本的 dshRequirements 补进候选；
             拿不到文档就当没声明（不筛）。没有渠道信息时不用查，行为与以前一致。 */
          var fill = hostChannelVersion ? fetchPackumentMeta(name) : Promise.resolve(null);
          return fill.then(function (byVersion) {
            var cands = [];
            for (var i2 = 0; i2 < cand.length; i2++) {
              var c = cand[i2];
              var meta = byVersion ? byVersion[c.version] : null;
              cands.push({
                version: c.version,
                publishedAt: c.publishedAt,
                prerelease: c.prerelease,
                dshRequirements: meta ? dshRequirementsOf(meta) : []
              });
            }
            var pick = pickVersionForChannel(cands);
            if (!pick) { return null; }
            /* 选中版本的真实要求从 packument 拿（之前这里留空 []，与 registry 路径返回的
               真实 requirements 不一致，导致 newerState 判定随路径漂移）。 */
            var sel = byVersion ? byVersion[pick.version] : null;
            return {
              version: pick.version,
              prerelease: pick.prerelease,
              requiresDsh: sel ? dshRequirementOf(sel) : "",
              dshRequirements: sel ? dshRequirementsOf(sel) : [],
              publishedAt: pick.publishedAt,
              newestVersion: pick.newestVersion,
              newestPublishedAt: pick.newestPublishedAt,
              hasMatureAlternative: pick.hasMatureAlternative,
              noMature: pick.noMature,
              channelFiltered: pick.channelFiltered,
              channelVersion: hostChannelVersion,
              channelName: hostDshChannel
            };
          });
        }).catch(function () { return null; });
      }
      function fetchLatest(name) {
        /* 优先走宿主 listVersions（能拿预发布 + 兼容性官方已判）；拿不到再退回 registry */
        return fetchLatestFromHost(name).then(function (host) {
          if (host && host.version) { return host; }
          return fetchLatestFromRegistry(name);
        });
      }
      /* 兜底查版本用的 registry 列表（对齐 pnpm 实际在用的源，而不是死写 npmjs）。

         profile 里配了镜像时，官方插件页走镜像、我们写死 npmjs 会给出不同答案
         （镜像滞后 → 显得「没新版」或「有新版」）。官方有 pluginManager.registries()：
         返回 { registry, fallbackRegistries, resolved }（resolved 是 `pnpm config get registry`
         的实际输出，null = 读不到）。选源顺序照官方 registryPlan：
         配置的首选源 → 它的兜底 → pnpm 自己的（仅当它是公共源或已在兜底里）。
         拿不到 registries()（老 DSH / 服务未就绪）时退回 npmjs，保持原有行为。 */
      var registryCache = null;   // { list: string[], at: number }
      var REGISTRY_CACHE_MS = 60000;
      function normalizeRegistryUrl(u) {
        try {
          if (typeof u !== "string" || !u.trim()) { return null; }
          var s = u.trim();
          if (!/^https?:\/\//i.test(s)) { return null; }
          if (s.charAt(s.length - 1) !== "/") { s += "/"; }
          return s;
        } catch (e) { return null; }
      }
      function resolveRegistries() {
        var now = Date.now();
        if (registryCache && now - registryCache.at < REGISTRY_CACHE_MS) {
          return Promise.resolve(registryCache.list);
        }
        var pm = null;
        try { pm = pickService(null, "remote.pluginManager"); } catch (e) { pm = null; }
        if (!pm || typeof pm.registries !== "function") {
          return Promise.resolve(["https://registry.npmjs.org/"]);
        }
        var answer = null;
        try { answer = pm.registries(); } catch (e0) { return Promise.resolve(["https://registry.npmjs.org/"]); }
        return Promise.resolve(answer).then(function (a) {
          var list = [];
          var seen = {};
          function add(u) {
            var n = normalizeRegistryUrl(u);
            if (n && !seen[n]) { seen[n] = true; list.push(n); }
          }
          var resolved = a && a.resolved ? normalizeRegistryUrl(a.resolved) : null;
          var fallbacks = (a && Array.isArray(a.fallbackRegistries)) ? a.fallbackRegistries : [];
          /* 配置的首选源（null 表示 pnpm 自己那个 → 用 resolved） */
          if (a && a.registry) { add(a.registry); } else { add(resolved); }
          for (var i = 0; i < fallbacks.length; i++) { add(fallbacks[i]); }
          /* pnpm 自己那个若不在上面且是公共源，也加进来当最后兜底 */
          if (resolved && (resolved === "https://registry.npmjs.org/" || seen[resolved])) { add(resolved); }
          if (!list.length) { list.push("https://registry.npmjs.org/"); }
          registryCache = { list: list, at: now };
          return list;
        }).catch(function () { return ["https://registry.npmjs.org/"]; });
      }
      /* 为什么请求**完整文档**（<registry>/<name>，不带 /latest）：/latest 只回一个
         「最新」版本，没有发布时间；完整文档的 j.time 给出每个版本的发布时间，
         面板据此标「冷静期中」。选版本本身只看版本号 —— 与官方 updateCandidate 一致，
         不因发布未满 24h 而跳过（官方插件页能看到就能装）。

         为什么不用 abbreviated metadata（Accept: application/vnd.npm.install-v1+json）
         减小体积：实测（registry.npmjs.org）该文档**不含 time 字段**，
         拿不到发布时间就没法标「冷静期中」，所以坚持完整文档。 */
      function fetchLatestFromRegistryDoc(name) {
        /* 换源与错误处理照搬 fetchLatestUnverified：任一源失败（404 / 网络错 /
           超时 / 返回体没版本）都换下一个；全部试完才判定。 */
        var path = String(name).split("/").map(encodeURIComponent).join("/");
        return resolveRegistries().then(function (list) {
          var i = 0;
          var lastError = null;
          function attempt() {
            if (i >= list.length) {
              var e404 = new Error(tr("m3.notOnRegistry", "registry 上查不到此包（未发布或本地直装）"));
              /* 所有源都试完了：有最后错误就抛它，否则是「全 404」。
                 打 __final 标记，让外层的 catch 原样透传 —— 否则递归换源时
                 上一层会把它当成本源的错再换一次源，形成无限递归。 */
              var final = lastError || e404;
              if (!lastError) { e404.notFound = true; }
              final.__final = true;
              throw final;
            }
            var base = list[i++];
            var url = base + path;   /* 完整文档，不是 /latest */
            var next = function () { return attempt(); };
            var fail = function (e) {
              /* 记下最后一个错误，换下一个源；全失败时由 attempt() 抛出 */
              lastError = (e && e.dshTimeout)
                ? new Error(tr("m3.registryTimeout", "registry 请求超时（") + Math.round(REGISTRY_TIMEOUT_MS / 1000) + tr("m3.registryTimeout2", " 秒，源 ") + base + "）")
                : e;
              return next();
            };
            return fetchWithTimeout(url, { cache: "no-store" }, REGISTRY_TIMEOUT_MS)
              .then(function (r) {
                if (r.status === 404) { return next(); }
                if (!r.ok) {
                  lastError = new Error("HTTP " + r.status + "（" + base + "）");
                  return next();
                }
                return r.json().then(function (j) {
                   /* 完整文档要有 versions（版本号清单）；time 有就带回 publishedAt，
                      没有就不带 —— 拿不到时间就不知道是不是冷静期，不标也不拦 */
                   if (!j || typeof j !== "object" ||
                       !j.versions || typeof j.versions !== "object") { return next(); }
                   /* 候选整理：跳已弃版本；每项带算好的 dshRequirements 与发布时间，
                      选版规则统一交给 pickVersionForChannel（与 host 路径同一套，
                      不再在这里自己遍历算 best/mature）。 */
                   var cands = [];
                   var vers = Object.keys(j.versions);
                   for (var k = 0; k < vers.length; k++) {
                     var v = vers[k];
                     if (!v) { continue; }
                     var meta = j.versions[v];
                     /* 已弃用版本不装（同 host 路径的 deprecated 判定） */
                     if (meta && meta.deprecated) { continue; }
                     cands.push({
                       version: String(v),
                       publishedAt: (j.time && j.time[v]) || undefined,
                       prerelease: /^\d+\.\d+\.\d+-/.test(String(v)),
                       dshRequirements: dshRequirementsOf(meta)
                     });
                   }
                   var pick = pickVersionForChannel(cands);
                   if (!pick) { return next(); }
                   /* 选中版本的真实要求（就地取 j.versions[pick.version]） */
                   var sel = j.versions[pick.version];
                   return {
                     version: pick.version,
                     prerelease: pick.prerelease,
                     requiresDsh: dshRequirementOf(sel),
                     dshRequirements: dshRequirementsOf(sel),
                     publishedAt: pick.publishedAt,
                     newestVersion: pick.newestVersion,
                     newestPublishedAt: pick.newestPublishedAt,
                     hasMatureAlternative: pick.hasMatureAlternative,
                     noMature: pick.noMature,
                     channelFiltered: pick.channelFiltered,
                     channelVersion: hostChannelVersion,
                     channelName: hostDshChannel
                   };
                });
              })
              .catch(function (e) {
                /* 递归换源时抛出的终态错误（__final）要原样透传，
                   不能被当前层的 catch 当成「本源的错」再吞一次。 */
                if (e && (e.__final || e.notFound)) { throw e; }
                return fail(e);
              });
          }
          return attempt();
        });
      }
      function fetchLatestFromRegistry(name) {
        /* 先走完整文档路径（能拿到 publishedAt，用于标「冷静期中」）。
           任何失败（源不支持完整文档 / 网络错 / 全 404）都降级回 /latest ——
           拿不到发布时间就不知道是不是冷静期：既不标「未成熟」，也不拦安装。 */
        return fetchLatestFromRegistryDoc(name).then(function (doc) {
          return doc;
        }, function () {
          return fetchLatestUnverified(name);
        });
      }
      /* /latest 直取（降级路径）：只有「最新」一个版本，拿不到发布时间，
         只在完整文档不可用时兜底用。 */
      function fetchLatestUnverified(name) {
        /* 依次试每个源，任一源失败（404 / 网络错 / 超时 / 返回体没版本）都换下一个 ——
           官方对「一个源不响应」的处理就是「配置在它后面的源当重试」
           （plugin-manager: "a registry that does not answer is reported within timeoutMs,
           and the registries configured after it are the retry"）。
           全部试完才判定：全 404 → 「查不到」（本地直装 / 未发布，不是失败）；
           否则抛**最后一个**错误（保留源信息与超时原因，不静默）。 */
        var path = String(name).split("/").map(encodeURIComponent).join("/");
        return resolveRegistries().then(function (list) {
          var i = 0;
          var lastError = null;
          function attempt() {
            if (i >= list.length) {
              var e404 = new Error(tr("m3.notOnRegistry", "registry 上查不到此包（未发布或本地直装）"));
              /* 所有源都试完了：有最后错误就抛它，否则是「全 404」。
                 打 __final 标记，让外层的 catch 原样透传 —— 否则递归换源时
                 上一层会把它当成本源的错再换一次源，形成无限递归。 */
              var final = lastError || e404;
              if (!lastError) { e404.notFound = true; }
              final.__final = true;
              throw final;
            }
            var base = list[i++];
            var url = base + path + "/latest";
            var next = function () { return attempt(); };
            var fail = function (e) {
              /* 记下最后一个错误，换下一个源；全失败时由 attempt() 抛出 */
              lastError = (e && e.dshTimeout)
                ? new Error(tr("m3.registryTimeout", "registry 请求超时（") + Math.round(REGISTRY_TIMEOUT_MS / 1000) + tr("m3.registryTimeout2", " 秒，源 ") + base + "）")
                : e;
              return next();
            };
            return fetchWithTimeout(url, { cache: "no-store" }, REGISTRY_TIMEOUT_MS)
              .then(function (r) {
                if (r.status === 404) { return next(); }
                if (!r.ok) {
                  lastError = new Error("HTTP " + r.status + "（" + base + "）");
                  return next();
                }
                return r.json().then(function (d) {
                  if (!d || !d.version) { return next(); }
                  return {
                    version: String(d.version),
                    requiresDsh: dshRequirementOf(d),
                    dshRequirements: dshRequirementsOf(d)
                  };
                });
              })
              .catch(function (e) {
                /* 递归换源时抛出的终态错误（__final）要原样透传，
                   不能被当前层的 catch 当成「本源的错」再吞一次。 */
                if (e && (e.__final || e.notFound)) { throw e; }
                return fail(e);
              });
          }
          return attempt();
        });
      }

      /* 新版声明的 DSH 依赖，取法与官方判定同序：
         ① dsh.engines.dsh ② engines.dsh —— 有任何一个就只看它；
         ③ 都没有 → peerDependencies 里**所有** @deepseek-ai/dsh 与 @deepseek-ai/dsh-* 的范围都要满足。
         （旧实现只看裸名 @deepseek-ai/dsh。dsh-find-all 这种只写 dsh-* 子包的会被读成「没要求」→ 放行，
          到安装器才被拒 incompatible-version。0.3.0 上就是这样把包卸了却装不回来。） */
      function dshRequirementsOf(d) {
        try {
          var one = (d && d.dsh && d.dsh.engines && d.dsh.engines.dsh) || (d && d.engines && d.engines.dsh);
          if (typeof one === "string" && one.trim()) { return [{ k: "engines.dsh", r: one.trim() }]; }
          var peers = d && d.peerDependencies;
          if (!peers || typeof peers !== "object") { return []; }
          var out = [];
          Object.keys(peers).forEach(function (k) {
            if (k !== "@deepseek-ai/dsh" && k.indexOf("@deepseek-ai/dsh-") !== 0) { return; }
            var r = peers[k];
            if (typeof r === "string" && r.trim()) { out.push({ k: k, r: r.trim() }); }
          });
          return out;
        } catch (e) { return []; }
      }
      /* 展示用的一条文本（tooltip）：engines.dsh 原样；多条 peer 就逐条列出 */
      function dshRequirementOf(d) {
        var list = dshRequirementsOf(d);
        if (!list.length) { return ""; }
        if (list.length === 1 && list[0].k === "engines.dsh") { return list[0].r; }
        return list.map(function (x) { return x.k.replace("@deepseek-ai/", "") + " " + x.r; }).join("；");
      }

      /* 兼容门禁（借鉴 plugin-manager）：新版要求 DSH ≥ x，而本机不够 → 这一行标
         「版本不符」、不可更新 —— 装上去也起不来。只认 `>=x.y.z` 这种能判定的写法；
         本机版本读不到 / 写法不认识 → 返回 null = 不拦（宁可漏拦，不误伤正常更新）。 */
      var hostDshVersion = "";   // host 半边回的运行中 DSH 版本，空 = 未知
      /* 解析 engines.dsh 的范围写法：空格分隔的子句（>=X <Y =X >X <=X），
         认不出就返回 null（宁可漏拦，不误伤正常更新）。 */
      function parseDshClauses(req) {
        var parts = String(req || "").trim().split(/\s+/).filter(Boolean);
        if (!parts.length) { return null; }
        var out = [];
        for (var i = 0; i < parts.length; i++) {
          var m = /^(>=|<=|>|<|=)?\s*(v?\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)$/.exec(parts[i]);
          if (!m) { return null; }
          out.push({ op: m[1] || "=", ver: m[2].replace(/^v/, "") });
        }
        return out;
      }
      function meetClauses(clauses, host) {
        for (var i = 0; i < clauses.length; i++) {
          var c = clauses[i], d = cmpSemver(host, c.ver);
          if (c.op === ">=" && d < 0) { return false; }
          if (c.op === ">" && d <= 0) { return false; }
          if (c.op === "<=" && d > 0) { return false; }
          if (c.op === "<" && d >= 0) { return false; }
          if (c.op === "=" && d !== 0) { return false; }
        }
        return true;
      }
      /* 范围串支持 `||` 分支：任一分支的 AND 子句全满足即通过；有分支看不懂 → null（不拦） */
      function meetsDsh(requiresDsh) {
        var req = String(requiresDsh || "").trim();
        if (!req || !hostDshVersion) { return null; }
        var host = String(hostDshVersion).trim().replace(/^v/, "");
        if (!/^\d+\.\d+\.\d+/.test(host)) { return null; }
        var branches = req.split("||");
        var unknown = false;
        for (var b = 0; b < branches.length; b++) {
          var clauses = parseDshClauses(branches[b]);
          if (!clauses) { unknown = true; continue; }
          if (meetClauses(clauses, host)) { return true; }
        }
        return unknown ? null : false;
      }
      /* 一组要求：有一条 false 就不兼容；都为 true 才 true；有看不懂的且没有 false → null */
      function meetsDshAll(list) {
        if (!list || !list.length) { return null; }
        var unknown = false;
        for (var i = 0; i < list.length; i++) {
          var r = meetsDsh(list[i].r);
          if (r === false) { return false; }
          if (r === null) { unknown = true; }
        }
        return unknown ? null : true;
      }
      /* ---- 渠道感知（DSH stable 用户不该被 alpha 版插件报「版本不符」）--------
         背景：`0.4.1-alpha.1` 这种插件版本要求 DSH >= 0.4.1-alpha.1。跑 stable 渠道
         （本机 0.4.0-rc.2）的用户装不上，拿最新版去比就是一堆「版本不符」。
         做法：拿「当前渠道的最新 DSH 版本」当兼容上限（host 的 /dsh-channel 提供），
         在满足它的版本里挑最高的；全不满足才退回「按本机版本」（避免一个都装不上）。 */
      var hostDshChannel = "";        // 渠道名（stable / alpha / rc …），空 = 未知
      var hostChannelVersion = "";    // 渠道基准版本（如 stable → 0.4.0-rc.2）
      /* 从 host 拿渠道信息（读 app-update.yml + npm dist-tags）。拿不到就退回本机版本，
         即退回原来的「按本机判兼容」行为。回调保证一定执行，调用方不会挂住。 */
      function loadChannel(cb) {
        var done = false;
        function finish() { if (!done) { done = true; try { cb(); } catch (e) {} } }
        var timer = setTimeout(finish, 8000);   // host 没这条路由（旧版本）或网络慢：8 秒兜底
        hostGet("dsh-channel", 8000).then(function (j) {
          clearTimeout(timer);
          if (j && j.ok) {
            hostDshChannel = j.channel || "";
            hostChannelVersion = j.channelVersion || j.running || "";
          }
          if (!hostChannelVersion) { hostChannelVersion = hostDshVersion || ""; }
          finish();
        }).catch(function () {
          clearTimeout(timer);
          if (!hostChannelVersion) { hostChannelVersion = hostDshVersion || ""; }
          finish();
        });
      }
      /* 判定「插件要求是否 <= 渠道基准」。返回 true/false/null（null = 无法判定，不拦）。 */
      function meetsChannel(requiresDsh) {
        var req = String(requiresDsh || "").trim();
        if (!req || !hostChannelVersion) { return null; }
        var base = String(hostChannelVersion).trim().replace(/^v/, "");
        if (!/^\d+\.\d+\.\d+/.test(base)) { return null; }
        var branches = req.split("||");
        var unknown = false;
        for (var b = 0; b < branches.length; b++) {
          var clauses = parseDshClauses(branches[b]);
          if (!clauses) { unknown = true; continue; }
          if (meetClauses(clauses, base)) { return true; }
        }
        return unknown ? null : false;
      }
      function meetsChannelAll(list) {
        if (!list || !list.length) { return null; }
        var unknown = false;
        for (var i = 0; i < list.length; i++) {
          var r = meetsChannel(list[i].r);
          if (r === false) { return false; }
          if (r === null) { unknown = true; }
        }
        return unknown ? null : true;
      }
      /* 版本更新的落点状态：够新才叫有更新；目标版本要求本机 dsh 不够的标 dsh（不尝试安装） */
      function newerState(latest, dshRequirements, current) {
        if (!latest || !(cmpSemver(latest, current) > 0)) { return "current"; }
        return meetsDshAll(dshRequirements) === false ? "dsh" : "update";
      }
      /* 「还有更新的版本在冷静期」判定（双候选）：不依赖行状态。
         已装版本正好等于成熟版时 newerState 会判 current，但用户仍需知道有新版。
         newestVersion 是候选里的最高版（可能未成熟）；只有它确实比已装版本新、
         且与默认装的 latest 不同才提示，避免「已是最成熟版」时也亮提示。 */
      function hasImmatureNewer(row) {
        var nv = row && row.newestVersion;
        if (!nv || !row.version) { return false; }
        if (cmpSemver(nv, row.version) <= 0) { return false; }
        return String(nv) !== String(row.latest);
      }

      /* 非 registry 直装（link:/file:/git+/github:/http）没有可比的 registry 版本。
         来源判定主路径是 host 半区的 /api/ui-tweaks/local-plugins（读 profile
         依赖声明）：本地路径（link:/file:）与仓库/URL 直装（git/github/http）分列，
         host 未重启/路由不可用时退回 registry 404 签名。
         host 半区的来源名单**卡住整条比对链**（回调不回来，所有行都停在「正在比对」），
         所以同样要超时；拿不到就当没有，退回 404 签名判定。 */
      var LOCAL_NAMES_TIMEOUT_MS = 8000;
      function fetchLocalNames(cb) {
        fetchWithTimeout("/api/ui-tweaks/local-plugins", { cache: "no-store" }, LOCAL_NAMES_TIMEOUT_MS)
          .then(function (r) { if (!r.ok) { throw new Error("HTTP " + r.status); } return r.json(); })
          .then(function (d) {
            cb({
              local: d && d.ok && Array.isArray(d.local) ? d.local : [],
              remote: d && d.ok && Array.isArray(d.remote) ? d.remote : [],
              dsh: d && d.ok && typeof d.dsh === "string" ? d.dsh : "",
              /* 自更新命令要用的运行形态（profile 名 / 是否桌面端 / 客户端自带 CLI 路径）；
                 host 未重启（旧版路由没有这个字段）时保持 null，命令退化成通用写法 */
              selfUpdate: d && d.ok && d.selfUpdate && typeof d.selfUpdate === "object" ? d.selfUpdate : null
            });
          })
          .catch(function () { cb({ local: [], remote: [] }); });
      }
      function isLocalSrc(src) { return /^(link:|file:)/.test(String(src || "")); }
      function isRemoteSrc(src) { return /^(git[+:@]|github:|git:|http)/.test(String(src || "")); }

      /* ---- 面板状态 ---- */
      var rows = [];              // {name, version, latest, state, why, publishedAt, matureAt, detail}
      /* state（与 TAG_TEXT 一一对应，多一个少一个都是 bug）：
         checking | current | update | dsh | local | remote | unknown | error | queuing | busy
         | unchanged | unconfirmed | fail | restart
         dsh（DSH不符）：新版声明了更高的 DSH 最低版本，本机不够 —— 装了也起不来，
         标签只给悬停说明，不提供任何点击动作。
         restart（重启生效）：更新已装完，需重启客户端后生效；why 给出原因。 */
      /* ---- 自更新（本插件自己）：面板不能走「卸载 → 安装」 ----------------------
         removeBundle 在 HMR 运行时里会先 reload、把自己这一套 fiber 卸掉，守卫
         bundle-in-use 随后才检查（此时已放行），于是插件被真正卸载；而负责第二步
         「装回来」的正是这个插件自己的 client 半区 —— 它一被卸载，后续 remote 调用
         就失效，用户看到的就是「卸完就结束了」。所以这里**绝不入队**：标签改成
         「手动更新」，点开给一条 CLI 命令（CLI 直接转发 pnpm，不经过安装/卸载守卫，
         不需要卸载自己），复制后由用户在终端执行。 */
      var SELF_NAME = "@nimoxie/dsh-ui-tweaks";
      var selfUpdateInfo = null;  // host /local-plugins 回包里的 {desktop, profile, cli}
      var selfOpen = {};          // name → true：自更新说明已展开
      var queue = [];             // 待更新名单（串行队列）
      var busyName = "";          // 正在更新的那个
      var busyReq = "";
      var busyBefore = "";       // 本次安装前该行的版本（回读比对基准，不受中途重查影响）
      var busyLatest = "";       // 本次安装解析出的目标版本（取消后退回「有新版本」要用）
      var cancelling = false;
      /* 队列放行闸：底层请求真的收尾（busyChainDone）+ 终态已判定（busyFinished）才释放
         busy 并 pump 下一项。真机上「看门狗到点先放行、旧请求还在跑」会让两条 pnpm
         叠在一起抢 profile 锁，表现就是全都卡住。 */
      var busyChainDone = true;
      var busyFinished = true;
      var busyReleased = true;
      var busyWatchdog = 0;
      var busyStartedAt = 0;
      var checking = false;
      /* 供应链门禁预检结果（host 的 /check-policy）：面板顶部提示条的数据源。
         null = 还没查过（或 host 是旧版本没有这条路），不显示提示。 */
      var policyState = null;
      /* 预检的短缓存：检查更新会连打很多次（每行一个），别让每次都去查 registry */
      var policyAt = 0;
      var POLICY_CACHE_MS = 30000;
      var updatedCount = 0;       // 本次页面会话里成功更新的插件数（>0 时头部挂更新结果提示条）
      /* 更新落地的两种结果（0.3.x 的 pluginManager 结果带 application/restartReason）：
         applied = 热重载已生效，不用重启；restart-required = 需重启后生效。
         官方 restartReason 枚举：no-hmr / package-moved / host-module / unmanaged-plugin / module-comparison。 */
      var updatedRestartReasons = {};   // name → restartReason（"" = 官方没给原因）
      /* 预检：问 host 当前 lockfile 会不会被 pnpm 的 minimumReleaseAge 门禁整份卡住。
         失败（旧 host 没这条路 / 网络问题）就保持 null，不显示提示 —— 预检是增值提示，
         绝不能因为它不可用而影响「检查更新」的正常流程。 */
      function refreshPolicy() {
        var now = Date.now();
        if (policyState !== null && now - policyAt < POLICY_CACHE_MS) { return; }
        policyAt = now;
        hostPost("/api/ui-tweaks/check-policy", {}, 20000).then(function (j) {
          if (!j || j.ok !== true) { return; }   // 预检不可用就静默，不覆盖已有状态
          policyState = j;
          emit();
        }).catch(function () { /* 预检失败不影响主流程 */ });
      }
      function restartReasonText(reason) {
        var s = String(reason || "");
        if (s === "no-hmr") { return tr("m3.profileNoHmr", "这个 profile 只在启动时应用更改（未启用热重载）"); }
        if (s === "package-moved") { return tr("m3.pkgElsewhere", "插件包被解析到另一个目录，或替换了 DSH 自带的包"); }
        if (s === "host-module") { return tr("m3.touchesDsh", "改动涉及 DSH 自身已加载的模块"); }
        if (s === "unmanaged-plugin") { return tr("m3.notManaged", "改动涉及不受插件列表管理的插件"); }
        if (s === "module-comparison") { return tr("m3.cannotConfirm", "无法确认已加载插件与磁盘文件是否一致"); }
        return s || tr("m3.needsRestart", "有改动需要重启才能生效");
      }
      function pendingRestartNames() {
        var out = [];
        for (var nm in updatedRestartReasons) {
          if (Object.prototype.hasOwnProperty.call(updatedRestartReasons, nm)) { out.push(nm); }
        }
        return out;
      }
      /* 本次会话里成功更新、但装完仍是「关闭」的插件：重启提示栏里给一枚「启用」按钮。
         官方安装默认不启用（installBundle 的 enabled 默认 false），我们更新时又刻意保留
         行内原状态，所以「原本关着的插件」更新完仍然关着。按钮逐个调
         pluginManager.setBundleEnabled(name, true)（官方插件页那个总开关用的同一 API），
         只动**这次更新过**的包，不碰用户没更新的插件。 */
      var updatedNames = [];      // 更新成功的插件名（按顺序，去重）
      var updatedOff = {};        // name → true：更新后回读清单发现仍是关闭
      var enableStage = "";       // "" | "running" | "error"
      var enableNote = "";        // 启用失败的说明
      var isDesktop = /Electron/i.test(String(navigator.userAgent || ""));
      var listeners = [];         // 面板重绘订阅（面板未开时也维护状态）

      function emit() {
        if (!alive) { return; }
        for (var i = 0; i < listeners.length; i++) { try { listeners[i](); } catch (e) {} }
      }

      /* ---- 自更新提示（见上方 SELF_NAME 的说明）-------------------------------- */

      function isSelfRow(r) { return !!r && r.name === SELF_NAME; }

      /** 自更新的 CLI 命令。桌面端必须用客户端自带的 CLI（PATH 上的 dsh 拒绝 desktop profile）。 */
      function selfUpdateCommand(r) {
        var ver = r && (r.latest || r.version) ? String(r.latest || r.version) : "";
        var spec = SELF_NAME + (ver ? "@" + ver : "");
        var info = selfUpdateInfo || {};
        var profile = String(info.profile || (isDesktop ? "desktop" : "web"));
        if (info.desktop || isDesktop) {
          var cli = typeof info.cli === "string" && info.cli
            ? info.cli
            : "<客户端安装目录>\\resources\\runtime\\cli\\bin\\dsh.cmd";
          return "\"" + cli + "\" plugin --profile " + profile + " add " + spec;
        }
        return "dsh plugin --profile " + profile + " add " + spec;
      }

      /** 复制到剪贴板：优先异步 API（localhost 是安全上下文），失败退回隐藏 textarea。 */
      function copyText(text) {
        try {
          if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
            return navigator.clipboard.writeText(text);
          }
        } catch (e) {}
        return new Promise(function (resolve, reject) {
          try {
            var ta = document.createElement("textarea");
            ta.value = text;
            ta.setAttribute("readonly", "readonly");
            ta.style.cssText = "position:fixed;left:-9999px;top:0;opacity:0";
            document.body.appendChild(ta);
            ta.select();
            var ok = false;
            try { ok = document.execCommand("copy"); } catch (e2) { ok = false; }
            document.body.removeChild(ta);
            if (ok) { resolve(); } else { reject(new Error("copy failed")); }
          } catch (e3) { reject(e3); }
        });
      }

      function setRow(name, patch) {
        for (var i = 0; i < rows.length; i++) {
          if (rows[i].name === name) { for (var k in patch) { rows[i][k] = patch[k]; } break; }
        }
        emit();
      }

      /* 404 签名兜底：npm 上没有此包 → 按来源分「本地链接」/「仓库直装」；
         host 半区未重启时走到这里。 */
      function notFoundState(row) {
        return isLocalSrc(row.src) ? "local" : (isRemoteSrc(row.src) ? "remote" : "local");
      }

      function checkNow() {
        if (!alive) { return; }
        if (checking) { return; }
        checking = true;
        /* 重新检查 / 打开面板：顺手让 host 半边归并一次豁免表（fire-and-forget） */
        normalizeExcludes();
        /* 顺手做一次供应链门禁预检（异步、不阻塞列表）：整个 profile 被未满 24h
           的条目卡住时，面板顶部会先亮提示条，不用等用户点更新、让 pnpm 跑完
           才看到「整个 profile 不能装」的报错。 */
        refreshPolicy();
        rows = [];
        emit();
        var pm = null;
        // 服务句柄在回调里现取（ctx.inject 服务齐了才回调，可能异步；waitScope 轮询等待）
        if (!got) {
          ctx.inject(["remote", "remote.pluginManager", "remote.pluginInventory"], function (s) {
            savedScope = s;
            got = { pm: pickService(s, "remote.pluginManager") };
          });
        }
        var started = Date.now();
        function waitScope() {
          if (!got && Date.now() - started < 8000) { setTimeout(waitScope, 150); return; }
          if (!got || !got.pm) {
            rows = [{ name: tr("m3.inventoryUnavailable", "（插件清单服务不可用）"), version: "", latest: "", state: "error", why: tr("m3.pmNotReady", "remote.pluginManager 未就绪；请升级 dsh 或稍后重试") }];
            checking = false; emit(); return;
          }
          pm = got.pm;
          Promise.all([callListBundles(pm), pm.listPlugins()])
            .then(function (r) {
              var bundles = (r[0] && r[0].ok && r[0].value) || [];
              var plugins = (r[1] && r[1].ok && r[1].value) || [];
              if (!bundles.length && plugins.length) { bundles = plugins; }
              rows = bundles.map(function (b) {
                var name = b.name || b.id || "";
                var ver = b.version != null ? String(b.version) : (b.installedVersion != null ? String(b.installedVersion) : "");
                var src = typeof b.installed === "string" ? b.installed : (typeof b.source === "string" ? b.source : "");
                var errCode = b.error && b.error.code ? String(b.error.code) : "";
                var errDiag = b.error && b.error.diagnostic ? String(b.error.diagnostic) : "";
                /* listBundles 对「装了但读不到」的包仍会返回一行（带 error、没有 version）。
                   旧实现只显示「无法比对」，看不出是文件缺失还是清单坏了；把原因带到
                   标签悬停里（见 tagHtml 的 unknown 分支）。 */
                var why = "";
                if (!ver) {
                  if (errCode) {
                    why = tr("m3.inventoryError", "插件清单报错 ") + errCode + (errDiag ? "（" + errDiag.slice(0, 160) + "）" : "") + tr("m3.cannotReadVersion", "：读不到已装版本");
                  } else if (b.availability === "missing") {
                    why = tr("m3.filesMissing", "安装文件缺失（package.json 读不到）");
                  }
                }
                return {
                  name: name, version: ver, latest: "",
                  state: isLocalSrc(src) ? "local" : (isRemoteSrc(src) ? "remote" : (ver ? "checking" : "unknown")),
                  src: src, enabled: b.enabled !== false, why: why, av: b.availability || ""
                };
              }).filter(function (x) { return x.name; })
              /* 只列真实装在 profile 里的包（availability === "profile"）。
                 listBundles 的名字是「manifest.dsh.profile.bundles ∪ dependencies ∪
                 DSH 安装锚点的自带包 ∪ 官方按需目录」的并集 ——
                 · availability === "installation"：DSH 自带，随本体走；
                 · availability === "missing"：官方目录里提供但未安装（如 subagent-claude-code）。
                 两者都不该出现在更新面板。 */
              .filter(function (x) { return x.av === "profile"; })
              /* 再排掉 DSH 自己定义为隐藏 / 按需 / 可选的包。
                 名单取自 @deepseek-ai/dsh-official-bundles（HIDDEN_BUNDLES /
                 ON_DEMAND_BUNDLES / OPTIONAL_BUNDLES）—— 官方插件页也不显示它们。 */
              .filter(function (x) { return !OFFICIAL_HIDDEN_NAMES[x.name]; })
              /* 按包名排序（localeCompare 忽略大小写），否则顺序跟着 profile 配置走、看着乱。 */
              .sort(function (a, b) { return String(a.name).localeCompare(String(b.name), undefined, { sensitivity: "base" }); });
              /* 重查顺便校正「更新过但仍关闭」的标记（比如刚在官方插件页手动打开了） */
              rows.forEach(function (x) { if (x.enabled !== false) { delete updatedOff[x.name]; } });
              /* 与在飞的安装对齐（见 reconcileInstallStates）：重查不得抹掉「更新中/等待更新」 */
              reconcileInstallStates();
              checking = false;
              emit();
              // 先向 host 半区要非 registry 直装名单，命中的行直接标「本地链接」或「仓库直装」
              // 不进比对 —— 已发布到 npm 的本地/仓库源（如 @nimoxie/dsh-model-organizer、
              // dsh-ego-browser）靠它认出；host 未重启（无路由）时名单为空，退回
              // registry 404 签名判定。
              fetchLocalNames(function (srcs) {
                hostDshVersion = srcs.dsh || "";   // 兼容门禁的本机基准（空 = 未知，不拦）
                /* 渠道基准：决定「哪些插件版本是用户该装的」。
                   必须赶在逐行比对之前拿到，否则选版本时拿不到渠道版本、过滤不生效。 */
                loadChannel(function () {
                /* 自更新命令要用的运行形态（host 重启后才有；拿不到就让命令退化成占位写法） */
                selfUpdateInfo = srcs.selfUpdate || selfUpdateInfo;
                var localSet = {}, remoteSet = {};
                (srcs.local || []).forEach(function (n) { localSet[n] = true; });
                (srcs.remote || []).forEach(function (n) { remoteSet[n] = true; });
                rows.forEach(function (row) {
                  if (localSet[row.name] && row.state === "checking") {
                    row.state = "local";
                    row.why = tr("m3.localLink", "profile 依赖声明为本地路径，不参与 registry 比对");
                  } else if (remoteSet[row.name] && row.state === "checking") {
                    row.state = "remote";
                    row.why = tr("m3.gitLink", "profile 依赖声明为 git/URL 直装，不参与 registry 比对");
                  }
                });
                emit();
                /* 比对：限并发（4 个），每个查完**立刻 emit**。

                   官方 checkAllVersions 其实是串行的（`for ... await checkVersions`），
                   但它每查完一个就 patchVersions 刷 UI，所以用户看到的是「陆续出现」，
                   不是「全部查完才一起出现」。我们照这个来：限并发提速 + 逐个刷新。

                   为什么不无限并发：对 npm registry 打满并发容易触发限流；
                   4 个足够把 12 个包的耗时从 12~24 秒压到 4~7 秒。 */
                var CHECK_CONCURRENCY = 4;
                var pending = rows.filter(function (row) { return row.state === "checking"; });
                var cursor = 0;
                function runNext() {
                  if (cursor >= pending.length) { return Promise.resolve(); }
                  var row = pending[cursor++];
                  return fetchLatest(row.name).then(function (v) {
                    var latest = v && v.version ? v.version : "";
                    row.latest = latest;
                    row.requiresDsh = (v && v.requiresDsh) || "";
                    row.dshRequirements = (v && v.dshRequirements) || [];
                    /* publishedAt 只用于标「冷静期中」：未满 24h 也照常给更新 */
                    row.publishedAt = v && v.publishedAt ? v.publishedAt : undefined;
                    /* 双候选（DSH 0.4.0+ 与 registry 完整文档路径都会给）：
                       latest = 默认要装的（已过冷静期的最高版），newestVersion = 真正的最新版。
                       两者不同时说明「还有更新的版本在冷静期」，给用户一个强制更新的入口。 */
                    row.newestVersion = v && v.newestVersion ? v.newestVersion : "";
                    row.newestPublishedAt = v && v.newestPublishedAt ? v.newestPublishedAt : undefined;
                    row.hasMatureAlternative = !!(v && v.hasMatureAlternative);
                    row.noMature = !!(v && v.noMature);
                    row.channelFiltered = !!(v && v.channelFiltered);
                    row.channelVersion = (v && v.channelVersion) || "";
                    row.channelName = (v && v.channelName) || "";
                    row.state = newerState(latest, row.dshRequirements, row.version);
                    emit();
                  }).catch(function (e) {
                    row.state = e && e.notFound ? notFoundState(row) : "error";
                    row.why = String(e && e.message || e);
                    emit();
                  }).then(runNext);
                }
                var workers = [];
                for (var wi = 0; wi < Math.min(CHECK_CONCURRENCY, pending.length); wi++) {
                  workers.push(runNext());
                }
                });
              });
            })
            .catch(function (e) {
              rows = [{ name: tr("m3.inventoryFailed", "（读取插件清单失败）"), version: "", latest: "", state: "error", why: String(e && e.message || e) }];
              checking = false; emit();
            });
        }
        waitScope();
      }

            /* ---- 更新执行：串行队列 ------------------------------------------------
       * installBundle 是「等到装完才返回」的调用：返回信封的 .value 就是终态对象
       * （application / stage / target / error / packageResult / pendingBuilds …），
       * 官方桌面端 UI 也是 await 它之后直接拿 .value 定案。
       * waitForInstall 只用于**响应丢失后的恢复**：请求不在活动中时返回 null，
       * 且「已完成的结果不保留」。把它当进度轮询器（旧实现）必然永远读到 null、
       * 一路空转到 240s 看门狗 —— 这就是「更新总是超时」的真因。
       * 正常路径只读 res.value；仅当信封本身失败（res.ok === false，结果未知）才用
       * waitForInstall 兜一次，仍为 null 就如实报「结果未知」。
       * ------------------------------------------------------------------ */
      function findRow(name) {
        for (var i = 0; i < rows.length; i++) { if (rows[i].name === name) { return rows[i]; } }
        return null;
      }
      function msgOf(e) { return String((e && e.message) || e); }

      /* 重新检查后把在飞状态盖回新行：否则「更新中/等待更新」会被抹成「有新版本」，
         点它会撞上 enqueue 的 busyName 保护而毫无反应（表现为「重新检查后无法更新」），
         真正在装的那一项也失去取消入口。busy / queuing 行不参与 registry 比对。 */
      function reconcileInstallStates() {
        if (busyName) { var b = findRow(busyName); if (b) { b.state = "busy"; b.why = ""; } }
        for (var i = 0; i < queue.length; i++) {
          var q = findRow(queue[i]);
          if (q) { q.state = "queuing"; q.why = ""; }
        }
      }

      var ERROR_CODE_TEXT = {
        "management-required": tr("m3.desktopOwned", "该 profile 由桌面端独占管理，不能从这里安装"),
        "unaddressable": tr("m3.badSpec", "插件地址无法解析"),
        "unknown-plugin": tr("m3.unknownPlugin", "未知插件"),
        "invalid-spec": tr("m3.invalidSpec", "安装 spec 非法"),
        "ambiguous-install": tr("m3.ambiguous", "目标不明确，无法确定要装哪个包"),
        "not-bundle": tr("m3.notBundle", "该包不是 dsh 组合包（缺少 bundle patch）"),
        "not-removable": tr("m3.notRemovable", "该包不可卸载"),
        "stop-profile": tr("m3.stopping", "profile 正在停止，请稍后重试"),
        "bundle-in-use": tr("m3.inUse", "插件正在使用中，无法替换"),
        "stale-approval": tr("m3.staleApproval", "构建脚本授权已失效，需重新授权"),
        "incompatible-version": tr("m3.incompatible", "版本与当前 dsh 不兼容"),
        "operation-error": tr("m3.pnpmFailed", "安装命令执行失败（pnpm 非零退出）"),
        "already-installed": tr("m3.alreadyInstalled", "该插件已安装，DSH 不允许直接覆盖同一个包")
      };
      /* 错误码 → 文案 的码表；旧的长文案实现已删除，避免两份逻辑漂移。 */
      function lostReplyText(res) {
        var m = res && res.error && res.error.message;
        return tr("m3.noResult", "安装请求未返回结果") + (m ? "：" + String(m) : "");
      }

      function enqueue(name, opts) {
        if (!alive) { return; }
        if (name === busyName) { return; }        // 正在装它（行内已是「更新中」态）
        /* 自更新：绝不入队。走「卸载 → 安装」会先把正在执行更新的本插件卸载掉，
           第二步（装回来）随之消失。改为就地展开手动更新命令（见 selfOpen）。 */
        if (name === SELF_NAME) { selfOpen[name] = true; emit(); return; }
        /* 入队不拦冷却期：官方不检查 minimumReleaseAge，且精确版本 spec 会被
           pnpm 自动写豁免，拦了只会造成「官方能升、我们点不动」。 */
        var grow = findRow(name);
        /* 目标版本要求本机 dsh 更高（dsh 态）：连卸载都不做。装了也会被安装器拒，
           卸了还可能装不回来（0.3.0 上 find-all 就被这样弄丢过一次）。 */
        if (grow && (grow.state === "dsh" || meetsDshAll(grow.dshRequirements) === false)) { return; }
        if (busyName) {
          if (queue.indexOf(name) < 0) { queue.push(name); setRow(name, { state: "queuing" }); }
          return;
        }
        queue.push(name);
        pump();
      }
      function pump() {
        if (!alive) { return; }
        if (busyName) { return; }
        var name = queue.shift();
        if (!name) { return; }
        startOne(name);
      }
      /* 排队项取消：只把它自己摘出队列，其余照旧等待。 */
      function cancelQueued(name) {
        var i = queue.indexOf(name);
        if (i < 0) { return; }
        queue.splice(i, 1);
        setRow(name, { state: "update", why: "" });
      }
      /* 放行队列（幂等）：busy 状态、看门狗、强制凭据一起收掉，再 pump 下一项。
         只有「底层请求已收尾 + 终态已判定」才该调用它（见 startOne / finishOne 的 done）。
         expectedName：旧一项的迟到回调（先前超时被放行的链）不得放行**当前**这一项。 */
      function releaseBusy(expectedName) {
        if (!alive) { return; }
        if (busyReleased) { return; }
        if (expectedName && busyName && expectedName !== busyName) { return; }
        busyReleased = true;
        if (busyWatchdog) { clearInterval(busyWatchdog); busyWatchdog = 0; }
        var nm = busyName;
        busyName = ""; busyReq = ""; busyBefore = ""; busyLatest = "";
        cancelling = false;
        emit();
        pump();
      }

      /* ---- 更新 = 「先卸载、再安装」（DSH 安装接口的硬约束）--------------------
         官方 installBundle 在**开着 HMR（热重载）的运行时**里会直接拒绝：
         `already-installed` —— 判据是tr("m3.alreadyInProfile", "这个包名已经在 profile 依赖里")，与版本无关
         （@deepseek-ai/dsh-plugin-manager/lib/index.js 的 installBundle：
         `if (ownerContext.get("hmr") !== void 0 && hasOwn(before, name)) throw`）。
         官方工具说明给出的正路就是tr("m3.removeThenInstall", "先 removeBundle 再 installBundle")。因此：
           ① 先按老办法直接装 —— 没有 HMR 的运行时这一步就成功，且不用碰卸载；
           ② 只有被 already-installed 拒绝时，才退回tr("m3.removeInstallArrow", "卸载 → 安装")两步。
         返回最终那次 installBundle 的信封；onRemoved 在tr("m3.didUninstall", "确实卸载过")时回调（供失败回滚）。 */
      function isAlreadyInstalledResult(res) {
        if (!res) { return false; }
        /* 形状①：远程 API 的拒绝信封（web 端 / 未来版本） */
        if (res.ok === false) { return String((res.error && res.error.code) || "") === "already-installed"; }
        /* 形状②：桌面端进程内管理器把它报成「应用层失败」—— true 信封里 value.application === "failed"
           且 value.error.code 就是那个码（failureText 正是这么取码的，实测就是这条路径） */
        var st = res.value;
        return !!(st && st.application === "failed" && String((st.error && st.error.code) || "") === "already-installed");
      }
      /* 结果信封到底是成功还是失败？**不能只看 ok**：桌面端进程内管理器把失败包成
         `{ok:true, value:{application:"failed", error:{code}}}`（0.2.1 第一版就栽在这，
         把tr("m3.uninstallRefused", "卸载被拒")当成卸载成功，于是tr("m3.rolledBack", "已回滚")是假话、tr("m3.stillNeedRemove", "仍需卸载")这条真正的原因被吞掉）。
         返回空串＝不是失败；否则返回失败码。 */
      function resultFailure(res) {
        if (!res) { return "empty-result"; }
        if (res.ok === false) { return String((res.error && res.error.code) || "unknown-error"); }
        var st = res.value;
        if (st && st.application === "failed") { return String((st.error && st.error.code) || "unknown-error"); }
        return "";
      }
      /* 卸载会触发一次 profile 重载。真机踩过的坑：卸载刚返回就立刻重装，新请求可能仍在
         上一代管理器里执行、读到的还是卸载前的清单 → 又被 already-installed 拒。
         所以两步之间要**等清单里真的没有它**再装，装的时候再按退避重试几次。 */
      var REMOVE_SETTLE_MS = 10000;        // 等清单消失的上限
      var REMOVE_POLL_MS = 400;            // 轮询间隔
      var INSTALL_RETRY_TIMES = 3;         // 被 already-installed 拒后的重试次数
      var INSTALL_RETRY_DELAY_MS = 1500;   // 每次重试前等多久
      /* 看门狗（真机教训：一次重链 44 个包的卸载跑了 5 分 08 秒，旧的固定 240 秒把它
         判成超时，队列提前放行，旧请求还在跑 → 两条 pnpm 抢锁，全都卡住）： */
      var WATCHDOG_TICK_MS = 5000;         // 巡检间隔
      var SLOW_NOTE_MS = 90000;            // 无进度 90s：只在行内提示「还在跑」
      var HARD_CAP_MS = 15 * 60000;        // 单项总时长上限：到点才判超时
      var HARD_CAP_GRACE_MS = 5 * 60000;   // 判超时后再等底层收尾 5 分钟才放行队列
      function bundleStillListed(pm, nm) {
        return callListBundles(pm).then(function (r) {
          var list = r && r.ok === false ? null : (r && r.value) || [];
          if (!list || !list.length) { return false; }   // 拿不到清单：当作tr("m3.none", "没有")，别把更新卡死
          for (var i = 0; i < list.length; i++) {
            if (list[i] && list[i].name === nm) { return true; }
          }
          return false;
        }, function () { return false; });
      }
      function waitBundlesGone(pm, nm, timeoutMs) {
        if (typeof pm.listBundles !== "function") { return Promise.resolve(false); }
        var deadline = Date.now() + (timeoutMs || REMOVE_SETTLE_MS);
        function poll() {
          return bundleStillListed(pm, nm).then(function (still) {
            if (!still) { return true; }
            if (Date.now() >= deadline) { return false; }
            return new Promise(function (r) { setTimeout(r, REMOVE_POLL_MS); }).then(poll);
          });
        }
        return poll();
      }
      function installRetrying(pm, spec, opts, left) {
        var n = left === undefined ? INSTALL_RETRY_TIMES : left;
        return Promise.resolve(pm.installBundle(spec, opts)).then(function (res) {
          if (!isAlreadyInstalledResult(res) || n <= 1) { return res; }
          return new Promise(function (r) { setTimeout(r, INSTALL_RETRY_DELAY_MS); })
            .then(function () { return installRetrying(pm, spec, opts, n - 1); });
        });
      }
      /* 两步法（先卸载再安装）之前先证明「装得回来」：目标版本在 registry 上存在、
         tarball 能取到。预检失败就**不卸载**，把原因交给上层显示 —— 卸载成功却装不回来，
         插件就真丢了。host 路由不可用（老 host 没重启）时按「无法预检」放行，不挡正常更新。 */
      function preflightTarget(spec, nm) {
        var s = String(spec || "");
        var at = s.lastIndexOf("@");
        var name = at > 0 ? s.slice(0, at) : (s || nm);
        var version = at > 0 ? s.slice(at + 1) : "";
        return adapterHostPost("preflight-source", { name: name, version: version }, 20000).then(
          function (r) {
            if (!r || typeof r.ok !== "boolean") { return { checked: false, ok: false, code: "" }; }
            return { checked: true, ok: r.ok === true, code: String(r.code || ""), version: String(r.version || version) };
          },
          function () { return { checked: false, ok: false, code: "" }; });
      }
      /* 安装结果是否失败（供回滚判断用）。 */
      function isFailedInstall(res) {
        if (!res || res.ok === false) { return true; }
        return !!resultFailure(res);
      }
      /* 两步安装（先卸后装）。prevVersion 是**卸载前**的版本，
         装新版失败时用它把旧版装回去（对齐官方 updateBundle 的 restore）。 */
      function installBundleEx(pm, spec, nm, opts, onRemoved, prevVersion) {
        return Promise.resolve(pm.installBundle(spec, opts)).then(function (res) {
          if (!isAlreadyInstalledResult(res) || typeof pm.removeBundle !== "function") {
            return { result: res, removed: false, removeFailure: "" };
          }
          return preflightTarget(spec, nm).then(function (pf) {
            if (pf.checked && !pf.ok) {
              /* 来源不可达 / 目标版本不存在：宁可这次更新失败，也不能把已装的插件弄丢 */
              return {
                result: res,
                removed: false,
                removeFailure: "",
                preflightFailure: pf.code || "unreachable",
                preflightVersion: pf.version || ""
              };
            }
            return Promise.resolve(pm.removeBundle(nm)).then(function (rm) {
              var rmFail = resultFailure(rm);
              /* 卸载被拒：把原始拒绝交回去，同时把"卸载失败"这个真实原因一起带出，别再吞掉。
                 光一个 operation-error 没法排查 —— 把卸载那次的 diagnostic / pnpm 输出首行
                 一并带上（例如 pnpm 读不了 pnpm-workspace.yaml 时的 YAML 报错）。 */
              if (rmFail) {
                var diag = "";
                try {
                  var st = rm && rm.value;
                  diag = String((st && st.error && st.error.diagnostic) || (st && st.packageResult && st.packageResult.output) || "");
                } catch (e0) { diag = ""; }
                diag = stripAnsi(diag).split("\n").filter(function (ln) { return String(ln).trim(); })[0] || "";
                if (diag.length > 160) { diag = diag.slice(0, 160) + "…"; }
                /* 完整输出也要带出（policyGateLines 要从里面挑 pnpm 的门禁那几行）。 */
                var full = stripAnsi([
                  (rm && rm.value && rm.value.error && rm.value.error.diagnostic),
                  (rm && rm.value && rm.value.packageResult && rm.value.packageResult.output)
                ].filter(function (x) { return !!x; }).join("\n"));
                if (full.length > 4000) { full = full.slice(-4000); }
                try {
                  var pr = rm && rm.value && rm.value.packageResult;
                  if (pr && pr.logPath) { diag += (diag ? "；" : "") + tr("m3.log", "日志 ") + pr.logPath; }
                } catch (e1) { /* 字段缺失就算了 */ }
                return { result: res, removed: false, removeFailure: rmFail + (diag ? "：" + diag : ""), removeDetail: full };
              }
              if (onRemoved) { onRemoved(); }
              return waitBundlesGone(pm, nm)
                .then(function () { return installRetrying(pm, spec, opts); })
                .then(function (res2) {
                  /* 装新版失败 → 把旧版装回去（对齐官方 updateBundle 的 restore 逻辑）。

                     官方 updateBundle 在「remove 成功但 install 失败」时会：
                       announce('restoring');
                       restore: await settled('install', previous, installBundle(previous, ...))
                     我们是先卸载再装，如果新版装不上而不回滚，插件就彻底丢了
                     （0.3.0 上 dsh-find-all 就被这样弄丢过一次）。 */
                  if (!isFailedInstall(res2)) { return { result: res2, removed: true, removeFailure: "" }; }
                  var previous = String(nm) + "@" + String(prevVersion || "");
                  if (!prevVersion) { return { result: res2, removed: true, removeFailure: "", restoreFailed: true }; }
                  return Promise.resolve(pm.installBundle(previous, opts)).then(function (restored) {
                    return {
                      result: res2,
                      removed: true,
                      removeFailure: "",
                      restored: !isFailedInstall(restored),
                      restoreError: isFailedInstall(restored) ? (resultFailure(restored) || "unknown") : ""
                    };
                  }).catch(function () {
                    return { result: res2, removed: true, removeFailure: "", restored: false, restoreError: "exception" };
                  });
                });
            });
          });
        });
      }
      /* 预检失败的两种文案：why 是行内给用户看的短句（不夹代码），tech 只进悬停提示。 */
      function preflightText(code) {
        var c = String(code || "");
        if (c === "network") { return { why: tr("m3.fail.network", "没更新：连不上插件源，插件保持原样（未卸载）"), tech: tr("m3.fail.networkShort", "网络不可达") }; }
        if (c === "version-missing") { return { why: tr("m3.fail.noVersion", "没更新：插件源上没有这个版本，插件保持原样（未卸载）"), tech: tr("m3.fail.noVersionShort", "目标版本不存在") }; }
        if (c === "name-required") { return { why: tr("m3.fail.noName", "没更新：缺少插件名，插件保持原样（未卸载）"), tech: "name-required" }; }
        if (c.indexOf("registry-") === 0) {
          return { why: tr("m3.fail.registryDown", "没更新：插件源暂时不可用，插件保持原样（未卸载）"), tech: tr("m3.registryReturned", "插件源返回 ") + c.slice(9) };
        }
        if (c.indexOf("tarball-") === 0) {
          return { why: tr("m3.fail.noDownload", "没更新：安装包下载不到，插件保持原样（未卸载）"), tech: tr("m3.downloadFailed", "安装包下载失败（HTTP ") + c.slice(8) + "）" };
        }
        if (c === "tarball-missing" || c === "registry-too-large") {
          return { why: tr("m3.fail.badPackage", "没更新：安装包信息不完整，插件保持原样（未卸载）"), tech: c };
        }
        return { why: tr("m3.fail.unconfirmed", "没更新：没能确认新版本可用，插件保持原样（未卸载）"), tech: c || "unknown" };
      }
      /* 供应链门禁（minimumReleaseAge）：pnpm 在**整个 profile** 的 lockfile 上校验
         发布时长，任一 entry 未成熟就拒绝这次 pnpm 运行 —— 安装、卸载都做不了，
         所以这类失败跟「先卸载再安装」无关，重试也不会好。

         只负责「从 pnpm 输出里认出这是门禁错误，并把 pnpm 自己那几行原样摘出来」，
         再补一句中文（哪个包卡住、什么时候能好）——pnpm 原文一字不动保留。
         返回 null 表示这段文本里没有门禁错误。 */
      /* 把 ISO 时间转成本地可读的「MM-DD HH:mm」（用户看的是自己时区的时间） */
      function formatLocalTime(iso) {
        var t = Date.parse(iso);
        if (!isFinite(t)) { return String(iso || ""); }
        var d = new Date(t);
        function p(n) { return (n < 10 ? "0" : "") + n; }
        return (d.getMonth() + 1) + "-" + p(d.getDate()) + " " + p(d.getHours()) + ":" + p(d.getMinutes());
      }
      function policyGateLines(text) {
        var s = stripAnsi(text);
        if (!/ERR_PNPM_MINIMUM_RELEASE_AGE_VIOLATION|minimumReleaseAge/i.test(s)) { return null; }
        var out = [];
        var lines = s.split("\n");
        for (var i = 0; i < lines.length; i++) {
          var ln = lines[i].replace(/\s+$/, "");
          if (!ln.trim()) { continue; }
          /* 只要三行：violation 那行、点名的包那行、以及紧跟其后的续行。
             其它（进度条、WARN、提示语）都不是用户需要看的内容。 */
          if (/ERR_PNPM_MINIMUM_RELEASE_AGE_VIOLATION/.test(ln) ||
              /was published at/.test(ln) ||
              (/within the minimumReleaseAge cutoff/.test(ln) && !/ERR_PNPM/.test(ln))) {
            out.push(ln.trim());
          }
        }
        if (!out.length) { return null; }
        /* 把 pnpm 那句英文翻成人话：哪个包卡住了、什么时候能好。
           信息 pnpm 已经给了（包名@版本 + 发布时间），只是全是英文且不直观。
           pnpm 原文仍保留在上面，这里只是补充。 */
        var m = /([^\s]+@[\w.-]+)\s+was published at\s+(\S+)/.exec(s);
        if (m) {
          var pkg = m[1];
          /* pnpm 那行以逗号结尾（「was published at <ISO>,」），尾逗号会让 Date.parse 变 NaN，先去掉 */
          var publishedAt = m[2].replace(/[,\s]+$/, "");
          var t = Date.parse(publishedAt);
          if (isFinite(t)) {
            var readyAt = t + RELEASE_MATURITY_MS;
            out.push(tr("m3.gateImmature", "→ 卡住的是 {pkg}（发布于 {pub}），要到 {ready} 才满 24 小时。这期间整个 profile 都不能安装/更新/卸载（跟你要更新的包无关）。", {
              pkg: pkg,
              pub: formatLocalTime(publishedAt),
              ready: formatLocalTime(new Date(readyAt).toISOString())
            }));
          } else {
            out.push(tr("m3.gateImmatureNoTime", "→ 卡住的是 {pkg}，它发布未满 24 小时。这期间整个 profile 都不能安装/更新/卸载。", { pkg: pkg }));
          }
        }
        return out;
      }
      /* 安装器返回的错误码翻成人话（这些码是稳定契约，优先用它，而不是甩一串英文） */
      function installCodeText(code) {
        var map = {
          "already-installed": tr("m3.alreadyInstalled", "该插件已安装，DSH 不允许直接覆盖同一个包"),
          "incompatible-version": tr("m3.rejectedIncompatible", "这个版本与本机 dsh 不兼容，已被安装器拒绝"),
          "invalid-spec": tr("m3.badArgs", "安装参数不合法"),
          "not-removable": tr("m3.cannotUpdateNoRemove", "这个插件不允许卸载，所以没法更新"),
          "bundle-in-use": tr("m3.uninstallInUse", "该插件正在使用中，安装器拒绝了卸载"),
          "unknown-plugin": tr("m3.unknownToInstaller", "安装器不认识这个插件，请点「重新检查」确认清单"),
          "operation-error": tr("m3.installerFailed", "安装器执行失败"),
          "stale-approval": tr("m3.approvalExpired", "上一次安装的批准已过期，请重试"),
          "ambiguous-install": tr("m3.ambiguousChange", "这次依赖变更没指明唯一插件，请点「重新检查」确认")
        };
        var t = map[String(code || "")];
        return t ? t + "（" + code + "）" : "";
      }

      function startOne(name) {
        if (!alive) { return; }
        /* 防御：正常路径在 enqueue 就被拦下（自更新不排队）；这里再挡一次，
           任何调用方都不可能对「自己」发起 installBundle/removeBundle。 */
        if (name === SELF_NAME) { selfOpen[name] = true; emit(); return; }
        var row = findRow(name);
        var pm = pickService(null, "remote.pluginManager");
        busyName = name;
        busyBefore = row ? row.version : "";
        /* 强制更新：用户点「仍要更新」，临时把目标版本换成未成熟的那个。
           用完即还原，避免污染「默认装冷静期内版本」的策略。 */
        var forced = (row && row.forceVersion) || "";
        busyLatest = forced || (row && row.latest) || "";
        /* 不在开始时清 forceVersion：装失败要保留，否则用户「就要装未成熟版」的意图会丢，
           再点一次会回到装成熟版且毫无提示。成功时才清（见 finishOne 的 judge 成功分支）。 */
        /* 本项的不可变快照：异步续体（回滚 .then / 复查）只读它，不读会被下一项覆盖的
           busyBefore / busyLatest（曾把下一项 dsh-context 的 0.95.0 当成本项版本拼进「请手动重装 …」）。 */
        var itemBefore = busyBefore;
        var itemLatest = busyLatest;
        function finishItem(nm, kind, why, meta) { finishOne(nm, kind, why, meta, itemBefore, itemLatest); }
        busyReq = uuid();
        busyChainDone = false;
        busyFinished = false;
        busyReleased = false;
        busyStartedAt = Date.now();
        setRow(name, { state: "busy", why: "" });
        emit();
        if (!pm) { busyChainDone = true; finishItem(name, "failed", tr("m3.pmUnavailable", "remote.pluginManager 不可用")); return; }
        var settled = false;
        var busyRemoved = false;   // 本次更新走没走「先卸载再安装」：卸载过 → 失败必须回滚
        var lastProgress = busyStartedAt;
        var slowNote = "";
        bindPmEvents();
        /* 看门狗改成「有进度就不算卡」：①无输出 90s 只在行内提示仍在跑；②单项 15 分钟
           才判超时；③判超时后仍等底层请求收尾（最多再 5 分钟）才放行队列 —— 否则旧请求
           没结束、下一项又开始，两条 pnpm 会在 profile 锁上互相等，表现就是全都卡住。 */
        busyWatchdog = setInterval(function () {
          /* 实例已失效（重载/卸载）：停掉自己，别再改状态或驱动队列 */
          if (!alive) { try { clearInterval(busyWatchdog); } catch (e) {} busyWatchdog = 0; return; }
          if (settled) { return; }
          var now = Date.now();
          if (lastPmProgressAt > lastProgress) { lastProgress = lastPmProgressAt; }
          var total = now - busyStartedAt;
          var idle = now - lastProgress;
          if (total >= HARD_CAP_MS) {
            clearInterval(busyWatchdog); busyWatchdog = 0;
            finish("unknown", tr("m3.updateTimeout", "更新超时（") + Math.round(total / 60000) + tr("m3.updateTimeout2", " 分钟未结束）；结果未知，请点「重新检查」确认"));
            try { var pm2 = pickService(null, "remote.pluginManager"); if (pm2 && pm2.cancelInstall && busyReq) { pm2.cancelInstall(busyReq); } } catch (e) {}
            /* 判超时后底层请求可能还在跑：再给 5 分钟收尾，才放行队列 */
            setTimeout(function () { if (!busyReleased && busyName === name) { releaseBusy(name); } }, HARD_CAP_GRACE_MS);
            return;
          }
          if (idle >= SLOW_NOTE_MS && !settled) {
            var note = tr("m3.pnpmRunning", "pnpm 仍在运行（已 ") + Math.max(1, Math.round(total / 60000)) +
              tr("m3.pnpmMin", " 分钟，最近一次输出在 ") + Math.round(idle / 1000) + tr("m3.pnpmSec", " 秒前）；要重链几十个包时可能超过 5 分钟，请再等等");
            if (note !== slowNote) { slowNote = note; setRow(name, { state: "busy", why: note }); emit(); }
          }
        }, WATCHDOG_TICK_MS);
        function finish(kind, why, meta) {
          if (settled) { return; }
          settled = true;
          busyFinished = true;
          if (busyWatchdog) { clearInterval(busyWatchdog); busyWatchdog = 0; }
          /* 卸载成功但重装没成（失败/被取消）→ 把旧版本装回去，绝不把插件留在"没了"的状态。
             只有 failed / cancelled 自动回滚：unknown 时安装可能仍在飞，硬回滚会打架，
             改为交给 recoverAfterUnknown 复查（见下）。 */
          if (busyRemoved && itemBefore && (kind === "failed" || kind === "cancelled")) {
            var pmR = pickService(null, "remote.pluginManager");
            if (pmR && typeof pmR.installBundle === "function") {
              setRow(name, { state: "busy", why: tr("m3.rollingBack", "正在回滚到 ") + itemBefore + "…" });
              emit();
              Promise.resolve(pmR.installBundle(name + "@" + itemBefore, { enabled: enabled })).then(function (r) {
                var rf = resultFailure(r);
                finishItem(name, kind, (why || "") +
                  (rf ? tr("m3.rollbackFailed", "；回滚也失败了（") + rf + tr("m3.reinstallManually", "），请手动重装 ") + name + "@" + itemBefore : tr("m3.rolledBackTo", "；该插件已回滚到 ") + itemBefore), meta);
              }, function () {
                finishItem(name, kind, (why || "") + tr("m3.rollbackFailManual", "；回滚失败，请手动重装 ") + name + "@" + itemBefore, meta);
              });
              return;
            }
            finishItem(name, kind, (why || "") + tr("m3.rollbackNotDone", "；未能回滚，请手动重装 ") + name + "@" + itemBefore, meta);
            return;
          }
          if (busyRemoved && kind === "unknown") {
            recoverAfterUnknown(name, itemBefore, why || "", meta);
            return;
          }
          finishItem(name, kind, why || "", meta);
        }
        /* 超时(unknown)且本次中途卸载过：不能只写一句「请确认」就放走 —— 真机上
           @linxin666/dsh-session-archive 就是这样被卸掉后没装回来（后续「装回」步骤的
           结果还会因为 settled 被丢弃）。这里主动复查清单：不在就自动装回旧版本。 */
        function recoverAfterUnknown(nm, ver, why, meta) {
          var pmR = pickService(null, "remote.pluginManager");
          if (!ver || !pmR || typeof pmR.listBundles !== "function") {
            finishItem(nm, "unknown", why + (ver ? tr("m3.uninstalledMidway", "；本次中途卸载过该插件，请手动重装 ") + nm + "@" + ver : ""), meta);
            return;
          }
          setRow(nm, { state: "busy", why: tr("m3.timeoutConfirming", "更新超时，正在确认 ") + nm + tr("m3.checkingRollback", " 还在不在并自动回滚 …") });
          emit();
          callListBundles(pmR).then(function (r) {
            var list = r && r.ok !== false ? (r.value || []) : [];
            var present = false;
            for (var i = 0; i < list.length; i++) { if (list[i] && list[i].name === nm) { present = true; break; } }
            if (present) {
              finishItem(nm, "unknown", why + tr("m3.stillListed", "；该插件仍在清单中，版本请点「重新检查」确认"), meta);
              return;
            }
            return Promise.resolve(pmR.installBundle(nm + "@" + ver, { enabled: true })).then(function (rr) {
              var rf = resultFailure(rr);
              finishItem(nm, "unknown", why + (rf
                ? tr("m3.autoRollbackFailed", "；自动回滚失败（") + rf + tr("m3.reinstallManually", "），请手动重装 ") + nm + "@" + ver
                : tr("m3.autoRestored", "；已自动装回 ") + nm + "@" + ver), meta);
            });
          }).catch(function () {
            finishItem(nm, "unknown", why + tr("m3.recheckFailed", "；复查/回滚失败，请手动确认并重装 ") + nm + "@" + ver, meta);
          });
        }
        function settle(st) {
          if (!st || typeof st !== "object") { finish("unknown", tr("m3.undecidable", "安装未返回可判定的结果")); return; }
          var app = st.application;
          /* application 决定这条更新要不要重启：applied = 已生效（0.3 起多半是热重载）；
             restart-required = 要重启，带上官方的 restartReason。别再把两者混成一句「重启后生效」。 */
          if (app === "applied") { finish("applied", "", { apply: "live" }); return; }
          if (app === "restart-required") {
            finish("applied", "", { apply: "restart", restartReason: String(st.restartReason || "") });
            return;
          }
          if (app === "cancelled") { finish("cancelled", tr("m3.cancelled", "已取消")); return; }
          if (app === "overridden") { finish("failed", tr("m3.superseded", "已被另一次安装覆盖，请重试")); return; }
          if (app === "failed") {
            /* 撞上 ERR_PNPM_MINIMUM_RELEASE_AGE_VIOLATION 等门禁错误就按普通失败显示原文，
               让用户看到真实原因（不单独归类成冷却期状态，以官方逻辑为准）。 */
            finish("failed", failureText(st, ERROR_CODE_TEXT));
            return;
          }
          finish("unknown", tr("m3.unknownResult", "安装返回了无法识别的结果（application=") + String(app) + "）");
        }
        function lostReply(res) {
          var pm2 = pickService(null, "remote.pluginManager");
          var wait = pm2 && pm2.waitForInstall;
          if (!wait) { finish("unknown", lostReplyText(res) + tr("m3.cannotRecover", "，且无法恢复，请点「重新检查」确认")); return; }
          Promise.resolve(wait.call(pm2, busyReq)).then(function (r) {
            var st = r && r.ok ? r.value : null;
            if (st) { settle(st); return; }
            finish("unknown", lostReplyText(res) + tr("m3.requestGone", "；该请求已不在活动中，结果未知，请点「重新检查」确认"));
          }).catch(function () {
            finish("unknown", lostReplyText(res) + tr("m3.restoreFailed", "；恢复结果失败，请点「重新检查」确认"));
          });
        }

        /* 安装 spec 用面板已解析的精确版本（`name@版本`），不用 @latest —— 装的就是
           面板显示的那个版本（精确版本会被 pnpm 自动豁免）。
           行内没解析过则现场查 registry。 */
        var targetVersion = itemLatest;
        var specPromise = targetVersion
          ? Promise.resolve(name + "@" + targetVersion)
          : fetchLatest(name)
              .then(function (v) { var lv = v && v.version; if (lv) { targetVersion = lv; return name + "@" + lv; } return name + "@latest"; })
              .catch(function () { return name + "@latest"; });
        /* 保留原本的启用选择：不再一律 enabled:true（那会把用户手动禁用的插件重新启用）。 */
        var enabled = !(row && row.enabled === false);
        specPromise.then(function (spec) {
          /* 记下卸载前的版本：装新版失败时用它回滚（对齐官方 updateBundle 的 restore）。
             busyBefore 在 startOne 开头就记了「本次安装前该行的版本」，
             不受中途重查影响，正好是回滚目标。 */
          var prevVer = busyBefore || (row && row.version) || "";
          return installBundleEx(pm, spec, name, { enabled: enabled, requestId: busyReq }, function () {
            busyRemoved = true;
            /* 让用户看清这两步：DSH 不允许直接覆盖已装的包，只能先卸再装 */
            setRow(name, { state: "busy", why: tr("m3.updatingRemoveFirst", "正在更新：先移除旧版，再安装 ") + targetVersion + "…" });
            emit();
          }, prevVer);
        }).then(function (out) {
          var res = out.result;
          if (!res || res.ok === false) {
            /* 明确的拒绝（带错误码）直接翻成人话给用户看；没有码才按"回包丢了"去追结果 */
            var code = res && res.error ? res.error.code : "";
            var human = installCodeText(code);
            if (human) { finish("failed", human); return; }
            lostReply(res); return;
          }
          var fail = resultFailure(res);
          if (fail) {
            var text = installCodeText(fail);
            if (!text) { lostReply(res); return; }
            if (out.preflightFailure) {
              var pfText = preflightText(out.preflightFailure);
              finish("failed", pfText.why, { tech: pfText.tech });
              return;
            }
            if (out.removeFailure) {
              /* 卸载被拒的**真实原因**往往不在这个错误码里。真机见过：
                 operation-error 的日志正文里是 pnpm 的供应链门禁报错，
                 卸载和安装都会失败，重试也不会好。
                 直接把 pnpm 自己那几行原样给用户，不要在这里转述或加长文：
                 用户要的是 pnpm 发来的消息，不是我们的解释。
                 也不要出现「两步法」「先卸载再安装」这类内部名词 —— 用户不知道它指什么。 */
              var gate = policyGateLines(out.removeDetail);
              if (gate) {
                /* 门禁已经说明一切，「已尝试先卸载再安装」那句反而是误导（卸载根本没跑起来）。
                   所以这里整段替换，不拼在后面。 */
                text = "更新失败，pnpm 拒绝执行：\n" + gate.join("\n");
              } else {
                text += tr("m3.needUninstall", "；更新前需要先卸载这个插件，但卸载被拒（") + out.removeFailure + "）";
              }
            } else if (!out.removed) {
              /* already-installed 的文案已经说了「不允许直接覆盖」，这里不再重复 */
            } else if (out.restored === true) {
              /* 新版装失败但旧版已装回（对齐官方 updateBundle 的 restore） */
              text += tr("m3.autoReinstalled", "；已自动把旧版 ") + prevVer + tr("m3.reinstalledOk", " 装回，插件保持可用");
            } else if (out.restored === false) {
              /* 旧版也没装回 —— 最坏情况，必须让用户知道插件可能已丢失 */
              text += tr("m3.oldVersion", "；旧版 ") + prevVer + tr("m3.reinstallFailed", " 也未能装回，请从「添加插件」重新安装 ") + name;
            }
            finish("failed", text); return;
          }
          settle(res.value);
        }).catch(function (e) { finish("failed", tr("m3.installRequestFailed", "安装请求失败：") + msgOf(e)); })
          .then(chainSettled, chainSettled);
        /* 底层链真正收尾：只有「终态已判定 + 链已收尾」才放行队列 —— 旧实现看门狗到点就
           done()→pump()，旧请求还在跑，下一项又发 pnpm，两条操作叠在 profile 锁上。 */
        function chainSettled() {
          if (busyName !== name) { return; }   // 这一项早已收尾/被放行：别动当前项
          busyChainDone = true;
          if (busyFinished) { releaseBusy(name); }
        }
      }

      /* 终态落定：回读清单核对真实版本（registry 解析与 pnpm 实际安装可能不一致，
         如镜像源），再按 kind 决定文案。kind: applied | failed | cancelled | unknown。
         回读只用 pluginManager.listBundles（pluginInventory 只有 list()，没有
         listBundles）；装完瞬间清单可能短暂不可用，重试 3 次（1.5s 间隔）再下结论。 */
      function finishOne(name, kind, why, meta, snapBefore, snapLatest) {
        if (!alive) { return; }   // 旧实例的迟到 Promise 回调：不再改状态、不 pump
        var before = snapBefore === undefined ? busyBefore : snapBefore;
        var latest = snapLatest === undefined ? busyLatest : snapLatest;
        var pm = pickService(null, "remote.pluginManager");
        var doneOnce = false;
        var doneGuard = 0;
        function done() {
          if (doneOnce) { return; }
          doneOnce = true;
          if (doneGuard) { clearTimeout(doneGuard); doneGuard = 0; }
          if (busyName !== name) { return; }   // 迟到回调（旧一项已被放行）：不改当前项
          busyFinished = true;
          /* 链已收尾就直接放行；否则等 chainSettled（例如 lostReply 还在等 waitForInstall） */
          if (busyChainDone) { releaseBusy(name); }
        }
        /* 回读清单本身也可能挂住（RPC 无超时）：60 秒还没结论就先收尾，别让队列陪着它卡死 */
        doneGuard = setTimeout(done, 60000);
        function judge(ver, info) {
          if (ver && ver !== before) {
            /* 版本真的变了。落地方式看 meta.apply：
               live = 热重载已生效（0.3.x 的 applied，多数是这种），current 标签即可；
               restart = 需要重启（restart-required）→ 单独一行重启态 + 原因，并计入待重启名单。 */
            var mm = meta || {};
            var needsRestart = mm.apply === "restart";
            updatedCount++;
            if (needsRestart) { updatedRestartReasons[name] = mm.restartReason || ""; }
            else { delete updatedRestartReasons[name]; }
            if (updatedNames.indexOf(name) < 0) { updatedNames.push(name); }
            /* 强制更新成功落地后才清（失败保留，让用户还能重试） */
            var rowNow = findRow(name);
            if (rowNow && rowNow.forceVersion) { rowNow.forceVersion = ""; }
            /* 装完回读的 enabled 才是真的：官方安装默认不启用，我们传的是行内原状态，
               所以「原本关着的插件」更新完仍然关着 —— 记下来给重启提示栏的启用按钮用。 */
            var onNow = info ? info.enabled !== false : ((findRow(name) || {}).enabled !== false);
            if (onNow) { delete updatedOff[name]; } else { updatedOff[name] = true; }
            setRow(name, needsRestart
              ? { version: ver, state: "restart", latest: ver, restartReason: mm.restartReason || "",
                  why: tr("m3.effectiveAfterRestart", "重启后生效：") + restartReasonText(mm.restartReason), publishedAt: NaN, matureAt: NaN, detail: "" }
              : { version: ver, state: "current", latest: ver, restartReason: "", why: "", publishedAt: NaN, matureAt: NaN, detail: "" });
            /* 安装真的落地了：顺手让 host 半边归并豁免表，免得陈旧条遮蔽下一次安装 */
            normalizeExcludes();
          } else if (kind === "cancelled") {
            /* 取消不是失败：该行仍有新版本，退回可再次更新的状态。 */
            setRow(name, { state: "update", latest: latest, why: "" });
          } else if (kind === "failed") {
            setRow(name, { state: "fail", why: why || tr("m3.updateFailed", "更新失败"), tech: (meta && meta.tech) || "" });
          } else if (kind === "applied" && ver) {
            setRow(name, { state: "unchanged", why: tr("m3.versionUnchanged", "安装已应用，但版本未变化：可能 registry 与 pnpm 实际解析不一致（如配置了镜像源）") });
          } else {
            setRow(name, { state: "unconfirmed", why: why || tr("m3.cannotReadBack", "未能回读版本；点击重查确认") });
          }
          done();
        }
        function attempt(n) {
          if (!pm || !pm.listBundles) { judge("", null); return; }
          callListBundles(pm).then(function (r) {
            var bundles = (r && r.ok && r.value) || [];
            if (!bundles.length && n < 3) { setTimeout(function () { attempt(n + 1); }, 1500); return; }
            var found = null;
            for (var i = 0; i < bundles.length; i++) {
              if (bundles[i].name === name) { found = bundles[i]; break; }
            }
            judge(found && found.version != null ? String(found.version) : "", found || null);
          }).catch(function () {
            if (n < 3) { setTimeout(function () { attempt(n + 1); }, 1500); return; }
            judge("", null);
          });
        }
        attempt(0);
      }

      /* ---- 重启提示栏里的「启用已更新的插件」 ---------------------------------
       * 官方安装/更新的默认结果是**不启用**（installBundle 的 enabled 默认 false），
       * 面板更新又刻意保留行内原状态，于是「原本关着的插件」更新完仍然关着。
       * 这里给一个显式按钮：逐个调 setBundleEnabled(name, true)（官方插件页总开关同款），
       * 串行执行（host 每次启用都会写 manifest + reload，别并发），只动本次更新过的包。
       * 成功就从标记里删掉；失败留在按钮里可重试，原因写在提示条下方。 */
      function pendingEnableNames() {
        var out = [];
        for (var i = 0; i < updatedNames.length; i++) {
          if (updatedOff[updatedNames[i]]) { out.push(updatedNames[i]); }
        }
        return out;
      }
      function enableUpdated() {
        if (!alive) { return; }
        if (enableStage === "running") { return; }
        var todo = pendingEnableNames();
        if (!todo.length) { return; }
        var pm = pickService(null, "remote.pluginManager");
        if (!pm || typeof pm.setBundleEnabled !== "function") {
          enableStage = "error";
          enableNote = tr("m3.noSetBundleEnabled", "这个 dsh 版本的插件管理器没有 setBundleEnabled，请到官方插件页手动打开这几个插件。");
          emit();
          return;
        }
        enableStage = "running";
        enableNote = "";
        emit();
        var failed = [];
        function step(i) {
          if (i >= todo.length) {
            enableStage = failed.length ? "error" : "";
            enableNote = failed.length ? tr("m3.have", "有 ") + failed.length + tr("m3.enableFailedCount", " 个没启用成功：") + failed.join("、") + tr("m3.tryAgain", "；可以再点一次。") : "";
            emit();
            return;
          }
          var nm = todo[i];
          var p;
          try { p = Promise.resolve(pm.setBundleEnabled(nm, true)); }
          catch (e0) { failed.push(nm + "（" + msgOf(e0) + "）"); step(i + 1); return; }
          p.then(function (res) {
            var code = "";
            if (!res || res.ok === false) {
              code = String((res && res.error && res.error.code) || "unknown-error");
            } else {
              var st = res.value;
              if (st && st.application === "failed") { code = String((st.error && st.error.code) || "unknown-error"); }
            }
            if (code) {
              failed.push(nm + "（" + code + "）");
            } else {
              delete updatedOff[nm];
              setRow(nm, { enabled: true });
            }
            step(i + 1);
          }, function (e) {
            failed.push(nm + "（" + msgOf(e) + "）");
            step(i + 1);
          });
        }
        step(0);
      }

      /* 取消：排队项只摘自己（cancelQueued）；在装项请求取消**本次**，队列保留，
         等它落定后 done() → pump() 自然接着装下一项。
         旧实现把整个 queue 清空，于是「等待更新」的项全部退回「有新版本」——
         这就是「取消一项后，等待的项不再开始、反而变回有新版本」的真因。 */
      function requestCancel() {
        if (!busyName || cancelling) { return; }
        cancelling = true;
        var name = busyName;
        setRow(name, { state: "busy", why: tr("m3.cancelling", "正在取消 …") });
        emit();
        var pm = pickService(null, "remote.pluginManager");
        if (!pm || !pm.cancelInstall || !busyReq) {
          setRow(name, { state: "busy", why: tr("m3.cancelUnavailable", "取消服务不可用，仍在等待它自行结束") });
          return;
        }
        Promise.resolve(pm.cancelInstall(busyReq)).then(function (r) {
          var status = r && r.ok && r.value ? r.value.status : "";
          if (status === "too-late") { setRow(name, { state: "busy", why: tr("m3.tooLate", "已进入应用阶段，取消不了，正在等它结束") }); }
          else if (status === "not-running") { setRow(name, { state: "busy", why: tr("m3.noLongerRunning", "该请求已不在运行，等待结果回传") }); }
          /* status === "cancelled"：安装调用会以 application:"cancelled" 落定，不在此改状态 */
        }).catch(function (e) {
          setRow(name, { state: "busy", why: tr("m3.cancelFailed", "取消请求失败：") + msgOf(e) + tr("m3.stillWaiting", "；仍在等待它结束") });
        });
      }

      /* ---- 弹窗定位：贴着触发按钮，按上下可用空间选「下方 / 上方」，并夹住左右边界 ----
         两个弹窗（更新面板、重启弹窗）共用这一套，且都**不可拖动** —— 位置只有一个
         来源：触发它的那枚按钮。按钮被页面布局推走（滚动、窗口尺寸变化、插件页重排）
         时弹窗跟着走，不会有tr("m3.pinWhereDropped", "拖到哪就钉在哪、之后再也不跟")的状态。 */
      var PANEL_GAP = 6, PANEL_MARGIN = 8;
      /* 兜底宽度：只在弹窗还没渲染、量不到布局时用 */
      var PANEL_WIDTH = 344, RST_WIDTH = 330;
      /* 量真实外框。调用方传的 width 只是 CSS 里的**内容宽**，而两个弹窗的盒模型并不一样：
         Shadow DOM 里拿不到官方全局的 box-sizing 复位，.rwrap 是 content-box 且带 12px
         padding → 实宽比常量多 26px，右缘会比按钮多探出 26px（.wrap 没有 padding，
         只多 2px 边框，所以看着是对齐的）。竖直方向同理：maxHeight 约束的是内容盒，
         不扣掉 padding+border，弹窗就会比算出来的空间高出 26px。两边都用实测值。 */
      function measuredBox(wrap, fallbackWidth) {
        /* 宽度用 getBoundingClientRect：和锚点矩形同一个坐标系，页面若带缩放也不会串 */
        var width = 0;
        try { width = wrap.getBoundingClientRect().width; } catch (e) {}
        if (!width) { width = wrap.offsetWidth || fallbackWidth; }
        var extraY = 0;
        try {
          var cs = window.getComputedStyle(wrap);
          var n = function (v) { var f = parseFloat(v); return isFinite(f) ? f : 0; };
          extraY = n(cs.paddingTop) + n(cs.paddingBottom) + n(cs.borderTopWidth) + n(cs.borderBottomWidth);
        } catch (e) {}
        return { width: width, extraY: extraY };
      }
      function placeNear(anchor, wrap, width, minHeight) {
        try {
          if (!wrap || wrap.hidden) { return; }
          var vw = window.innerWidth, vh = window.innerHeight;
          var r = null;
          if (anchor && anchor.getBoundingClientRect) { r = anchor.getBoundingClientRect(); }
          if (!r || (!r.width && !r.height)) { r = { right: vw - 16, top: 56, bottom: 56 }; }   // 按钮还没挂上：退回右上角
          var box = measuredBox(wrap, width);
          var outer = box.width;
          var left = Math.max(PANEL_MARGIN, Math.min(vw - outer - PANEL_MARGIN, r.right - outer));
          /* scrollHeight 是未被 maxHeight 夹过的自然高度：反复重排时判据不会漂 */
          var height = wrap.scrollHeight || wrap.offsetHeight || minHeight || 200;
          var below = vh - r.bottom - PANEL_GAP - PANEL_MARGIN;
          var above = r.top - PANEL_GAP - PANEL_MARGIN;
          /* 优先放下方；下方放不下（或不如上方宽裕）就翻到上方 */
          var useBelow = below >= Math.min(height, minHeight || 200) || below >= above;
          /* 不再把 room 强行抬到 120：按钮贴着视口上下边时那会突破边距，
             让弹窗（连同底部的「重启 dsh / 取消」）跑到视口外面去。
             真正的下限交给下面 maxHeight 的 60。 */
          var room = useBelow ? below : above;
          wrap.style.maxHeight = Math.max(60, room - box.extraY) + 'px';
          wrap.style.left = left + 'px';
          wrap.style.right = 'auto';
          wrap.style.top = (useBelow
            ? r.bottom + PANEL_GAP
            : Math.max(PANEL_MARGIN, r.top - PANEL_GAP - Math.min(height, room))) + 'px';
        } catch (e) {}
      }
      function wireKeyActivation(wrap) {
        wrap.addEventListener("keydown", function (e) {
          if (e.key !== "Enter" && e.key !== " " && e.key !== "Spacebar") { return; }
          var t = e.target;
          if (!t || !t.getAttribute || t.getAttribute("role") !== "button") { return; }
          e.preventDefault();   // Space 默认会滚动页面
          try { t.click(); } catch (e2) {}
        });
      }
      /* 收起更新面板：置位 + 隐藏，状态不动（后台的安装/检查继续跑） */
      function closePanel(refocus) {
        panelClosed = true;
        var w = liveWrap(PANEL_ID, ".wrap");
        if (w) { w.hidden = true; }
        /* 键盘：收起后把焦点还给触发它的那枚按钮。点外部收起的传 false ——
           焦点已经跟着用户点的地方去了，不该抢回来。 */
        if (refocus) { try { var b = document.getElementById(BTN_ID); if (b) { b.focus(); } } catch (e) {} }
      }
      /* 已经建出来且开着的弹窗；重排时不要顺手把它们创建出来 */
      function liveWrap(hostId, sel) {
        var host = document.getElementById(hostId);
        var w = host && host.shadowRoot ? host.shadowRoot.querySelector(sel) : null;
        return w && !w.hidden ? w : null;
      }
      /* 滚动/窗口变化时重排（rAF 合并，避免滚动风暴里反复测量） */
      var relayoutPending = false;
      function relayoutPanels() {
        if (relayoutPending) { return; }
        relayoutPending = true;
        var run = function () {
          relayoutPending = false;
          var rw = liveWrap(RST_PANEL_ID, '.rwrap');
          if (rw) { placeNear(rstBtn, rw, RST_WIDTH, 180); }
          var pw = liveWrap(PANEL_ID, '.wrap');
          if (pw) { placeNear(document.getElementById(BTN_ID), pw, PANEL_WIDTH, 220); syncSb(pw); }
        };
        try { if (typeof requestAnimationFrame === 'function') { requestAnimationFrame(run); return; } } catch (e) {}
        setTimeout(run, 0);
      }
      try {
        window.addEventListener('resize', relayoutPanels);
        /* 面板自己内部滚动（.rows）不影响按钮位置，不必重排；用 composedPath 认出来 */
        window.addEventListener('scroll', function (e) {
          if (e && typeof e.composedPath === 'function') {
            var path = e.composedPath();
            for (var i = 0; i < path.length; i++) {
              var n = path[i];
              if (n && n.id && (n.id === PANEL_ID || n.id === RST_PANEL_ID)) { return; }
            }
          }
          relayoutPanels();
        }, true);
      } catch (e) {}

      /* ---- 面板 UI：挂在 body 的 Shadow DOM（fixed 浮层不能放进 flex 工具栏）---- */
      function panelWrap() {
        if (!alive) { return null; }
        var host = document.getElementById(PANEL_ID);
        if (host && host.shadowRoot) { return host.shadowRoot.querySelector(".wrap"); }
        if (host) { host.remove(); }
        host = document.createElement("div");
        host.id = PANEL_ID;
        document.body.appendChild(host);
        var sr = host.attachShadow({ mode: "open" });
        sr.innerHTML = "<style>" +
          ".wrap{position:fixed;top:56px;right:16px;z-index:2147483000;width:344px;display:flex;" +
          "flex-direction:column;max-height:64vh;overflow:hidden;border-radius:12px;" +
          "border:1px solid var(--dsw-alias-border-l2,rgba(128,128,128,.32));" +
          "background:var(--dsw-alias-bg-base,#1b1d23);color:var(--dsw-alias-label-primary,#e8e9ec);" +
          "box-shadow:0 10px 30px rgba(0,0,0,.34);" +
          "font:13px/1.55 system-ui,-apple-system,\"Microsoft YaHei UI\",sans-serif}" +
          ".wrap[hidden]{display:none}" +
          "[role=\"button\"]:focus-visible{" + FOCUS_RING + "}" +
          ".hd{display:flex;align-items:center;gap:8px;padding:10px 12px;flex:0 0 auto;" +
          "border-bottom:1px solid var(--dsw-alias-border-l2,rgba(128,128,128,.22));" +
          "user-select:none;-webkit-user-select:none}" +
          ".hd b{flex:1;font-size:13px;font-weight:600}" +
          ".x{cursor:pointer;opacity:.55;font-size:17px;line-height:1;padding:0 3px}" +
          ".x:hover{opacity:1}" +
          ".rowswrap{flex:1 1 auto;min-height:0;position:relative;display:flex;flex-direction:column}" +
          /* 列表容器：隐藏原生滚动条（Windows 上会吃掉 17px 行内宽），改用浮层拇指 */
          ".rows{flex:1 1 auto;min-height:0;overflow-y:auto;overflow-x:hidden;scrollbar-width:none;-ms-overflow-style:none}" +
          ".rows::-webkit-scrollbar{width:0;height:0}" +
          /* 浮层滚动条：与对话区那条自绘滚动条同一套观感（currentColor、7px→9px、可拖动） */
          ".sbbar{position:absolute;top:0;right:0;width:12px;height:100%;z-index:2;" +
          "user-select:none;-webkit-user-select:none;touch-action:none}" +
          ".sbbar[hidden]{display:none}" +
          ".sbthumb{position:absolute;right:0;top:0;width:100%;background:transparent}" +
          ".sbthumb::after{content:\"\";position:absolute;top:0;bottom:0;right:2px;width:7px;border-radius:4px;" +
          "background:rgba(128,128,128,.45);background:color-mix(in srgb,currentColor 36%,transparent);" +
          "transition:width .12s,right .12s,background .12s}" +
          ".sbbar:hover .sbthumb::after,.sbthumb.drag::after{right:1px;width:9px;" +
          "background:rgba(128,128,128,.68);background:color-mix(in srgb,currentColor 60%,transparent)}" +
          ".rowwrap{border-bottom:1px solid var(--dsw-alias-border-l2,rgba(128,128,128,.12))}" +
          ".rowwrap:last-child{border-bottom:0}" +
          ".row{display:flex;align-items:center;gap:8px;padding:7px 12px}" +
          ".why{padding:0 12px 8px;font-size:12px;line-height:1.45;opacity:.7;word-break:break-word;white-space:pre-wrap}" +
          /* 「仍要更新」：说明行里唯一的可点元素，样式取自 .recheck（同款描边小按钮） */
          ".forceupd{cursor:pointer;text-decoration:underline;text-underline-offset:2px;opacity:.9}" +
          ".forceupd:hover{opacity:1}" +
          ".dtl{margin-top:4px;padding-top:6px;border-top:1px dashed var(--dsw-alias-border-l2,rgba(128,128,128,.28))}" +
          ".dtxt{font-size:11px;opacity:.62}" +
          /* 自更新命令块：等宽、可整体选中（user-select:all 一次选全），窄面板里自动折行 */
          ".scmd{margin-top:6px;display:flex;align-items:flex-start;gap:8px}" +
          ".scmd code{flex:1 1 auto;min-width:0;font-family:ui-monospace,Consolas,'Courier New',monospace;font-size:11px;" +
          "line-height:1.5;background:var(--dsw-static-neutral-50,rgba(128,128,128,.1));" +
          "border:1px solid var(--dsw-alias-border-l2,rgba(128,128,128,.2));border-radius:6px;padding:6px 8px;" +
          "white-space:pre-wrap;word-break:break-all;user-select:all;opacity:.9}" +
          ".scmd .fbtn{flex:0 0 auto}" +
          ".fbtn{display:inline-block;cursor:pointer;font-size:12px;padding:4px 12px;border-radius:999px;" +
          "border:1px solid var(--dsw-alias-border-l2,rgba(128,128,128,.4))}" +
          ".fbtn:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(128,128,128,.14))}" +
          ".fgo{background:rgba(255,138,0,.22);border-color:rgba(255,138,0,.6);color:#ffb066;font-weight:600}" +
          ".fgo:hover{background:rgba(255,138,0,.32)}" +
          ".nm{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}" +
          ".ver{opacity:.6;font-size:12px;white-space:nowrap;font-variant-numeric:tabular-nums}" +
          /* 定宽 + 居中：4 个汉字 = 4em，左右各 7px；即使将来混入半角字符也保持外观等宽 */
          ".tag{display:inline-flex;align-items:center;justify-content:center;" +
          "box-sizing:border-box;min-width:calc(4em + 14px);padding:1px 0;text-align:center;" +
          "font-variant-numeric:tabular-nums;font-size:11px;border-radius:999px;white-space:nowrap;" +
          "border:1px solid transparent;flex:0 0 auto;cursor:not-allowed}" +
          ".tag.update{background:rgba(255,138,0,.16);color:#f0a35e;border-color:rgba(255,138,0,.32)}" +
          /* 状态类带 tag- 前缀：裸 .restart 是底部提示条的类，标签带它会撞尺寸 */
          ".tag.tag-restart{background:rgba(255,138,0,.16);color:#f0a35e;border-color:rgba(255,138,0,.32)}" +
          ".tag.current{background:rgba(62,207,142,.14);color:#4fbf8b;border-color:rgba(62,207,142,.28)}" +
          ".tag.other{background:rgba(128,128,128,.14);opacity:.85}" +
          ".tag.busy{opacity:.6}" +
          ".tag.error{background:rgba(255,80,80,.14);color:#e07070;border-color:rgba(255,80,80,.28)}" +
          ".tag.clickable{cursor:pointer}" +
          ".tag.clickable:hover{filter:brightness(1.15)}" +
          ".allbtn{cursor:pointer;font-size:12px;padding:2px 9px;border-radius:6px;flex:0 0 auto;" +
          "border:1px solid var(--dsw-alias-border-l2,rgba(128,128,128,.4))}" +
          ".allbtn:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(128,128,128,.14))}" +
          ".allbtn[hidden]{display:none}" +
          ".recheck{cursor:pointer;font-size:12px;padding:2px 9px;border-radius:6px;flex:0 0 auto;" +
          "border:1px solid var(--dsw-alias-border-l2,rgba(128,128,128,.4));opacity:.85}" +
          ".recheck:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(128,128,128,.14));opacity:1}" +
          ".msg{padding:10px 12px;white-space:pre-wrap;word-break:break-word;opacity:.85}" +
          /* Auto review 提醒条：琥珀色，与重启提示同一语义色系（提示而非报错） */
          ".warn{flex:0 0 auto;padding:6px 12px;font-size:12px;line-height:1.5;" +
          "background:rgba(255,138,0,.12);color:#f0a35e;" +
          "border-bottom:1px solid var(--dsw-alias-border-l2,rgba(128,128,128,.18))}" +
          ".restart{flex:0 0 auto;padding:6px 12px;font-size:12px;line-height:1.5;" +
          "background:rgba(62,207,142,.12);color:#4fbf8b;" +
          "border-bottom:1px solid var(--dsw-alias-border-l2,rgba(128,128,128,.18))}" +
          /* 提示栏里的「启用已更新的插件」：橙色 .fbtn.fgo（fgo 现在只给这个按钮用） */
          ".restart .fbtn{margin-left:8px;vertical-align:1px}" +
          ".rnote{margin-top:4px;font-size:11px;line-height:1.45;color:#e07070;opacity:.9}" +
          ".foot{padding:8px 12px;font-size:11px;line-height:1.5;opacity:.6;" +
          "border-top:1px solid var(--dsw-alias-border-l2,rgba(128,128,128,.12))}" +
          "</style><div class=\"wrap\" role=\"dialog\" aria-label=\"插件更新\" tabindex=\"-1\" hidden></div>";
        var wrap = sr.querySelector(".wrap");

        /* 不可拖动：位置完全由 placeNear() 决定（见文件上方的「弹窗定位」）。
           旧版支持拖拽并记忆位置，出现过tr("m3.pinOnceDragged", "拖过一次就再也不跟按钮/不跟滚动")的问题，
           现已整段移除 —— 标题栏也不再显示移动光标。 */

        /* 点击外部收起（捕获段，按下即收） */
        document.addEventListener("pointerdown", function (e) {
          var w = document.getElementById(PANEL_ID);
          if (w !== host) { return; }
          var cur = host.shadowRoot.querySelector(".wrap");
          if (!cur || cur.hidden) { return; }
          if (host.contains(e.target)) { return; }
          var chkBtn = document.getElementById(BTN_ID);
          if (chkBtn && (chkBtn === e.target || chkBtn.contains(e.target))) { return; }
          closePanel();
        }, true);
        document.addEventListener("keydown", function (e) {
          if (e.key !== "Escape") { return; }
          var cur = host.shadowRoot.querySelector(".wrap");
          if (cur && !cur.hidden) { closePanel(true); }
        });

        /* 行内点击委托：有新版本 → 入队；更新中/等待 → 取消；失败 → 重试 */
        wrap.addEventListener("click", function (e) {
          var t = e.target;
          if (!t || !t.classList) { return; }
          if (t.classList.contains("x")) { closePanel(true); return; }
          if (t.classList.contains("recheck")) { if (!checking) { checkNow(); } return; }
          if (t.classList.contains("reverify")) { if (!checking) { checkNow(); } return; }
          if (t.classList.contains("allbtn")) {
            rows.forEach(function (r) { if (r.state === "update" && r.name !== SELF_NAME && queue.indexOf(r.name) < 0 && r.name !== busyName) { enqueue(r.name); } });
            return;
          }
          /* 「仍要更新」：装未成熟的那个版本（默认装的是冷静期内的最高版）。
             显式覆盖才走这条路 —— 装未成熟版本会触发 pnpm 门禁、锁住整个 profile。 */
          if (t.classList.contains("forceupd")) {
            var fn = t.getAttribute("data-n"), fv = t.getAttribute("data-v");
            var frow = fn ? findRow(fn) : null;
            /* 先判能不能入队再设 forceVersion：enqueue 有几条早返路径（正在装它 /
               自更新 / dsh 态），设了不会生效，残留到下次会污染默认策略。 */
            if (frow && fv && fn !== busyName && fn !== SELF_NAME &&
                !(frow.state === "dsh" || meetsDshAll(frow.dshRequirements) === false)) {
              frow.forceVersion = fv;
              enqueue(fn);
            }
            return;
          }
          /* 自更新：只切换命令说明，绝不入队 */
          if (t.classList.contains("self")) {
            var ns = t.getAttribute("data-n");
            if (ns) { selfOpen[ns] = !selfOpen[ns]; paint(); }
            return;
          }
          /* 复制自更新命令：成功把按钮文字临时改成「已复制」 */
          if (t.classList.contains("scopy")) {
            var cmdTxt = t.getAttribute("data-cmd") || "";
            if (cmdTxt) {
              copyText(cmdTxt).then(function () {
                try {
                  t.textContent = tr("m3.copied", "已复制");
                  setTimeout(function () { try { t.textContent = tr("m3.copyCommand", "复制命令"); } catch (e0) {} }, 1500);
                } catch (e1) {}
              }, function () {
                try { t.textContent = tr("m3.copyFailed", "复制失败，请手动选中"); } catch (e2) {}
              });
            }
            return;
          }
          /* 重启提示栏里的「启用已更新的插件」（橙色按钮 .fbtn.fgo） */
          if (t.classList.contains("renable")) { enableUpdated(); return; }
          /* 同栏的「重启 dsh」按钮：复用已有重启确认流程 */
          if (t.classList.contains("rstart")) { onRestartClick(t); return; }
          if (t.classList.contains("act")) {
            var nm = t.getAttribute("data-n");
            if (nm) { enqueue(nm); }
            return;
          }
          if (t.classList.contains("cancel")) {
            var nmc = t.getAttribute("data-n");
            if (nmc && nmc !== busyName) { cancelQueued(nmc); } else { requestCancel(); }
            return;
          }
          if (t.classList.contains("retry")) {
            var nm2 = t.getAttribute("data-n");
            checkOne(nm2);
          }
        });

        wireKeyActivation(wrap);

        /* 状态 → 行渲染订阅 */
        listeners.push(function () { paint(); });
        return wrap;
      }

      function checkOne(name) {
        for (var i = 0; i < rows.length; i++) {
          if (rows[i].name === name) {
            var cur = rows[i];
            cur.state = "checking"; cur.why = "";
            emit();
            fetchLatest(name).then(function (v) {
              var r = null;
              for (var j = 0; j < rows.length; j++) { if (rows[j].name === name) { r = rows[j]; break; } }
              if (!r) { return; }
              r.latest = v && v.version ? v.version : "";
              r.requiresDsh = (v && v.requiresDsh) || "";
              r.dshRequirements = (v && v.dshRequirements) || [];
              r.publishedAt = v && v.publishedAt ? v.publishedAt : undefined;
              r.newestVersion = v && v.newestVersion ? v.newestVersion : "";
              r.newestPublishedAt = v && v.newestPublishedAt ? v.newestPublishedAt : undefined;
              r.hasMatureAlternative = !!(v && v.hasMatureAlternative);
              r.noMature = !!(v && v.noMature);
              r.channelFiltered = !!(v && v.channelFiltered);
              r.channelVersion = (v && v.channelVersion) || "";
              r.channelName = (v && v.channelName) || "";
              r.state = newerState(r.latest, r.dshRequirements, r.version);
              emit();
            }).catch(function (e) {
              setRow(name, e && e.notFound ? { state: notFoundState(cur), why: String(e.message) } : { state: "error", why: String(e && e.message || e) });
            });
            return;
          }
        }
      }

      /* 标签文案统一成 4 个汉字：汉字是方块字（≈1em），等字数即等宽，
         标签宽度天然对齐；不要混拉丁/数字/空格/省略号 —— 比例字体下它们不是半格，
         补空格也补不齐（空格本身也是比例宽度）。CSS 另有 min-width 兜底。 */
      var TAG_TEXT = {
        checking: tr("m3.comparing", "正在比对"), current: tr("m3.upToDate", "已是最新"), update: tr("m3.hasNewer", "有新版本"), dsh: tr("m3.versionMismatch", "版本不符"),
        local: tr("m3.localLinked", "本地链接"), remote: tr("m3.repoDirect", "仓库直装"), unknown: tr("m3.cannotCompare", "无法比对"), error: tr("m3.checkFailed", "检查失败"), queuing: tr("m3.waitingUpdate", "等待更新"),
        busy: tr("m3.updating", "正在更新"), unchanged: tr("m3.deferred", "暂缓更新"), unconfirmed: tr("m3.unconfirmed", "未能确认"), fail: tr("m3.updateFailed", "更新失败"),
        restart: tr("m3.afterRestart2", "重启生效")
      };
      /* 等宽前提：标签必须是 4 个汉字（汉字是方块字，等字数即等宽）。
         改文案时破例就吭声 —— 标签会因此参差，或需要同步调 .tag 的 min-width。 */
      try {
        var oddTags = [];
        for (var tagKey in TAG_TEXT) {
          if (!/^[\u4e00-\u9fff]{4}$/.test(TAG_TEXT[tagKey])) { oddTags.push(tagKey + "=" + TAG_TEXT[tagKey]); }
        }
        if (!/^[\u4e00-\u9fff]{4}$/.test(tr("m3.manualUpdate", "手动更新"))) { oddTags.push(tr("m3.selfManual", "self=手动更新")); }
        if (oddTags.length > 0) {
          console.warn("[dsh-ui-tweaks:" + BUILD + "] 标签不是 4 个汉字，等宽排版会受影响：" + oddTags.join("、"));
        }
      } catch (e0) {}

      /* engines.dsh 原样比较符（如 ">=0.2.3-alpha.2"）；展示时不要和「≥」重复 */
      function dshRequirementText(req) {
        var s = String(req || "").trim();
        if (!s) { return tr("m3.needHigherDsh", "需要 DSH 更高版本"); }
        var clauses = parseDshClauses(s);
        if (!clauses) { return tr("m3.needDsh", "需要 DSH ") + s; }
        var sym = { ">=": "≥", ">": ">", "<=": "≤", "<": "<", "=": "=" };
        var parts = [];
        for (var i = 0; i < clauses.length; i++) { parts.push((sym[clauses[i].op] || "") + clauses[i].ver); }
        return tr("m3.needDsh", "需要 DSH ") + parts.join("，");
      }
      function tagHtml(r) {
        var cls = "tag other", act = "", title = "";
        /* 自更新：不能走 installBundle（HMR 下必拒）更不能走 removeBundle（会把自己卸掉），
           标签只负责展开「手动更新命令」，点击不触发任何安装/卸载。 */
        if (isSelfRow(r) && (r.state === "update")) {
          return "<span class=\"tag update self clickable\" data-n=\"" + esc(r.name) + "\"" + KBD +
            " title=\"" + tr("m3.selfUpdateTitle", "本插件不能从面板自更新：更新会先卸载自己，安装流程会中断。点击查看手动更新命令") + "\"><span>" + tr("m3.manualUpdateSpan", "手动更新") + "</span>";
        }
        if (r.state === "update") { cls = "tag update act clickable"; act = " data-n=\"" + esc(r.name) + "\""; title = " title=\"点击更新到最新版\""; }
        else if (r.state === "restart") { cls = "tag tag-restart"; title = " title=\"" + esc(r.why || tr("m3.afterRestart", "重启后生效")) + "\""; }
        else if (r.state === "current") { cls = "tag current"; }
        /* 兼容门禁：悬停才说清「需要 DSH ≥ x」，标签本身不可点 */
        else if (r.state === "dsh") { cls = "tag error"; title = " title=\"" + esc(dshRequirementText(r.requiresDsh)) + "，请先升级 dsh 再更新\""; }
        else if (r.state === "error") { cls = "tag error retry clickable"; act = " data-n=\"" + esc(r.name) + "\""; title = " title=\"" + esc(r.why || tr("m3.checkFailed", "检查失败")) + "（点击重查）\""; }
        else if (r.state === "local") { title = " title=\"" + esc(r.src || r.why || tr("m3.localDirect", "本地直装")) + "；没有可比的 registry 版本\""; }
        else if (r.state === "remote") { title = " title=\"" + esc(r.src || r.why || tr("m3.gitDirect", "Git/URL 直装")) + "；没有可比的 registry 版本\""; }
        else if (r.state === "unknown") { title = " title=\"" + esc(r.why || tr("m3.noInstalledVersion", "插件清单未提供已装版本")) + "，因此无法与 registry 比对\""; }
        else if (r.state === "queuing") { cls = "tag other cancel clickable"; act = " data-n=\"" + esc(r.name) + "\""; title = " title=\"点击取消排队\""; }
        else if (r.state === "busy") { cls = "tag other cancel clickable"; act = " data-n=\"" + esc(r.name) + "\""; title = " title=\"" + esc(r.why ? r.why + "；" : "") + "点击取消本次更新\""; }
        else if (r.state === "fail") { cls = "tag error act clickable"; act = " data-n=\"" + esc(r.name) + "\""; title = " title=\"" + esc(r.why || tr("m3.updateFailed", "更新失败")) + (r.tech ? "（" + esc(r.tech) + "）" : "") + "（点击重试）\""; }
        else if (r.state === "unchanged") { cls = "tag update act clickable"; act = " data-n=\"" + esc(r.name) + "\""; title = " title=\"" + esc(r.why || "") + "（点击重试）\""; }
        else if (r.state === "unconfirmed") { cls = "tag other reverify clickable"; title = " title=\"" + esc(r.why || "") + "（点击重查）\""; }
        var html = "<span class=\"" + cls + "\"" + act + title + (cls.indexOf("clickable") >= 0 ? KBD : "") + ">" + esc(TAG_TEXT[r.state] || tr("m3.notCompared", "尚未比对")) + "</span>";
        return html;
      }
      /* ---- 「自动审查」访问模式提示（只提示，不改任何设置）--------------------
         两件事都跟这个模式有关，所以合成一条提醒：
         ① DSH 0.2.0-rc.2 的已知缺陷：访问模式为 auto 的会话会让 permissionPresets 服务在
            热重载（装/更新插件就会触发）时构造失败 —— 表现是装插件报一长串错、助手侧也随之
            一连串报错，且要重启客户端才恢复。
         ② 该模式对每次工具调用还有一道「调用前审查」，审查服务不可用或限流时这次调用会被
            直接拒绝、工具体不执行（文案形如 Auto review of tool "…" failed）。
         0.2.1-rc.2 复核（2026-10-18）：预设标识仍是 AUTO_PRESET = "auto"（界面改叫
         「自动审查」，判定串 currentValue === "auto" 不受影响）；旧缺陷的 throw 仍在，
         但 auto-review 集成新增了卸载时的会话迁移（先把 auto 会话改成 danger-full-access
         再退出），触发窗口已收窄。这里只读当前是否有这种会话，用来提醒用户先切走。
         读法同官方权限面板：sessions 列表 → binding(id).session → permissions 投影。
         拿不到服务/投影（老版本 dsh、会话未驻留）就返回 false，宁可不提示也不误报。 */
      function hasAutoReviewSession() {
        try {
          var svc = (ctx && typeof ctx.get === "function") ? ctx.get("sessions") : null;
          if (!svc) { svc = pickService(null, "sessions"); }
          var store = svc && svc.list;
          if (!svc || !store || typeof store.getSnapshot !== "function" || typeof svc.binding !== "function") { return false; }
          var snap = store.getSnapshot() || {};
          var ids = snap.ids || [];
          for (var i = 0; i < ids.length; i++) {
            var live = null;
            try { live = svc.binding(ids[i]); } catch (e0) { live = null; }
            var sess = live && live.session;
            var face = sess && sess.projections && typeof sess.projections.faceOf === "function"
              ? sess.projections.faceOf("permissions") : null;
            var val = face && typeof face.getSnapshot === "function" ? face.getSnapshot() : null;
            if (val && val.currentValue === "auto") { return true; }
          }
        } catch (e) {}
        return false;
      }
      function accessModeBar() {
        if (!hasAutoReviewSession()) { return ""; }
        return "<div class=\"warn\">" + tr("m3.autoReviewWarning", "⚠ 有会话在用「自动审查」：装/更新插件容易失败，工具调用也可能被审查拦掉。建议先切「工作区内修改」，装完再切回。") + "</div>";
      }

      /* ---- 浮层滚动条（更新面板）-----------------------------------------------
       * 原生滚动条会在 Windows 上占掉列表 17px 的宽，把每一行往里挤；这里隐藏原生条，
       * 只在内容右缘画一条拇指（绝对定位、不参与布局）。
       * **抄对话区那条自绘滚动条的观感与手感**（模块 2，A/B 实测过的实现）：
       *   · 视觉：默认 `color-mix(currentColor 32%)`、悬停/拖动时加宽到 9px、55%；
       *     不自动隐藏（常驻半透明，一眼看得出还能滚）。
       *   · 拖动：PointerCapture + 按下点偏移（不是「拇指中心跳过来」），
       *     点轨道时先把拇指中心移到点击处再顺势进入拖动；pointermove 同步写
       *     scrollTop，scroll 事件回纠几何；轨道上滚轮转发给真容器。
       * 面板是 Shadow DOM 浮层：事件只挂在面板内部节点，不监听 document。 */
      var SB_THUMB_MIN = 28;
      function sbParts(wrap) {
        var sc = wrap && wrap.querySelector(".rows");
        var bar = wrap && wrap.querySelector(".sbbar");
        var th = bar && bar.querySelector(".sbthumb");
        return sc && bar && th ? { sc: sc, bar: bar, th: th } : null;
      }
      /* 几何：高 = 轨道 × 可见比，位置 = scrollTop / 可滚动范围。
         注意别用 bar.clientHeight 量轨道高：`hidden` 时它是 0，会把自己永久锁在隐藏。
         轨道与滚动容器同高（都填满 .rowswrap），用视口高即可。 */
      function syncSb(wrap) {
        var p = sbParts(wrap);
        if (!p) { return; }
        var viewH = p.sc.clientHeight;
        var range = p.sc.scrollHeight - viewH;
        if (range <= 0 || viewH <= 0) { p.bar.hidden = true; return; }
        p.bar.hidden = false;
        var barH = viewH;
        var h = Math.round(barH * viewH / p.sc.scrollHeight);
        if (h < SB_THUMB_MIN) { h = SB_THUMB_MIN; }
        if (h > barH) { h = barH; }
        var maxTop = barH - h;
        var top = maxTop > 0 ? Math.round(maxTop * p.sc.scrollTop / range) : 0;
        if (top < 0) { top = 0; }
        if (top > maxTop) { top = maxTop; }
        if (p.th.style.height !== h + "px") { p.th.style.height = h + "px"; }
        if (p.th.style.top !== top + "px") { p.th.style.top = top + "px"; }
      }
      function bindSb(wrap) {
        var p = sbParts(wrap);
        if (!p || p.bar.__sbBound) { return; }
        p.bar.__sbBound = true;
        var sc = p.sc, bar = p.bar, th = p.th;
        var drag = null;
        sc.addEventListener("scroll", function () { syncSb(wrap); }, { passive: true });
        bar.addEventListener("pointerdown", function (e) {
          if (e.button !== undefined && e.button !== 0) { return; }
          var range = sc.scrollHeight - sc.clientHeight;
          var barH = sc.clientHeight;
          if (range <= 0 || barH <= 0) { return; }
          syncSb(wrap);
          var barRect = bar.getBoundingClientRect();
          var thRect = th.getBoundingClientRect();
          if (e.clientY >= thRect.top && e.clientY <= thRect.bottom) {
            /* 按在拇指上：保持按下点与拇指顶部的偏移 */
            drag = { offsetY: e.clientY - thRect.top, barRect: barRect };
          } else {
            /* 按在轨道上：先把拇指中心挪到点击处，再顺势进入拖动 */
            var h = th.offsetHeight || SB_THUMB_MIN;
            var maxTop = Math.max(0, barH - h);
            var top0 = Math.round(e.clientY - barRect.top - h / 2);
            if (top0 < 0) { top0 = 0; }
            if (top0 > maxTop) { top0 = maxTop; }
            sc.scrollTop = maxTop > 0 ? top0 / maxTop * range : 0;
            syncSb(wrap);
            thRect = th.getBoundingClientRect();
            drag = { offsetY: e.clientY - thRect.top, barRect: barRect };
          }
          th.classList.add("drag");
          try { bar.setPointerCapture(e.pointerId); } catch (e0) {}
          e.preventDefault();
        });
        bar.addEventListener("pointermove", function (e) {
          if (!drag) { return; }
          var range = sc.scrollHeight - sc.clientHeight;
          var barH = sc.clientHeight;
          var h = th.offsetHeight || SB_THUMB_MIN;
          var maxTop = Math.max(0, barH - h);
          var top = e.clientY - drag.barRect.top - drag.offsetY;
          if (top < 0) { top = 0; }
          if (top > maxTop) { top = maxTop; }
          sc.scrollTop = maxTop > 0 ? top / maxTop * range : 0;
          syncSb(wrap);
          e.preventDefault();
        });
        function release(e) {
          if (!drag) { return; }
          drag = null;
          th.classList.remove("drag");
          try { bar.releasePointerCapture(e.pointerId); } catch (e0) {}
        }
        bar.addEventListener("pointerup", release);
        bar.addEventListener("pointercancel", release);
        /* 指针压在条上时，滚轮转发给真容器（条是覆盖层，不是滚动容器本身） */
        bar.addEventListener("wheel", function (e) {
          e.preventDefault();
          sc.scrollTop += e.deltaY;
          syncSb(wrap);
        }, { passive: false });
        syncSb(wrap);
      }

      function paint() {
        if (!alive) { return; }
        var wrap = panelWrap();
        if (!wrap) { return; }
        var upd = 0;
        /* 有成功更新就常驻提示：装到盘上的是新代码，运行中的还是旧的，
           不重启（桌面端）/不重启 dsh 并强刷（web 端）就不会生效。 */
        function restartBar() {
          var pending = pendingEnableNames();
          if (!updatedCount && !pending.length) { return ""; }
          /* 更新结果分两种：applied = 已生效（0.3 起多数是热重载），不该再催重启；
             只有 application=restart-required 的才说「需重启后生效」并列出原因。 */
          var restartNames = pendingRestartNames();
          var head = "";
          if (updatedCount) {
            head = restartNames.length
              ? tr("m3.updatedN", "已更新 ") + updatedCount + tr("m3.updatedN2", " 个插件，其中 ") + restartNames.length + tr("m3.updatedN3", " 个需重启后生效")
              : tr("m3.updatedN", "已更新 ") + updatedCount + tr("m3.updatedActive", " 个插件，已生效");
            if (pending.length) { head += "；" + pending.length + tr("m3.stillDisabled", " 个仍是关闭状态"); }
          }
          var btn = pending.length
            ? "<span class=\"fbtn fgo renable\"" + KBD + " title=\"调用插件管理器的 setBundleEnabled，逐个打开这次更新过、但仍是关闭的插件\">" +
              (enableStage === "running" ? tr("m3.enabling", "正在启用 …") : tr("m3.enablingUpdated", "启用已更新的 ") + pending.length + tr("m3.plugins", " 个插件")) + "</span>"
            : "";
          /* 需重启生效的更新：给一枚「重启 dsh」按钮，走已有的重启确认流程 */
          var restartBtn = restartNames.length
            ? "<span class=\"fbtn fgo rstart\"" + KBD + " title=\"" + esc(tr("m3.restartNowTitle", "重启 dsh 使已更新的插件生效")) + "\">" +
              esc(tr("m3.restartNow", "重启 dsh")) + "</span>"
            : "";
          var note = "";
          if (enableNote) { note += "<div class=\"rnote\">" + esc(enableNote) + "</div>"; }
          if (restartNames.length) {
            var lines = [];
            for (var i = 0; i < restartNames.length; i++) {
              var rn = restartNames[i];
              var rr = updatedRestartReasons[rn];
              lines.push(rn + (rr ? "：" + restartReasonText(rr) : ""));
            }
            note += "<div class=\"rnote\">" + esc(lines.join("；")) + "</div>";
          }
          return "<div class=\"restart\">" + head + btn + restartBtn + note + "</div>";
        }
        var selfUpd = false;
        rows.forEach(function (r) {
          /* 自更新：不参与「全部更新」计数（不能自动执行），单独提示。
             update 算 —— 对 CLI 来说精确版本号会自动写豁免。 */
          if (isSelfRow(r) && (r.state === "update")) { selfUpd = true; return; }
          if (r.state !== "update") { return; }
          upd++;
        });
        var allBtn = upd ? "<span class=\"allbtn\"" + KBD + ">" + tr("m3.updateAll", "全部更新") + "（" + upd + "）</span>" : "<span class=\"allbtn\" hidden></span>";
        var body;
        if (!rows.length) {
          body = "<div class=\"msg\">" + (checking ? tr("m3.readingInventory", "正在读取插件清单…") : tr("m3.clickRecheck", "点上方「重新检查」开始比对")) + "</div>";
        } else {
          body = rows.map(function (r) {
            var selfRow = isSelfRow(r);
            var showLatest = r.state === "update" || r.state === "dsh" || r.state === "unchanged" || r.state === "fail";
            var ver = r.latest && showLatest ? r.version + " → " + r.latest : r.version;
            var why = r.why;
            /* 冷静期提示：更新目标是发布未满 24h 的版本 —— 照常可装（精确版本 spec
               安装时 pnpm 自动豁免门禁），但明说「冷静期中」，别让用户以为版本很稳 */
            var cooling = r.state === "update" && r.publishedAt && !isReleaseMature(r.publishedAt);
            /* 自更新的提示统一走展开块（避免与底部说明重复）；其它状态（检查失败等）
               仍保留 why，别把诊断信息吞掉 */
            var selfHint = selfRow && (r.state === "update");
            /* 选版本说明（DSH 0.4.0+ 双候选）：默认装的是已过冷静期的最高版本，
               如果还有更新的版本在冷静期，给一个「强制更新」入口（点击装未成熟版）。
               为什么默认不装未成熟版：pnpm 门禁校验整个 lockfile，一条未成熟条目
               会让整个 profile 的 install/remove 全部失败。 */
            var pickNote = "";
            /* 判定不依赖 r.state：已装版本正好等于成熟版时 newerState 会判「已是最新」，
               但确实还有未成熟的新版 —— 那时也必须提示，否则用户以为没有更新。 */
            if (r.hasMatureAlternative && hasImmatureNewer(r)) {
              pickNote = "<div class=\"why\">" +
                esc(tr("m3.coolingNewer", "已选冷静期内的 {v}；最新版 {nv} 还在冷静期，装它会锁住整个 profile。", { v: r.latest, nv: r.newestVersion })) +
                " <span class=\"forceupd\"" + KBD + " data-n=\"" + esc(r.name) + "\" data-v=\"" + esc(r.newestVersion) + "\">" +
                esc(tr("m3.forceUpdate", "仍要更新")) + "</span></div>";
            } else if (r.state === "update" && r.noMature) {
              pickNote = "<div class=\"why\">" +
                esc(tr("m3.immatureOnlyHint", "只有未成熟版本 {v}（发布未满 24h），装它会触发门禁", { v: r.latest })) + "</div>";
            }
            /* 渠道限制：插件有更高版本，但它要求高于当前渠道基准的 DSH（如 stable 用户
               看到要求 0.4.1-alpha.1 的 alpha 版）。这时选的是渠道内能用的最高版，
               说明一句，别让用户以为「为什么官方页能看到更高版本」。 */
            if (!pickNote && r.channelFiltered && r.channelVersion) {
              pickNote = "<div class=\"why\">" +
                esc(tr("m3.channelFiltered", "已按 {ch} 渠道限制选版（DSH ≤ {cv}）；更高版本要求更新的 DSH。", { ch: r.channelName || tr("m3.channelStable", "stable"), cv: r.channelVersion })) +
                "</div>";
            }
            var sub = why && !selfHint && (r.state === "fail" || r.state === "unchanged" || r.state === "unconfirmed" || r.state === "error" || r.state === "restart")
               ? "<div class=\"why\">" + esc(why) + "</div>"
               : (pickNote || (cooling ? "<div class=\"why\">" + esc(tr("m3.coolingHint", "冷静期中，安装时会自动豁免门禁")) + "</div>" : ""));
            var dtl = "";
            /* 自更新说明：点「手动更新」展开，给一条可直接复制的 CLI 命令。
               命令写进 data-cmd（esc 已转义引号），复制按钮不触发任何安装/卸载。
               命令里的绝对路径是**本机 host 运行时算的**（process.execPath → 客户端安装目录），
               不在包里硬编码：每个用户看到的是他自己机器上的路径。 */
            if (selfRow && r.state === "update" && selfOpen[r.name]) {
              var cmd = selfUpdateCommand(r);
              /* host 还没重启（0.2.3 前的路由没有 selfUpdate）或找不到客户端 CLI 时，
                 命令里会是 <客户端安装目录> 占位 —— 明确告诉用户要替换 */
              var selfInfo = selfUpdateInfo || {};
              var needPath = (selfInfo.desktop || isDesktop) && !(typeof selfInfo.cli === "string" && selfInfo.cli);
              var pathHint = needPath
                ? "<div class=\"dtxt\">" + tr("m3.pathNote1", "命令里的 &lt;客户端安装目录&gt; 请换成实际安装路径；重启客户端后会自动带上完整路径。") + "</div>"
                : "<div class=\"dtxt\">" + tr("m3.pathNote2", "命令里的路径按你本机客户端的安装位置自动生成。") + "</div>";
              dtl = "<div class=\"why dtl\">" +
                "<div class=\"dtxt\">" + tr("m3.selfUpdateNote", "本插件不能从面板自更新：更新会先卸载自己，面板随之中止，第二步装不回来。请直接在终端执行下面的命令（不需要先卸载任何东西）。") + "</div>" +
                "<div class=\"scmd\"><code>" + esc(cmd) + "</code>" +
                "<span class=\"fbtn scopy\" data-cmd=\"" + esc(cmd) + "\"" + KBD + ">" + tr("m3.copyCommand", "复制命令") + "</span></div>" +
                pathHint +
                "<div class=\"dtxt\">" + tr("m3.afterInstall", "装完") + (isDesktop ? tr("m3.restartClient", "重启客户端") : tr("m3.restartDshRefresh", "重启 dsh 并刷新页面")) + tr("m3.takeEffect", "生效。") + "</div></div>";
            }
            return "<div class=\"rowwrap\"><div class=\"row\">" +
              "<span class=\"nm\" title=\"" + esc(r.name) + "\">" + esc(r.name) + "</span>" +
              "<span class=\"ver\" title=\"" + esc(ver) + "\">" + esc(ver) + "</span>" +
              tagHtml(r) + "</div>" + sub + dtl + "</div>";
          }).join("");
        }
        var countText = tr("m3.title", "插件更新检查");
        if (rows.length) {
          if (upd && selfUpd) { countText = upd + tr("m3.nNewerSelf", " 个插件有新版本，本插件需手动更新"); }
          else if (upd) { countText = upd + tr("m3.nNewer", " 个插件有新版本"); }
          else if (selfUpd) { countText = tr("m3.selfNewer", "本插件有新版本，需手动更新"); }
        }
        /* 供应链门禁预检（check-policy）：整个 profile 被未满 24h 的条目卡住时，
           在面板顶部直接说清「谁卡的、何时解除」——不要让用户先点一次更新、
           等 pnpm 跑完才看到报错（那个报错跟他要更新的包无关）。 */
        function policyBar() {
          if (!policyState || !policyState.blocked) { return ""; }
          var parts = [];
          for (var i = 0; i < policyState.blockers.length; i++) {
            var b = policyState.blockers[i];
            parts.push(b.name + "@" + b.version + "（" + tr("m3.policyReady", "解除于 ") + formatLocalTime(b.readyAt) + "）");
          }
          return "<div class=\"warn\">" +
            tr("m3.policyBlocked", "⚠ 整个 profile 被门禁卡住：以下包发布未满 24 小时，期间无法安装/更新/卸载（跟你要更新的包无关）：") +
            "<br>" + esc(parts.join("、")) + "</div>";
        }
        var html = "<div class=\"hd\"><b>" + tr("m3.titleShort", "插件更新") + " · " + (busyName ? tr("m3.updating", "正在更新") + " " + esc(busyName) + " …" : (checking ? tr("m3.checking", "检查中…") : countText)) + "</b>" +
          "<span class=\"recheck\"" + KBD + " title=\"" + tr("m3.recheckTitle", "重新读取插件清单并比对 registry") + "\">" + tr("m3.recheck", "重新检查") + "</span>" + allBtn +
          "<span class=\"x\"" + KBD + " title=\"关闭\" aria-label=\"关闭\">×</span></div>" + policyBar() + restartBar() + accessModeBar() +
          "<div class=\"rowswrap\"><div class=\"rows\">" + body + "</div>" +
          "<div class=\"sbbar\" aria-hidden=\"true\"><div class=\"sbthumb\"></div></div></div>" +
          /* 面板脚注：把「只查第三方」这条口径写在明处（plugin-manager 同款一句） */
          "<div class=\"foot\">" + tr("m3.thirdPartyOnly", "官方 @deepseek-ai/ 连接器包也一并检查；更新失败时去官方插件页手动装。") + "</div>";
        if (wrap.innerHTML !== html) {
          var keep = wrap.querySelector(".rows");
          var st = keep ? keep.scrollTop : 0;
          wrap.innerHTML = html;
          var nk = wrap.querySelector(".rows");
          if (nk && st) { nk.scrollTop = st; }
        }
        /* 收起状态下只更新内容，不把它弹回来 —— 显示由「打开」路径负责 */
        if (!panelClosed) {
          wrap.hidden = false;
          /* 位置只有一个来源：那枚「检查更新」按钮（不可拖动） */
          placeNear(document.getElementById(BTN_ID), wrap, PANEL_WIDTH, 220);
          /* 浮层滚动条：先绑事件（innerHTML 换过就重绑），再按当前高度画拇指 */
          bindSb(wrap);
          syncSb(wrap);
        }
      }

      /* ---- 更新按钮：插件页工具栏 + 对话页右侧按钮组 ---------------------------
         · 插件页（列表）：工具栏没有插槽（扩展点只有 plugins.detail.* / plugins.item /
           plugins.bundle.config 这些），只能找 DOM：[data-plugin-panel] 里的
           [data-plugin-toolbar]，插在官方「刷新」按钮之前。
         · 对话页：官方槽位 conversation.session.header.utilities（标题栏右侧按钮组），
           由插槽渲染 React 组件（RestartHeaderButton），不再手插 DOM。
         · 样式：两处都用官方 Button 的类名（从「刷新」反推；冷启动从 CSSOM 取同样的
           一组），尺寸 / 圆角 / 描边全交给官方 CSS，不写任何像素值。
         · 文案：重启按钮统一为「重启」（列表页另有「检查更新」）。
         React 重渲染会抹掉列表页的手插节点，MO + 轮询兜底补挂。---- */
      var BOX_ID = 'dshuiw-list-actions';
      var LIST_CSS_ID = 'dshuiw-list-actions-css';
      var HDR_RBTN_ID = 'dshuiw-restart-header-btn';
      function ensureListCss() {
        /* 已有旧节点也要重写：客户端热重载（HMR）时旧 <style> 还留在 head 里，
           早退会一直沿用旧内容（新按钮的样式整段不生效）。 */
        var st = document.getElementById(LIST_CSS_ID);
        if (!st) {
          st = document.createElement('style');
          st.id = LIST_CSS_ID;
          try { document.head.appendChild(st); } catch (e) {}
        }
        st.textContent =
          '#' + BOX_ID + '{align-self:center;display:flex;align-items:center}' +
          /* 新版工具栏：box 用 insertBefore 插在「刷新」之前，**不能再 margin-left:auto**
             （auto 会把它推到最右，跑到「添加插件」后面去）。
             旧版标题行没有工具栏语义，才需要 auto 靠右。 */
          '#' + BOX_ID + '[data-seat="list"]:not([data-official="1"]){margin-left:auto}' +
          '#' + BOX_ID + '[data-seat="list"][data-official="1"]{gap:var(--plugin-header-action-gap,8px)}' +
          '#' + BOX_ID + '[data-seat="list"]:not([data-official="1"]){gap:8px}' +
          /* 按钮的尺寸/圆角/内边距**完全交给官方 Button 类名**（见 officialButtonClass）。
             这里只补两件官方类名管不到的事：
               ① 重启按钮的危险色（官方 outline 默认是 label-primary）
               ② 键盘焦点环（运行时插入的 DOM，官方焦点样式靠 :focus-visible 全局规则） */
          '#' + BOX_ID + '[data-seat="list"] #' + RBTN_ID +
          '{color:var(--dsw-alias-label-danger,#e07070)}' +
          '#' + BOX_ID + ' button:focus-visible{' + FOCUS_RING + '}' +
          /* 对话页槽位里的按钮：同样只补危险色与焦点环（id 选择器足以压过官方类色） */
          '#' + HDR_RBTN_ID + '{color:var(--dsw-alias-label-danger,#e07070)}' +
          '#' + HDR_RBTN_ID + ':focus-visible{' + FOCUS_RING + '}';
      }
      /* 「已安装」标题行；不在这个页面（或官方改了结构）时返回 null，按钮就不挂 */
      function findSeat() {
        /* 新版插件页（2026-12 起）工具栏是 `div[data-plugin-toolbar]`，
           里面依次是「刷新」和「添加插件」；旧版的
           `[data-plugin-group="bundles"]` 标题行已经不存在。
           两条都试：优先新版工具栏（插在「刷新」之前），退回旧版标题行。 */
        var panel = document.querySelector('[data-plugin-panel]');
        if (!panel) { return null; }
        var toolbar = panel.querySelector('[data-plugin-toolbar]');
        if (toolbar instanceof HTMLElement) { return toolbar; }
        var group = panel.querySelector('[data-plugin-group="bundles"]');
        var head = group ? group.firstElementChild : null;
        return head instanceof HTMLElement ? head : null;
      }

      /* 拼出官方 Button 的类名。

         dsh-client-ui-primitives 的 Button 是这么算 className 的：
           className = clsx(Button_module_css_default.button,
                            Button_module_css_default[variant],
                            Button_module_css_default[size],
                            className)
         官方 CSS（Button.module.css）：
           .<prefix>_button  基础：border-radius / padding 0 14px / font 14px / inline-flex
           .<prefix>_sm      height:28px; padding:0 10px; font-size:12px; line-height:18px
           .<prefix>_outline box-shadow:inset 0 0 0 0.5px border-l3; background:0 0
           .<prefix>_primary background:var(--dsw-alias-button-primary-fill) ← 灰色实心块
         所以「刷新」= button + outline + sm，**绝不能带 primary**（那才是灰底）。

         我们只要从「刷新」的 className 里认出这个 prefix，就能拼出同样一套，
         既对齐样式，又不用读计算样式或抄任何像素值。
         认不出（官方改版换了命名）就返回空串，调用方退回自绘样式。 */
      var BTN_PREFIX_RE = /(?:^|\s)([A-Za-z0-9_]+)_button(?=\s|$)/;
      function officialButtonClass(refBtn) {
        var cls = refBtn ? String(refBtn.className || "") : "";
        if (!cls) { return ""; }
        var m = BTN_PREFIX_RE.exec(cls);
        if (!m) { return ""; }
        var prefix = m[1];
        /* 校验：这个 prefix 下 outline / sm 都得存在、且**不能有 primary**
           （有 primary 说明参考按钮不是 outline 变体，拼出来的会是灰底实心）。 */
        var has = function (suffix) {
          return (" " + cls + " ").indexOf(" " + prefix + "_" + suffix + " ") >= 0;
        };
        if (!has("outline") || !has("sm") || has("primary")) { return ""; }
        /* **必须把参考按钮上的页面类名一起带上**。

           实测：只拼 O0EOaW_button/outline/sm 时，算出来是 28px 高、10px 内边距、12px 字号；
           而「刷新」实际是 32px / 12px / 13px / 圆角 12px。
           原因是插件页还有一条页面级规则覆盖了 sm：
             .V7pFBG_addButton, .V7pFBG_addPrimary, .V7pFBG_addMore {
               border-radius: var(--dsw-radius-md); height:32px;
               padding:0 12px; font-size:13px; line-height:20px;
             }
           少了这个类，尺寸就退回 sm 档。

           这里不抄它的数值，只把「参考按钮上除官方三件套以外的类名」原样带过来 ——
           那是同一个官方组件在同一页面里的完整类名集合，语义正确且不会随官方改版漂移。 */
        var extras = [];
        var parts = cls.split(/\s+/);
        for (var pi = 0; pi < parts.length; pi++) {
          var p = parts[pi];
          if (!p) { continue; }
          if (p === prefix + "_button" || p === prefix + "_outline" || p === prefix + "_sm") { continue; }
          extras.push(p);
        }
        var base = prefix + "_button " + prefix + "_outline " + prefix + "_sm";
        return extras.length ? (base + " " + extras.join(" ")) : base;
      }
      /* 从 CSSOM 反推同样的官方类名组合（对话页冷启动、还没打开过插件页时用）：
         · 官方 Button 的 CSS Module 里有同一前缀下的 `_button` / `_outline` / `_sm`
         · 插件页给工具栏按钮的尺寸覆盖是 `_addButton`
         只读类名、不抄数值；找不到就返回空串。 */
      function officialClassFromStyleSheets() {
        try {
          var seen = {};          // prefix → { button, outline, sm }
          var pageCls = "";
          /* 页面级类名的候选（只在找不到插件页专属样式表时兜底用）：
             必须同一条规则里还带 `_addPrimary`（插件页 addButton/addPrimary/addMore 共规则），
             不能随便抓一个 `_addButton` —— settings-models 里也有 `_addButton`（36px 大按钮）。 */
          var looseCandidates = [];
          function scanRules(rules, mode) {
            if (!rules) { return; }
            for (var i = 0; i < rules.length; i++) {
              var rule = rules[i];
              var sel = rule && rule.selectorText;
              if (typeof sel === "string") {
                if (mode === "page") {
                  var ma = /\.([A-Za-z0-9_-]+_addButton)\b/.exec(sel);
                  if (ma) { pageCls = ma[1]; }
                } else {
                  var re = /\.([A-Za-z0-9_-]+)_(button|outline|sm)\b/g;
                  var m;
                  while ((m = re.exec(sel))) {
                    var hit = seen[m[1]] || (seen[m[1]] = {});
                    hit[m[2]] = true;
                  }
                  if (mode === "loose") {
                    var mb = /\.([A-Za-z0-9_-]+_addButton)\b/.exec(sel);
                    if (mb && /_addPrimary\b/.test(sel) && looseCandidates.indexOf(mb[1]) < 0) { looseCandidates.push(mb[1]); }
                  }
                }
              }
              /* 递归进 @media / @supports / @container / @scope 等分组规则 */
              var nested = rule && rule.cssRules;
              if (nested && nested.length) { scanRules(nested, mode); }
            }
          }
          var sheets = document.styleSheets;
          var pmSheets = [];
          for (var si = 0; si < sheets.length; si++) {
            var sh = sheets[si];
            var node = null;
            try { node = sh.ownerNode; } catch (e0) { node = null; }
            var dp = node && node.getAttribute ? (node.getAttribute("data-path") || "") : "";
            /* 官方每个 CSS Module 都是 <style data-path="src/client/...module.css">，
               插件页的尺寸类只认插件页自己那张表（PluginManagerPage.module.css）。 */
            if (/PluginManagerPage\.module\.css$/i.test(dp)) { pmSheets.push(sh); }
          }
          for (var pi = 0; pi < pmSheets.length; pi++) {
            var prules = null;
            try { prules = pmSheets[pi].cssRules; } catch (e2) { prules = null; }
            scanRules(prules, "page");
          }
          for (var qi = 0; qi < sheets.length; qi++) {
            var qrules = null;
            try { qrules = sheets[qi].cssRules; } catch (e3) { qrules = null; }
            scanRules(qrules, "loose");
          }
          if (!pageCls && looseCandidates.length) { pageCls = looseCandidates[0]; }
          var prefix = "";
          for (var p in seen) {
            if (seen[p].button && seen[p].outline && seen[p].sm) { prefix = p; break; }
          }
          if (!prefix) { return ""; }
          return prefix + "_button " + prefix + "_outline " + prefix + "_sm" + (pageCls ? " " + pageCls : "");
        } catch (e) { return ""; }
      }

      /* 两处按钮共用的官方类名：插件页在场时直接读「刷新」，否则回退 CSSOM 反推。 */
      var officialBtnClass = "";
      function resolveOfficialBtnClass() {
        if (officialBtnClass) { return officialBtnClass; }
        try {
          var ref = document.querySelector('[data-plugin-toolbar] button[aria-label=tr("m3.refresh", "刷新")], [data-plugin-toolbar] button[aria-label="Refresh"]');
          if (ref) {
            var cls = officialButtonClass(ref) || String(ref.className || "").trim();
            if (cls) { officialBtnClass = cls; return cls; }
          }
        } catch (e1) {}
        var derived = officialClassFromStyleSheets();
        if (derived) { officialBtnClass = derived; }
        return derived;
      }

      /* 对话页「重启」：注册进官方槽位 conversation.session.header.utilities。
         渲染在标题栏右侧按钮组里（session-panel / 日程 / 搜索图标与「···」之间），
         位置与间距由官方容器管理；重渲染不丢。 */
      function RestartHeaderButton() {
        return REACT.createElement("button", {
          type: "button",
          id: HDR_RBTN_ID,
          className: resolveOfficialBtnClass(),
          title: tr("m3.restartHint", "重启 dsh 让刚更新的插件生效；桌面端会先退出，再由客户端弹出重启对话框"),
          ref: function (el) { if (el) { rstBtn = el; } },
          onClick: function (ev) { onRestartClick(ev && ev.currentTarget); }
        }, tr("m3.restart", "重启"));
      }
      function mkBtn(id, label, title, onClick) {
        var b = document.createElement('button');
        b.type = 'button';
        b.id = id;
        b.textContent = label;
        b.title = title;
        b.addEventListener('click', onClick);
        return b;
      }
      function mountButton(openPanel, onRestart) {
        function mount() {
          if (!alive) { return false; }
          var seat = findSeat();
          if (!seat) {
            /* 不在插件页：把列表页的按钮摘掉（对话页的「重启」走官方槽位，不在这里挂）。 */
            var orphan = document.getElementById(BOX_ID);
            if (orphan && orphan.parentNode) { try { orphan.parentNode.removeChild(orphan); } catch (eRm) {} }
            return false;
          }
          ensureListCss();
          var box = document.getElementById(BOX_ID);
          if (!box) { box = document.createElement('span'); box.id = BOX_ID; }
          var chk = document.getElementById(BTN_ID);
          var rst = document.getElementById(RBTN_ID);
          if (!chk) { chk = mkBtn(BTN_ID, '检查更新', '比对全部已装插件与 npm registry 的版本（不含 dsh 本体）', openPanel); }
          if (!rst) { rst = mkBtn(RBTN_ID, '重启', '重启 dsh 让刚更新的插件生效；桌面端会先退出，再由客户端弹出重启对话框', onRestart); }
          /* 官方 Button 类名：优先读同工具栏里的「刷新」按钮；读不到就用已缓存的同一串。 */
          var ref = null;
          try {
            var cands = seat.querySelectorAll('button[aria-label]');
            for (var bi = 0; bi < cands.length; bi++) {
              var cand = cands[bi];
              if (box.contains(cand)) { continue; }
              var al = cand.getAttribute("aria-label") || "";
              if (al === tr("m3.refresh", "刷新") || al === "Refresh") { ref = cand; break; }
            }
          } catch (eRef) { ref = null; }
          var officialCls = "";
          if (ref) {
            officialCls = officialButtonClass(ref);
            if (!officialCls) { officialCls = String(ref.className || "").trim(); }
          }
          if (officialCls) { officialBtnClass = officialCls; }
          else { officialCls = resolveOfficialBtnClass(); }
          if (officialCls) {
            if (chk.className !== officialCls) { chk.className = officialCls; }
            if (rst.className !== officialCls) { rst.className = officialCls; }
            if (box.getAttribute("data-official") !== "1") { box.setAttribute("data-official", "1"); }
          } else if (box.getAttribute("data-official") === "1") {
            box.removeAttribute("data-official");
            if (chk.className) { chk.className = ""; }
            if (rst.className) { rst.className = ""; }
          }
          if (chk.parentElement !== box) { box.appendChild(chk); }
          if (rst.parentElement !== box) { box.appendChild(rst); }
          if (box.getAttribute("data-seat") !== "list") { box.setAttribute("data-seat", "list"); }
          if (box.parentElement !== seat) {
            /* 新版插件页工具栏：插在「刷新」按钮**之前**（用户圈的红框位置，
               即「刷新」左边那一段空白）。工具栏里第一个 button 就是「刷新」。 */
            var firstBtn = null;
            try { firstBtn = seat.querySelector("button"); } catch (eFb) {}
            if (firstBtn) { seat.insertBefore(box, firstBtn); }
            else { seat.appendChild(box); }
          }
          return true;
        }
        mount();
        try {
          /* 流式输出期间整个文档每秒有大量 mutation，逐次 mount() 会做多次 querySelector；
             这里合并到 300ms 一次，按钮挂载晚 0.3s 完全无感，但少掉一类周期性卡顿 */
          var mountTimer = 0;
          var mo = new MutationObserver(function () {
            if (mountTimer) { return; }
            mountTimer = setTimeout(function () { mountTimer = 0; mount(); }, 300);
          });
          mo.observe(document.documentElement, { childList: true, subtree: true });
          onDispose(function () {
            try { mo.disconnect(); } catch (e) {}
            if (mountTimer) { clearTimeout(mountTimer); mountTimer = 0; }
          });
        } catch (e) {}
        var mountTick = setInterval(mount, 2000);
        onDispose(function () { clearInterval(mountTick); });
      }

      mountButton(
        function () { panelClosed = false; paint(); if (!rows.length && !checking) { checkNow(); } },
        function (ev) { onRestartClick(ev && ev.currentTarget); }
      );

      /* 对话页「重启」注册进官方槽位（标题栏右侧按钮组）。slots 服务或槽位不可用时
         静默不注册：插件页的两枚按钮不受影响。 */
      try {
        if (ctx && typeof ctx.inject === "function" && REACT && typeof REACT.createElement === "function") {
          ctx.inject(["slots"], function (scope) {
            try {
              var slots = (scope && scope.slots) || (ctx && ctx.slots) || null;
              if (!slots && ctx && typeof ctx.get === "function") { try { slots = ctx.get("slots"); } catch (eGet) {} }
              if (!slots || typeof slots.inject !== "function" || typeof slots.register !== "function") { return; }
              ensureListCss();
              var disposeSlot = slots.inject("conversation.session.header.utilities", function () {
                return slots.register({
                  name: "conversation.session.header.utilities",
                  id: "ui-tweaks-restart",
                  order: -20
                }, RestartHeaderButton);
              });
              if (typeof disposeSlot === "function") { onDispose(disposeSlot); }
            } catch (eSlot) {}
          });
        }
      } catch (eSlots) {}

      /* 供下一个实例（HMR 重载）接管：只摘 DOM，定时器/观察器由 ctx.effect 回收 */
      window.__DSHUIW_UPDATES_CLEANUP__ = function () {
        alive = false;   // 新实例接管：先让旧实例失效，再摘它的 DOM
        try { var box = document.getElementById(BOX_ID); if (box && box.remove) { box.remove(); } } catch (e1) {}
        try { var p = document.getElementById(PANEL_ID); if (p && p.remove) { p.remove(); } } catch (e2) {}
        try { var r = document.getElementById(RST_PANEL_ID); if (r && r.remove) { r.remove(); } } catch (e3) {}
      };
      /* ctx 卸载（插件被卸载/HMR 重建）：旧实例立即失效并停掉看门狗 */
      onDispose(function () {
        alive = false;
        try { if (busyWatchdog) { clearInterval(busyWatchdog); busyWatchdog = 0; } } catch (e) {}
      });
    }

    /* ======================================================================
     * 模块 4：动画修复（把 prefers-reduced-motion 强制成 no-preference）
     *
     * 背景：Windows「动画效果」关闭时 Chromium 对外报告 prefers-reduced-motion:
     * reduce，dsh 前端 17 个包共 40 处 @media (prefers-reduced-motion: reduce)
     * 规则把动画全关（圈圈不转、流光消失）。dsh-web-shell 用 CDP
     * Emulation.setEmulatedMedia 修复，但桌面端默认没有调试端口，CDP 进不去。
     *
     * 页面内等价修法（无需调试端口，web/桌面通用）：
     *  1) CSSOM 清除 —— 实测 dsh 的 CSS 全部经 <style> 标签注入（0 处
     *     adoptedStyleSheets），同源样式表能从 document.styleSheets 遍历
     *     cssRules；把 reduce 的 media 块整条删除后，基础动画声明（都在
     *     非 media 规则里）立即生效 —— 效果与 CDP 覆盖等价。
     *  2) matchMedia 包装 —— chat 包有 3 处 JS 门控（滚动平滑/跳转）读
     *     matchMedia；包一层按 no-preference 应答，顺带覆盖未来新增门控。
     *  CSS 分包是懒加载的，新 <style> 注入由 MutationObserver + 轮询兜底重扫；
     *  换肤等对既有 style 节点的重写也靠轮询兜回来。
     * ==================================================================== */
    function installAnimationFix() {
      /* HMR 重载会再 apply 一次：清规则是幂等的，matchMedia 包装在新实例里重包，
         旧实例卸载时只还原「自己那层」（identity 校验），所以这里不需要哨兵。 */
      var REDUCE_RE = /prefers-reduced-motion\s*:\s*reduce/i;
      var purged = 0;

      /* 递归删 reduce media 块；owner 是持有 deleteRule 的一层（sheet 或外层规则） */
      function purge(ruleList, owner) {
        for (var i = ruleList.length - 1; i >= 0; i--) {
          var r = null;
          try { r = ruleList[i]; } catch (e) { continue; }
          if (!r) { continue; }
          if (r.media && REDUCE_RE.test(r.media.mediaText || "")) {
            try { owner.deleteRule(i); purged++; } catch (e) {}
            continue;
          }
          try { if (r.cssRules && r.cssRules.length) { purge(r.cssRules, r); } } catch (e) {}
        }
      }
      function scanAll() {
        var sheets = [];
        try { sheets = Array.prototype.slice.call(document.styleSheets); } catch (e) {}
        try { if (document.adoptedStyleSheets) { sheets = sheets.concat(Array.prototype.slice.call(document.adoptedStyleSheets)); } } catch (e) {}
        for (var i = 0; i < sheets.length; i++) {
          try {
            var sh = sheets[i];
            if (sh && sh.cssRules && sh.cssRules.length) { purge(sh.cssRules, sh); }
          } catch (e) {}   // 跨域 <link> 读 cssRules 会抛，静默跳过
        }
        return purged;
      }

      var first = scanAll();
      try { console.info("[dsh-ui-tweaks:" + BUILD + "] 动画修复：已清除 " + first + " 条 prefers-reduced-motion: reduce 规则"); } catch (e) {}

      /* 之后只做「增量清洗」，不再周期性全表遍历：
         · 新注入的 <style>（懒加载分包）→ 只洗这一张表；
         · 换肤重写既有 <style> 的文本 → characterData 能捕获，同样只洗那张表。
         全表遍历只在启动时做一次；之后每 60s 只比一次 styleSheets 数量，数量变了才全洗。 */
      var timer = 0;
      var pending = [];
      var flushTimer = 0;
      function purgeSheet(sheet) {
        if (!sheet) { return; }
        try { if (sheet.cssRules && sheet.cssRules.length) { purge(sheet.cssRules, sheet); } } catch (e) {}
      }
      function queueStyleEl(el) {
        if (!el || el.tagName !== "STYLE") { return; }
        var sh = null;
        try { sh = el.sheet; } catch (e) {}
        if (!sh) { return; }
        if (pending.indexOf(sh) >= 0) { return; }
        pending.push(sh);
        if (flushTimer) { return; }
        flushTimer = setTimeout(function () {
          flushTimer = 0;
          var list = pending;
          pending = [];
          for (var i = 0; i < list.length; i++) { purgeSheet(list[i]); }
        }, 40);
      }
      function collectStyles(node) {
        if (!node) { return; }
        if (node.nodeType === 3) { queueStyleEl(node.parentNode); return; }
        if (node.nodeType !== 1) { return; }
        if (node.tagName === "STYLE") { queueStyleEl(node); return; }
        try {
          var inner = node.querySelectorAll ? node.querySelectorAll("style") : null;
          for (var i = 0; inner && i < inner.length; i++) { queueStyleEl(inner[i]); }
        } catch (e) {}
      }
      try {
        var mo = new MutationObserver(function (records) {
          for (var i = 0; i < records.length; i++) {
            var r = records[i];
            if (r.type === "characterData") { queueStyleEl(r.target.parentNode); continue; }
            for (var j = 0; j < r.addedNodes.length; j++) { collectStyles(r.addedNodes[j]); }
          }
        });
        mo.observe(document.head, { childList: true, subtree: true, characterData: true });
        onDispose(function () {
          try { mo.disconnect(); } catch (e) {}
          if (flushTimer) { clearTimeout(flushTimer); flushTimer = 0; }
          if (timer) { clearTimeout(timer); timer = 0; }
        });
      } catch (e) {}

      /* 60s 兜底：只读 styleSheets.length（常数时间）；数量变了说明有表没被观察到，才全洗一次 */
      var lastSheetCount = -1;
      try { lastSheetCount = document.styleSheets.length; } catch (e) {}
      var backstopTick = setInterval(function () {
        var n = -1;
        try { n = document.styleSheets.length; } catch (e) {}
        if (n === lastSheetCount) { return; }
        lastSheetCount = n;
        scanAll();
      }, 60000);
      onDispose(function () { clearInterval(backstopTick); });

      /* matchMedia 包装：一律按 no-preference 应答（覆盖 JS 门控）。
         注意要在应用渲染前生效 —— 本插件 apply 在合成期执行，早于挂载。
         卸载时还原原函数：这层包装是全局副作用，不能留给下一个实例。 */
      try {
        var originalMM = window.matchMedia;
        var nativeMM = originalMM ? originalMM.bind(window) : null;
        if (nativeMM) {
          var patchedMM = function (q) {
            var mql = nativeMM(q);
            try {
              var qs = String(q || "");
              if (/prefers-reduced-motion/i.test(qs)) {
                var fake = !/:\s*reduce/i.test(qs);   // reduce→false；no-preference/裸→true
                Object.defineProperty(mql, "matches", { value: fake, configurable: true });
              }
            } catch (e) {}
            return mql;
          };
          window.matchMedia = patchedMM;
          onDispose(function () {
            try { if (window.matchMedia === patchedMM) { window.matchMedia = originalMM; } } catch (e) {}
          });
        }
      } catch (e) {}
    }

    /* ======================================================================
     * 模块 5：回合尾「本回合改动」——数据聚合 + 两种兜底情形下的自画卡
     *
     * 缺陷（0.2.1-rc.2 实测）：官方回合尾卡读的是 workspaceChanges 服务，摘要与对比
     * 只活在 Host 内存 + 系统临时目录里，Session 一释放就 404，卡片直接不画。但每次
     * 文件工具调用都把前后全文写在工具结果事件的 meta.diffs:[{path,oldText,newText}]
     * 里，**随会话日志永久保存** —— 客户端画工具卡 diff 用的就是它。所以本模块
     * **不新增任何持久化**：用 uiConversation 的 Turn Definition 把一回合内这些
     * meta.diffs 按文件聚合起来，注册到 conversation.chat.turnTail（官方声明的 list
     * 槽位），供两处使用：
     *   1. 模块 5b：喂给官方卡的数据（主路径，官方组件自己渲染）；
     *   2. 本模块的自画卡：只在官方一定不会画的两种情形下出现（见下）。
     *
     * 0.2.1 修的两处（0.2.0 实测「卡片一次都没画出来」）：
     *   - **必须实现 buildLocationData**：会话装配器只为实现了它的 Definition 发布
     *     Turn 作用域数据，而 changesCard 读的 `owner.turn.data.get(CHANGES_KIND)`
     *     正是这里发布的 value。0.2.0 缺了它 → state 恒为 null → 卡片永不画。
     *   - **补位条件按「官方那侧会不会画」判断，不是只按「探测到 404」**：官方卡还受
     *     设置项「显示编码工具视图」约束（showCodeDiff = configForms.developerTools
     *     .enabled）；开关关着时路由照样 200，只按 404 判断会两边都不画。同理，该回合
     *     没有 workspace/changes 公告（seq 为 null）时官方没有可请求的摘要。
     *
     * 自画卡的边界（README 同步）：
     *   - 只覆盖**文件工具**的改动；pwsh / npm 等造成的改动进不来（只有官方卡含）。
     *   - 嵌套调用（run_code 里的 edit）走 tool/ptc-dispatch 事件，该事件没有 turn 字段，
     *     用 rootCallId → turn 的映射（来自 tool/call）挂回回合。
     *   - 探测结果只缓存在本次连接内（connection/reset 清空）。官方自己永久缓存 missing，
     *     那会在宿主恢复后留下双份卡。
     *   - 外观照官方骨架（60px 卡头 / 图标块 / 千分位统计 / 4 行折叠 / hover 迷你 diff），
     *     点击一律打开官方右侧 Review；没有任何内联展开的 diff。
     * ====================================================================== */
    var REACT = null;
    try { REACT = require("react"); } catch (e) { REACT = null; }

    var CHANGES_KIND = "ui-tweaks-changes";
    var SUMMARY_ROUTE = "api/changes.summary";   /* 文档相对，勿加前导斜杠（同官方 CHANGED_FILES_ROUTE） */
    var LCS_LINE_LIMIT = 1200;                   /* 超过就退化为「全删 + 全增」，避免 DP 吃内存 */
    var probeCache = {};                         /* sessionId:seq -> "ok" | "missing" */
    var rootTurn = {};                           /* rootCallId -> turn（ptc 事件没有 turn） */

    /* 官方卡还受设置项「显示编码工具视图」约束（官方 deliverables 的 showCodeDiff =
       configForms.developerTools.enabled）。关着时官方卡不画，但 /api/changes.summary
       照样 200 —— 只按探测结果判断会两边都不画。拿不到这个 store（注入未就绪）时按
       「可能开着」处理：仍然走探测，结果与 0.2.0 一致，不会多出一张卡。 */
    var devToolsStore = null;
    function useDevToolsEnabled() {
      var s = REACT.useState(function () {
        return devToolsStore && typeof devToolsStore.getSnapshot === "function"
          ? devToolsStore.getSnapshot() === true
          : true;
      });
      var enabled = s[0], setEnabled = s[1];
      REACT.useEffect(function () {
        if (!devToolsStore || typeof devToolsStore.subscribe !== "function") { return undefined; }
        var sync = function () {
          try { setEnabled(devToolsStore.getSnapshot() === true); } catch (e) {}
        };
        sync();
        var off = devToolsStore.subscribe(sync);
        return function () { if (typeof off === "function") { off(); } };
      }, []);
      return enabled;
    }

    function splitLines(text) {
      var s = text == null ? "" : String(text);
      if (s === "") { return []; }
      if (s.charAt(s.length - 1) === "\n") { s = s.slice(0, -1); }
      return s.split("\n");
    }
    function naiveRows(a, b) {
      var rows = [], i;
      for (i = 0; i < a.length; i++) { rows.push({ k: "-", t: a[i] }); }
      for (i = 0; i < b.length; i++) { rows.push({ k: "+", t: b[i] }); }
      return rows;
    }
    /* 行级 LCS diff；超限或异常一律退化为「全删+全增」，绝不抛。 */
    function diffRows(oldText, newText) {
      var a = splitLines(oldText), b = splitLines(newText);
      if (a.length > LCS_LINE_LIMIT || b.length > LCS_LINE_LIMIT) { return naiveRows(a, b); }
      var n = a.length, m = b.length, w = m + 1;
      var dp;
      try { dp = new Int32Array((n + 1) * w); } catch (e) { return naiveRows(a, b); }
      for (var i = n - 1; i >= 0; i--) {
        for (var j = m - 1; j >= 0; j--) {
          dp[i * w + j] = a[i] === b[j]
            ? dp[(i + 1) * w + (j + 1)] + 1
            : Math.max(dp[(i + 1) * w + j], dp[i * w + (j + 1)]);
        }
      }
      var rows = [], x = 0, y = 0;
      while (x < n && y < m) {
        if (a[x] === b[y]) { rows.push({ k: " ", t: a[x] }); x++; y++; }
        else if (dp[(x + 1) * w + y] >= dp[x * w + (y + 1)]) { rows.push({ k: "-", t: a[x] }); x++; }
        else { rows.push({ k: "+", t: b[y] }); y++; }
      }
      while (x < n) { rows.push({ k: "-", t: a[x] }); x++; }
      while (y < m) { rows.push({ k: "+", t: b[y] }); y++; }
      return rows;
    }
    function countRows(rows) {
      var added = 0, deleted = 0;
      for (var i = 0; i < rows.length; i++) {
        if (rows[i].k === "+") { added++; } else if (rows[i].k === "-") { deleted++; }
      }
      return { added: added, deleted: deleted };
    }
    function metaDiffs(data) {
      if (!data || typeof data !== "object") { return null; }
      var meta = data.meta;
      if (!meta || typeof meta !== "object") { return null; }
      var list = meta.diffs;
      if (!Array.isArray(list) || list.length === 0) { return null; }
      var out = [];
      for (var i = 0; i < list.length; i++) {
        var d = list[i];
        if (d && typeof d.path === "string" && d.path) { out.push(d); }
      }
      return out.length > 0 ? out : null;
    }
    function mergeDiff(files, diff) {
      var path = String(diff.path);
      var part = [diff.oldText == null ? null : String(diff.oldText), diff.newText == null ? "" : String(diff.newText)];
      for (var i = 0; i < files.length; i++) {
        if (files[i].path === path) {
          var copy = files.slice();
          copy[i] = { path: path, parts: files[i].parts.concat([part]) };
          return copy;
        }
      }
      return files.concat([{ path: path, parts: [part] }]);
    }
    function changesDefinition() {
      return {
        kind: CHANGES_KIND,
        match: function (event) {
          var d = (event && event.data) || {};
          if (event.type === "turn/start") {
            return d.turn === undefined ? null : { id: String(d.turn), role: "start" };
          }
          if (event.type === "tool/call") {
            if (d.callId !== undefined && d.turn !== undefined) { rootTurn[String(d.callId)] = d.turn; }
            return d.turn === undefined ? null : { id: String(d.turn), role: "update" };
          }
          if (event.type === "workspace/changes") {
            return d.turn === undefined ? null : { id: String(d.turn), role: "update" };
          }
          if (event.type === "tool/result") {
            return (d.turn !== undefined && metaDiffs(d)) ? { id: String(d.turn), role: "update" } : null;
          }
          if (event.type === "tool/ptc-dispatch") {
            if (!metaDiffs(d)) { return null; }
            var turn = rootTurn[String(d.rootCallId)];
            return turn === undefined ? null : { id: String(turn), role: "update" };
          }
          return null;
        },
        start: function (context, match) {
          var turn = match && match.event && match.event.data ? match.event.data.turn : undefined;
          return { turn: turn, seq: null, files: [] };
        },
        update: function (context, match) {
          var prev = (context && context.state) || context || { turn: undefined, seq: null, files: [] };
          var next = { turn: prev.turn, seq: prev.seq == null ? null : prev.seq, files: prev.files || [] };
          var event = match && match.event;
          if (!event) { return next; }
          if (event.type === "workspace/changes") { return { turn: next.turn, seq: event.seq, files: next.files }; }
          var list = metaDiffs(event.data || {});
          if (!list) { return next; }
          var files = next.files;
          for (var i = 0; i < list.length; i++) { files = mergeDiff(files, list[i]); }
          return { turn: next.turn, seq: next.seq, files: files };
        },
        /* 卡片的取数通路（0.2.0 漏了它 → 卡片一次都没画）：装配器只为实现了本方法的
           Definition 发布 Turn 作用域数据，changesCard 的 owner.turn.data.get(CHANGES_KIND)
           读到的就是这里的 value。约定：data.kind === scope、"key === 本 Definition 的 kind"、
           data.turn 是安全整数，任一条不满足装配器会直接抛错 —— 所以这里只做保守返回。 */
        buildLocationData: function (context, scope, previous) {
          if (scope !== "turn") { return null; }
          var state = context && context.state;
          var turn = state ? state.turn : undefined;
          if (typeof turn !== "number" || !Number.isSafeInteger(turn) || turn < 0) { return null; }
          if (previous && previous.kind === "turn" && previous.turn === turn && previous.key === CHANGES_KIND &&
              previous.value && previous.value.seq === state.seq && previous.value.files === state.files) {
            return previous;   /* 引用不变 → 装配器判定未变化，卡片不跟着重绘 */
          }
          return { kind: "turn", turn: turn, key: CHANGES_KIND, value: { seq: state.seq, files: state.files } };
        }
      };
    }
    /* ---------- 自画卡对齐官方所需的取数/渲染辅助（只服务两种兜底情形） ----------

       官方那张卡由 deliverables 自己渲染，我们抢不过来也不该抢；但有两种情形官方一定
       不画：①「显示编码工具视图」关着（源码里 announced = showCodeDiff ? … : null）；
       ② 该回合根本没有 workspace/changes 公告。这两处才由本卡补位，外观尽量贴官方：
       类名不硬编码（hash 每版会变），运行时从官方注入的 CSS module <style> 里读出前缀。 */
    var officialClassCache = null;
    var officialClassFailedAt = 0;
    function officialChangesClasses() {
      if (officialClassCache) { return officialClassCache; }
      /* 失败不永久缓存：dev 工具关着时 ChangedFiles 的样式可能晚到（甚至被懒加载），
         之前失败即定型，后续所有卡片都退回近似样式。2 秒后允许重试。 */
      if (officialClassCache === false && Date.now() - officialClassFailedAt < 2000) { return false; }
      officialClassCache = false;
      officialClassFailedAt = Date.now();
      try {
        var tag = document.querySelector("style[data-plugin-css$=\"ChangedFiles.module.css\"]");
        var text = tag && tag.textContent ? String(tag.textContent) : "";
        if (!text) {
          /* 样式标签 id 以后可能改名：退一步在所有插件样式表里找带 --changes-fill 的那份 */
          var all = document.querySelectorAll("style[data-plugin-css]");
          for (var ai = 0; ai < all.length; ai++) {
            var txt = all[ai].textContent ? String(all[ai].textContent) : "";
            if (txt.indexOf("--changes-fill") >= 0 && txt.indexOf("_card{") >= 0) { text = txt; break; }
          }
        }
        var hit = /\.([A-Za-z0-9_-]{4,12})_card\b/.exec(text);
        if (!hit) { return officialClassCache; }
        var k = hit[1];
        officialClassCache = {
          card: k + "_card", header: k + "_header", tile: k + "_tile",
          titles: k + "_titles", title: k + "_title", stat: k + "_stat",
          statCounts: k + "_statCounts", previewHint: k + "_previewHint",
          list: k + "_list", row: k + "_row", path: k + "_path",
          counts: k + "_counts", toggle: k + "_toggle",
          preview: k + "_preview", previewPath: k + "_previewPath"
        };
      } catch (e) { officialClassCache = false; }
      return officialClassCache;
    }
    /* 读不到官方样式表时的近似样式（只影响观感，不影响结构/交互）。 */
    var CHANGES_FALLBACK_STYLES = {
      card: { marginTop: "4px", border: "0.5px solid var(--dsw-alias-border-l2, rgba(128,128,128,.3))", borderRadius: "var(--dsw-radius-lg, 8px)", background: "var(--dsw-alias-bg-layer-1, transparent)", display: "flex", flexDirection: "column", overflow: "hidden" },
      header: { display: "flex", alignItems: "center", gap: "10px", width: "100%", boxSizing: "border-box", height: "60px", padding: "8px 10px", background: "rgba(128,128,128,.08)", background: "color-mix(in srgb, currentColor 6%, transparent)", color: "inherit", textAlign: "left", border: "0", cursor: "pointer", font: "inherit" },
      tile: { display: "grid", placeItems: "center", width: "40px", height: "40px", flex: "none", borderRadius: "10px", border: "0.5px solid var(--dsw-alias-border-l1, rgba(128,128,128,.25))" },
      titles: { display: "flex", flexDirection: "column", flex: "1", minWidth: "0" },
      title: { fontSize: "13px", fontWeight: 500, lineHeight: "20px", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" },
      stat: { display: "inline-flex", gap: "6px", fontSize: "10px", lineHeight: "16px", color: "var(--dsw-alias-label-tertiary, #888)" },
      list: { margin: "0", padding: "0", listStyle: "none", borderTop: "0.5px solid var(--dsw-alias-border-l2, rgba(128,128,128,.3))" },
      row: { display: "flex", alignItems: "center", justifyContent: "space-between", gap: "10px", width: "100%", boxSizing: "border-box", padding: "7px 18px 7px 14px", minHeight: "24px", background: "none", border: "0", cursor: "pointer", textAlign: "left", color: "var(--dsw-alias-label-tertiary, #888)", fontFamily: "var(--ds-font-family-code, monospace)", fontSize: "11px", lineHeight: "18px" },
      path: { minWidth: "0", fontFamily: "var(--dsw-font-family, inherit)", fontSize: "12px", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" },
      counts: { display: "inline-flex", gap: "6px", flex: "none" },
      toggle: { display: "inline-flex", alignItems: "center", gap: "4px", width: "100%", padding: "10px 18px 10px 14px", background: "none", border: "0", cursor: "pointer", color: "var(--dsw-alias-label-tertiary, #888)", fontSize: "12px", lineHeight: "18px", textAlign: "left" }
    };
    var CHANGES_ADDED_STYLE = { color: "var(--dsw-alias-state-success-primary, #3fb950)" };
    var CHANGES_DELETED_STYLE = { color: "var(--dsw-alias-state-error-primary, #f85149)" };
    var changesNumberFormat = null;
    var changesHoverTimer = null;
    var sidebarRightForChanges = null;

    function changesNumber(value) {
      try {
        changesNumberFormat = changesNumberFormat || new Intl.NumberFormat("en-US");
        return changesNumberFormat.format(value);
      } catch (e) { return String(value); }
    }
    function changesBaseName(p) {
      var s = String(p);
      var at = Math.max(s.lastIndexOf("/"), s.lastIndexOf("\\"));
      return at < 0 ? s : s.slice(at + 1);
    }
    /* 点卡头/行 → 官方右侧 Review（地址与 ReviewTab 注册的 tab 类型对得上）。 */
    function openOfficialChangesReview(sessionId, seq, turn, index) {
      try {
        var svc = sidebarRightForChanges || pickService(null, "sidebarRight");
        if (!svc || typeof svc.openResource !== "function" || turn == null) { return false; }
        var address = "dsh-resource://changes-review/session/" + encodeURIComponent(String(sessionId)) +
          "/" + String(seq) + "/" + String(turn);
        svc.openResource(address, { params: { index: index } });
        return true;
      } catch (e) { return false; }
    }

    function changesCard(props) {
      var owner = props || {};
      var state = null;
      try {
        if (owner.turn && owner.turn.data && typeof owner.turn.data.get === "function") {
          state = owner.turn.data.get(CHANGES_KIND);
        }
      } catch (e) { state = null; }
      var sessionId = owner.sessionId;
      var seq = state && state.seq != null ? state.seq : null;
      /* 坐标登记：这里（渲染期）就要登记，必须早于官方组件的 useEffect。
         登记本身不再构成「劫持」—— 适配层已改成「先请官方、404 才补位」，活会话
         永远是官方整文件 diff。反过来，如果只在自画卡时才登记，官方卡画过的回合在
         会话释放后就没有数据可补，Review 会显示「这轮改动的内容已不可用」。 */
      try {
        registerChangesCoordinates(sessionId, seq, state,
          (owner.turn && typeof owner.turn.turn === "number") ? owner.turn.turn : undefined);
      } catch (e) {}
      var devEnabled = useDevToolsEnabled();
      /* 官方卡成立的两个前提：①「显示编码工具视图」开着；②该回合有 workspace/changes
         公告（没公告就没有可请求的 seq，官方那侧一定不画）。缺任一个都不必探测。 */
      var officialMayRender = devEnabled === true && seq != null;
      var key = (sessionId && seq != null) ? String(sessionId) + ":" + String(seq) : null;
      var cached = key && probeCache[key] ? probeCache[key] : null;
      var probeState = REACT.useState(cached || "pending");
      var probe = probeState[0], setProbe = probeState[1];
      var expState = REACT.useState(false);
      var expanded = expState[0], setExpanded = expState[1];
      var hoverState = REACT.useState(null);   /* {index, top, left} | null：hover 迷你 diff 的锚点 */
      var hover = hoverState[0], setHover = hoverState[1];
      REACT.useEffect(function () {
        if (!key || !officialMayRender || cached) { return undefined; }
        var cancelled = false;
        try {
          fetch(SUMMARY_ROUTE + "?" + new URLSearchParams({ sessionId: String(sessionId), seq: String(seq) }),
            { cache: "no-store", credentials: "same-origin" }).then(function (res) {
            if (cancelled) { return; }
            var v = res.status === 200 ? "ok" : (res.status === 404 ? "missing" : "error");
            if (v !== "error" && probeCache[key] === undefined) { probeCache[key] = v; }
            setProbe(v);
          }).catch(function () {});
        } catch (e) {}
        return function () { cancelled = true; };
      }, [key, cached, officialMayRender]);
      if (!state || !state.files || state.files.length === 0) { return null; }
      /* 只在「官方那侧不会画」时补位：官方可能画且探测不是 missing（ok / pending / error）
         一律不画，避免双份卡。 */
      if (officialMayRender && probe !== "missing") { return null; }

      /* 数据直接复用模块 5b 的入口：保证卡片上的数字/hunk 与喂给官方卡的完全是同一份
         （官方口径 = 回合首末净变化），不另算一套。无公告的回合用「偏移 + 轮号」的合成坐标，
         每轮唯一（旧实现统一用 0，同一会话里多个无公告回合会互相覆盖，Review 串轮）。 */
      var turnNumber = (owner.turn && typeof owner.turn.turn === "number") ? owner.turn.turn : null;
      var seqForReview = seq != null
        ? seq
        : (turnNumber != null ? SYNTH_SEQ_BASE + turnNumber : 0);
      try { registerChangesCoordinates(sessionId, seqForReview, state, turnNumber); } catch (e) {}
      var entry = changesEntryFor(sessionId, seqForReview);
      if (!entry || entry.files.length === 0) { return null; }
      var list = entry.files;
      var total = list.length;
      var single = total === 1 ? list[0] : null;
      var foldable = total > 4;
      var visible = foldable && !expanded ? list.slice(0, 4) : list;
      var totals = { added: 0, deleted: 0 }, i;
      for (i = 0; i < list.length; i++) { totals.added += list[i].added; totals.deleted += list[i].deleted; }

      var classes = officialChangesClasses();
      var classOf = function (name) { return classes ? classes[name] : undefined; };
      var styleOf = function (name) {
        if (classes) { return undefined; }
        return CHANGES_FALLBACK_STYLES[name];
      };
      var hiddenNote = seq == null
        ? tr("changes.placeholderNoRecord", "由 dsh-ui-tweaks 补位 · 该回合没有官方的改动记录")
        : (devEnabled === true ? null : tr("changes.placeholderToolOff", "由 dsh-ui-tweaks 补位 · 显示编码工具视图已关闭"));
      function beginHover(index, event) {
        try {
          var rect = event.currentTarget.getBoundingClientRect();
          if (changesHoverTimer) { clearTimeout(changesHoverTimer); }
          changesHoverTimer = setTimeout(function () {
            setHover({ index: index, top: rect.bottom + 6, left: Math.max(8, rect.left) });
          }, 500);
        } catch (e) {}
      }
      function endHover() {
        if (changesHoverTimer) { clearTimeout(changesHoverTimer); changesHoverTimer = null; }
        if (hover) { setHover(null); }
      }
      function countsOf(added, deleted) {
        return [
          REACT.createElement("span", { key: "a", style: CHANGES_ADDED_STYLE }, "+" + changesNumber(added)),
          REACT.createElement("span", { key: "d", style: CHANGES_DELETED_STYLE }, "−" + changesNumber(deleted))
        ];
      }

      var header = REACT.createElement("button", {
        key: "header",
        type: "button",
        className: classOf("header"),
        style: styleOf("header"),
        title: hiddenNote || undefined,
        "aria-label": single === null ? tr("changes.openReview", "打开本回合改动审查") : (tr("changes.viewDiff", "查看 ") + single.display + tr("changes.diffSuffix", " 的逐行对比")),
        onClick: function () { openOfficialChangesReview(sessionId, seqForReview, turnNumber, 0); },
        onMouseEnter: single === null ? undefined : function (event) { beginHover(0, event); },
        onMouseLeave: single === null ? undefined : endHover
      },
        REACT.createElement("span", { key: "tile", className: classOf("tile"), style: styleOf("tile") },
          REACT.createElement("svg", {
            width: 20, height: 20, viewBox: "0 0 20 20", fill: "none",
            stroke: "currentColor", strokeWidth: 1.6, strokeLinecap: "round", strokeLinejoin: "round",
            style: { color: "var(--dsw-alias-link, #6cb6ff)" }
          },
            REACT.createElement("path", { d: "M7.5 6 4 10l3.5 4" }),
            REACT.createElement("path", { d: "M12.5 6 16 10l-3.5 4" }))),
        REACT.createElement("span", { key: "titles", className: classOf("titles"), style: styleOf("titles") },
          REACT.createElement("span", { key: "title", className: classOf("title"), style: styleOf("title") },
            single === null ? (tr("changes.editedFiles", "已编辑 ") + changesNumber(total) + tr("changes.filesSuffix", " 个文件")) : changesBaseName(single.path)),
          REACT.createElement("span", { key: "stat", className: classOf("stat"), style: styleOf("stat") },
            countsOf(totals.added, totals.deleted))));

      var rows = [];
      for (i = 0; i < visible.length; i++) {
        rows.push((function (file, index) {
          return REACT.createElement("li", { key: "row:" + file.display, style: { display: "block", margin: 0, padding: 0 } },
            REACT.createElement("button", {
              type: "button",
              className: classOf("row"),
              style: styleOf("row"),
              title: file.path,
              "aria-label": tr("changes.viewDiff", "查看 ") + file.display + tr("changes.diffSuffix", " 的逐行对比"),
              onClick: function () { openOfficialChangesReview(sessionId, seqForReview, turnNumber, index); },
              onMouseEnter: function (event) { beginHover(index, event); },
              onMouseLeave: endHover
            },
              REACT.createElement("span", { className: classOf("path"), style: styleOf("path") }, file.display),
              REACT.createElement("span", { className: classOf("counts"), style: styleOf("counts") },
                countsOf(file.added, file.deleted))));
        })(visible[i], i));
      }

      var preview = null;
      if (hover && list[hover.index]) {
        var hovered = list[hover.index];
        var previewLines = [];
        for (var h = 0; h < hovered.hunks.length; h++) {
          var hunk = hovered.hunks[h];
          if (h > 0) { previewLines.push(REACT.createElement("div", { key: "gap" + h, style: { height: "6px" } })); }
          var oldNo = hunk.oldStart, newNo = hunk.newStart;
          for (var n = 0; n < hunk.lines.length; n++) {
            var text = hunk.lines[n];
            var mark = text.charAt(0);
            /* 行号照官方：删除行给旧行号，新增行给新行号，上下文行给新行号。 */
            var shownNo = mark === "-" ? oldNo : newNo;
            if (mark === "-") { oldNo++; }
            else if (mark === "+") { newNo++; }
            else { oldNo++; newNo++; }
            previewLines.push(REACT.createElement("div", {
              key: "l" + h + "_" + n,
              style: {
                display: "flex", gap: "8px", padding: "0 8px 0 4px",
                fontFamily: "var(--ds-font-family-code, monospace)", fontSize: "11px", lineHeight: "16px",
                whiteSpace: "pre",
                background: mark === "+" ? "rgba(63,185,80,.16)" : (mark === "-" ? "rgba(248,81,73,.16)" : "transparent"),
                borderLeft: "2px solid " + (mark === "+"
                  ? "var(--dsw-alias-state-success-primary, #3fb950)"
                  : (mark === "-" ? "var(--dsw-alias-state-error-primary, #f85149)" : "transparent")),
                color: mark === "+"
                  ? "var(--dsw-alias-state-success-primary, #3fb950)"
                  : (mark === "-" ? "var(--dsw-alias-state-error-primary, #f85149)" : "inherit"),
                opacity: mark === " " ? 0.72 : 1
              }
            },
              REACT.createElement("span", { key: "no", style: { flex: "none", minWidth: "30px", textAlign: "right", opacity: 0.55 } }, String(shownNo)),
              REACT.createElement("span", { key: "mark", style: { flex: "none", width: "9px", opacity: 0.8 } }, mark === " " ? "" : mark),
              REACT.createElement("span", { key: "text", style: { flex: "1" } }, text.slice(1))));
          }
        }
        preview = REACT.createElement("div", {
          key: "preview",
          style: {
            position: "fixed", top: hover.top + "px", left: hover.left + "px", zIndex: 9999,
            maxWidth: "720px", maxHeight: "320px", overflow: "auto", pointerEvents: "none",
            background: "var(--dsw-alias-bg-layer-1, #1e1e1e)",
            border: "0.5px solid var(--dsw-alias-border-l2, rgba(128,128,128,.35))",
            borderRadius: "var(--dsw-radius-lg, 8px)", padding: "0 0 6px",
            boxShadow: "0 8px 24px rgba(0,0,0,.35)"
          },
          children: [
            REACT.createElement("div", {
              key: "path",
              style: { fontSize: "12px", lineHeight: "20px", color: "var(--dsw-alias-label-tertiary, #888)",
                fontFamily: "var(--ds-font-family-code, monospace)", padding: "6px 10px 4px", whiteSpace: "nowrap" }
            }, hovered.display)
          ].concat(previewLines)
        });
      }

      var children = [header];
      if (rows.length > 0) {
        children.push(REACT.createElement("ul", { key: "list", className: classOf("list"), style: styleOf("list") }, rows));
      }
      if (foldable) {
        children.push(REACT.createElement("button", {
          key: "toggle",
          type: "button",
          className: classOf("toggle"),
          style: styleOf("toggle"),
          "aria-expanded": expanded,
          onClick: function () { setExpanded(!expanded); }
        }, expanded ? tr("changes.collapse", "收起") : (tr("changes.all", "全部 ") + changesNumber(total) + tr("changes.itemsSuffix", " 个"))));
      }
      /* 只有「无公告」这种官方压根没有过记录的回合，才在卡内留一行可见小字；编码视图关
         的情形走 title（鼠标悬停可见），保持与官方外观一致。 */
      if (seq == null) {
        children.push(REACT.createElement("div", {
          key: "note",
          style: { padding: "0 14px 8px", fontSize: "11px", lineHeight: "16px", color: "var(--dsw-alias-label-tertiary, #888)" }
        }, hiddenNote));
      }
      if (preview) { children.push(preview); }

      var cardProps = {
        className: classOf("card"),
        style: styleOf("card"),
        "data-changed-files": true,
        title: hiddenNote || undefined
      };
      if (single !== null) { cardProps["data-single"] = true; }
      return REACT.createElement("div", cardProps, children);
    }
    /* ======================================================================
     * 模块 5b：官方改动卡数据适配层（A 线）
     *
     * 官方那张卡不自己算数据，它向同源路由要东西（数据两条 + 动作一条）：
     *   GET api/changes.summary?sessionId=…&seq=…
     *   GET api/changes.diff?sessionId=…&seq=…&index=…
     *   GET|POST api/changes.open?…   （打开 / 显示位置 / 用指定应用打开）
     * 而前两条的数据只活在该 Session 的 Host 内存里，会话一释放就 404；changes.open
     * 也要先读 summary 才能把相对路径解析成绝对路径，同样 404。本模块把会话日志里已
     * 聚合好的改动（meta.diffs）在**客户端**按官方形状重算一遍：官方 404 时由包装过的
     * fetch 直接顶上 200，于是**官方组件原生渲染** —— 卡头、hover 预览、右侧 Review
     * 面板全是官方的，我们一个像素都不用画。动作路由则由 host 的 open-path / open-apps 补位。
     *
     * 三条硬约束：
     *   1. 只拦这三条路径、且只对索引里存在的坐标生效；其余请求原样透传给原生 fetch。
     *   2. 坐标必须在官方组件发请求**之前**进索引 → 卡片在渲染期登记（见 changesCard）。
     *   3. 形状必须过官方 validator（deliverables 的 isChangesSummary / isChangesDiff）：
     *      summary = { turn, files:[{path, display, added, deleted}], total, added, deleted }
     *      diff    = { kind:"text", path, display, before, after, coarse,
     *                  hunks:[{ oldStart, oldLines, newStart, newLines, lines:["+…"] }] }
     * 口径差异（有意为之）：官方是「回合开始快照 → 回合结束」的净变化，所以同文件多段
     * 改动链不上时，我们给首段 oldText → 末段 newText 的净变化，数字因此与旧卡的
     * 分段累加不同（例如 +16 −13 vs +2 −12）。
     * ====================================================================== */
    var ADAPTER_SUMMARY_SUFFIX = "/api/changes.summary";
    var ADAPTER_DIFF_SUFFIX = "/api/changes.diff";
    var ADAPTER_OPEN_SUFFIX = "/api/changes.open";
    var ADAPTER_CONTEXT_LINES = 3;
    var ADAPTER_MAX_HUNK_LINES = 2000;

    var changesCoordinates = {};   /* "sessionId:seq" -> entry */
    /* 无 workspace/changes 公告的回合没有真实 seq，但官方 Review 地址要求 seq 是「非负整数」
       （parseChangesReviewAddress: /^\d+$/），负数会直接打不开。这里用「远高于真实事件序号的
       偏移 + 轮号」合成一个唯一 seq：同一会话里每轮各不相同，官方查不到就自然回落到我们。 */
    var SYNTH_SEQ_BASE = 900000000;   /* 真实事件 seq 量级 1e3~1e6，9e8 不可能撞上 */
    var CHANGES_COORD_MAX = 300;   /* 索引上限：超出后按插入序淘汰最早的条目 */
    var adapterInstalled = false;
    var adapterOriginalFetch = null;
    var adapterPatchedFetch = null;
    var adapterCtx = null;

    /* 显示口径照官方：工作目录内用相对路径，否则给绝对路径（家目录 ~ 归一化暂缺）。 */
    function changesDisplayOf(cwd, p) {
      var abs = String(p);
      if (cwd) {
        var base = String(cwd).replace(/[\\/]+$/, "");
        var low = abs.toLowerCase(), lowBase = base.toLowerCase();
        if (low === lowBase) { return abs; }
        if (low.indexOf(lowBase + "\\") === 0 || low.indexOf(lowBase + "/") === 0) {
          return abs.slice(base.length + 1).replace(/\//g, "\\");
        }
      }
      return abs.replace(/\//g, "\\");
    }

    /* 行 → 官方 hunk（3 行上下文、1 起始行号、每行带 +/-/空格 前缀）。 */
    function changesRowsToHunks(rows) {
      var i, row, idx = [];
      for (i = 0; i < rows.length; i++) { if (rows[i].k !== " ") { idx[i] = 1; } }
      var changed = [];
      for (i = 0; i < rows.length; i++) { if (idx[i] === 1) { changed.push(i); } }
      if (changed.length === 0) { return []; }
      var ranges = [];
      var start = Math.max(0, changed[0] - ADAPTER_CONTEXT_LINES);
      var end = Math.min(rows.length - 1, changed[0] + ADAPTER_CONTEXT_LINES);
      for (i = 1; i < changed.length; i++) {
        if (changed[i] - ADAPTER_CONTEXT_LINES <= end + 1) {
          end = Math.min(rows.length - 1, changed[i] + ADAPTER_CONTEXT_LINES);
        } else {
          ranges.push([start, end]);
          start = Math.max(0, changed[i] - ADAPTER_CONTEXT_LINES);
          end = Math.min(rows.length - 1, changed[i] + ADAPTER_CONTEXT_LINES);
        }
      }
      ranges.push([start, end]);
      var hunks = [], oldNo = 1, newNo = 1, cursor = 0, budget = ADAPTER_MAX_HUNK_LINES, at;
      for (var r = 0; r < ranges.length; r++) {
        var from = ranges[r][0], to = ranges[r][1];
        while (cursor < from) {
          row = rows[cursor];
          if (row.k !== "+") { oldNo++; }
          if (row.k !== "-") { newNo++; }
          cursor++;
        }
        var oldStart = oldNo, newStart = newNo, lines = [], oldLines = 0, newLines = 0;
        for (at = from; at <= to && budget > 0; at++, budget--) {
          row = rows[at];
          lines.push((row.k === " " ? " " : row.k) + row.t);
          if (row.k !== "+") { oldLines++; oldNo++; }
          if (row.k !== "-") { newLines++; newNo++; }
        }
        cursor = to + 1;
        hunks.push({ oldStart: oldStart, oldLines: oldLines, newStart: newStart, newLines: newLines, lines: lines });
        if (budget <= 0) { break; }
      }
      return hunks;
    }

    function buildChangesEntry(sessionId, seq, turn, files, cwd) {
      var out = [], i, k, h, file, parts, hunks, rows, counts, added, deleted, beforeAny, afterAny;
      for (i = 0; i < files.length; i++) {
        file = files[i] || {};
        parts = Array.isArray(file.parts) ? file.parts : [];
        /* 0.2.5：逐段成 hunk —— 一个 meta.diff 就是当初的一个 hunk（带 3 行上下文）。
           以前把「首段旧文 ↔ 末段新文」串成一次替换，等于把文件顶部的 import 和中间某个
           方法配成一对，内容和位置都不成立（0.2.4 真机图：删二维码代码、却是加 import）。 */
        hunks = []; added = 0; deleted = 0; beforeAny = false; afterAny = false;
        for (k = 0; k < parts.length; k++) {
          var oldText = parts[k] && parts[k][0] != null ? String(parts[k][0]) : "";
          var newText = parts[k] && parts[k][1] != null ? String(parts[k][1]) : "";
          if (oldText !== "") { beforeAny = true; }
          if (newText !== "") { afterAny = true; }
          rows = diffRows(oldText, newText);
          counts = countRows(rows);
          added += counts.added;
          deleted += counts.deleted;
          var partHunks = changesRowsToHunks(rows);
          for (h = 0; h < partHunks.length; h++) {
            partHunks[h].part = k;
            hunks.push(partHunks[h]);
          }
        }
        out.push({
          path: String(file.path),
          display: changesDisplayOf(cwd, file.path),
          added: added,
          deleted: deleted,
          before: beforeAny,
          after: afterAny,
          parts: parts,
          hunks: hunks
        });
      }
      out.sort(function (left, right) { return left.display < right.display ? -1 : (left.display > right.display ? 1 : 0); });
      return { sessionId: String(sessionId), seq: String(seq), turn: turn, files: out, stateFiles: files, cwd: cwd || null };
    }

    /* 会话 cwd：官方 display 的基准。取不到就退化为绝对路径（不影响校验，只是显示不同）。 */
    function changesCwdOf(sessionId) {
      try {
        var svc = (adapterCtx && typeof adapterCtx.get === "function") ? adapterCtx.get("sessions") : null;
        if (!svc) { svc = pickService(null, "sessions"); }
        var store = svc && svc.list;
        var snap = store && typeof store.getSnapshot === "function" ? store.getSnapshot() : null;
        var meta = snap && snap.byId ? snap.byId[sessionId] : null;
        return meta && typeof meta.cwd === "string" ? meta.cwd : null;
      } catch (e) { return null; }
    }

    /* 渲染期登记：必须早于官方组件的 useEffect（React 先跑完所有 slot 的 render）。
       turn 来自 slot props 里的 TurnLocation（owner.turn.turn），Definition 发布的状态里
       只有 {seq, files} —— 所以这里显式收 turn，缺了就退回 state.turn。 */
    function registerChangesCoordinates(sessionId, seq, state, turn) {
      if (!sessionId || seq == null || !state || !Array.isArray(state.files) || state.files.length === 0) { return; }
      var turnNumber = (typeof turn === "number" && Number.isSafeInteger(turn) && turn >= 1) ? turn
        : (typeof state.turn === "number" && Number.isSafeInteger(state.turn) && state.turn >= 1 ? state.turn : null);
      if (turnNumber === null) { return; }   /* 官方 validator 要求 turn 是 ≥1 的整数，缺了宁可不拦 */
      var key = String(sessionId) + ":" + String(seq);
      var current = changesCoordinates[key];
      if (current && current.stateFiles === state.files && current.turn === turnNumber) { return; }
      changesCoordinates[key] = buildChangesEntry(sessionId, seq, turnNumber, state.files, changesCwdOf(sessionId));
      /* 长会话会把每个渲染过的回合都留在索引里（entry 含 parts/hunks），加个上限按插入序淘汰 */
      var keys = Object.keys(changesCoordinates);
      if (keys.length > CHANGES_COORD_MAX) {
        for (var ki = 0; ki < keys.length - CHANGES_COORD_MAX; ki++) { delete changesCoordinates[keys[ki]]; }
      }
    }

    function changesEntryFor(sessionId, seq) {
      if (!sessionId || seq == null) { return null; }
      return changesCoordinates[String(sessionId) + ":" + String(seq)] || null;
    }

    function changesSummaryPayload(entry) {
      var files = [], added = 0, deleted = 0, i, f;
      for (i = 0; i < entry.files.length; i++) {
        f = entry.files[i];
        files.push({ path: f.path, display: f.display, added: f.added, deleted: f.deleted });
        added += f.added;
        deleted += f.deleted;
      }
      return { turn: entry.turn, files: files, total: files.length, added: added, deleted: deleted };
    }

    function changesDiffPayload(entry, index) {
      var f = entry.files[index];
      if (!f) { return null; }
      return { kind: "text", path: f.path, display: f.display, before: f.before, after: f.after, coarse: false, hunks: f.hunks };
    }

    /* ---- 补位 diff 的行号对齐（0.2.4） --------------------------------------
       meta.diffs 只有 {path, oldText, newText} 三段式片段，**不带文件内偏移**，
       所以直接拿两个片段对比得到的行号只能从 1 起。为了不把「第 1 行」这种假行号
       摆给用户，这里用 host 读到的**当前文件内容**反查最后一段新片段的位置：
         newStart = 该片段首行在文件里的行号（多命中时按后续行匹配度打分）
         oldStart = newStart − 前面各段的行差累计（旧文件回不来，这是最接近的估计）
       查不到文件/匹配不上就退回原样（行号是片段内的），并在日志里说明。 */
    var readTextCache = {};
    var READ_TEXT_CACHE_MAX = 24;   /* 只缓存最近看过的几个文件，避免长会话把 4MB 文本攒在内存里 */
    function readTextFor(path) {
      var hit = readTextCache[path];
      if (hit && Date.now() - hit.at < 15000) { return Promise.resolve(hit.text); }
      return adapterHostPost("read-text", { path: path }, 20000).then(function (r) {
        if (!r || r.ok !== true || typeof r.text !== "string") { return null; }
        var keys = Object.keys(readTextCache);
        if (keys.length >= READ_TEXT_CACHE_MAX) { delete readTextCache[keys[0]]; }
        readTextCache[path] = { at: Date.now(), text: r.text };
        return r.text;
      }, function () { return null; });
    }
    function fragmentLines(text) {
      if (typeof text !== "string" || text === "") { return []; }
      return text.split("\n");
    }
    function fragmentLineCount(text) {
      if (typeof text !== "string" || text === "") { return 0; }
      return text.split("\n").length;
    }
    var ANCHOR_MIN_LINES = 3;            /* 至少 3 行「非空且连续」才算锚定，空行/样板行不算数 */
    var ANCHOR_MAX_FILE_LINES = 200000;  /* 文件太大就不扫（也避免 4MB 级文件把 UI 拖住） */
    /* 在文件里给片段找落点：取片段与文件「连续相同」的最长区间，只统计非空行。
       片段首尾的空行、之后又被改过的行都能容忍；命中不了返回 null —— 绝不猜。 */
    function findFragmentAnchor(fileLines, fragment) {
      var needle = fragmentLines(fragment);
      if (needle.length === 0 || fileLines.length === 0) { return null; }
      if (fileLines.length > ANCHOR_MAX_FILE_LINES) { return null; }
      function bestRun(minLines) {
        var best = null, j, i;
        for (j = 0; j < needle.length; j++) {
          if (String(needle[j]).trim() === "") { continue; }
          for (i = 0; i < fileLines.length; i++) {
            if (fileLines[i] !== needle[j]) { continue; }
            var len = 0, nonBlank = 0;
            while (i + len < fileLines.length && j + len < needle.length && fileLines[i + len] === needle[j + len]) {
              if (String(needle[j + len]).trim() !== "") { nonBlank += 1; }
              len += 1;
            }
            if (nonBlank >= minLines &&
                (!best || nonBlank > best.nonBlank || (nonBlank === best.nonBlank && len > best.len))) {
              best = { nonBlank: nonBlank, len: len, j: j, i: i };
            }
          }
        }
        return best;
      }
      function occurrencesOf(line) {
        var n = 0;
        for (var k = 0; k < fileLines.length; k++) { if (fileLines[k] === line) { n += 1; } }
        return n;
      }
      /* 首选 ≥3 行连续匹配；片段被后续改动打散时退化：
         2 行匹配且首行够长（≥8 字符），或 1 行「够长且全文件唯一」（≥24 字符）。
         都是精确文本匹配，宁可不定位也不猜。 */
      var hit = bestRun(ANCHOR_MIN_LINES);
      if (hit) { return hit.i - hit.j + 1; }
      hit = bestRun(2);
      if (hit && String(needle[hit.j]).trim().length >= 8) { return hit.i - hit.j + 1; }
      hit = bestRun(1);
      if (hit && String(needle[hit.j]).trim().length >= 24 && occurrencesOf(needle[hit.j]) === 1) {
        return hit.i - hit.j + 1;
      }
      return null;   /* 片段首行对应的文件行号（1 基）；定位不了返回 null */
    }
    /* 逐个 hunk 定位：拿 hunk 的「新侧」（上下文 + 新增行）在文件里找连续落点，
       命中后 hunk 的起点就是文件行号；旧起点按「同段内此前的行差 + 本文件前面各段的行差」反推。
       ——纯删除的 hunk 新侧仍有上下文行，所以也能定位，不必依赖新文非空。 */
    function alignFileHunks(file, text) {
      var parts = Array.isArray(file.parts) ? file.parts : [];
      var src = Array.isArray(file.hunks) ? file.hunks : [];
      var fileLines = text.split(/\r?\n/);
      var deltaAt = [], acc = 0, k, h, i;
      for (k = 0; k < parts.length; k++) {
        deltaAt[k] = acc;
        acc += fragmentLineCount(parts[k] ? parts[k][1] : "") - fragmentLineCount(parts[k] ? parts[k][0] : "");
      }
      var out = [], anchored = 0, missed = 0;
      for (h = 0; h < src.length; h++) {
        var hunk = src[h];
        var part = hunk.part == null ? 0 : hunk.part;
        var newSide = [];
        for (i = 0; i < hunk.lines.length; i++) {
          var row = String(hunk.lines[i]);
          if (row.charAt(0) !== "-") { newSide.push(row.slice(1)); }
        }
        var startNew = newSide.length === 0 ? null : findFragmentAnchor(fileLines, newSide.join("\n"));
        if (startNew === null) {
          missed += 1;
          out.push(hunk);
          continue;
        }
        anchored += 1;
        var netBefore = (hunk.newStart - 1) - (hunk.oldStart - 1) + (deltaAt[part] || 0);
        out.push({
          oldStart: Math.max(1, startNew - netBefore),
          oldLines: hunk.oldLines,
          newStart: startNew,
          newLines: hunk.newLines,
          lines: hunk.lines
        });
      }
      return { hunks: out, aligned: anchored > 0 && missed === 0 };
    }
    /* 没对齐要在界面上看得出来：标题末尾加标记，别让人以为行号坏了 */
    function markUnaligned(payload) {
      if (!payload) { return payload; }
      var suffix = tr("changes.unalignedSuffix", "（片段内行号）");
      if (payload.display && String(payload.display).indexOf(suffix) < 0) {
        payload.display = String(payload.display) + suffix;
      }
      return payload;
    }
    /* 补位 diff 的最终载荷（异步：要读文件才能对齐行号） */
    function alignedDiffPayload(entry, index) {
      var f = entry.files[index];
      if (!f) { return Promise.resolve(null); }
      var base = {
        kind: "text", path: f.path, display: f.display,
        before: f.before, after: f.after, coarse: false, hunks: f.hunks
      };
      /* 只有绝对路径才交给 host 读：相对路径会让 host 按它自己的 cwd 解析，
         可能读到同名但不相干的文件（静默给出错行号，比不显示更糟）。 */
      var absPath = changesAbsPath(entry, f.path);
      if (!absPath) { return Promise.resolve({ payload: markUnaligned(base), aligned: false }); }
      return readTextFor(absPath).then(function (text) {
        if (!text) { return { payload: markUnaligned(base), aligned: false }; }
        var res = alignFileHunks(f, text);
        if (!res.hunks || res.hunks.length === 0) { return { payload: markUnaligned(base), aligned: false }; }
        base.hunks = res.hunks;
        return { payload: res.aligned ? base : markUnaligned(base), aligned: res.aligned };
      }, function () { return { payload: markUnaligned(base), aligned: false }; });
    }

    function changesJsonResponse(payload) {
      try {
        return new Response(JSON.stringify(payload), {
          status: 200,
          headers: { "content-type": "application/json", "cache-control": "no-store" }
        });
      } catch (e) { return null; }
    }

    /* ---------- 动作路由补位（会话释放后官方 /api/changes.open 只回 404） ----------
       官方那条路由要先查 Host 内存里的改动摘要才能把 file.path 解析成绝对路径，
       会话一释放就 404 —— 文件却还在盘上。这里补两件事：
         GET  → 由 host 枚举系统关联，返回真实应用列表（官方控件的主按钮＝第一个应用，
                菜单列全部；枚举不出来就给空数组，控件退化成只有「显示文件位置」）；
         POST → 用自己 host 半区的 /api/ui-tweaks/open-path 打开 / 定位 / 用指定应用打开。
       只对索引里已有的坐标生效，活会话照旧走官方原路（先试官方，404 才补位）。 */
    function changesAbsPath(entry, p) {
      var s = String(p == null ? "" : p);
      if (!s) { return null; }
      var isWin = /^[A-Za-z]:[\\/]/.test(s) || s.slice(0, 2) === "\\\\";
      if (isWin || s.charAt(0) === "/") { return s; }
      var cwd = entry && entry.cwd ? String(entry.cwd) : "";
      if (!cwd) { return null; }
      var sep = (/^[A-Za-z]:[\\/]/.test(cwd) || cwd.slice(0, 2) === "\\\\") ? "\\" : "/";
      return cwd.replace(/[\\/]+$/, "") + sep + s.replace(/^[\\/]+/, "").split("/").join(sep);
    }
    /* 调 host 半区回环路由（模块 5b 用；带超时，回包丢失不会吊死动作）。
       POST 的 8s 默认值比更新面板更短：动作补位失败要让用户尽快看到原因。 */
    function adapterHostPost(route, body, timeoutMs) {
      return hostJson("POST", route, body, timeoutMs || 8000);
    }

    function installChangesFetchAdapter() {
      if (adapterInstalled) { return; }
      if (typeof window === "undefined" || typeof window.fetch !== "function") { return; }
      var original = window.fetch;
      var patched = function (input, init) {
        var raw = "";
        try { raw = typeof input === "string" ? input : ((input && input.url) || ""); } catch (e0) { raw = ""; }
        var url = null;
        try { url = new URL(raw, (typeof location !== "undefined" && location.href) ? location.href : "http://localhost/"); } catch (e1) { url = null; }
        if (!url) { return original.apply(this, arguments); }
        var path = url.pathname || "";
        var isSummary = path.length >= ADAPTER_SUMMARY_SUFFIX.length && path.slice(-ADAPTER_SUMMARY_SUFFIX.length) === ADAPTER_SUMMARY_SUFFIX;
        var isDiff = path.length >= ADAPTER_DIFF_SUFFIX.length && path.slice(-ADAPTER_DIFF_SUFFIX.length) === ADAPTER_DIFF_SUFFIX;
        var isOpen = path.length >= ADAPTER_OPEN_SUFFIX.length && path.slice(-ADAPTER_OPEN_SUFFIX.length) === ADAPTER_OPEN_SUFFIX;
        if (!isSummary && !isDiff && !isOpen) { return original.apply(this, arguments); }
        var sessionId = url.searchParams.get("sessionId");
        var seq = url.searchParams.get("seq");
        var entry = changesEntryFor(sessionId, seq);
        if (!entry) { return original.apply(this, arguments); }
        if (isOpen) {
          /* 先走官方原路：活会话它本来就能干活（有真应用列表）。只有它答 404
             （会话释放：Host 内存里没有改动摘要了）才由我们补位。 */
          var self = this, args = arguments;
          var fallbackOpen = function () {
            var method = "GET";
            try { method = String((init && init.method) || "GET").toUpperCase(); } catch (eM) { method = "GET"; }
            var openIndex = Number(url.searchParams.get("index"));
            var openFile = entry.files[openIndex] || null;
            var openTarget = changesAbsPath(entry, openFile ? openFile.path : "");
            if (method === "GET") {
              /* 应用列表交给 host（复用官方 native-command 枚举系统关联，只回真实应用）；
                 host 不可用或枚举失败就给空数组 —— 官方控件的退化形态就是「显示文件位置」。 */
              return adapterHostPost("open-apps", { path: openTarget || "" }, 20000).then(function (r) {
                var apps = (r && r.ok && Array.isArray(r.apps)) ? r.apps : [];
                var res = changesJsonResponse(apps);
                if (!res) { return new Response("unavailable", { status: 500 }); }
                try {
                  console.info("[dsh-ui-tweaks:" + BUILD + "] 动作补位 · 应用列表 " + apps.length + " 项（" +
                    ((r && r.source) || "fallback") + (r && r.code ? " · " + r.code : "") + "）");
                } catch (e2) {}
                return res;
              });
            }
            if (!openTarget) {
              try { console.warn("[dsh-ui-tweaks:" + BUILD + "] 动作补位失败：拿不到绝对路径", openFile); } catch (e3) {}
              return Promise.resolve(new Response("no-path", { status: 404 }));
            }
            var openAction = url.searchParams.get("action") === "reveal" ? "reveal" : "open";
            /* 菜单里选中的应用 id 原样交给 host（它按官方 openNativeFileApplication 启动）；
               host 不认的 id 由它按默认关联打开，不会把点击变成失败。 */
            var openApp = url.searchParams.get("application") || "";
            return adapterHostPost("open-path", { path: openTarget, action: openAction, application: openApp }, 20000).then(function (r) {
              if (r && r.ok) { return new Response(null, { status: 204 }); }
              var code = r && r.code ? String(r.code) : "failed";
              var status = code === "path-not-found" ? 404 : (code === "timeout" ? 504 : 500);
              try {
                console.warn("[dsh-ui-tweaks:" + BUILD + "] 动作补位失败：" + code +
                  (r && r.source ? "（" + r.source + "）" : "") + " · " + openTarget);
              } catch (e4) {}
              return new Response(code, { status: status });
            });
          };
          var attempt;
          try { attempt = original.apply(self, args); }
          catch (eA) { return fallbackOpen(); }
          if (!attempt || typeof attempt.then !== "function") {
            /* 不是 Promise（被别的包装改了签名）：原样交回 */
            return attempt;
          }
          return attempt.then(function (res) {
            if (res && res.status === 404) { return fallbackOpen(); }
            return res;
          }, function () { return fallbackOpen(); });
        }
        /* 与「打开方式」同一策略：先请官方原路，只有官方 404（会话已释放、Host 内存里
           没有整文件快照）才用会话日志里的片段重建顶上。官方数据的行号是文件绝对行号；
           我们的片段数据只能从 1 开始，所以活会话绝不能被我们抢答。 */
        var synthSelf = this, synthArgs = arguments;
        var synthesize = function () {
          var index = Number(url.searchParams.get("index"));
          var respondWith = function (payload, aligned) {
            if (!payload) { return null; }
            var response = changesJsonResponse(payload);
            if (!response) { return null; }
            try {
              console.info("[dsh-ui-tweaks:" + BUILD + "] 改动卡数据由会话日志重建 · " +
                (isSummary ? "summary" : "diff #" + index +
                  (aligned ? "（已按文件内容对齐行号）" : "（未对齐：显示片段内行号）")) +
                " · turn " + entry.turn);
            } catch (e2) {}
            return Promise.resolve(response);
          };
          if (isSummary) { return respondWith(changesSummaryPayload(entry), false); }
          return alignedDiffPayload(entry, index).then(function (out) {
            return respondWith(out && out.payload, !!(out && out.aligned));
          }, function () { return respondWith(changesDiffPayload(entry, index), false); });
        };
        var officialAttempt;
        try { officialAttempt = original.apply(synthSelf, synthArgs); }
        catch (eA2) { return synthesize() || original.apply(synthSelf, synthArgs); }
        if (!officialAttempt || typeof officialAttempt.then !== "function") { return officialAttempt; }
        return officialAttempt.then(function (res) {
          if (res && res.status === 404) {
            /* 补位可能返回 null（例如 index 越界）：那就把官方的 404 原样交回，
               别让调用方收到一个空响应对象。 */
            return Promise.resolve(synthesize()).then(function (syn) { return syn || res; });
          }
          return res;
        }, function () {
          return Promise.resolve(synthesize()).then(function (syn) {
            return syn || original.apply(synthSelf, synthArgs);
          });
        });
      };
      adapterOriginalFetch = original;
      adapterPatchedFetch = patched;
      window.fetch = patched;
      adapterInstalled = true;
    }

    function uninstallChangesFetchAdapter() {
      if (!adapterInstalled) { return; }
      if (typeof window !== "undefined" && window.fetch === adapterPatchedFetch && adapterOriginalFetch) {
        window.fetch = adapterOriginalFetch;
      }
      adapterInstalled = false;
      adapterPatchedFetch = null;
      adapterOriginalFetch = null;
    }

    function installChangesCard(scope, ctx) {
      if (!REACT) { throw new Error("ui-tweaks: require(\"react\") 不可用，跳过改动补位卡"); }
      var s = scope || ctx || {};
      var conv = s.uiConversation || (ctx && ctx.uiConversation) || null;
      var slots = s.slots || (ctx && ctx.slots) || null;
      if (!conv || !conv.events || typeof conv.events.register !== "function") {
        throw new Error("ui-tweaks: uiConversation.events 不可用");
      }
      if (!slots || typeof slots.register !== "function" || typeof slots.inject !== "function") {
        throw new Error("ui-tweaks: slots 服务不可用");
      }
      var definition = changesDefinition();
      /* 模块 5b：先装数据适配层。装了之后，已释放会话里官方卡会自己长出来（我们这张卡
         因为探测同样被答成 200 而自动让位）；活会话不受影响（原生 200 优先，我们不拦）。 */
      adapterCtx = ctx || null;
      guard("changes-adapter", installChangesFetchAdapter);
      try {
        if (ctx && typeof ctx.effect === "function") {
          ctx.effect(function () { return uninstallChangesFetchAdapter; });
        }
      } catch (e) {}
      /* 回归闸：buildLocationData 是卡片唯一的取数通路，缺了它 state 恒 null、卡片静默
         不画（0.2.0 的真实缺陷）。这里宁可显式报错，也不要再静默消失一次。 */
      if (typeof definition.buildLocationData !== "function") {
        throw new Error("ui-tweaks: changesDefinition 缺 buildLocationData，补位卡不会渲染");
      }
      conv.events.register(definition);
      /* 官方卡的开关（「显示编码工具视图」）。拿不到就保持 null → useDevToolsEnabled 按
         「可能开着」走探测，行为与 0.2.0 一致。configForms 缺失时 ctx.inject 的回调不会
         执行（Cordis 语义），所以这里不当作错误。 */
      try {
        ctx.inject(["configForms"], function (cfg) {
          try {
            var cf = cfg && cfg.configForms ? cfg.configForms : cfg;
            if (cf && cf.developerTools && cf.developerTools.enabled) { devToolsStore = cf.developerTools.enabled; }
          } catch (e) {}
        });
      } catch (e) {}
      try {
        ctx.inject(["sidebarRight"], function (right) {
          try {
            var svc = right && right.sidebarRight ? right.sidebarRight : right;
            if (svc && typeof svc.openResource === "function") { sidebarRightForChanges = svc; }
          } catch (e) {}
        });
      } catch (e) {}
      slots.inject("conversation.chat.turnTail", function () {
        return slots.register({
          name: "conversation.chat.turnTail",
          id: CHANGES_KIND,
          order: 30,
          inject: function (sessionId) { return { sessionId: sessionId }; }
        }, changesCard);
      });
      try {
        ctx.on("connection/reset", function () {
          probeCache = {};
          rootTurn = {};
          changesCoordinates = {};   /* 换连接后旧坐标（含合成 seq）一律作废，避免串轮 */
        });
      } catch (e) {}
    }

    /* 模块 8：改动审查默认单栏 -------------------------------------------------
       官方 ReviewTab 的本地 store 在「新建标签」时写死 `split: true`（双栏），
       没有对外配置项（deliverables client：createReviewStore().navigated →
       { split: true, wrap: false }）。这里在新审查标签挂进 DOM 后，如果它仍是
       双栏，就点一次它自己的切换按钮（[data-review-tool="split"]），把这次的
       默认视图切成 unified（单栏）。
       边界：
         - 只处理**新出现**的标签（不劫持用户已经手动切换过的旧标签）；
         - 用 data-dshuiw-unified 标记，避免每次重渲染都点一次；
         - React 先插外层节点再渲染内部 header，所以按钮可能还没出现 →
           150ms × 4 次重试；切换在首屏内完成，不会明显闪。
       关闭方式：localStorage.setItem("dshuiw.reviewUnified", "0") 后刷新。
       ------------------------------------------------------------------------ */
    var REVIEW_UNIFIED_KEY = "dshuiw.reviewUnified";

    function installReviewUnified() {
      var enabled = true;
      try {
        var v = localStorage.getItem(REVIEW_UNIFIED_KEY);
        if (v === "0" || v === "false") { enabled = false; }
      } catch (e0) {}
      if (!enabled || typeof MutationObserver !== "function") { return; }

      function handled(el) { return el.getAttribute("data-dshuiw-unified") === "1"; }
      function mark(el) { try { el.setAttribute("data-dshuiw-unified", "1"); } catch (e) {} }

      function tryAct(el, left) {
        if (handled(el)) { return; }
        var view = el.querySelector('[data-review-view]');
        if (!view) {
          /* 视图还没渲染出来：别急着标记，重试几次 */
          if (left > 0) { setTimeout(function () { tryAct(el, left - 1); }, 150); }
          return;
        }
        if (view.getAttribute("data-review-view") !== "split") { mark(el); return; }
        var btn = el.querySelector('[data-review-tool="split"]');
        if (!btn) {
          if (left > 0) { setTimeout(function () { tryAct(el, left - 1); }, 150); }
          return;
        }
        mark(el);
        try { btn.click(); } catch (e1) {}
      }

      function watch(el) {
        if (!el || el.nodeType !== 1 || handled(el)) { return; }
        if (!el.hasAttribute || !el.hasAttribute("data-changes-review")) { return; }
        tryAct(el, 4);
      }

      var mo = new MutationObserver(function (records) {
        for (var i = 0; i < records.length; i++) {
          var added = records[i].addedNodes;
          for (var j = 0; j < added.length; j++) {
            var n = added[j];
            if (!n || n.nodeType !== 1) { continue; }
            watch(n);
            if (n.querySelectorAll) {
              var inner = n.querySelectorAll('[data-changes-review]');
              for (var k = 0; k < inner.length; k++) { watch(inner[k]); }
            }
          }
        }
      });
      try {
        mo.observe(document.body, { childList: true, subtree: true });
        onDispose(function () { try { mo.disconnect(); } catch (e3) {} });
      } catch (e2) {}
    }

    /* ======================================================================
     * 模块 9：分叉会话跟随父会话（0.2.9）
     *
     * 目标：分叉出来的会话在侧栏排在父会话正下方。
     * 难点：fork 子会话的 header 里没有 parentSession（只有 subagent 有），
     *   而侧栏排序 orderByRecency() 只读 summary.updatedAt —— 数据层没有父子关系可用。
     * 做法：
     *   ① 包装 sessions.fork 记录 parent→child（localStorage 持久化）；
     *   ② 包装 sessions.list.getSnapshot，派生一份快照，把每个分叉子的 updatedAt
     *      压到「父.updatedAt − 0.001 × 同父序号」（链式 fork 递归累计）；
     *   ③ 侧栏原有排序原样生效，子会话自然落到父会话下方。
     * 副作用：悬浮时间只差几毫秒（肉眼不可见）；FORK_FOLLOW_PARENT=false 即整体停用。
     * ==================================================================== */
    var FORK_FOLLOW_PARENT = true;
    var uiWorkspaceService = null;   /* 由 ctx.inject(["uiWorkspace"]) 注入后赋值 */
    var uiSessionService = null;     /* uiSession.sessionStatus：running 的权威来源 */
    var FORK_PARENT_KEY = "dsh-ui-tweaks:fork-parents";
    var FORK_PARENT_MAX = 500;
    var FORK_EPSILON = 0.001;   /* 毫秒的千分之一：只影响排序，不影响任何时间显示 */

    /* 纯函数：算出每个分叉子会话应有的 updatedAt。byId 为 summary 表，
       parents 为 {childId: parentId}；返回 {childId: value}（空对象表示无可调整项）。 */
    function deriveForkOrder(byId, parents) {
      var out = {};
      if (!byId || !parents) { return out; }
      var memo = {};
      function siblingIndex(parentId, childId) {
        var sibs = [];
        for (var key in parents) {
          if (parents[key] === parentId && byId[key]) { sibs.push(key); }
        }
        sibs.sort(function (a, b) {
          var ua = Number(byId[a] && byId[a].updatedAt) || 0;
          var ub = Number(byId[b] && byId[b].updatedAt) || 0;
          return ua - ub || (a < b ? -1 : 1);
        });
        var at = sibs.indexOf(childId);
        return at < 0 ? 0 : at;
      }
      function valueOf(id, seen) {
        if (Object.prototype.hasOwnProperty.call(memo, id)) { return memo[id]; }
        var parent = parents[id];
        if (!parent || !byId[parent] || parent === id) { memo[id] = null; return null; }
        if (seen && seen[id]) { memo[id] = null; return null; }   /* 环：放弃 */
        var nextSeen = {};
        if (seen) { for (var k in seen) { nextSeen[k] = true; } }
        nextSeen[id] = true;
        var parentValue;
        if (parents[parent] && byId[parents[parent]]) {
          parentValue = valueOf(parent, nextSeen);          /* 父本身也是分叉：递归 */
          if (parentValue === null) { memo[id] = null; return null; }
        } else {
          parentValue = Number(byId[parent].updatedAt) || 0;
        }
        var value = parentValue - FORK_EPSILON * (siblingIndex(parent, id) + 1);
        memo[id] = value;
        return value;
      }
      for (var id2 in parents) {
        if (!byId[id2]) { continue; }
        var v = valueOf(id2, null);
        if (v !== null) { out[id2] = v; }
      }
      return out;
    }

    /* 插件配置（prefs）：排序增强开关 + 配置区置顶。host 端点 /api/ui-tweaks/prefs。 */
    /* 功能开关：启动时在浏览器侧同步读取（localStorage 镜像），改完下次启动生效。
       这些模块都是启动时注入的 DOM 补丁/事件包装，运行中卸载会破坏 React 节点。 */
    var FEATURE_DEFAULTS = {
      tablefix: true, scrollbar: true, changes: true, reviewUnified: true, anim: true,
      layoutMemory: true, sidebarPins: true, expandAll: true, updates: true, pathPicker: true, handleHover: true, globalSearchShortcut: true, inConversationFind: true,
      imeSelectionFix: true
    };
    var featureFlags = (function () {
      var out = {};
      for (var fk in FEATURE_DEFAULTS) { out[fk] = true; }
      try {
        var saved = JSON.parse(window.localStorage.getItem("dshuiw.features") || "null");
        if (saved && typeof saved === "object") {
          for (var sk in out) { if (typeof saved[sk] === "boolean") { out[sk] = saved[sk]; } }
        }
      } catch (e) {}
      return out;
    })();
    function featureOn(key) { return featureFlags[key] !== false; }
    function saveFeatureMirror() {
      try { window.localStorage.setItem("dshuiw.features", JSON.stringify(featureFlags)); } catch (e) {}
    }
    var PREFS_DEFAULT = {
      order: { enabled: true, forkFollow: true, pinRunning: true },
      ui: { configOnTop: true, pluginListSort: true, hideSelfRow: true },
      features: FEATURE_DEFAULTS
    };
    var prefs = JSON.parse(JSON.stringify(PREFS_DEFAULT));
    var pinRowEnabled = true;      /* order.enabled */
    var forkFollowEnabled = true;  /* order.enabled && order.forkFollow */
    var pinRunEnabled = true;      /* order.enabled && order.pinRunning */
    var prefsKnown = false;        /* 首次成功读到配置前，不碰排序模式（避免误切） */
    var sortWasOn = false;         /* 本次运行中是否曾开启「手动排序」：只在开→关时回切一次 */
    function applyPrefs(p) {
      if (!p || typeof p !== "object") { return; }
      var next = JSON.parse(JSON.stringify(PREFS_DEFAULT));
      try {
        if (p.order) { for (var k in next.order) { if (typeof p.order[k] === "boolean") { next.order[k] = p.order[k]; } } }
        if (p.ui) { for (var k2 in next.ui) { if (typeof p.ui[k2] === "boolean") { next.ui[k2] = p.ui[k2]; } } }
        if (p.features) {
          for (var k3 in next.features) {
            if (typeof p.features[k3] === "boolean") { next.features[k3] = p.features[k3]; featureFlags[k3] = p.features[k3]; }
          }
          saveFeatureMirror();
        }
      } catch (e) {}
      prefs = next;
      prefsKnown = true;
      pinRowEnabled = next.order.enabled;
      forkFollowEnabled = next.order.forkFollow;          /* 独立开关，不依赖手动排序 */
      pinRunEnabled = next.order.enabled && next.order.pinRunning;
      try { applyConfigOnTop(next.ui.configOnTop); } catch (e2) {}
      try { applyPluginListSort(next.ui.pluginListSort); } catch (e3) {}
      hideSelfRowOn = next.ui.hideSelfRow !== false;
      try { if (window.__dshuiw && window.__dshuiw.refreshDetail) { window.__dshuiw.refreshDetail(); } } catch (e4) {}
    }
    function refreshPrefs() {
      try {
        hostGet("prefs", 4000).then(function (r) {
          if (!r || !r.ok) { return; }
          applyPrefs(r.prefs);
        }, function () {});
      } catch (e) {}
    }

    function installForkOrdering(scoped, rootCtx) {
      if (!FORK_FOLLOW_PARENT) { return; }
      var svcCtx = scoped || null;
      var svc = (scoped && scoped.sessions) || (rootCtx && rootCtx.sessions) || null;
      var wsSvc = (scoped && scoped.workspaces) || (rootCtx && rootCtx.workspaces) || null;
      if (!svc || !svc.list || typeof svc.list.getSnapshot !== "function" || typeof svc.fork !== "function") { return; }
      try {
        console.info("[dsh-ui-tweaks:" + BUILD + "] fork-order 已安装 · sessions=" + !!svc +
          " · workspaces=" + !!wsSvc +
          " · insert=" + !!(wsSvc && typeof wsSvc.insertSessionBefore === "function"));
      } catch (e0) {}
      /* 手动排序（orderBy=manual）下侧栏不读 updatedAt，只认 workspace.sessionIds 里保存的顺序；
         新会话不在其中就被追加到末尾。官方给了现成 RPC：workspaces.insertSessionBefore()。
         分叉后把子会话插到「父会话的下一个会话」之前（父在末尾则传 undefined 追加）。 */
      /* 调试日志：只打前几次，别刷屏（真机定位用，稳定后可删） */
      var placeLogCount = 0;
      function placeLog(msg, extra) {
        if (placeLogCount >= 40) { return; }
        placeLogCount += 1;
        try { console.info("[dsh-ui-tweaks:" + BUILD + "] fork-order: " + msg + (extra === undefined ? "" : " · " + extra)); } catch (e) {}
      }

      var pending = {};   /* childId → 首次尝试时刻：等待写进手动顺序的分叉 */
      var placed = {};    /* childId → true：已确认就位 */

      function workspaceOf(items, sessionId) {
        for (var i = 0; i < items.length; i++) {
          var ids = items[i] && Array.isArray(items[i].sessionIds) ? items[i].sessionIds : null;
          if (ids && ids.indexOf(sessionId) >= 0) { return { view: items[i], ids: ids }; }
        }
        return null;
      }

      function placeChild(parentId, childId) {
        if (!wsSvc || !wsSvc.list || typeof wsSvc.list.getSnapshot !== "function" ||
            typeof wsSvc.insertSessionBefore !== "function") {
          placeLog("跳过：workspace 服务不可用", "insertSessionBefore=" + !!(wsSvc && wsSvc.insertSessionBefore));
          return;
        }
        if (pending[childId] === undefined) { pending[childId] = Date.now(); }
        var tries = 0;
        function attempt() {
          if (placed[childId]) { delete pending[childId]; return; }
          tries += 1;
          var items = null;
          try {
            var snap = wsSvc.list.getSnapshot();
            items = (snap && snap.items) || null;
          } catch (e) { items = null; }
          if (!items || !items.length) { placeLog("没有工作区投影", "tries=" + tries); schedule(); return; }
          var found = workspaceOf(items, parentId);
          if (!found) { placeLog("工作区里还没有父会话", "items=" + items.length + " · tries=" + tries); schedule(); return; }
          var at = found.ids.indexOf(parentId);
          if (found.ids[at + 1] === childId) {
            placed[childId] = true; delete pending[childId];
            return;
          }
          if (found.ids.indexOf(childId) < 0) {
            placeLog("工作区里还没有子会话", "ids=" + found.ids.length + " · tries=" + tries);
            schedule();
            return;
          }
          var beforeId = found.ids[at + 1];
          var p = wsSvc.insertSessionBefore(found.view.workspaceId, childId, beforeId);
          if (p && typeof p.then === "function") {
            p.then(function (r) {
              if (r && r.ok === false) {
                placeLog("插入被拒", String((r.error && r.error.code) || "unknown") + " · tries=" + tries);
                schedule();
                return;
              }
              placed[childId] = true; delete pending[childId];
              placeLog("已插入", childId);
            }, function (e) {
              placeLog("插入异常", String((e && e.message) || e) + " · tries=" + tries);
              schedule();
            });
          }
          return;
        }
        function schedule() {
          if (tries >= 12) { placeLog("放弃", childId); delete pending[childId]; return; }
          setTimeout(function () { try { attempt(); } catch (e) {} }, Math.min(2000, 150 * tries + 120));
        }
        try { attempt(); } catch (e) {}
      }

      /* 会话列表变动时兜底重试：fork 之后投影可能晚到，靠这条把没落位的补上 */
      var reconcileAt = 0;
      /* 手动排序的真正顺序在客户端视图缓存 sessionOrderByAccount 里（持久化 dsh.workspace.view.v5）。
         服务端 insertSessionBefore 只改 workspace.sessionIds，界面不会变 —— 真机表现“已插入但不动”。
         ui-workspace 把 viewInstance.actions 作为 uiWorkspace.view 暴露出来，直接调
         setSessionOrder 就能把子会话写进父会话后面。 */
      function readViewCache() {
        try {
          var doc = JSON.parse(window.localStorage.getItem("dsh.workspace.view.v5") || "null");
          return doc && typeof doc === "object" ? doc : {};
        } catch (e) { return {}; }
      }
      /* 统一写入口：官方 setSessionOrder 在手动模式下会 Object.assign 整个
         sessionOrderByAccount，所以 initialOrders 必须传“当前已保存的各组顺序”，
         不能传服务端顺序（否则会把其它工作区的顺序一起覆盖）。 */
      function writeOrder(key, order, why) {
        var acts = uiWorkspaceService && uiWorkspaceService.view;
        if (!acts || typeof acts.setSessionOrder !== "function") { placeLog("视图动作不可用", "setSessionOrder"); return false; }
        var doc = readViewCache();
        if (doc.orderBy !== "manual") { return false; }
        var initial = {};
        try {
          var c = doc.sessionOrderByAccount || {};
          for (var k in c) { if (Array.isArray(c[k])) { initial[k] = c[k].slice(); } }
        } catch (e) { initial = {}; }
        try {
          acts.setSessionOrder(key, order, initial);
          lastWritten[key] = order.join("|");
          localOrders[key] = order.slice();
          placeLog("手动顺序已写入", (key || "未分组").slice(0, 8) + " · " + why);
          return true;
        } catch (e2) { placeLog("手动顺序写入失败", String((e2 && e2.message) || e2)); return false; }
      }
      var localOrders = {};   /* 每个分组本进程内的权威顺序：localStorage 落盘有延迟，连续写入不能读它 */
      var lastWritten = {};   /* 上次写进去的顺序（判断缓存是否已被用户改过） */
      function numberInTitle(byId, id) {
        try {
          var s = byId[id];
          var t = s && typeof s.title === "string" ? s.title.trim() : "";
          var m = /^(.*?)\s*\((\d+)\)$/.exec(t);
          return m ? Number(m[2]) : 999999;
        } catch (e) { return 999999; }
      }
      function syncManualOrder(parentId, childId) {
        var ui = uiWorkspaceService || null;
        var acts = ui && ui.view ? ui.view : null;
        if (!acts || typeof acts.setSessionOrder !== "function") {
          placeLog("视图动作不可用", "view=" + !!acts + " · set=" + !!(acts && acts.setSessionOrder));
          return;
        }
        var key = null, memberIds = null;
        try {
          var items = ((wsSvc && wsSvc.list && wsSvc.list.getSnapshot()) || {}).items || [];
          for (var i = 0; i < items.length; i++) {
            if (Array.isArray(items[i].sessionIds) && items[i].sessionIds.indexOf(parentId) >= 0) {
              key = items[i].workspaceId;
              memberIds = items[i].sessionIds;
              break;
            }
          }
        } catch (e) {}
        if (key === null) { return; }
        if (memberIds.indexOf(childId) < 0) { return; }   /* 子会话还没进工作区：由 pending 重试 */
        var doc = readViewCache();
        if (doc.orderBy !== "manual") { return; }          /* 更新时间模式走 updatedAt 微调 */
        var byId = {};
        try { byId = ((svc && svc.list && svc.list.getSnapshot()) || {}).byId || {}; } catch (eB) {}
        /* 只做“最小编辑”：以当前保存的顺序为底，只挪动父会话名下的分叉，
           绝不重建整张顺序表 —— 重建会用服务端顺序覆盖用户手动拖过的位置
           （真机：dsh-db-console 被顶到第三）。 */
        var cached = doc.sessionOrderByAccount && doc.sessionOrderByAccount[key];
        if (!Array.isArray(cached)) { return; }            /* 没有已保存顺序就不掺和 */
        /* 缓存可能是我们刚写、还没落盘的那份（localStorage 有延迟）；
           如果缓存和我们上次写的不一致，说明用户拖动过，以缓存为准。 */
        var cacheKey = cached.join("|");
        var base = (lastWritten[key] && cacheKey === lastWritten[key] && localOrders[key])
          ? localOrders[key].slice()
          : cached.slice();
        if (base.indexOf(parentId) < 0) { return; }
        var kids = [childId];      /* 新分叉还没进保存顺序，必须自己带上 */
        for (var c2 in parents) {
          if (c2 === childId) { continue; }
          if (parents[c2] === parentId && base.indexOf(c2) >= 0) { kids.push(c2); }
        }
        kids.sort(function (a, b) { return numberInTitle(byId, a) - numberInTitle(byId, b); });
        var without = base.filter(function (id) { return kids.indexOf(id) < 0; });
        var pidx = without.indexOf(parentId);
        if (pidx < 0) { return; }
        var finalOrder = without.slice();
        for (var q = kids.length - 1; q >= 0; q--) { finalOrder.splice(pidx + 1, 0, kids[q]); }
        if (writeOrder(key, finalOrder, "父后 " + kids.length + " 个")) { delete pending[childId]; }
      }

      function reconcile() {
        var now = Date.now();
        if (now - reconcileAt < 800) { return; }
        reconcileAt = now;
        for (var cid in pending) {
          if (now - pending[cid] > 60000) { delete pending[cid]; continue; }
          var pid = parents[cid];
          if (pid) {
            try { placeChild(pid, cid); } catch (e) {}
            try { syncManualOrder(pid, cid); } catch (e2) {}
          }
        }
        try { pinRunning(); } catch (eP) {}
      }

      /* 记录丢失（换设备/清缓存）时，用会话标题「父标题 (n)」重新推断父子关系 */
      function seedParentsFromTitles() {
        try {
          var raw = originalGet ? originalGet.call(listObj) : null;
          if (!raw || !raw.byId) { return 0; }
          var byTitle = {};
          for (var id in raw.byId) {
            var t = raw.byId[id] && raw.byId[id].title;
            if (typeof t !== "string") { continue; }
            t = t.trim();
            if (t && byTitle[t] === undefined) { byTitle[t] = id; }
          }
          var added = 0;
          for (var cid in raw.byId) {
            var s = raw.byId[cid];
            var tt = s && typeof s.title === "string" ? s.title.trim() : "";
            var m = /^(.*?)\s*\((\d+)\)$/.exec(tt);
            if (!m) { continue; }
            var pid = byTitle[m[1].trim()];
            if (!pid || pid === cid) { continue; }
            if (parents[cid] !== pid) { parents[cid] = pid; added += 1; }
          }
          if (added) { saveParents(parents); }
          return added;
        } catch (e) { return 0; }
      }
      function startupSync() {
        /* 只在启动时统计，不写任何顺序：历史分叉如果不在当前手动顺序里，
           强行重建会把用户手动拖过的位置一起覆盖（真机：dsh-db-console 被顶下来）。
           分叉当时已经写过一次，之后以用户拖动为准。 */
        var added = seedParentsFromTitles();
        placeLog("启动统计", "记录=" + Object.keys(parents).length + " · 新推断=" + added + " · 不做自动排序");
      }

      /* 模块 13：排序增强。开关来自插件配置（/api/ui-tweaks/prefs），
         order.enabled=总开关、forkFollow=分叉跟随、pinRunning=运行中置顶。
         prefs/applyPrefs 定义在模块作用域（配置面板也要用）。 */
      var runSince = {};       /* id → 首次观察到 running 的时间：多个执行中会话按它排序（先开始的在前） */
      /* 诊断日志：最近 20 次置顶判定的输入与结果（只写 localStorage，不联网） */
      function pinLog(entry) {
        try {
          var arr = [];
          try { arr = JSON.parse(window.localStorage.getItem("dshuiw.pinLog") || "[]") || []; } catch (e) {}
          /* 同状态不重复记：legacy 1.2s 轮询会把有价值的写入记录挤掉 */
          var last = arr.length ? arr[arr.length - 1] : null;
          if (last && JSON.stringify(Object.assign({}, last, { t: 0 })) === JSON.stringify(Object.assign({}, entry, { t: 0 }))) { return; }
          arr.push(entry);
          while (arr.length > 20) { arr.shift(); }
          window.localStorage.setItem("dshuiw.pinLog", JSON.stringify(arr));
          hostBeacon("pin", arr.slice(-3));
        } catch (e2) {}
      }
      /* 取 uiWorkspace 服务：ctx.inject 的回调在真机上没触发（pinLog 全是 no-uiWorkspace），
         改成每次判定时用 ctx.get 惰性解析；两个 ctx 都试，服务一就绪立刻生效。 */
      function resolveWorkspaceService() {
        if (uiWorkspaceService && uiWorkspaceService.view) { return uiWorkspaceService; }
        var cands = [svcCtx, rootCtx];
        for (var i = 0; i < cands.length; i++) {
          var c = cands[i];
          if (!c) { continue; }
          try {
            var got = typeof c.get === "function" ? c.get("uiWorkspace") : null;
            if (got && got.view) { uiWorkspaceService = got; return got; }
          } catch (e) {}
          try { if (c.uiWorkspace && c.uiWorkspace.view) { uiWorkspaceService = c.uiWorkspace; return uiWorkspaceService; } } catch (e2) {}
        }
        return null;
      }
      /* 排序增强的总开关 = 插件页「会话排序增强」组件（loader 条目）的启用状态。
         开：首次把排序模式切到手动（用所有工作区的 sessionIds 作初值），并启用分叉跟随/运行中置顶；
         关：切回官方默认（updated），并且不再写任何顺序。 */
      var runningWatchBound = false;
      var ORDER_BACKUP_KEY = "dshuiw.orderBackup";
      function readOrderBackup() {
        try {
          var d = JSON.parse(window.localStorage.getItem(ORDER_BACKUP_KEY) || "null");
          return d && d.orders && typeof d.orders === "object" && !Array.isArray(d.orders) ? d : null;
        } catch (e) { return null; }
      }
      function saveOrderBackup() {
        try {
          var doc = readViewCache();
          var cache = doc && doc.sessionOrderByAccount ? doc.sessionOrderByAccount : null;
          if (!cache) { return; }
          var copy = {}, n = 0;
          for (var k in cache) {
            if (Array.isArray(cache[k]) && cache[k].length) { copy[k] = cache[k].slice(); n++; }
          }
          if (!n) { return; }   /* 没有可备份的顺序，别把旧备份覆盖成空 */
          window.localStorage.setItem(ORDER_BACKUP_KEY, JSON.stringify({ at: Date.now(), orders: copy }));
        } catch (e2) {}
      }
      function buildInitialOrders() {
        var out = {};
        /* ① 现有缓存是权威：切换排序模式时绝不能拿旧备份/创建顺序覆盖它 */
        try {
          var doc = readViewCache();
          var cache = doc && doc.sessionOrderByAccount ? doc.sessionOrderByAccount : {};
          for (var key in cache) {
            if (Array.isArray(cache[key]) && cache[key].length) { out[key] = cache[key].slice(); }
          }
        } catch (e) {}
        /* ② 缓存里没有的工作区，用「当前看到的时间顺序」补，而不是 sessionIds 的创建顺序 */
        try {
          var items = ((wsSvc && wsSvc.list && wsSvc.list.getSnapshot()) || {}).items || [];
          var byId = {};
          try { byId = ((svc && svc.list && svc.list.getSnapshot()) || {}).byId || {}; } catch (eBy) {}
          for (var i = 0; i < items.length; i++) {
            var g = items[i];
            var k = g && (g.workspaceId || g.key);
            if (!k || !Array.isArray(g.sessionIds)) { continue; }
            if (out[k] && out[k].length) { continue; }
            var ids = g.sessionIds.slice();
            ids.sort(function (a, b) {
              return ((byId[b] && byId[b].updatedAt) || 0) - ((byId[a] && byId[a].updatedAt) || 0);
            });
            if (ids.length) { out[k] = ids; }
          }
        } catch (e2) {}
        /* ③ 只有在完全没有顺序时（刚关过开关，缓存被清空）才用备份 */
        if (Object.keys(out).length === 0) {
          try {
            var backup = readOrderBackup();
            if (backup) {
              for (var bj in backup.orders) {
                if (Array.isArray(backup.orders[bj]) && backup.orders[bj].length) { out[bj] = backup.orders[bj].slice(); }
              }
            }
          } catch (e3) {}
        }
        return out;
      }
      function ensureManualMode() {
        try {
          var doc = readViewCache();
          if (doc.orderBy === "manual") { return true; }
          var acts = uiWorkspaceService && uiWorkspaceService.view;
          if (!acts || typeof acts.setOrderBy !== "function") { return false; }
          acts.setOrderBy("manual", buildInitialOrders());
          pinLog({ t: Date.now(), mode: "manual-on", at: Date.now() });
          return true;
        } catch (e) {
          pinLog({ t: Date.now(), mode: "manual-err", code: String((e && e.message) || e) });
          return false;
        }
      }
      function ensureOfficialMode() {
        try {
          var doc = readViewCache();
          if (doc.orderBy !== "manual") { return; }
          var acts = uiWorkspaceService && uiWorkspaceService.view;
          if (!acts || typeof acts.setOrderBy !== "function") { return; }
          saveOrderBackup();   /* 切回官方前先把手动顺序备份，重新打开时原样还原 */
          acts.setOrderBy("updated", {});
          pinLog({ t: Date.now(), mode: "official-on", at: Date.now() });
        } catch (e) {
          pinLog({ t: Date.now(), mode: "official-err", code: String((e && e.message) || e) });
        }
      }
      /* 单个工作区「按时间重新排序」：备份当前顺序 → 用该工作区当前成员的时间序写回 */
      function resetWorkspaceOrder(key) {
        try {
          resolveWorkspaceService();
          var acts = uiWorkspaceService && uiWorkspaceService.view;
          if (!acts || typeof acts.setSessionOrder !== "function" || !key) { return; }
          var items = ((wsSvc && wsSvc.list && wsSvc.list.getSnapshot()) || {}).items || [];
          var g = null;
          for (var i = 0; i < items.length; i++) { if (items[i] && items[i].workspaceId === key) { g = items[i]; break; } }
          if (!g || !Array.isArray(g.sessionIds) || g.sessionIds.length === 0) { return; }
          var byId = {};
          try { byId = ((svc && svc.list && svc.list.getSnapshot()) || {}).byId || {}; } catch (eBy) {}
          var ids = g.sessionIds.slice().sort(function (a, b) {
            return ((byId[b] && byId[b].updatedAt) || 0) - ((byId[a] && byId[a].updatedAt) || 0);
          });
          var doc = readViewCache();
          var initial = {};
          var cache = doc && doc.sessionOrderByAccount ? doc.sessionOrderByAccount : {};
          for (var k in cache) { if (Array.isArray(cache[k])) { initial[k] = cache[k].slice(); } }
          saveOrderBackup();
          acts.setSessionOrder(key, ids, initial);
          pinLog({ t: Date.now(), reset: String(key).slice(0, 8), n: ids.length });
        } catch (e) {}
      }
      try {
        var dbg = window.__dshuiw || (window.__dshuiw = {});
        dbg.resetWorkspace = resetWorkspaceOrder;
      } catch (eDbg) {}
      /* 会话开始执行的即时触发器：官方事件与 uiSession 订阅二选一，谁先可用用谁 */
      function bindRunningWatch() {
        if (runningWatchBound) { return; }
        var kick = function () {
          lastPinAt = 0;
          setTimeout(function () { try { pinRunning(); } catch (e) {} }, 60);
        };
        try {
          var ui = uiSessionService;
          if (ui && ui.sessionStatus && typeof ui.sessionStatus.subscribe === "function") {
            ui.sessionStatus.subscribe(function () { kick(); });
            runningWatchBound = true;
            return;
          }
        } catch (e) {}
        try {
          var r = rootCtx && rootCtx.remote;
          if (r && typeof r.$on === "function") {
            r.$on("api-session/status", function (sessionId, running) { if (running) { kick(); } });
            runningWatchBound = true;
          }
        } catch (e2) {}
      }
      function resolveSessionService() {
        if (uiSessionService) { return uiSessionService; }
        var cands = [svcCtx, rootCtx];
        for (var i = 0; i < cands.length; i++) {
          var c = cands[i];
          if (!c) { continue; }
          try {
            var got = typeof c.get === "function" ? c.get("uiSession") : null;
            if (got) { uiSessionService = got; return got; }
          } catch (e) {}
          try { if (c.uiSession) { uiSessionService = c.uiSession; return uiSessionService; } } catch (e2) {}
        }
        return null;
      }
      function pinRunning() {
        var svcOk = resolveWorkspaceService();
        resolveSessionService();
        if (!prefsKnown) { return; }   /* 还没读到配置：不切模式、不写顺序 */
        if (!pinRowEnabled) {
          /* 只在「本次运行中曾开启过」时回切一次官方排序；
             开关本来就没开时不碰 DSH 的排序模式，否则用户原生切手动会被我们反复冲掉。 */
          if (sortWasOn && svcOk) { ensureOfficialMode(); }
          sortWasOn = false;
          return;
        }
        sortWasOn = true;
        if (!svcOk) {
          pinLog({
            t: Date.now(), skip: "no-uiWorkspace",
            hasGet: !!(svcCtx && typeof svcCtx.get === "function"),
            uiSession: !!uiSessionService, patched: !!patchedGet
          });
          return;
        }
        bindRunningWatch();
        ensureManualMode();
        if (!pinRunEnabled) { return; }   /* 总开关开着但「运行中置顶」子项关掉：只保留手动排序 */
        var now = Date.now();
        if (now - lastPinAt < 1200) { return; }
        lastPinAt = now;
        var doc = readViewCache();
        if (doc.orderBy !== "manual") { pinLog({ t: Date.now(), skip: "orderBy=" + doc.orderBy }); return; }
        var cache = doc.sessionOrderByAccount || {};
        var byId = {}, items = [], statuses = null;
        try { byId = ((svc && svc.list && svc.list.getSnapshot()) || {}).byId || {}; } catch (e) { pinLog({ t: Date.now(), skip: "no-byId" }); return; }
        /* 真实 running 在 uiSession.sessionStatus（远端 api-session/status 推送维护），
           summary.byId[].running 多数时候是 undefined——之前拿它判断，所以永远不置顶 */
        try {
          var st = uiSessionService && uiSessionService.sessionStatus;
          var snap = st && typeof st.getSnapshot === "function" ? st.getSnapshot() : null;
          if (snap && typeof snap.get === "function") { statuses = snap; }
        } catch (eSt) { statuses = null; }
        try { items = ((wsSvc && wsSvc.list && wsSvc.list.getSnapshot()) || {}).items || []; } catch (e2) { items = []; }
        var pinnedIds = null;
        try { pinnedIds = ((wsSvc && wsSvc.list && wsSvc.list.getSnapshot()) || {}).pinnedSessionIds || null; } catch (ePin) { pinnedIds = null; }
        pinLog({
          t: Date.now(), items: items.length, uiSession: !!statuses,
          wsKeys: items[0] ? Object.keys(items[0]).slice(0, 8) : null,
          cacheKeys: Object.keys(cache).length, byId: Object.keys(byId).length,
          pins: pinnedIds ? pinnedIds.length : 0,
          sample: items[0] ? (items[0].workspaceId || items[0].id || null) : null
        });
        for (var i = 0; i < items.length; i++) {
          var g = items[i];
          var key = g.workspaceId || g.key || g.id;
          if (!key) { continue; }
          /* 侧栏的真实数据形状：workspaces.list.getSnapshot().items[] 里是
             { workspaceId, sessionIds }（不是 sessions 节点），手动顺序缓存也按
             workspaceId 存。之前按 byId[].workspaceId / g.sessions 找成员，
             两条都不存在 → 永远 skip no-order。 */
          var memberIds = g.sessionIds || null;
          if (!memberIds && g.sessions) {
            memberIds = [];
            for (var mi = 0; mi < g.sessions.length; mi++) {
              if (g.sessions[mi] && g.sessions[mi].id) { memberIds.push(g.sessions[mi].id); }
            }
          }
          var order = cache[key];
          if (!Array.isArray(order) || order.length === 0) {
            if (!memberIds || memberIds.length === 0) { pinLog({ t: Date.now(), key: String(key).slice(0, 8), skip: "no-order" }); continue; }
            order = memberIds.slice();
            pinLog({ t: Date.now(), key: String(key).slice(0, 8), derived: order.length });
          }
          var pinnedCount = 0;
          if (pinnedIds) { for (var pi = 0; pi < order.length; pi++) { if (pinnedIds.indexOf(order[pi]) >= 0) { pinnedCount++; } } }
          /* 缓存可能是旧的：新会话根本不在里面。先把成员补进来，否则「运行中」
             永远查不到（这是置顶时灵时不灵的根因之一）。 */
          if (memberIds && memberIds.length) {
            var seen = Object.create(null);
            for (var si = 0; si < order.length; si++) { seen[order[si]] = true; }
            var addedByMerge = 0;
            for (var mj = 0; mj < memberIds.length; mj++) {
              if (!seen[memberIds[mj]]) { order.push(memberIds[mj]); seen[memberIds[mj]] = true; addedByMerge++; }
            }
            if (addedByMerge > 0) { pinLog({ t: Date.now(), key: String(key).slice(0, 8), merged: addedByMerge, total: order.length }); }
          }
          var running = [], rest = [];
          for (var j = 0; j < order.length; j++) {
            var id = order[j];
            var s = byId[id];
            var stRow = statuses ? statuses.get(id) : null;
            var isRunning = stRow ? stRow.running === true : !!(s && s.running === true);
            if (isRunning) {
              if (!runSince[id]) { runSince[id] = Date.now(); }
              running.push(id);
            } else {
              delete runSince[id];
              rest.push(id);
            }
          }
          if (running.length === 0) {
            pinLog({ t: Date.now(), key: String(key).slice(0, 8), total: order.length, running: 0, uiSession: !!statuses });
            continue;
          }
          running.sort(function (a, b) { return (runSince[a] || 0) - (runSince[b] || 0); });
          var desired = running.slice();
          for (var x = 0; x < rest.length; x++) { desired.push(rest[x]); }
          if (desired.join("|") === order.join("|")) {
            pinLog({ t: Date.now(), key: String(key).slice(0, 8), total: order.length, running: running.length, already: true, order: order.slice(0, 4), desired: desired.slice(0, 4), pins: pinnedCount, uiSession: !!statuses });
            continue;
          }
          var wrote = writeOrder(key, desired, "运行中置顶 " + running.length + " 个");
          pinLog({ t: Date.now(), key: String(key).slice(0, 8), total: order.length, running: running.length, wrote: wrote, uiSession: !!statuses });
        }
      }

      function loadParents() {
        try {
          var doc = JSON.parse(window.localStorage.getItem(FORK_PARENT_KEY) || "null");
          return doc && typeof doc === "object" && !Array.isArray(doc) ? doc : {};
        } catch (e) { return {}; }
      }
      function saveParents(map) {
        try {
          var keys = Object.keys(map);
          for (var i = 0; i < keys.length - FORK_PARENT_MAX; i++) { delete map[keys[i]]; }
          window.localStorage.setItem(FORK_PARENT_KEY, JSON.stringify(map));
        } catch (e) { /* 隐私模式/配额满：本次会话内存里仍生效 */ }
      }
      var parents = loadParents();
      var listObj = svc.list;
      var originalFork = svc.fork;
      var originalGet = listObj.getSnapshot;
      var cachedSource = null;
      var cachedDerived = null;
      var patchedFork = false;
      var patchedGet = false;

      /* ① 记录分叉关系（fork 返回 childId，失败时保持原样） */
      try {
        svc.fork = function (opts) {
          var parentId = opts && opts.sessionId;
          var result = originalFork.apply(this, arguments);
          if (!parentId) { return result; }
          var record = function (childId) {
            if (!forkFollowEnabled) { return; }   /* 分叉跟随关闭：不记录、不重排，保持官方行为 */
            if (typeof childId !== "string" || !childId || childId === parentId) { return; }
            parents[childId] = parentId;
            saveParents(parents);
            cachedSource = null;
            placeLog("记录分叉", parentId + " → " + childId);
            /* 顺序类写入只在手动排序开启时做：setSessionOrder 会把模式强制切回手动 */
            if (pinRowEnabled) {
              placeChild(parentId, childId);      /* 服务端顺序（换排序模式时用得上） */
              syncManualOrder(parentId, childId); /* 客户端视图缓存（侧栏当前真正读的那份） */
            }
          };
          if (result && typeof result.then === "function") {
            return result.then(function (childId) { record(childId); return childId; });
          }
          record(result);
          return result;
        };
        patchedFork = true;
      } catch (e1) { /* 服务被冻结：静默放弃这个模块 */ }

      /* ② 派生快照：只替换分叉子的 updatedAt，其余对象/数组原样透传 */
      try {
        listObj.getSnapshot = function () {
          var src = originalGet.apply(this, arguments);
          if (cachedSource === src) { return cachedDerived; }
          cachedSource = src;
          cachedDerived = src;
          if (!forkFollowEnabled) { return cachedDerived; }   /* 分叉跟随关闭：原样透传官方快照 */
          try { reconcile(); } catch (e4) {}     /* 会话列表变动：补写没落位的分叉 */
          try {
            if (!src || !src.byId || !src.ids || typeof src.byId !== "object") { return cachedDerived; }
            var derived = deriveForkOrder(src.byId, parents);
            var ids = Object.keys(derived);
            if (ids.length === 0) { return cachedDerived; }
            var byId = {};
            for (var key in src.byId) { byId[key] = src.byId[key]; }
            for (var i = 0; i < ids.length; i++) {
              var id = ids[i];
              var base = src.byId[id];
              if (!base || typeof base !== "object") { continue; }
              var copy = {};
              for (var field in base) { copy[field] = base[field]; }
              copy.updatedAt = derived[id];
              byId[id] = copy;
            }
            /* 只换 byId，其余字段（ids / projectionsBySession 等）原样保留 */
            cachedDerived = Object.assign({}, src, { byId: byId });
          } catch (e2) {
            cachedDerived = src;
          }
          return cachedDerived;
        };
        patchedGet = true;
      } catch (e3) { /* 同上 */ }


      /* 启动后跑两轮：补全记录、把已知分叉写进手动顺序（侧栏数据可能晚到） */
      try {
        var bootInfo = {
          build: BUILD, patched: !!patchedGet, uiWorkspace: !!uiWorkspaceService,
          uiSession: !!uiSessionService, prefs: prefs, at: Date.now()
        };
        try {
          var probe = {};
          ["uiWorkspace", "sessions", "workspaces", "uiSession"].forEach(function (n) {
            try { probe[n] = !!(svcCtx && svcCtx.get && svcCtx.get(n)); } catch (e) { probe[n] = "err"; }
          });
          bootInfo.services = probe;
        } catch (eProbe) {}
        window.localStorage.setItem("dshuiw.boot", JSON.stringify(bootInfo));
        try { hostBeacon("boot", bootInfo); } catch (eB) {}
      } catch (eBoot) {}
      setTimeout(function () {
        try {
          var resolved = !!resolveWorkspaceService();
          hostBeacon("services", { uiWorkspaceResolved: resolved, at: Date.now() });
        } catch (eSvc) {}
      }, 3000);

      /* 置顶不能只靠 getSnapshot 这个触发点：真机日志里没有一条 pin 记录，
         说明侧栏根本没从我们包装过的这个对象取快照。自带定时器，1.2s 一次。 */
      var pinTimer = setInterval(function () { try { pinRunning(); } catch (e) {} }, 1200);
      onDispose(function () { try { clearInterval(pinTimer); } catch (e) {} });
      /* 状态心跳：只在 pinLog 条数变化时上报，避免常驻写盘 */
      var lastStateCount = -1;
      var stateTimer = setInterval(function () {
        try {
          var pin = [];
          try { pin = JSON.parse(window.localStorage.getItem("dshuiw.pinLog") || "[]") || []; } catch (e0) {}
          if (pin.length === lastStateCount) { return; }
          lastStateCount = pin.length;
          hostBeacon("state", { build: BUILD, count: pin.length, all: pin, at: Date.now() });
        } catch (e) {}
      }, 20000);
      onDispose(function () { try { clearInterval(stateTimer); } catch (e) {} });
      setTimeout(function () { try { startupSync(); } catch (e) {} }, 1200);
      setTimeout(function () { try { startupSync(); } catch (e) {} }, 5000);
      /* 插件配置：读 host 的 /api/ui-tweaks/prefs，启动即读、之后每 2.5 秒同步 */
      setTimeout(function () { try { refreshPrefs(); } catch (e) {} }, 300);
      var pinPoll = setInterval(function () { try { refreshPrefs(); } catch (e) {} }, 2500);
      onDispose(function () { try { clearInterval(pinPoll); } catch (e) {} });

      /* ③ 卸载还原（HMR / 停用插件） */
      onDispose(function () {
        if (patchedFork) { try { svc.fork = originalFork; } catch (e) {} }
        if (patchedGet) { try { listObj.getSnapshot = originalGet; } catch (e) {} }
        cachedSource = null;
        cachedDerived = null;
      });
    }


    /* ======================================================================
     * 模块 10：右侧栏宽度记忆（0.3.0）
     *
     * 背景：DSH 的布局 store 是 transient 的 —— init 里写死 sidebar:280、
     *   rightbar:null；拖动只改内存，右侧栏首次打开按视口 45% 算（常量
     *   RIGHTBAR_DEFAULT_RATIO=0.45，最小 300px、最大视口 70%），刷新即复原。
     *   官方没给宽度接口：ctx.layout 只有 selectPanel / toggleSidebar /
     *   openRightbar / closeRightbar，没有 setRightbar。
     *
     * 做法（纯 DOM，不碰官方文件）：
     *   ① 拖拽手柄是 <div data-side="rightbar">，对它派发 pointer 事件就能走
     *      官方的拖拽逻辑，宽度最终由 store 的 setRightbar 正常 clamp；
     *   ② 帧（AppFrame 根节点）的 inline style 是
     *      "grid-template-columns: 280px minmax(400px, 1fr) minmax(0px, Npx)"，
     *      第三轨就是右栏实际宽度，从这里回读；
     *   ③ 用户真正拖过（pointerdown 命中手柄）才落盘，避免把开合动画的
     *      中间值当成用户偏好；面板打开时若与记忆值差 >8px 就拖回去。
     * 合成事件的坑：DragHandle 里 setPointerCapture 对不存在的 pointerId 会抛
     *   NotFoundError 并中断 onPointerDown，这里临时包一层吞掉异常（卸载还原）；
     *   另外 onDrag 走 requestAnimationFrame，pointerup 必须晚一帧以上，否则
     *   endDrag 会把这次拖动 cancel 掉。
     * 关闭方式：localStorage.setItem("dshuiw.layoutMemory","0") 后刷新。
     * ==================================================================== */
    var LAYOUT_MEMORY_KEY = "dshuiw.layoutMemory";
    var LAYOUT_WIDTH_KEY = "dshuiw.rightbarWidth";
    var LAYOUT_SYNC_ID = 991001;      /* 合成 pointerId，避开真实指针 */
    var LAYOUT_TOLERANCE = 8;         /* 与记忆值差 8px 以内不动 */
    var layoutApplying = false;

    /* AppFrame 根节点：底部行 [data-shell-bottom] 的父节点 */
    function layoutFrameElement() {
      var bottom = document.querySelector("[data-shell-bottom]");
      return bottom && bottom.parentElement ? bottom.parentElement : null;
    }

    /* 从 grid-template-columns 读右栏实际宽度；关闭时是 minmax(0px, 0px) → 0 */
    function readRightbarWidth() {
      var frame = layoutFrameElement();
      var v = frame && frame.style ? frame.style.gridTemplateColumns : "";
      if (!v) { return 0; }
      var m = /minmax\(0px,\s*([\d.]+)px\)\s*$/.exec(v);
      if (!m) { return 0; }
      var n = parseFloat(m[1]);
      return isFinite(n) && n > 0 ? n : 0;
    }

    /* 合成拖拽期间临时吞掉 setPointerCapture 的异常（合成 pointerId 不存在，原生会抛）。
       只在 fireSyntheticPointer 前后换掉原型方法，绝不常驻 —— 常驻会给页面上每一次
       真实拖拽都套一层我们自己的包装。注意：必须放在模块级，fireSyntheticPointer
       就要用它（0.4.4 曾误放进入 installLayoutMemory，导致合成事件全部静默失败）。 */
    var layoutPointerProto = typeof Element !== "undefined" ? Element.prototype : null;

    function withCaptureTolerance(fn) {
      var proto = layoutPointerProto;
      if (!proto) { return fn(); }
      var origSet = proto.setPointerCapture;
      var origRel = proto.releasePointerCapture;
      try {
        if (typeof origSet === "function") {
          proto.setPointerCapture = function () {
            try { return origSet.apply(this, arguments); } catch (e) { return undefined; }
          };
        }
        if (typeof origRel === "function") {
          proto.releasePointerCapture = function () {
            try { return origRel.apply(this, arguments); } catch (e) { return undefined; }
          };
        }
        return fn();
      } finally {
        try { if (typeof origSet === "function") { proto.setPointerCapture = origSet; } } catch (e) {}
        try { if (typeof origRel === "function") { proto.releasePointerCapture = origRel; } } catch (e) {}
      }
    }

    function fireSyntheticPointer(el, type, x, y) {
      var ev;
      try {
        ev = new PointerEvent(type, {
          bubbles: true, cancelable: true, composed: true,
          pointerId: LAYOUT_SYNC_ID, pointerType: "mouse", isPrimary: true,
          button: 0, buttons: type === "pointerup" ? 0 : 1,
          clientX: x, clientY: y
        });
      } catch (e) {
        return false;
      }
      try { withCaptureTolerance(function () { el.dispatchEvent(ev); }); } catch (e2) { return false; }
      return true;
    }

    function installLayoutMemory() {
      var enabled = true;
      try {
        if (localStorage.getItem(LAYOUT_MEMORY_KEY) === "0") { enabled = false; }
      } catch (e0) {}
      if (!enabled || typeof MutationObserver !== "function" || typeof PointerEvent !== "function") { return; }

      var saved = 0;
      try { saved = parseFloat(localStorage.getItem(LAYOUT_WIDTH_KEY) || "") || 0; } catch (e1) {}
      if (saved > 0 && saved < 300) { saved = 300; }   /* 官方下限，先规整 */

      var applyTimer = null;
      var verifyTimer = null;
      var userDragging = false;
      var lastUserUpAt = 0;

      function saveWidth() {
        if (layoutApplying) { return; }
        var w = readRightbarWidth();
        if (w <= 0) { return; }
        if (Math.abs(w - saved) < 1) { return; }
        saved = Math.round(w);
        try { localStorage.setItem(LAYOUT_WIDTH_KEY, String(saved)); } catch (e2) {}
      }

      /* 把记忆值拖回去：一次合成拖拽（pointerdown → move → up） */
      var lastReadWidth = -1;   /* 首次打开右栏时列宽在动画中：连续两次读到同一个值再动手 */
      /* 诊断：最近 20 次宽度恢复判定（只写 localStorage） */
      function layoutLog(entry) {
        try {
          var arr = [];
          try { arr = JSON.parse(window.localStorage.getItem("dshuiw.layoutLog") || "[]") || []; } catch (e) {}
          /* 同状态不重复记：1.2s 轮询会一直产生相同的 closed/ok 条目 */
          var last = arr.length ? arr[arr.length - 1] : null;
          if (last && JSON.stringify(Object.assign({}, last, { t: 0 })) === JSON.stringify(Object.assign({}, entry, { t: 0 }))) { return; }
          arr.push(entry);
          while (arr.length > 20) { arr.shift(); }
          window.localStorage.setItem("dshuiw.layoutLog", JSON.stringify(arr));
          hostBeacon("layout", arr.slice(-3));
        } catch (e2) {}
      }
      try {
        window.localStorage.setItem("dshuiw.layoutBoot", JSON.stringify({
          build: BUILD, saved: saved, enabled: enabled, at: Date.now()
        }));
      } catch (eLb) {}
      function applySaved() {
        if (!saved || layoutApplying || userDragging) { return; }
        if (Date.now() - lastUserUpAt < 400) { return; }   /* 刚放开手柄：等 saveWidth 先落盘 */
        /* 记忆值可能超出当前窗口的 70% 上限（换小屏后）：按上限算目标，
           否则每次都会「再拖一次、被 clamp、又不匹配」地空转 */
        var target = Math.min(saved, Math.round((window.innerWidth || 0) * 0.7));
        var cur = readRightbarWidth();
        if (cur <= 0) { lastReadWidth = -1; layoutLog({ t: Date.now(), cur: 0, target: target, skip: "closed" }); return; }    /* 右栏没开 */
        if (Math.abs(cur - target) <= LAYOUT_TOLERANCE) { lastReadWidth = cur; layoutLog({ t: Date.now(), cur: cur, target: target, ok: true }); return; }
        if (lastReadWidth !== cur) { lastReadWidth = cur; layoutLog({ t: Date.now(), cur: cur, target: target, wait: true }); scheduleVerify(140); return; }
        lastReadWidth = -1;                              /* 交给下面的合成拖拽 */
        var handle = document.querySelector('[data-side="rightbar"]');
        if (!handle) { return; }                        /* 全屏或收起时没有手柄 */
        var rect = handle.getBoundingClientRect();
        var x0 = rect.left + rect.width / 2;
        var y0 = rect.top + rect.height / 2;
        /* 拖拽基准是 rightbarWidth ref，它等于 normal.rightbar —— 也就是
           grid 里的目标宽度（不是动画中的 DOM 实测宽度，看 app.asar 里
           rightbarWidth.current = normal.rightbar）。所以 dx 直接用目标值算：
           store 最终 = cur − dx = saved，动画途中执行也精确。 */
        var dx = cur - target;                          /* 手柄往右拖 = 右栏变窄 */
        if (!isFinite(dx) || dx === 0) { return; }
        layoutApplying = true;
        /* 合成事件失败（例如内部抛错）会让「记忆不生效」且无声无息：
           失败时记一条，下次看 layoutLog 就能直接定位 */
        if (!fireSyntheticPointer(handle, "pointerdown", x0, y0)) {
          layoutApplying = false;
          layoutLog({ t: Date.now(), err: "synthetic-pointer-failed" });
          return;
        }
        setTimeout(function () {
          fireSyntheticPointer(handle, "pointermove", x0 + dx, y0);
          setTimeout(function () {
            fireSyntheticPointer(handle, "pointerup", x0 + dx, y0);
            layoutApplying = false;
            /* 动画结束后再校一次：期间窗口尺寸/全屏切换可能又改了列宽，
               仍超容差时才补拖一次（正常路径是空操作） */
            scheduleVerify(420);
          }, 48);
        }, 32);
      }

      function scheduleVerify(delay) {
        if (verifyTimer !== null) { clearTimeout(verifyTimer); }
        verifyTimer = setTimeout(function () {
          verifyTimer = null;
          applySaved();
        }, delay);
      }

      /* 越快越好：MutationObserver 回调里下一帧就动手，抢在开合动画把
         45% 默认宽度画到屏幕上之前把 store 改成记忆值；这时列宽还是 0，
         实测值算出来的 dx 依然正确（store = 0 − (0 − saved) = saved）。 */
      function scheduleApply() {
        if (applyTimer !== null) { return; }
        if (typeof requestAnimationFrame === "function") {
          applyTimer = requestAnimationFrame(function () {
            applyTimer = null;
            applySaved();
          });
        } else {
          applyTimer = setTimeout(function () {
            applyTimer = null;
            applySaved();
          }, 16);
        }
      }

      /* ② 用户真拖过才落盘：document 捕获阶段看 pointerdown/up */
      function onDocPointerDown(ev) {
        if (!ev || ev.pointerId === LAYOUT_SYNC_ID) { return; }
        var t = ev.target;
        if (t && t.closest && t.closest('[data-side="rightbar"]')) { userDragging = true; }
      }
      function onDocPointerUp(ev) {
        if (!userDragging) { return; }
        if (ev && ev.pointerId === LAYOUT_SYNC_ID) { return; }
        userDragging = false;
        lastUserUpAt = Date.now();
        setTimeout(saveWidth, 120);
      }
      document.addEventListener("pointerdown", onDocPointerDown, true);
      document.addEventListener("pointerup", onDocPointerUp, true);
      onDispose(function () {
        try { document.removeEventListener("pointerdown", onDocPointerDown, true); } catch (e) {}
        try { document.removeEventListener("pointerup", onDocPointerUp, true); } catch (e) {}
        if (applyTimer !== null) {
          try { cancelAnimationFrame(applyTimer); } catch (e) {}
          try { clearTimeout(applyTimer); } catch (e) {}
        }
        if (verifyTimer !== null) { clearTimeout(verifyTimer); }
      });

      /* ③ 帧 style 一变就说明列宽/开合变了：下一帧就对齐（不等动画结束） */
      var mo = new MutationObserver(function (records) {
        var frame = layoutFrameElement();
        for (var i = 0; i < records.length; i++) {
          if (frame && records[i].target === frame) { scheduleApply(); return; }
        }
      });
      function attach() {
        var frame = layoutFrameElement();
        if (!frame) { return false; }
        try {
          mo.observe(frame, { attributes: true, attributeFilter: ["style"] });
        } catch (e3) { return false; }
        onDispose(function () { try { mo.disconnect(); } catch (e4) {} });
        return true;
      }
      var attachTries = 0;
      function attachLater() {
        if (attachTries >= 10) { return; }
        attachTries++;
        setTimeout(function () {
          var done = false;
          try { done = attach(); } catch (e) {}
          if (!done) { attachLater(); }
        }, 800);
      }
      if (!attach()) { attachLater(); }

      /* 首次打开右栏时可能错过 style 变更（面板在 observer 挂上之前就已展开）：
         定时兜底检查一次，用户拖拽期间由 applySaved 自己跳过 */
      var layoutPoll = setInterval(function () { try { applySaved(); } catch (e) {} }, 1200);
      setTimeout(function () { try { applySaved(); } catch (e) {} }, 900);
      setTimeout(function () { try { applySaved(); } catch (e) {} }, 2600);
      onDispose(function () { try { clearInterval(layoutPoll); } catch (e) {} });

      /* 调试入口：控制台 __dshuiw.layoutMemory.set(420) / .apply() */
      try {
        var dbg = window.__dshuiw || (window.__dshuiw = {});
        dbg.layoutMemory = {
          read: function () { return saved; },
          current: function () { return readRightbarWidth(); },
          set: function (px) {
            saved = Math.round(Number(px) || 0);
            try { localStorage.setItem(LAYOUT_WIDTH_KEY, String(saved)); } catch (e5) {}
            applySaved();
            return saved;
          },
          apply: function () { applySaved(); return readRightbarWidth(); }
        };
      } catch (e6) {}
    }

    /* ======================================================================
     * 模块 11：侧栏「更多」折叠记忆（0.3.0）
     *
     * 背景：DSH 的侧栏图钉状态是纯内存 store —— createPanelPins() 里
     *   createSnapshotStore({unpinned: []})，官方 README 明确写
     *   "Pin choices remain in memory in the region owner; plugin reload
     *   restores defaults"，也没有对外的 setPinned。
     *
     * 做法（只能按 DOM 走）：
     *   · 侧栏每一行是一个容器里两个 button：第一个 aria-label 是面板名，
     *     第二个是「从侧边栏取消固定」，它的 aria-label 里包含第一个 ——
     *     用「一个包含另一个」判定，不写死任何语言文案；
     *   · 用户点过哪一行的取消固定，就把面板名记进 localStorage；
     *   · 启动后 1.2s / 3s / 6s 各重放一次（幂等：行已收起就没有按钮了），
     *     把这些入口收回「更多」；
     *   · 用户在「更多」菜单里点图钉把入口固定回来时，从记录里删掉，
     *     下次启动不再收起它（菜单项的 aria-label 里也含面板名）。
     * 注意：这是 DOM 级模拟，DSH 改版后可能失效；失效只是「不记忆」，不报错。
     * 关闭方式：localStorage.setItem("dshuiw.sidebarPins","0") 后刷新。
     * 清空记录：localStorage.removeItem("dshuiw.foldedPanels") 后刷新。
     * ==================================================================== */
    var SIDEBAR_PINS_KEY = "dshuiw.sidebarPins";
    var FOLDED_PANELS_KEY = "dshuiw.foldedPanels";
    var FOLDED_PANELS_MAX = 30;

    function readFoldedPanels() {
      try {
        var arr = JSON.parse(localStorage.getItem(FOLDED_PANELS_KEY) || "[]");
        if (Object.prototype.toString.call(arr) !== "[object Array]") { return []; }
        var out = [];
        for (var i = 0; i < arr.length; i++) {
          if (typeof arr[i] === "string" && arr[i]) { out.push(arr[i]); }
        }
        return out;
      } catch (e) { return []; }
    }
    function writeFoldedPanels(list) {
      try { localStorage.setItem(FOLDED_PANELS_KEY, JSON.stringify(list.slice(0, FOLDED_PANELS_MAX))); } catch (e) {}
    }

    /* 找一个按钮所在的「侧栏行」：最近的、恰好含两个 button[aria-label] 的祖先。
       必须落在侧栏滚动区 [data-sidebar-scrollport] 里，避免把别处的
       「两个带 aria-label 的按钮」误当成侧栏行（误判会点错东西）。 */
    function sidebarRowOf(btn) {
      var el = btn && btn.parentElement;
      for (var i = 0; i < 4 && el; i++) {
        var btns = el.querySelectorAll ? el.querySelectorAll("button[aria-label]") : null;
        if (btns && btns.length === 2) {
          var inSidebar = el.closest ? el.closest("[data-sidebar-scrollport]") : null;
          return inSidebar ? { label: btns[0], action: btns[1] } : null;
        }
        el = el.parentElement;
      }
      return null;
    }

    /* 行内两个 aria-label 互为子串：短的是面板名，长的是「取消固定 + 面板名」 */
    function panelNameOf(row) {
      var a = row.label.getAttribute("aria-label") || "";
      var b = row.action.getAttribute("aria-label") || "";
      if (!a || !b) { return null; }
      if (b.indexOf(a) >= 0) { return a; }
      if (a.indexOf(b) >= 0) { return b; }
      return null;
    }

    function installSidebarPins() {
      var enabled = true;
      try {
        if (localStorage.getItem(SIDEBAR_PINS_KEY) === "0") { enabled = false; }
      } catch (e0) {}
      if (!enabled || typeof MutationObserver !== "function") { return; }

      function remember(name) {
        if (!name) { return; }
        var list = readFoldedPanels();
        if (list.indexOf(name) >= 0) { return; }
        list.push(name);
        writeFoldedPanels(list);
      }
      function forget(name) {
        if (!name) { return; }
        var list = readFoldedPanels();
        var next = [];
        for (var i = 0; i < list.length; i++) {
          if (list[i] !== name) { next.push(list[i]); }
        }
        if (next.length !== list.length) { writeFoldedPanels(next); }
      }

      /* 学：点侧栏行的第二个按钮 = 收起；点「更多」菜单里的图钉 = 恢复 */
      function onDocClick(ev) {
        var t = ev.target;
        if (!t || t.nodeType !== 1) { return; }
        var btn = t.closest ? t.closest("button") : null;
        if (!btn) { return; }

        if (btn.getAttribute("role") === "menuitem") {
          var aria = btn.getAttribute("aria-label") || "";
          if (!aria) { return; }
          /* 只认「图钉」那一项：它的 aria-label 在面板名之外还有固定字样；
             菜单里「点开入口」那一行 aria-label 通常就等于面板名，不能算恢复 */
          var folded = readFoldedPanels();
          for (var i = 0; i < folded.length; i++) {
            if (aria.indexOf(folded[i]) >= 0 && aria !== folded[i]) { forget(folded[i]); }
          }
          return;
        }

        var row = sidebarRowOf(btn);
        if (row && row.action === btn) { remember(panelNameOf(row)); }
      }
      document.addEventListener("click", onDocClick, true);
      onDispose(function () { try { document.removeEventListener("click", onDocClick, true); } catch (e) {} });

      /* 重放：把记录里的入口逐个点回收起（行不存在 = 已收起，跳过） */
      function replayOnce() {
        var folded = readFoldedPanels();
        if (!folded.length) { return 0; }
        var all = document.querySelectorAll("button[aria-label]");
        var rows = {};
        for (var i = 0; i < all.length; i++) {
          var btn = all[i];
          var row = sidebarRowOf(btn);
          if (!row || row.label !== btn) { continue; }
          var name = panelNameOf(row);
          if (name && folded.indexOf(name) >= 0 && !rows[name]) { rows[name] = row; }
        }
        var n = 0;
        for (var key in rows) {
          if (!Object.prototype.hasOwnProperty.call(rows, key)) { continue; }
          try { rows[key].action.click(); n++; } catch (e2) {}
        }
        return n;
      }

      var timers = [];
      timers.push(setTimeout(function () { try { replayOnce(); } catch (e) {} }, 1200));
      timers.push(setTimeout(function () { try { replayOnce(); } catch (e) {} }, 3000));
      timers.push(setTimeout(function () { try { replayOnce(); } catch (e) {} }, 6000));
      onDispose(function () {
        for (var i = 0; i < timers.length; i++) { try { clearTimeout(timers[i]); } catch (e) {} }
      });

      /* 调试入口：__dshuiw.sidebarPins.list() / .replay() / .clear() */
      try {
        var dbg = window.__dshuiw || (window.__dshuiw = {});
        dbg.sidebarPins = {
          list: function () { return readFoldedPanels(); },
          replay: function () { return replayOnce(); },
          clear: function () { writeFoldedPanels([]); return []; }
        };
      } catch (e3) {}
    }

    /* 模块 12：侧栏「展开其余 N 个会话」Shift 点击 / 双击 = 一次全展开。
       官方每次点击固定 +5（SESSION_WATERMARK_BASE），只有收起是一次全收。 */
    function installExpandAll() {
      function buttonFrom(e) {
        var t = e.target;
        return t && t.closest ? t.closest('[data-row-key^="overflow:"]') : null;
      }
      function expandAll(btn) {
        if (!btn) { return; }
        var key = btn.getAttribute("data-row-key") || "";
        var steps = 0;
        function step() {
          steps += 1;
          if (steps > 80) { return; }
          var el = null;
          try { el = document.querySelector('[data-row-key="' + key.replace(/"/g, '\\"') + '"]'); } catch (e) { return; }
          if (!el || el.getAttribute("aria-expanded") !== "false") { return; }
          try { el.click(); } catch (e2) {}
          setTimeout(step, 60);
        }
        step();
      }
      document.addEventListener("click", function (e) {
        if (!e.shiftKey) { return; }
        var btn = buttonFrom(e);
        if (!btn) { return; }
        try { e.preventDefault(); e.stopImmediatePropagation(); } catch (x) {}
        expandAll(btn);
      }, true);
      document.addEventListener("dblclick", function (e) {
        var btn = buttonFrom(e);
        if (!btn) { return; }
        try { e.preventDefault(); e.stopImmediatePropagation(); } catch (x) {}
        expandAll(btn);
      }, true);
    }

    /* 模块 14：插件详情页增强（只针对本插件）。
       1) 在本插件详情页加一行「运行中会话置顶（手动排序）」开关（写 dshuiw.runningPin）；
       2) 「包含的组件」提到 README 之前：详情区是 flex column，写 order 即可。 */
    var DETAIL_ORDER_STYLE_ID = "dshuiw-detail-order";
    /* 组件区提前只对本插件生效；配置区置顶对所有插件详情页生效 */
    var DETAIL_ORDER_SELECTOR = 'body:has([data-plugin-name="@nimoxie/dsh-ui-tweaks"]) [data-plugin-rows]';
    var DETAIL_CONFIG_SELECTOR = '[data-plugin-detail] [data-plugin-config]';
    var DETAIL_OWN_NAME = "@nimoxie/dsh-ui-tweaks";
    var detailConfigOnTop = true;
    var hideSelfRowOn = true;   /* 是否隐藏与包名相同的组件行 */
    /* 配置区是否置顶：纯视觉 order，可被插件配置 ui.configOnTop 实时切换 */
    /* 插件管理页：已安装列表按包名字典序（只改 CSS order，不动 DOM 顺序） */
    var pluginListSortOn = true;
    function markPluginList() {
      var lists = document.querySelectorAll('ul[class*="cards"]');
      for (var i = 0; i < lists.length; i++) {
        var ul = lists[i];
        if (ul.getAttribute("aria-hidden") === "true") { continue; }
        var items = [];
        for (var j = 0; j < ul.children.length; j++) {
          var li = ul.children[j];
          if (!li || li.tagName !== "LI") { continue; }
          items.push({
            li: li,
            key: String(li.getAttribute("data-plugin-package") || li.getAttribute("data-plugin-item") || "")
          });
        }
        if (items.length < 2) { continue; }
        if (!pluginListSortOn) {
          for (var r = 0; r < items.length; r++) { if (items[r].li.style.order) { items[r].li.style.order = ""; } }
          continue;
        }
        items.sort(function (a, b) {
          return a.key.localeCompare(b.key, "zh-CN", { numeric: true, sensitivity: "base" });
        });
        for (var k = 0; k < items.length; k++) {
          var want = String(k);
          if (items[k].li.style.order !== want) { items[k].li.style.order = want; }
        }
      }
    }
    function applyPluginListSort(on) {
      pluginListSortOn = on !== false;
      try { markPluginList(); } catch (e) {}
    }
    function applyConfigOnTop(on) {
      detailConfigOnTop = on !== false;
      var style = document.getElementById(DETAIL_ORDER_STYLE_ID);
      if (style) {
        style.textContent = DETAIL_ORDER_SELECTOR + "{order:-1}" +
          (detailConfigOnTop ? "," + DETAIL_CONFIG_SELECTOR + "{order:-2}" : "");
      }
      /* 内联兜底：开关切换后立即生效，不等 MutationObserver（所有插件页） */
      try {
        var pages = document.querySelectorAll("[data-plugin-detail]");
        for (var pi = 0; pi < pages.length; pi++) {
          var cfg = pages[pi].querySelector("[data-plugin-config]");
          if (cfg) { cfg.style.order = detailConfigOnTop ? "-2" : ""; }
        }
      } catch (e) {}
    }
    function installDetailOrder() {
      if (!document.getElementById(DETAIL_ORDER_STYLE_ID)) {
        var style = document.createElement("style");
        style.id = DETAIL_ORDER_STYLE_ID;
        style.textContent = DETAIL_ORDER_SELECTOR + "{order:-1}";
        document.head.appendChild(style);
        applyConfigOnTop(detailConfigOnTop);
        try { window.__dshuiw = window.__dshuiw || {}; window.__dshuiw.refreshDetail = function () { try { markRows(); } catch (e) {} }; } catch (eRd) {}
        onDispose(function () { try { style.remove(); } catch (e) {} });
      }
      var timer = 0;
      /* 工作区行右侧的「按时间重新排序」小按钮：官方没有工作区级 action 槽，
         只往 rowActions 里插入一个叶子节点（不移动任何 React 管理的节点）。 */
      var SVG_NS = "http://www.w3.org/2000/svg";
      function resetIcon(px) {
        var size = Number(px) > 0 ? Number(px) : 14;
        var svg = document.createElementNS(SVG_NS, "svg");
        svg.setAttribute("viewBox", "0 0 24 24");
        svg.setAttribute("width", String(size));
        svg.setAttribute("height", String(size));
        /* 用内联样式压住组件类里可能存在的 svg 尺寸规则 */
        svg.style.width = size + "px";
        svg.style.height = size + "px";
        svg.setAttribute("fill", "none");
        svg.setAttribute("stroke", "currentColor");
        svg.setAttribute("stroke-width", "2");
        svg.setAttribute("stroke-linecap", "round");
        svg.setAttribute("stroke-linejoin", "round");
        svg.setAttribute("aria-hidden", "true");
        var poly = document.createElementNS(SVG_NS, "polyline");
        poly.setAttribute("points", "1 4 1 10 7 10");
        var path = document.createElementNS(SVG_NS, "path");
        path.setAttribute("d", "M3.51 15a9 9 0 1 0 2.13-9.36L1 10");
        svg.appendChild(poly);
        svg.appendChild(path);
        return svg;
      }
      /* 量一下旁边按钮里真实渲染出来的 svg 尺寸，按它对齐（不同图标集尺寸不一样） */
      function siblingIconSize(sample) {
        try {
          if (!sample) { return 14; }
          var svg = sample.tagName && String(sample.tagName).toLowerCase() === "svg"
            ? sample
            : (sample.querySelector ? sample.querySelector("svg") : null);
          if (!svg) { return 14; }
          var rect = svg.getBoundingClientRect();
          if (rect && rect.width > 4) { return Math.round(rect.width); }
          var w = Number(svg.getAttribute("width"));
          if (w > 4) { return w; }
        } catch (e) {}
        return 14;
      }
      function markWorkspaces() {
        var rows = document.querySelectorAll('[data-row-key^="workspace:"]');
        for (var i = 0; i < rows.length; i++) {
          var row = rows[i];
          var key = String(row.getAttribute("data-row-key") || "").slice("workspace:".length);
          if (!key) { continue; }
          var actions = row.querySelector('[class*="rowActions"]');
          if (!actions || actions.querySelector("[data-dshuiw-reset]")) { continue; }
          /* 直接复用旁边按钮的类名，尺寸 / 颜色 / hover 全部一致 */
          var sample = actions.querySelector('[class*="iconButton"]') || actions.querySelector("button") || actions.firstElementChild;
          var btn = document.createElement("button");
          btn.type = "button";
          btn.setAttribute("data-dshuiw-reset", "1");
          btn.setAttribute("data-ws-key", key);
          btn.title = tr("detail.resortByTime", "按时间重新排序该工作区");
          btn.setAttribute("aria-label", tr("detail.resortByTime", "按时间重新排序该工作区"));
          if (sample && typeof sample.className === "string" && sample.className) {
            btn.className = sample.className;
          } else {
            btn.style.cssText = "display:inline-flex;align-items:center;justify-content:center;width:24px;height:24px;" +
              "margin:-4px;padding:0;border:none;background:0 0;color:var(--dsw-alias-label-tertiary,#9aa0a6);cursor:pointer";
          }
          btn.appendChild(resetIcon(siblingIconSize(sample)));
          btn.addEventListener("click", function (ev) {
            ev.preventDefault();
            ev.stopPropagation();
            try {
              if (window.__dshuiw && window.__dshuiw.resetWorkspace) {
                window.__dshuiw.resetWorkspace(this.getAttribute("data-ws-key"));
              }
            } catch (e) {}
          });
          actions.insertBefore(btn, actions.firstChild);
        }
      }
      function markRows() {
        timer = 0;
        try { markWorkspaces(); } catch (eWs) {}
        /* 插件管理页不在时直接跳过：ul[class*="cards"] 这类属性子串选择器要扫全文档，
           流式输出期间每几百毫秒跑一次会卡（拖动调宽条时最明显） */
        var panel = null;
        try { panel = document.querySelector("[data-plugin-panel]"); } catch (eP) {}
        if (panel) {
        try { markPluginList(); } catch (ePl) {}
        try {
          /* 所有包详情页都要处理：隐藏「与包名相同」的那条组件行 + 配置区置顶 */
          var pages = document.querySelectorAll("[data-plugin-detail]");
          for (var pi = 0; pi < pages.length; pi++) {
            var page = pages[pi];
            var nameEl = page.querySelector("[data-plugin-name]");
            var pkgName = nameEl ? String(nameEl.textContent || "").trim() : "";
            var rows = page.querySelector("[data-plugin-rows]");
            if (rows && pkgName) {
              var rowEls = rows.querySelectorAll("li[data-plugin-row]");
              var visible = 0;
              for (var ri = 0; ri < rowEls.length; ri++) {
                var titleEl = rowEls[ri].querySelector('[class*="rowId"]');
                var isSelf = hideSelfRowOn && !!(titleEl && String(titleEl.textContent || "").trim() === pkgName);
                rowEls[ri].style.display = isSelf ? "none" : "";
                if (!isSelf) { visible++; }
              }
              var wantDisplay = visible === 0 ? "none" : "";
              if (rows.style.display !== wantDisplay) { rows.style.display = wantDisplay; }
              /* 只有本插件把组件区提到 README 之前（其它插件保持官方顺序） */
              if (pkgName === DETAIL_OWN_NAME) {
                if (rows.style.order !== "-1") { rows.style.order = "-1"; }
              } else if (rows.style.order) {
                rows.style.order = "";
              }
              if (visible > 0) {
                var countEl = rows.querySelector('[class*="sectionCount"]');
                if (countEl) {
                  var txt = String(countEl.textContent || "");
                  var nextTxt = txt.replace(/共\s*\d+\s*个/, tr("detail.total", "共 ") + visible + tr("detail.totalSuffix", " 个"));
                  if (nextTxt !== txt) { countEl.textContent = nextTxt; }
                }
              }
            }
            var cfg = page.querySelector("[data-plugin-config]");
            if (cfg) {
              var want = detailConfigOnTop ? "-2" : "";
              if (cfg.style.order !== want) { cfg.style.order = want; }
            }
          }
        } catch (e) {}
        }
      }
      function schedule() {
        if (timer) { return; }
        timer = setTimeout(markRows, 300);
      }
      try {
        var mo = new MutationObserver(schedule);
        mo.observe(document.body, { childList: true, subtree: true });
        setTimeout(markRows, 300);
        onDispose(function () {
          try { mo.disconnect(); } catch (e) {}
          if (timer) { clearTimeout(timer); timer = 0; }
        });
      } catch (e2) {}
    }

    /* ======================================================================
     * 模块 15：插件页配置区（官方 plugins.bundle.config 槽）
     *
     * 排序增强的开关放这里，而不是各占一条 loader 组件行：
     * 组件行的开关只停用那条 row 的宿主模块，对纯前端功能没有原生效果；
     * 配置项则由本插件自己渲染 + 自己持久化（host 的 /api/ui-tweaks/prefs）。
     * ==================================================================== */
    var CONFIG_KEY = "@nimoxie/dsh-ui-tweaks";
    function installConfigPanel(rootCtx) {
      if (installConfigPanel.done) { return; }
      function retry() {
        if (installConfigPanel.tries === undefined) { installConfigPanel.tries = 0; }
        if (installConfigPanel.tries >= 30) { return; }
        installConfigPanel.tries++;
        setTimeout(function () { try { installConfigPanel(rootCtx); } catch (e) {} }, 500);
      }
      var React = null;
      try { React = require("react"); } catch (e0) { React = null; }
      if (!React || typeof React.createElement !== "function") { retry(); return; }
      var h = React.createElement;
      var C = {
        wrap: { display: "flex", flexDirection: "column", gap: "10px", padding: "4px 0" },
        head: { fontSize: "15px", fontWeight: 600, color: "var(--dsw-alias-label-primary,#e8e9ec)", margin: "0 0 2px" },
        row: {
          display: "flex", alignItems: "center", gap: "12px", padding: "10px 12px",
          border: "1px solid var(--dsw-alias-border-l2,rgba(128,128,128,.3))", borderRadius: "8px",
          fontSize: "13px", color: "var(--dsw-alias-label-primary,#e8e9ec)", cursor: "pointer"
        },
        label: { display: "block", fontWeight: 500 },
        hint: { display: "block", marginTop: "2px", fontSize: "12px", opacity: 0.6 },
        box: { width: "16px", height: "16px", margin: 0, cursor: "pointer", accentColor: "var(--dsw-alias-state-success-primary,#3fb950)" },
        group: { marginTop: "4px" },
        groupTitle: {
          cursor: "pointer", fontSize: "13px", fontWeight: 600, padding: "8px 2px",
          color: "var(--dsw-alias-label-secondary,#9aa0a6)", userSelect: "none"
        },
        groupNote: { fontSize: "12px", opacity: 0.6, margin: "0 2px 8px" }
      };
      function row(key, group, title, hint, disabled, also) {
        var on = !!(prefs[group] && prefs[group][key]);
        return h("label", { key: group + "." + key, style: Object.assign({}, C.row, disabled ? { opacity: 0.55, cursor: "not-allowed" } : null) },
          h("span", { style: { flex: "1 1 auto", minWidth: 0 } },
            h("span", { style: C.label }, title),
            hint ? h("span", { style: C.hint }, hint) : null),
          h("input", {
            type: "checkbox", checked: on, disabled: !!disabled,
            style: Object.assign({}, C.box, disabled ? { cursor: "not-allowed" } : null),
            onChange: function () { toggle(group, key, !on, also); }
          }));
      }
      function toggleFeature(key, value) {
        var next = JSON.parse(JSON.stringify(prefs));
        if (!next.features) { next.features = {}; }
        next.features[key] = value;
        featureFlags[key] = value;
        saveFeatureMirror();
        applyPrefs(next);
        try { setTick(tick + 1); } catch (e) {}
        hostPost("prefs", { patch: next }, 4000);
      }
      function featureRow(key, title, hint) {
        var on = prefs.features ? prefs.features[key] !== false : featureFlags[key] !== false;
        return h("label", { key: "f." + key, style: C.row },
          h("span", { style: { flex: "1 1 auto", minWidth: 0 } },
            h("span", { style: C.label }, title),
            hint ? h("span", { style: C.hint }, hint) : null),
          h("input", {
            type: "checkbox", checked: on, style: C.box,
            onChange: function () { toggleFeature(key, !on); }
          }));
      }
      function toggle(group, key, value, also) {
        var next = JSON.parse(JSON.stringify(prefs));
        if (!next[group]) { next[group] = {}; }
        next[group][key] = value;
        if (also) { for (var ai = 0; ai < also.length; ai++) { next[group][also[ai]] = value; } }
        applyPrefs(next);                       /* 本地立即生效 */
        try { setTick(tick + 1); } catch (e) {} /* 让面板重渲染 */
        hostPost("prefs", { patch: next }, 4000);
      }
      var tick = 0, setTick = function () {};
      function Panel() {
        var st = React.useState(0);
        setTick = st[1];
        tick = st[0];
        React.useEffect(function () {
          var alive = true;
          function sync() {
            hostGet("prefs", 4000).then(function (r) {
              if (alive && r && r.ok) { applyPrefs(r.prefs); try { setTick(Date.now()); } catch (e) {} }
            }, function () {});
          }
          sync();
          var t = setInterval(sync, 2000);
          return function () { alive = false; clearInterval(t); };
        }, []);
        return h("div", { style: C.wrap },
          h("div", { style: C.head }, tr("config.title", "界面微调 · 配置")),
          row("enabled", "order", tr("config.order.manualSort.title", "手动排序 + 当前会话置顶"), tr("config.order.manualSort.hint", "官方默认按更新时间排序，手动拖过一次才变成纯手动。开启后统一切到手动，运行中的会话排到最前；关闭则不写任何顺序，保持官方机制"), false, ["pinRunning"]),
          row("forkFollow", "order", tr("config.order.forkFollow.title", "分叉会话跟随父会话"), tr("config.order.forkFollow.hint", "新分叉的子会话排在父会话下方"), false),
          row("configOnTop", "ui", tr("config.ui.configOnTop.title", "配置区置顶"), tr("config.ui.configOnTop.hint", "把这块配置区提到 README 与组件列表之前"), false),
          row("pluginListSort", "ui", tr("config.ui.pluginListSort.title", "插件列表按字典序"), tr("config.ui.pluginListSort.hint", "插件管理页的已安装列表按包名字母序排列，仅影响显示顺序"), false),
          row("hideSelfRow", "ui", tr("config.ui.hideSelfRow.title", "隐藏与包名相同的组件行"), tr("config.ui.hideSelfRow.hint", "插件详情页「包含的组件」里省略与包名同名的那条（它是浏览器半区的挂载点，只做隐藏）"), false),
          h("details", { style: C.group },
            h("summary", { style: C.groupTitle }, tr("config.group.injected.title", "注入型功能（改动后需重启生效）")),
            h("div", { style: C.groupNote }, tr("config.group.injected.note", "这些功能在客户端启动时注入页面，运行中卸载会破坏界面，所以单独折叠在这里；改动后需重启生效（Web 端刷新页面即可）。")),
            featureRow("tablefix", tr("config.feature.tablefix.title", "宽表格收敛"), tr("config.feature.tablefix.hint", "宽表格收回正文列，可横向滚动，不再撑出对话区")),
            featureRow("scrollbar", tr("config.feature.scrollbar.title", "对话区自绘滚动条"), tr("config.feature.scrollbar.hint", "左侧自绘滚动条，拖拽 / 点轨道 / 滚轮与原生一致")),
            featureRow("changes", tr("config.feature.changes.title", "回合尾改动卡补位"), tr("config.feature.changes.hint", "会话释放后，用会话日志补回官方的「本回合改动」卡")),
            featureRow("reviewUnified", tr("config.feature.reviewUnified.title", "改动审查单栏"), tr("config.feature.reviewUnified.hint", "审查页默认单栏显示，可手动切回双栏")),
            featureRow("anim", tr("config.feature.anim.title", "动画修复"), tr("config.feature.anim.hint", "系统关闭动画时，恢复被连带清掉的界面动画")),
            featureRow("layoutMemory", tr("config.feature.layoutMemory.title", "窗口位置与侧边栏宽度记忆"), tr("config.feature.layoutMemory.hint", "桌面端记住窗口位置 / 大小；右侧栏拖过的宽度下次打开还原")),
            featureRow("sidebarPins", tr("config.feature.sidebarPins.title", "侧栏「更多」折叠记忆"), tr("config.feature.sidebarPins.hint", "记住哪些入口被收进了「更多」，启动后自动收回")),
            featureRow("expandAll", tr("config.feature.expandAll.title", "会话一次全展开"), tr("config.feature.expandAll.hint", "Shift+点击或双击「展开其余 N 个会话」一次全部展开")),
            featureRow("updates", tr("config.feature.updates.title", "插件更新检查"), tr("config.feature.updates.hint", "「已安装」列表的批量检查与更新按钮")),
            featureRow("pathPicker", tr("config.feature.pathPicker.title", "路径选择器"), tr("config.feature.pathPicker.hint", "应用内选文件 / 选目录，并向其它插件暴露 window.__DSHUIW_PICK__；关闭后该接口不存在")),
            featureRow("handleHover", tr("config.feature.handleHover.title", "调宽条悬停跟随"), tr("config.feature.handleHover.hint", "鼠标移到对话区调宽条上时，指示线就跟着指针走（官方只在按住拖动后才跟随）")),
            featureRow("globalSearchShortcut", tr("config.feature.globalSearchShortcut.title", "Ctrl+Shift+F 全文会话搜索"), tr("config.feature.globalSearchShortcut.hint", "内置搜索所有普通会话的标题和已保存的正文（含思考与工具调用）；可在 DSH「键盘快捷键」里改键")),
            featureRow("inConversationFind", tr("feature.inConversationFind.title", "Ctrl+F 当前会话查找"), tr("feature.inConversationFind.hint", "在当前会话里按 Ctrl+F 查找（字面、大小写不敏感）；范围两档「已加载 / 单次加载」，单次加载在第一处按「上一个」才加载一页。关掉后 Ctrl+F 交还浏览器默认")),
            featureRow("ptcOpsPreset", tr("config.feature.ptcOpsPreset.title", "PTC 模式（OPS）预设"), tr("config.feature.ptcOpsPreset.hint", "首次启动把预设写进 profile（官方 ptc 工具面 + 批量调用指导）；之后它归你自己在预设界面管理——删掉不会再被写回，卸载本插件也不影响"))),
            featureRow("imeSelectionFix", tr("config.feature.imeSelectionFix.title", "中文输入法选区修复"), tr("config.feature.imeSelectionFix.hint", "选中文字后直接用中文输入法打字，不再多吞选区后面的字符（组字开始时不让编辑器把选区换成零宽字符，由浏览器原生替换选区）")));
      }
      var slots = null;
      try { slots = typeof rootCtx.get === "function" ? rootCtx.get("slots") : null; } catch (e1) { slots = null; }
      if (!slots) { try { slots = rootCtx.slots || null; } catch (e2) { slots = null; } }
      if (!slots || typeof slots.inject !== "function" || typeof slots.register !== "function") {
        retry();
        return;
      }
      try {
        var dispose = slots.inject("plugins.bundle.config", function () {
          return slots.register({ name: "plugins.bundle.config", id: "ui-tweaks-config", key: CONFIG_KEY, order: 10 }, Panel);
        });
        installConfigPanel.done = true;
        if (typeof dispose === "function") { onDispose(dispose); }
      } catch (e3) {}
    }

    /* 17. width-handle-hover —— 调宽条的悬停指示线跟随鼠标
         官方只在「按住拖动」时更新 --dsh-width-handle-pointer-y（onPointerMove 里
         先判 dragging.current），所以只是把鼠标移上去时那条 2px 指示线停在
         上一次的位置（默认 50%），看着像「不跟手」。这里在 hover 阶段也写同一个
         变量：进入时缓存一次 rect，移动时只做一次减法 + setProperty，不读布局。 */
    function installWidthHandleHover() {
      var boundList = [];          /* [el, dispose]：WeakMap 不可遍历，卸载时要逐个摘监听 */
      var boundSet = typeof WeakSet === "function" ? new WeakSet() : null;

      function isBound(el) {
        if (boundSet) { return boundSet.has(el); }
        for (var i = 0; i < boundList.length; i++) { if (boundList[i][0] === el) { return true; } }
        return false;
      }

      function bind(el) {
        if (!el || isBound(el)) { return; }
        var rect = null;
        var onEnter = function () {
          try { rect = el.getBoundingClientRect(); } catch (e) { rect = null; }
        };
        var onMove = function (e) {
          try {
            if (!rect) { rect = el.getBoundingClientRect(); }
            if (!rect) { return; }
            el.style.setProperty("--dsh-width-handle-pointer-y", Math.round(e.clientY - rect.top) + "px");
          } catch (err) {}
        };
        var onLeave = function () { rect = null; };
        try {
          el.addEventListener("pointerenter", onEnter, { passive: true });
          el.addEventListener("pointermove", onMove, { passive: true });
          el.addEventListener("pointerleave", onLeave, { passive: true });
        } catch (e2) { return; }
        if (boundSet) { boundSet.add(el); }
        boundList.push([el, function () {
          try {
            el.removeEventListener("pointerenter", onEnter);
            el.removeEventListener("pointermove", onMove);
            el.removeEventListener("pointerleave", onLeave);
          } catch (e3) {}
        }]);
      }

      function scan() {
        var hs = [];
        try { hs = document.querySelectorAll("[data-width-handle]"); } catch (e) {}
        for (var i = 0; i < hs.length; i++) { bind(hs[i]); }
      }

      scan();
      var tick = setInterval(scan, 2000);
      onDispose(function () {
        clearInterval(tick);
        for (var i = 0; i < boundList.length; i++) { try { boundList[i][1](); } catch (e) {} }
        boundList.length = 0;
        if (boundSet) { boundSet = new WeakSet(); }
      });
    }

    /* 18. global-search —— Ctrl+Shift+F 打开内置「全文会话搜索」面板（v0.6.0 起自研）。命令 id 与默认键位不变；数据只走 host 路由 /api/ui-tweaks/search
       （lib/search.js → 官方 sessionQuery 公开读方法）；界面原生 DOM、无 React。能力缺失/出错
       只在面板里给可读提示，命令 resolve 恒为 handled；不拖其它模块。查询只在本次页面会话内
       记住「上次输入」，不落盘。 */
    function installGlobalSearchShortcut(rootCtx) {
      var CMD_ID = "ui-tweaks.global-search";
      var API = "/api/ui-tweaks/search";
      var SESSIONS_API = "/api/ui-tweaks/search-sessions";
      var MAX_Q = 200;
      var CSS_ID = "dshuiw-search-css";
      var ss = null;              /* 当前打开的面板；null = 没开 */
      var lastQuery = "";         /* 只存在内存里，不持久化 */
      var hitToken = 0;           /* 命中跳转代际：新跳转使旧轮询作废 */
      var hitTimers = [];         /* 本模块挂起的 setTimeout */
      var hitHeld = false;        /* 是否持有 historyShield("search-hit") */
      var hitSessions = null;     /* sessions 服务（注入或 get 拿到） */

      try {
        rootCtx.inject(["sessions"], function (scoped) {
          try { hitSessions = (scoped && scoped.sessions) || hitSessions; } catch (e) {}
        });
      } catch (e0) {}

      function hitSessionsSvc() {
        if (hitSessions) { return hitSessions; }
        try {
          var got = rootCtx && typeof rootCtx.get === "function" ? rootCtx.get("sessions") : null;
          if (got) { hitSessions = got; return got; }
        } catch (e1) {}
        return null;
      }

      function themeOf() {
        try {
          var bg = window.getComputedStyle(document.body).backgroundColor || "";
          var m = bg.match(/rgba?\((\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i);
          if (!m) { return "dark"; }
          var lum = (Number(m[1]) * 299 + Number(m[2]) * 587 + Number(m[3]) * 114) / 1000;
          return lum > 150 ? "light" : "dark";
        } catch (e) { return "dark"; }
      }

      function ensureCss() {
        if (document.getElementById(CSS_ID)) { return; }
        var style = document.createElement("style");
        style.id = CSS_ID;
        style.textContent = [
          ".dshuiw-sr-mask{position:fixed;inset:0;z-index:12040;display:flex;align-items:flex-start;justify-content:center;padding:11vh 16px 16px;background:rgba(0,0,0,.36);box-sizing:border-box;}",
          ".dshuiw-sr-dlg{width:680px;max-width:100%;max-height:76vh;display:flex;flex-direction:column;border-radius:12px;border:1px solid rgba(120,120,128,.32);background:#1e1e20;color:rgba(235,235,245,.92);box-shadow:0 18px 48px rgba(0,0,0,.5);font-size:13px;line-height:1.45;overflow:hidden;}",
          ".dshuiw-sr-dlg[data-theme=light]{background:#fff;color:#1c1c1e;border-color:rgba(60,60,67,.2);}",
          ".dshuiw-sr-head{display:flex;align-items:center;gap:8px;padding:10px 14px 6px;font-weight:600;}",
          ".dshuiw-sr-hint{margin-left:8px;font-weight:400;font-size:11px;opacity:.55;}",
          ".dshuiw-sr-x{margin-left:auto;border:none;background:transparent;color:inherit;cursor:pointer;padding:2px 6px;border-radius:6px;font-size:15px;line-height:1;}",
          ".dshuiw-sr-x:hover{background:rgba(120,120,128,.24);}",
          ".dshuiw-sr-form{display:flex;gap:6px;padding:6px 14px 8px;}",
          ".dshuiw-sr-input{flex:1 1 auto;min-width:0;padding:7px 10px;border-radius:8px;border:1px solid rgba(120,120,128,.36);background:rgba(120,120,128,.12);color:inherit;font-size:13px;box-sizing:border-box;outline:none;}",
          ".dshuiw-sr-input:focus{border-color:#0a84ff;}",
          ".dshuiw-sr-btn{flex:none;padding:6px 14px;border-radius:8px;border:1px solid rgba(120,120,128,.36);background:rgba(120,120,128,.16);color:inherit;cursor:pointer;font-size:12px;}",
          ".dshuiw-sr-btn:hover{background:rgba(120,120,128,.28);}",
          ".dshuiw-sr-dlg[data-theme=light] .dshuiw-sr-btn:hover{background:rgba(60,60,67,.12);}",
          ".dshuiw-sr-btn[disabled]{opacity:.45;cursor:default;}",
          ".dshuiw-sr-btn.primary{background:#0a84ff;border-color:transparent;color:#fff;}",
          ".dshuiw-sr-filter{display:flex;align-items:center;gap:8px;padding:0 14px 8px;position:relative;}",
          ".dshuiw-sr-scope{flex:none;max-width:100%;padding:4px 10px;border-radius:8px;border:1px solid rgba(120,120,128,.32);background:rgba(120,120,128,.12);color:inherit;cursor:pointer;font-size:12px;text-align:left;}",
          ".dshuiw-sr-scope:hover{background:rgba(120,120,128,.22);}",
          ".dshuiw-sr-scope[disabled]{opacity:.55;cursor:default;}",
          /* 放在 body 上、fixed 定位：对话框本身 overflow:hidden，绝对定位会被裁掉（v0.7.1 修） */
          ".dshuiw-sr-picker{position:fixed;z-index:12041;display:flex;flex-direction:column;max-height:290px;border-radius:10px;border:1px solid rgba(120,120,128,.36);background:#252527;color:inherit;box-shadow:0 12px 32px rgba(0,0,0,.45);overflow:hidden;box-sizing:border-box;}",
          ".dshuiw-sr-dlg[data-theme=light] .dshuiw-sr-picker{background:#fff;border-color:rgba(60,60,67,.22);box-shadow:0 12px 32px rgba(0,0,0,.18);}",
          ".dshuiw-sr-picker[hidden]{display:none;}",
          ".dshuiw-sr-pickhead{display:flex;align-items:center;gap:8px;padding:6px 10px;border-bottom:1px solid rgba(120,120,128,.2);font-size:12px;flex:none;}",
          ".dshuiw-sr-pickall{display:flex;align-items:center;gap:4px;cursor:pointer;}",
          ".dshuiw-sr-picklist{overflow:auto;padding:4px 6px;min-height:0;}",
          ".dshuiw-sr-pickitem{display:flex;align-items:center;gap:6px;padding:4px 6px;border-radius:6px;cursor:pointer;font-size:12px;line-height:1.4;}",
          ".dshuiw-sr-pickitem:hover{background:rgba(120,120,128,.16);}",
          ".dshuiw-sr-dlg[data-theme=light] .dshuiw-sr-pickitem:hover{background:rgba(60,60,67,.08);}",
          ".dshuiw-sr-pickitem input,.dshuiw-sr-pickall input{accent-color:#0a84ff;margin:0;flex:none;}",
          ".dshuiw-sr-picktitle{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}",
          ".dshuiw-sr-pickcount{margin-left:auto;font-size:11px;opacity:.6;flex:none;}",
          ".dshuiw-sr-pickempty{padding:10px;font-size:12px;opacity:.65;}",
          ".dshuiw-sr-status{padding:0 14px 8px;font-size:12px;opacity:.72;}",
          ".dshuiw-sr-list{flex:1 1 auto;min-height:0;overflow:auto;margin:0 8px 8px;border:1px solid rgba(120,120,128,.22);border-radius:10px;display:none;}",
          ".dshuiw-sr-list.on{display:block;}",
          ".dshuiw-sr-item{display:block;width:100%;box-sizing:border-box;border:none;border-bottom:1px solid rgba(120,120,128,.16);background:transparent;color:inherit;text-align:left;cursor:pointer;padding:8px 12px;font-size:12px;line-height:1.5;}",
          ".dshuiw-sr-item:last-child{border-bottom:none;}",
          ".dshuiw-sr-item:hover{background:rgba(120,120,128,.16);}",
          ".dshuiw-sr-dlg[data-theme=light] .dshuiw-sr-item:hover{background:rgba(60,60,67,.08);}",
          ".dshuiw-sr-rt{display:block;font-size:13px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}",
          ".dshuiw-sr-rs{display:block;margin-top:2px;opacity:.78;word-break:break-word;}",
          ".dshuiw-sr-rs mark{background:rgba(250,204,21,.32);color:inherit;border-radius:3px;padding:0 1px;}",
          ".dshuiw-sr-dlg[data-theme=light] .dshuiw-sr-rs mark{background:rgba(253,224,71,.55);}",
          ".dshuiw-sr-foot{display:flex;justify-content:flex-end;padding:0 14px 10px;}",
          "::highlight(dshuiw-hit){background-color:#f59e0b;color:#161616;}"
        ].join("");
        document.head.appendChild(style);
      }

      function setStatus(st, text) { if (st && st.status) { st.status.textContent = text || ""; } }

      function clearChildren(el) { while (el.firstChild) { el.removeChild(el.firstChild); } }

      function renderList(st) {
        var list = st.list;
        clearChildren(list);
        if (!st.items.length) { list.classList.remove("on"); return; }
        list.classList.add("on");
        for (var i = 0; i < st.items.length; i++) {
          (function (it) {
            var row = document.createElement("button");
            row.type = "button";
            row.className = "dshuiw-sr-item";
            var title = document.createElement("span");
            title.className = "dshuiw-sr-rt";
            title.textContent = it.title || tr("search.result.untitled", "（未命名会话）");
            row.appendChild(title);
            if (it.snippet) {
              var snip = document.createElement("span");
              snip.className = "dshuiw-sr-rs";
              var a = Number(it.hlStart), b = Number(it.hlEnd);
              var text = String(it.snippet);
              if (isFinite(a) && isFinite(b) && a >= 0 && b > a && b <= text.length) {
                snip.appendChild(document.createTextNode(text.slice(0, a)));
                var mark = document.createElement("mark");
                mark.textContent = text.slice(a, b);
                snip.appendChild(mark);
                snip.appendChild(document.createTextNode(text.slice(b)));
              } else { snip.textContent = text; }
              row.appendChild(snip);
            }
            row.addEventListener("click", function () { onResultClick(it); });
            list.appendChild(row);
          })(st.items[i]);
        }
      }

      function openSessionInUi(sessionId) {
        var svc = null;
        try { svc = rootCtx && typeof rootCtx.get === "function" ? rootCtx.get("uiWorkspace") : null; } catch (e) {}
        if (!svc) { try { svc = rootCtx && rootCtx.uiWorkspace; } catch (e2) {} }
        if (!svc) { try { svc = uiWorkspaceService; } catch (e3) {} }
        if (!svc) { return false; }
        try { if (typeof svc.openSession === "function") { svc.openSession(sessionId); return true; } } catch (e4) {}
        try { if (svc.view && typeof svc.view.openSession === "function") { svc.view.openSession(sessionId); return true; } } catch (e5) {}
        return false;
      }

      function onResultClick(item) {
        var sid = item && item.sessionId;
        if (!sid || !openSessionInUi(sid)) {
          if (ss) { setStatus(ss, tr("search.openSessionUnavailable", "打不开会话：当前 DSH 未提供 uiWorkspace.openSession。")); }
          return;
        }
        closeSearch();
        var seq = item.seq;
        if (typeof seq !== "number" || !isFinite(seq)) { return; }   /* 标题命中：只打开会话 */
        var q = lastQuery;
        if (!q) { return; }
        startHitJump(sid, seq, typeof item.field === "string" ? item.field : "", q);
      }

      /* ---- 命中定位：打开会话后滚到命中处并短暂高亮（全部 setTimeout 轮询，无 rAF/Promise） ---- */

      function hitTimer(fn, ms) {
        var id = 0;
        try { id = setTimeout(fn, ms); } catch (e) {}
        hitTimers.push(id);
        return id;
      }

      function hitClear() {
        for (var i = 0; i < hitTimers.length; i++) {
          try { clearTimeout(hitTimers[i]); } catch (e) {}
        }
        hitTimers.length = 0;
        try { if (window.CSS && window.CSS.highlights) { window.CSS.highlights.delete("dshuiw-hit"); } } catch (e) {}
      }

      function hitReleaseShield() {
        if (!hitHeld) { return; }
        hitHeld = false;
        try { historyShield.release("search-hit"); } catch (e) {}
      }

      /* cond() 为真或超时后调 then(ok)；token 过期（新一次跳转）立即作废 */
      function hitWait(cond, timeoutMs, token, then) {
        var started = Date.now();
        function tick() {
          if (token !== hitToken) { return; }
          var ok = false;
          try { ok = !!cond(); } catch (e) { ok = false; }
          if (ok || Date.now() - started >= timeoutMs) { then(ok); return; }
          hitTimer(tick, 50);
        }
        tick();
      }

      function startHitJump(sid, seq, field, query) {
        hitToken++; var token = hitToken;
        hitClear();
        hitReleaseShield();
        var svc = hitSessionsSvc();
        if (!svc || typeof svc.binding !== "function") { return; }
        var session = null;
        hitWait(function () {
          try { session = svc.binding(sid).session; } catch (e) { session = null; }
          if (!session) { return false; }
          var snap = null;
          try { snap = session.getSnapshot(); } catch (e2) { snap = null; }
          return !!(snap && snap.openState === "open" && !snap.loadingOlder);
        }, 6000, token, function (ok) {
          if (token !== hitToken || !ok || !session) { return; }
          var tr = null;
          hitWait(function () {
            tr = findTranscript(sid);
            return !!tr;
          }, 3000, token, function (ok2) {
            if (token !== hitToken || !ok2 || !tr) { return; }
            hitTimer(function () {
              if (token === hitToken) { afterDom(token, sid, tr, session, seq, field, query); }
            }, 80);
          });
        });
      }

      /* 当前会话的 transcript 容器：优先 main 变体，否则第一个 */
      function findTranscript(sid) {
        try {
          var list = document.querySelectorAll("[data-conversation-content][data-conversation-session]");
          var fallback = null;
          for (var i = 0; i < list.length; i++) {
            var el = list[i];
            try { if (el.getAttribute("data-conversation-session") !== sid) { continue; } } catch (e0) { continue; }
            if (fallback === null) { fallback = el; }
            if (el.getAttribute("data-conversation-variant") === "main") { return el; }
          }
          return fallback;
        } catch (e) { return null; }
      }

      /* 布局落定后：先脱开「跟随尾部」（否则写 scrollTop 会被 DSH 的锚点恢复推回去），
         再走加载/定位。detached 时留 650ms 让 DSH 的滚动采样过去 */
      function afterDom(token, sid, tr, session, seq, field, query) {
        var scroller = null;
        try { scroller = tr.closest("[data-conversation-scroll]"); } catch (e) { scroller = null; }
        var detached = false;
        if (scroller) {
          var floor = 0;
          try { floor = scroller.scrollHeight - scroller.clientHeight; } catch (e2) { floor = 0; }
          var dist = 0;
          try { dist = floor - scroller.scrollTop; } catch (e3) { dist = 0; }
          if (floor > 0 && dist >= 0 && dist <= 25) {
            if (!hitHeld) { historyShield.acquire("search-hit"); hitHeld = true; }
            historyShield.maintain();
            try { scroller.scrollTop = Math.max(0, floor - 40); } catch (e4) {}
            detached = true;
          }
        }
        if (detached) {
          hitTimer(function () {
            if (token === hitToken) { loadAndLocate(token, sid, tr, session, seq, field, query); }
          }, 650);
        } else {
          loadAndLocate(token, sid, tr, session, seq, field, query);
        }
      }

      /* seq 落在哪一轮（turnOutline 投影）；拿不到退 null（届时按整段 transcript 找） */
      function turnOfHit(session, seq) {
        try {
          var store = session && session.projections;
          var outline = store && typeof store.get === "function" ? store.get("turnOutline") : null;
          if (!Array.isArray(outline) && store && typeof store.faceOf === "function") {
            try { outline = store.faceOf("turnOutline").getSnapshot(); } catch (e) { outline = null; }
          }
          if (!Array.isArray(outline)) { return null; }
          var turn = null;
          for (var i = 0; i < outline.length; i++) {
            var e = outline[i];
            if (e && Number(e.seq) <= seq) { turn = e.turn; }
          }
          return turn;
        } catch (err) { return null; }
      }

      function allRowsOfTurn(tr, turn) {
        try {
          var sel = turn != null ? '[data-chat-turn="' + turn + '"][data-chat-flow-kind]' : "[data-chat-flow-kind]";
          return Array.prototype.slice.call(tr.querySelectorAll(sel));
        } catch (e) { return []; }
      }

      /* 按命中字段筛行；筛完为空退回未筛全量 */
      function filterRows(rows, field) {
        if (!field) { return rows; }
        var out = [];
        for (var i = 0; i < rows.length; i++) {
          var row = rows[i];
          var kind = "";
          var part = "";
          try { kind = row.getAttribute("data-chat-flow-kind") || ""; } catch (e1) {}
          try { part = row.getAttribute("data-chat-group-part") || ""; } catch (e2) {}
          var keep = false;
          if (field === "response") { keep = kind === "assistant-step" && (part === "" || part === "response"); }
          else if (field === "thinking") { keep = kind === "assistant-step" && part === "reasoning"; }
          else if (field === "prompt") { keep = kind === "user" || kind === "steering"; }
          else if (field === "tool-call") { keep = kind === "tool-call"; }
          if (keep) { out.push(row); }
        }
        return out.length ? out : rows;
      }

      function loadAndLocate(token, sid, tr, session, seq, field, query) {
        var turn = turnOfHit(session, seq);
        var canLoad = false;
        try {
          canLoad = typeof session.loadThrough === "function" && !!session.getSnapshot() && !!session.getSnapshot().hasMore;
        } catch (e) { canLoad = false; }
        if (!canLoad) {
          locateAndScroll(token, sid, tr, session, turn, seq, field, query);
          return;
        }
        hitWait(function () {
          try { return !session.getSnapshot().loadingOlder; } catch (e) { return true; }
        }, 3000, token, function (ok) {
          if (token !== hitToken || !ok) { return; }
          try {
            var p = session.loadThrough(seq);
            if (p && typeof p.then === "function") { p.then(null, function () {}); }
          } catch (e2) {}
          hitWait(function () {
            return targetRowPresent(tr, sid, turn);
          }, 6000, token, function (ok2) {
            if (token !== hitToken || !ok2) { return; }
            locateAndScroll(token, sid, tr, session, turn, seq, field, query);
          });
        });
      }

      function targetRowPresent(tr, sid, turn) {
        try {
          if (!tr || !tr.isConnected) { return false; }
          if (turn != null) {
            return !!tr.querySelector('[data-chat-turn="' + turn + '"][data-chat-flow-kind]');
          }
          return !!tr.querySelector("[data-chat-flow-kind]");
        } catch (e) { return false; }
      }

      function locateHit(tr, turn, field, query) {
        var parts = [];
        try {
          parts = String(query || "").trim().split(/\s+/u);
          for (var j = 0; j < parts.length; j++) { parts[j] = parts[j].replace(/[.*+?^${}()|[\]\\]/gu, "\\$&"); }
        } catch (e) { return null; }
        if (!parts.length) { return null; }
        var whole = null;
        var eachs = [];
        try { whole = new RegExp(parts.join("\\s+"), "iu"); } catch (e2) { whole = null; }
        for (var k = 0; k < parts.length; k++) {
          try { eachs.push(new RegExp(parts[k], "iu")); } catch (e3) {}
        }
        var rows = filterRows(allRowsOfTurn(tr, turn), field);
        var hit = scanRows(rows, whole, eachs);
        if (!hit && turn != null) {
          hit = scanRows(allRowsOfTurn(tr, turn), whole, eachs);
        }
        if (hit) { return hit; }
        if (turn != null && rows.length) { return { row: rows[0], range: null }; }
        return null;
      }

      function scanRows(rows, whole, eachs) {
        if (!whole) { return null; }
        for (var i = 0; i < rows.length; i++) {
          var r = rangeInRow(rows[i], whole);
          if (r) { return { row: rows[i], range: r }; }
        }
        for (var j = 0; j < eachs.length; j++) {
          for (var i2 = 0; i2 < rows.length; i2++) {
            var r2 = rangeInRow(rows[i2], eachs[j]);
            if (r2) { return { row: rows[i2], range: r2 }; }
          }
        }
        return null;
      }

      function rangeInRow(row, re) {
        try {
          var walker = document.createTreeWalker(row, NodeFilter.SHOW_TEXT);
          var node;
          while ((node = walker.nextNode())) {
            var text = node.nodeValue || "";
            if (!text) { continue; }
            var pe = node.parentElement;
            if (!pe) { continue; }
            try {
              if (pe.closest("script,style,noscript,textarea,select,button,[role='button'],[aria-hidden='true'],[data-find-skip],.katex-mathml,.sr-only")) { continue; }
            } catch (eC) {}
            re.lastIndex = 0;
            var m = re.exec(text);
            if (m && m[0]) {
              var range = document.createRange();
              range.setStart(node, m.index);
              range.setEnd(node, m.index + m[0].length);
              return range;
            }
          }
        } catch (e) {}
        return null;
      }

      /* 折叠行（hidden="until-found"）靠 beforematch 展开，不用 click */
      function expandHitRow(row, tr) {
        try {
          var node = row;
          while (node && node !== tr && node.nodeType === 1) {
            if (node.hasAttribute("hidden")) {
              try { node.dispatchEvent(new Event("beforematch")); } catch (e) {}
            }
            node = node.parentElement;
          }
        } catch (e) {}
      }

      function locateAndScroll(token, sid, tr, session, turn, seq, field, query) {
        var hit = locateHit(tr, turn, field, query || "");
        if (!hit || !hit.row) { return; }
        expandHitRow(hit.row, tr);
        var seen = 0;
        function poll() {
          if (token !== hitToken) { return; }
          var r = null;
          try { r = hit.row.getBoundingClientRect(); } catch (e) { r = null; }
          if (r && r.width > 0 && r.height > 0) {
            hitTimer(function () {
              if (token !== hitToken) { return; }
              doScroll();
            }, 80);
            return;
          }
          if (++seen >= 30) { return; }
          hitTimer(poll, 50);
        }
        function doScroll() {
          var rect = null;
          try { rect = hit.range ? hit.range.getBoundingClientRect() : null; } catch (e) { rect = null; }
          if (!rect || !(rect.width > 0) || !(rect.height > 0)) {
            try { rect = hit.row.getBoundingClientRect(); } catch (e2) { rect = null; }
          }
          if (!rect) { return; }
          var scroller = null;
          try { scroller = tr.closest("[data-conversation-scroll]"); } catch (e3) { scroller = null; }
          if (!scroller) { return; }
          var sr = null;
          try { sr = scroller.getBoundingClientRect(); } catch (e4) { sr = null; }
          if (!sr || !sr.height) { return; }
          var max = 0;
          try { max = scroller.scrollHeight - scroller.clientHeight; } catch (e5) { max = 0; }
          var top = 0;
          try { top = scroller.scrollTop; } catch (e6) { top = 0; }
          var target = rect.height <= sr.height * 0.5
            ? top + (rect.top - sr.top) - sr.height / 2 + rect.height / 2
            : top + (rect.top - sr.top) - sr.height * 0.25;
          if (target < 0) { target = 0; }
          if (max > 0 && target > max) { target = max; }
          if (!hitHeld) { historyShield.acquire("search-hit"); hitHeld = true; }
          historyShield.maintain();
          try { scroller.scrollTop = target; } catch (e7) {}
          try {
            if (hit.range && window.CSS && window.CSS.highlights && typeof window.Highlight === "function") {
              window.CSS.highlights.set("dshuiw-hit", new window.Highlight(hit.range));
            }
          } catch (e8) {}
          hitTimer(function () {
            try { window.CSS.highlights.delete("dshuiw-hit"); } catch (e9) {}
          }, 8000);
          hitTimer(hitReleaseShield, 800);
        }
        poll();
      }

      function removeState(st) {
        try { if (st.timer) { clearTimeout(st.timer); } } catch (e) {}
        try { if (st.ctrl) { st.ctrl.abort(); } } catch (e2) {}
        try { if (st.candCtrl) { st.candCtrl.abort(); } } catch (e2b) {}
        try { if (st.picker && st.picker.parentNode) { st.picker.parentNode.removeChild(st.picker); } } catch (e2c) {}
        try { window.removeEventListener("resize", st.onWinResize); } catch (e2d) {}
        try { if (st.root && st.root.parentNode) { st.root.parentNode.removeChild(st.root); } } catch (e3) {}
      }

      function closeSearch() {
        var cur = ss;
        if (!cur) { return; }
        ss = null;
        removeState(cur);
        try { if (cur.restore && cur.restore !== document.body && typeof cur.restore.focus === "function") { cur.restore.focus(); } } catch (e) {}
      }

      function scopeButtonText(st) {
        if (st.candLoading) { return tr("search.scope.loading", "会话：加载中…"); }
        if (st.candError) { return tr("search.scope.allUnavailable", "会话：全部（列表不可用）"); }
        var n = Array.isArray(st.sessions) ? st.sessions.length : 0;
        if (!st.selected || st.selected.size >= n) { return tr("search.scope.all", "会话：全部（{n}）▾", {n: n}); }
        if (st.selected.size === 0) { return tr("search.scope.none", "会话：未选（0 / {n}）▾", {n: n}); }
        return tr("search.scope.selected", "会话：已选 {sel} / {n} ▾", {sel: st.selected.size, n: n});
      }

      function updateScopeButton(st) {
        if (!st || !st.pickerBtn) { return; }
        st.pickerBtn.textContent = scopeButtonText(st);
        st.pickerBtn.title = tr("search.scope.title", "选择要搜索的会话（默认全选）");
      }

      function syncPicker(st) {
        var arr = Array.isArray(st.sessions) ? st.sessions : [];
        var count = st.selected ? st.selected.size : 0;
        if (st.pickAll) {
          st.pickAll.checked = arr.length > 0 && count >= arr.length;
          try { st.pickAll.indeterminate = count > 0 && count < arr.length; } catch (e) {}
        }
        if (st.pickCount) { st.pickCount.textContent = arr.length ? tr("search.pick.selected", "已选 {sel} / {n}", {sel: count, n: arr.length}) : ""; }
        try {
          var boxes = st.pickList.querySelectorAll('input[type="checkbox"][data-id]');
          for (var i = 0; i < boxes.length; i++) {
            var id = boxes[i].getAttribute("data-id");
            boxes[i].checked = !st.selected || st.selected.has(id);
          }
        } catch (e2) {}
      }

      function renderPicker(st) {
        var listEl = st.pickList;
        if (!listEl) { return; }
        clearChildren(listEl);
        var arr = Array.isArray(st.sessions) ? st.sessions : [];
        if (!arr.length) {
          var empty = document.createElement("div");
          empty.className = "dshuiw-sr-pickempty";
          empty.textContent = st.candLoading ? tr("search.picker.loading", "正在加载会话列表…") : (st.candError ? tr("search.picker.unavailable", "会话列表不可用：{msg}", {msg: st.candError}) : tr("search.picker.empty", "没有可选的会话"));
          listEl.appendChild(empty);
        }
        for (var i = 0; i < arr.length; i++) {
          (function (s) {
            var label = document.createElement("label");
            label.className = "dshuiw-sr-pickitem";
            var cb = document.createElement("input");
            cb.type = "checkbox";
            cb.setAttribute("data-id", s.sessionId);
            cb.checked = !st.selected || st.selected.has(s.sessionId);
            cb.addEventListener("change", function () {
              if (!st.selected) { st.selected = new Set(); }
              if (cb.checked) { st.selected.add(s.sessionId); } else { st.selected.delete(s.sessionId); }
              syncPicker(st); updateScopeButton(st); markRangeChanged(st);
            });
            var span = document.createElement("span");
            span.className = "dshuiw-sr-picktitle";
            span.textContent = s.title || tr("search.result.untitled", "（未命名会话）");
            /* 没有标题的会话（通常是还没用过的空白会话：0 回合、没有标题事件）在官方侧栏里
               同样没有名字；给个说明，别让用户以为是我们读标题失败。 */
            span.title = s.title || tr("search.picker.untitled.title", "这个会话还没有标题（通常是还没用过的空白会话，官方侧栏里同样没有名字）");
            label.appendChild(cb); label.appendChild(span);
            listEl.appendChild(label);
          })(arr[i]);
        }
        syncPicker(st);
      }

      function markRangeChanged(st) {
        var had = st.searched || st.busy;
        st.seq = (st.seq || 0) + 1;
        if (st.ctrl) { try { st.ctrl.abort(); } catch (e) {} st.ctrl = null; }
        if (st.timer) { try { clearTimeout(st.timer); } catch (e2) {} st.timer = 0; }
        st.busy = false;
        if (st.submitBtn) { st.submitBtn.disabled = false; }
        if (st.moreBtn) { st.moreBtn.disabled = false; }
        st.searched = false;
        st.items = []; st.hasMore = false; st.scanned = 0; st.total = 0; st.failed = 0; st.truncated = false; st.indexed = false;
        renderList(st);
        if (st.moreBtn) { st.moreBtn.style.visibility = "hidden"; st.moreBtn.disabled = true; }
        if (had) { setStatus(st, tr("search.scope.changed", "会话范围已改，按 Enter 重新搜索。")); }
      }

      /* 下拉挂在 body 上（对话框 overflow:hidden 会裁掉它）：fixed 定位，
         下方空间不够时向上展开；窗口尺寸/滚动变化时重新摆位。 */
      function placePicker(st) {
        if (!st.picker || !st.pickerBtn || !st.dlg) { return; }
        try {
          var br = st.pickerBtn.getBoundingClientRect();
          var dr = st.dlg.getBoundingClientRect();
          var vh = window.innerHeight || document.documentElement.clientHeight;
          var width = Math.max(240, Math.round(dr.width - 28));
          var below = vh - (br.bottom + 4) - 12;
          var above = br.top - 4 - 12;
          var openUp = below < 150 && above > below;
          st.picker.style.left = Math.round(br.left) + "px";
          st.picker.style.width = width + "px";
          if (openUp) {
            st.picker.style.top = "auto";
            st.picker.style.bottom = Math.round(vh - br.top + 4) + "px";
            st.picker.style.maxHeight = Math.max(120, Math.min(290, above)) + "px";
          } else {
            st.picker.style.bottom = "auto";
            st.picker.style.top = Math.round(br.bottom + 4) + "px";
            st.picker.style.maxHeight = Math.max(120, Math.min(290, below)) + "px";
          }
        } catch (e) {}
      }

      function togglePicker(st) {
        if (!st.picker) { return; }
        if (st.picker.hidden) {
          if (!st.picker.parentNode) { document.body.appendChild(st.picker); }
          placePicker(st);
          st.picker.hidden = false;
          if (!st.onWinResize) {
            st.onWinResize = function () { if (ss === st && !st.picker.hidden) { placePicker(st); } };
            try { window.addEventListener("resize", st.onWinResize); } catch (e) {}
          }
        } else {
          st.picker.hidden = true;
        }
      }

      function loadSessionChoices(st) {
        st.candLoading = true;
        st.candError = "";
        st.candSeq = (st.candSeq || 0) + 1;
        var seq = st.candSeq;
        var ctrl = null;
        try { if (typeof AbortController === "function") { ctrl = new AbortController(); } } catch (e) {}
        st.candCtrl = ctrl;
        if (st.pickerBtn) { st.pickerBtn.disabled = true; }
        updateScopeButton(st);
        renderPicker(st);
        var opts = { method: "GET", cache: "no-store" };
        if (ctrl) { opts.signal = ctrl.signal; }
        fetch(SESSIONS_API, opts).then(function (r) {
          return r.json().then(function (j) { return j; }, function () { return { ok: false, code: "HTTP " + r.status }; });
        }).then(function (j) {
          if (ss !== st || st.candSeq !== seq) { return; }
          st.candCtrl = null; st.candLoading = false;
          if (st.pickerBtn) { st.pickerBtn.disabled = false; }
          if (!j || !j.ok) {
            st.sessions = []; st.selected = null;
            st.candError = String((j && (j.message || j.code)) || "unavailable");
            updateScopeButton(st); renderPicker(st);
            return;
          }
          st.sessions = Array.isArray(j.sessions) ? j.sessions : [];
          st.selected = new Set(st.sessions.map(function (s) { return s.sessionId; }));
          st.candError = "";
          st.candTruncated = !!j.truncated;
          renderPicker(st); updateScopeButton(st);
        }).catch(function (err) {
          if (ss !== st || st.candSeq !== seq) { return; }
          st.candCtrl = null; st.candLoading = false;
          if (st.pickerBtn) { st.pickerBtn.disabled = false; }
          st.sessions = []; st.selected = null;
          st.candError = String((err && err.message) || err || tr("search.error.network", "网络错误"));
          updateScopeButton(st); renderPicker(st);
        });
      }

      function startSearch(offset, append) {
        var st = ss;
        if (!st) { return; }
        if (append && st.busy) { return; }
        var query = String(st.input.value || "").trim();
        if (!query) { setStatus(st, tr("search.emptyKeyword", "请输入关键字")); try { st.input.focus(); } catch (e) {} return; }
        if (query.length > MAX_Q) { setStatus(st, tr("search.maxKeyword", "关键字最多 {n} 个字符", {n: MAX_Q})); try { st.input.focus(); } catch (e2) {} return; }
        var selectedIds = null;
        if (st.selected) {
          if (st.selected.size === 0) { setStatus(st, tr("search.needSession", "请至少选择一个会话")); try { st.input.focus(); } catch (eSel) {} return; }
          if (!st.sessions || st.selected.size < st.sessions.length) { selectedIds = Array.from(st.selected); }
        }
        lastQuery = query;
        if (st.picker && !st.picker.hidden) { st.picker.hidden = true; }
        if (!append) { st.items = []; st.scanned = 0; st.total = 0; st.failed = 0; st.hasMore = false; st.truncated = false; st.indexed = false; st.searched = false; }
        st.busy = true;
        st.seq = (st.seq || 0) + 1;
        var seq = st.seq;
        if (st.ctrl) { try { st.ctrl.abort(); } catch (e3) {} }
        var ctrl = null;
        try { if (typeof AbortController === "function") { ctrl = new AbortController(); } } catch (e4) {}
        st.ctrl = ctrl;
        if (st.timer) { try { clearTimeout(st.timer); } catch (e5) {} }
        st.timedOut = false;
        st.timer = setTimeout(function () { st.timedOut = true; try { if (ctrl) { ctrl.abort(); } } catch (e6) {} }, 30000);
        st.submitBtn.disabled = true;
        st.moreBtn.disabled = true;
        setStatus(st, append ? tr("search.searchingMore", "正在继续搜索…") : tr("search.searching", "正在搜索…"));
        if (!append) { renderList(st); st.moreBtn.hidden = true; }
        var payload = { query: query, offset: append ? (offset || 0) : 0 };
        if (selectedIds) { payload.sessionIds = selectedIds; }
        var opts = {
          method: "POST",
          cache: "no-store",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload)
        };
        if (ctrl) { opts.signal = ctrl.signal; }
        fetch(API, opts).then(function (r) {
          return r.json().then(function (j) { return j; }, function () { return { ok: false, code: "HTTP " + r.status }; });
        }).then(function (j) {
          if (ss !== st || st.seq !== seq) { return; }
          try { clearTimeout(st.timer); } catch (e7) {}
          st.timer = 0; st.ctrl = null; st.busy = false;
          st.submitBtn.disabled = false; st.moreBtn.disabled = false;
          if (!j || !j.ok) {
            var msg = (j && j.code === "unavailable")
              ? tr("search.unavailable", "搜索不可用：当前 DSH 未提供所需的会话查询能力（sessionQuery）。")
              : (j && j.code === "cancelled") ? tr("search.cancelled", "搜索已取消")
              : tr("search.failed", "搜索失败：{msg}", {msg: String((j && (j.message || j.code)) || tr("search.unknownReason", "未知原因"))});
            setStatus(st, msg);
            return;
          }
          var got = Array.isArray(j.items) ? j.items : [];
          st.items = append ? st.items.concat(got) : got;
          st.scanned = Number(j.scanned) || 0;
          st.total = Number(j.total) || 0;
          st.failed = Number(j.failed) || 0;
          /* 索引路径（DSH 0.4.0+）没有 offset 分页：offset 由客户端累加、服务端忽略，
             继续搜索会拿到同一批。所以索引模式下不显示「继续搜索」，避免点了没变化。 */
          st.indexed = !!j.indexed;
          st.hasMore = !!j.hasMore && !st.indexed;
          st.truncated = !!j.truncated;
          st.searched = true;
          renderList(st);
          st.moreBtn.hidden = !st.hasMore;
          var parts = [];
          if (!st.items.length) { parts.push(st.hasMore ? tr("search.partialNoHit", "这一批没有命中，还有会话没搜完。") : tr("search.noMatch", "没有找到匹配的会话。")); }
          else { parts.push(tr("search.foundCount", "找到 {n} 条（已扫描 {scanned} / {total} 个会话）", {n: st.items.length, scanned: st.scanned, total: st.total})); }
          if (st.hasMore) { parts.push(tr("search.moreScanning", "还有会话没扫完，可继续搜索。")); }
          if (st.failed > 0) { parts.push(tr("search.readFailed", "{n} 个会话读取失败，结果可能不全。", {n: st.failed})); }
          if (st.truncated) { parts.push(tr("search.candidatesCapped", "候选会话太多，只取了前 {n} 个。", {n: st.total})); }
          setStatus(st, parts.join(" "));
        }).catch(function (error) {
          if (ss !== st || st.seq !== seq) { return; }
          try { clearTimeout(st.timer); } catch (e8) {}
          st.timer = 0; st.ctrl = null; st.busy = false;
          st.submitBtn.disabled = false; st.moreBtn.disabled = false;
          var aborted = !!(ctrl && ctrl.signal && ctrl.signal.aborted);
          if (aborted && st.timedOut) { setStatus(st, tr("search.timeout", "搜索超时，请重试。")); }
          else if (aborted) { setStatus(st, tr("search.cancelled.period", "搜索已取消。")); }
          else { setStatus(st, tr("search.failed", "搜索失败：{msg}", {msg: String((error && error.message) || error || tr("search.error.network", "网络错误"))})); }
        });
      }

      function openSearch() {
        if (ss) { try { ss.input.focus(); ss.input.select(); } catch (e) {} return; }
        ensureCss();
        var restore = null;
        try { restore = document.activeElement; } catch (e2) {}
        var st = { items: [], busy: false, seq: 0, scanned: 0, total: 0, failed: 0, hasMore: false, truncated: false, indexed: false, timer: 0, ctrl: null, timedOut: false, restore: restore,
          sessions: null, selected: null, candLoading: false, candError: "", candSeq: 0, candCtrl: null, searched: false, candTruncated: false };

        var root = document.createElement("div");
        root.className = "dshuiw-sr-mask";
        var dlg = document.createElement("div");
        dlg.className = "dshuiw-sr-dlg";
        dlg.setAttribute("data-theme", themeOf());
        dlg.setAttribute("role", "dialog");
        dlg.setAttribute("aria-modal", "true");
        dlg.setAttribute("aria-label", tr("search.title", "全文会话搜索"));
        root.appendChild(dlg);

        var head = document.createElement("div");
        head.className = "dshuiw-sr-head";
        var title = document.createElement("span");
        title.textContent = tr("search.title", "全文会话搜索");
        var hint = document.createElement("span");
        hint.className = "dshuiw-sr-hint";
        hint.textContent = tr("search.subtitle", "标题 + 已保存的正文（含思考与工具调用）· Enter 搜索 · Esc 关闭");
        var x = document.createElement("button");
        x.type = "button";
        x.className = "dshuiw-sr-x";
        x.textContent = "✕";
        x.title = tr("search.closeTitle", "关闭");
        x.setAttribute("aria-label", tr("search.close.aria", "关闭搜索"));
        x.addEventListener("click", closeSearch);
        head.appendChild(title); head.appendChild(hint); head.appendChild(x);
        dlg.appendChild(head);

        var form = document.createElement("form");
        form.className = "dshuiw-sr-form";
        var input = document.createElement("input");
        input.type = "text";
        input.className = "dshuiw-sr-input";
        input.placeholder = tr("search.input.placeholder", "搜索标题和已保存的正文（含思考与工具调用）…");
        input.autocomplete = "off";
        input.spellcheck = false;
        input.setAttribute("maxlength", String(MAX_Q));
        input.setAttribute("aria-label", tr("search.input.aria", "全文会话搜索关键字"));
        input.value = lastQuery;
        var submitBtn = document.createElement("button");
        submitBtn.type = "submit";
        submitBtn.className = "dshuiw-sr-btn primary";
        submitBtn.textContent = tr("search.submit", "搜索");
        form.appendChild(input); form.appendChild(submitBtn);
        form.addEventListener("submit", function (ev) { ev.preventDefault(); startSearch(0, false); });
        dlg.appendChild(form);

        /* 选会话多选下拉（默认全选）。候选由 host 的 search-sessions 路由给出（同一候选规则/排序）。 */
        var filterRow = document.createElement("div");
        filterRow.className = "dshuiw-sr-filter";
        var pickerBtn = document.createElement("button");
        pickerBtn.type = "button";
        pickerBtn.className = "dshuiw-sr-scope";
        pickerBtn.textContent = tr("search.scope.loading", "会话：加载中…");
        var picker = document.createElement("div");
        picker.className = "dshuiw-sr-picker";
        picker.hidden = true;
        var pickHead = document.createElement("div");
        pickHead.className = "dshuiw-sr-pickhead";
        var pickAllLabel = document.createElement("label");
        pickAllLabel.className = "dshuiw-sr-pickall";
        var pickAll = document.createElement("input");
        pickAll.type = "checkbox";
        pickAll.checked = true;
        var pickAllText = document.createElement("span");
        pickAllText.textContent = tr("search.picker.selectAll", "全选");
        pickAllLabel.appendChild(pickAll); pickAllLabel.appendChild(pickAllText);
        var pickCount = document.createElement("span");
        pickCount.className = "dshuiw-sr-pickcount";
        pickHead.appendChild(pickAllLabel); pickHead.appendChild(pickCount);
        var pickList = document.createElement("div");
        pickList.className = "dshuiw-sr-picklist";
        picker.appendChild(pickHead); picker.appendChild(pickList);
        filterRow.appendChild(pickerBtn);
        dlg.appendChild(filterRow);

        var status = document.createElement("div");
        status.className = "dshuiw-sr-status";
        status.setAttribute("role", "status");
        dlg.appendChild(status);

        var list = document.createElement("div");
        list.className = "dshuiw-sr-list";
        dlg.appendChild(list);

        var foot = document.createElement("div");
        foot.className = "dshuiw-sr-foot";
        var moreBtn = document.createElement("button");
        moreBtn.type = "button";
        moreBtn.className = "dshuiw-sr-btn";
        moreBtn.textContent = tr("search.more", "继续搜索");
        moreBtn.hidden = true;
        moreBtn.addEventListener("click", function () {
          var current = String(st.input.value || "").trim();
          if (current !== lastQuery) { startSearch(0, false); return; }
          startSearch(st.scanned, true);
        });
        foot.appendChild(moreBtn);
        dlg.appendChild(foot);

        st.root = root; st.dlg = dlg; st.input = input; st.submitBtn = submitBtn; st.status = status;
        st.list = list; st.moreBtn = moreBtn;
        st.pickerBtn = pickerBtn; st.picker = picker; st.pickAll = pickAll; st.pickCount = pickCount; st.pickList = pickList;

        pickerBtn.addEventListener("click", function () {
          if (st.candError) { setStatus(st, tr("search.scope.unavailablePrefix", "会话列表不可用：{msg}", {msg: st.candError}) + tr("search.scope.unavailableSuffix", "；仍会搜索全部可搜索会话。")); return; }
          if (!st.sessions) { return; }
          togglePicker(st);
        });
        pickAll.addEventListener("change", function () {
          if (!st.selected) { st.selected = new Set(); }
          if (pickAll.checked) { st.selected = new Set((st.sessions || []).map(function (s) { return s.sessionId; })); }
          else { st.selected = new Set(); }
          syncPicker(st); updateScopeButton(st); markRangeChanged(st);
        });

        root.addEventListener("keydown", function (ev) {
          if (ev.key === "Escape") {
            ev.preventDefault();
            ev.stopPropagation();
            closeSearch();
          }
        });
        root.addEventListener("mousedown", function (ev) {
          if (ev.target === root) { closeSearch(); return; }
          if (st.picker && !st.picker.hidden && ev.target !== st.pickerBtn && !st.picker.contains(ev.target)) { st.picker.hidden = true; }
        });

        ss = st;
        document.body.appendChild(root);
        setStatus(st, tr("search.empty.hint", "输入关键字，搜索所选会话的标题、已保存的正文（含思考与工具调用）。"));
        loadSessionChoices(st);
        try { input.focus(); input.select(); } catch (e3) {}
      }

      function shortcutService() {
        try {
          if (rootCtx && typeof rootCtx.get === "function") {
            var sc = rootCtx.get("shortcuts");
            if (sc) { return sc; }
          }
        } catch (e) {}
        try { return (rootCtx && rootCtx.shortcuts) || null; } catch (e2) { return null; }
      }

      var registered = false;
      function define() {
        if (registered) { return true; }
        var sc = shortcutService();
        if (!sc || typeof sc.register !== "function") { return false; }
        var dispose = sc.register({
          id: CMD_ID,
          label: function () { return tr("search.title", "全文会话搜索"); },
          aliases: ["global search", "full-text conversation search"],
          /* 只给桌面键位：Web 端对 Ctrl+Shift+字母 有白名单限制，留给用户自己绑 */
          defaults: {
            "desktop:windows": { code: "KeyF", modifiers: ["primary", "shift"] },
            "desktop:linux": { code: "KeyF", modifiers: ["primary", "shift"] },
            "desktop:macos": { code: "KeyF", modifiers: ["primary", "shift"] }
          },
          regions: ["page", "editable"],
          modals: [],
          resolve: function () {
            return { status: "handled", run: function () { openSearch(); } };
          }
        });
        if (typeof dispose === "function") { onDispose(dispose); }
        registered = true;
        return true;
      }

      onDispose(function () {
        if (ss) { var cur = ss; ss = null; removeState(cur); }
        try { var css = document.getElementById(CSS_ID); if (css && css.parentNode) { css.parentNode.removeChild(css); } } catch (e) {}
      });
      /* 命中跳转：作废挂起的轮询/定时器并释放滚动盾 */
      onDispose(function () {
        hitToken++;
        hitClear();
        hitReleaseShield();
      });
      /* shortcuts 服务可能比本插件晚就绪：inject + 轮询兜底，成功即停 */
      if (define()) { return; }
      try {
        rootCtx.inject(["shortcuts"], function () { try { define(); } catch (e) {} });
      } catch (e0) {}
      var tries = 0;
      var tick = setInterval(function () {
        tries++;
        var ok = false;
        try { ok = define(); } catch (e) { ok = false; }
        if (ok || tries >= 20) { clearInterval(tick); }
      }, 500);
      onDispose(function () { clearInterval(tick); });
    }

    /* 20. find-in-session —— Ctrl+F 当前会话查找条（v0.7.0）
       两档范围：
       · 已加载：不加载历史，直接搜当前 DOM。
       · 单次加载（默认）：在第一处或没有命中时点「上一个」（▲）一次只加载一页
         （官方 loadOlder），然后重新查找。查找条里不放「加载更早」按钮（用户明确不要）。
       「完整会话」档（宿主查日志 + loadThrough 定位全部命中）已整体移除，
       记在 DEVELOPMENT.md 待办里。
       查找是字面、大小写不敏感（空白不折叠）；高亮用 CSS Custom Highlight API（不写 React DOM），
       当前命中滚动到视野中间。缺 sessions 服务 → 显示「加载失败」，不改其它模块；
       监听与高亮在 onDispose 清掉。
       histogram: 会话 id 取当前可见 [data-conversation-content][data-conversation-session] 的官方 data 属性。 */
    function installFindInSession(rootCtx) {
      if (typeof window === "undefined" || typeof document === "undefined") {
        throw new Error("ui-tweaks: 无 DOM，跳过会话内查找");
      }
      var CSS_ID = "dshuiw-find-css";
      var MAX_MATCHES = 1000;
      var bar = null;
      var lastFindQuery = "";
      /* 范围按会话记住（localStorage），默认「单次加载」（用户要求）。 */
      var SCOPE_KEY = "dshuiw-find-scope";
      function readScopeFor(sid) {
        try {
          var all = window.localStorage.getItem(SCOPE_KEY);
          var map = all ? JSON.parse(all) : null;
          /* 旧版可能存过 "full"（完整会话档，已删除）→ 一律落回「单次加载」 */
          if (map && sid && (map[sid] === "loaded" || map[sid] === "page")) { return map[sid]; }
        } catch (e) {}
        return "page";
      }
      function writeScopeFor(sid, scope) {
        try {
          var all = window.localStorage.getItem(SCOPE_KEY);
          var map = all ? JSON.parse(all) : {};
          if (!map || typeof map !== "object") { map = {}; }
          if (sid) { map[sid] = scope; }
          window.localStorage.setItem(SCOPE_KEY, JSON.stringify(map));
        } catch (e) {}
      }
      var lastFindScope = "page";
      var sessionsSvc = null;

      try {
        if (rootCtx && typeof rootCtx.inject === "function") {
          rootCtx.inject(["sessions"], function (scoped) {
            try { sessionsSvc = (scoped && scoped.sessions) || sessionsSvc; } catch (eS) {}
          });
        }
      } catch (eS0) {}

      function sessionsForFind() {
        if (sessionsSvc) { return sessionsSvc; }
        try {
          var got = rootCtx && typeof rootCtx.get === "function" ? rootCtx.get("sessions") : null;
          if (got) { sessionsSvc = got; return got; }
        } catch (e1) {}
        try {
          if (rootCtx && typeof rootCtx.inject === "function") {
            rootCtx.inject(["sessions"], function (scoped) { try { sessionsSvc = (scoped && scoped.sessions) || sessionsSvc; } catch (e2) {} });
          }
        } catch (e3) {}
        return sessionsSvc;
      }

      function themeOf() {
        try {
          var bg = window.getComputedStyle(document.body).backgroundColor || "";
          var m = bg.match(/rgba?\((\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i);
          if (!m) { return "dark"; }
          var lum = (Number(m[1]) * 299 + Number(m[2]) * 587 + Number(m[3]) * 114) / 1000;
          return lum > 150 ? "light" : "dark";
        } catch (e) { return "dark"; }
      }

      function ensureCss() {
        if (document.getElementById(CSS_ID)) { return; }
        var style = document.createElement("style");
        style.id = CSS_ID;
        style.textContent = [
          /* 两行：上行搜索框 + 关闭，下行计数 + 上下 + 范围。
             一行塞七个控件会拉成很长一条（用户反馈「全部挤在一起太长了」）。 */
          ".dshuiw-fb{position:fixed;top:64px;right:24px;z-index:12050;display:flex;flex-direction:column;gap:5px;width:300px;padding:7px 8px;border-radius:10px;border:1px solid rgba(120,120,128,.36);background:#1e1e20;color:rgba(235,235,245,.92);box-shadow:0 10px 28px rgba(0,0,0,.45);font-size:12px;line-height:1.3;box-sizing:border-box;}",
          ".dshuiw-fb[data-theme=light]{background:#fff;color:#1c1c1e;border-color:rgba(60,60,67,.22);box-shadow:0 10px 28px rgba(0,0,0,.18);}",
          ".dshuiw-fb-row{display:flex;align-items:center;gap:4px;min-width:0;}",
          ".dshuiw-fb input[type=text]{flex:1 1 auto;width:auto;min-width:0;padding:4px 8px;border-radius:6px;border:1px solid rgba(120,120,128,.36);background:rgba(120,120,128,.12);color:inherit;font-size:12px;outline:none;box-sizing:border-box;}",
          ".dshuiw-fb input[type=text]:focus{border-color:#0a84ff;}",
          /* 固定宽度：计数文案在 0/0、1/23、无结果、加载中之间切换时不把整条推来推去 */
          ".dshuiw-fb-count{flex:1 1 auto;min-width:0;text-align:left;font-size:11px;opacity:.78;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}",
          ".dshuiw-fb-btn{flex:none;padding:3px 7px;border-radius:6px;border:1px solid rgba(120,120,128,.32);background:rgba(120,120,128,.14);color:inherit;cursor:pointer;font-size:11px;line-height:1.2;}",
          ".dshuiw-fb-btn:hover{background:rgba(120,120,128,.26);}",
          ".dshuiw-fb[data-theme=light] .dshuiw-fb-btn:hover{background:rgba(60,60,67,.10);}",
          ".dshuiw-fb-btn[disabled]{opacity:.45;cursor:default;}",
        /* 范围用下拉：按钮把「范围：…」整句塞进去太长，用户明确要求改掉 */
          ".dshuiw-fb-sel{flex:none;max-width:96px;padding:3px 4px;border-radius:6px;border:1px solid rgba(120,120,128,.32);background:rgba(120,120,128,.14);color:inherit;cursor:pointer;font-size:11px;line-height:1.2;outline:none;}",
          ".dshuiw-fb-sel:focus{border-color:#0a84ff;}",
          ".dshuiw-fb-sel option{background:#1e1e20;color:#ebebf5;}",
          ".dshuiw-fb[data-theme=light] .dshuiw-fb-sel option{background:#fff;color:#1c1c1e;}",
          "::highlight(dshuiw-find){background-color:rgba(250,204,21,.32);color:inherit;}",
          "::highlight(dshuiw-find-active){background-color:#f59e0b;color:#161616;}"
        ].join("");
        document.head.appendChild(style);
      }

      function transcript() {
        try {
          var list = document.querySelectorAll("[data-conversation-content][data-conversation-session]");
          var fallback = null;
          for (var i = 0; i < list.length; i++) {
            var el = list[i];
            try { if (!el.getClientRects().length) { continue; } } catch (e0) {}
            if (fallback === null) { fallback = el; }
            if (el.getAttribute("data-conversation-variant") === "main") { return el; }
          }
          return fallback;
        } catch (e) { return null; }
      }

      function sessionIdOf(container) {
        try { return container.getAttribute("data-conversation-session") || ""; } catch (e) { return ""; }
      }

      function detachObserver(st) {
        try { if (st.observer) { st.observer.disconnect(); } } catch (e) {}
        st.observer = null; st.observerEl = null;
        stopSessionWatch(st);
      }

      function observeTranscript(st, container) {
        if (st.observerEl === container && st.observer) { return; }
        detachObserver(st);
        if (!container || typeof MutationObserver !== "function") { return; }
        try {
          st.observer = new MutationObserver(function () {
            if (bar !== st) { return; }
            /* 加载/渲染大段历史时不要每帧重算（那正是卡死的来源之一） */
            if (st.loading) { return; }
            if (st.mutTimer) { try { clearTimeout(st.mutTimer); } catch (eT) {} }
            st.mutTimer = setTimeout(function () { st.mutTimer = 0; if (bar === st && !st.loading) { recompute(st); } }, 400);
          });
          /* 只监听 childList：查找条只关心「DOM 里多了/少了节点」（加载历史、展开折叠、
             流式追加），文字被原地改写（characterData）不影响命中集合，却会让
             MutationObserver 在流式输出时每帧触发，进而每 400ms 重跑一次 collectMatches
             —— 那是「查出来之后很卡」的主要来源之一。 */
          st.observer.observe(container, { childList: true, subtree: true });
          st.observerEl = container;
          startSessionWatch(st);
        } catch (e) { detachObserver(st); }
      }

      /* 会话切换监视：MutationObserver 只在 DOM 变化时触发，
         切到内容结构相同的新会话时可能不触发（旧 bug：搜索栏不消失）。
         所以另起一个轻量轮询，只读 data-conversation-session 属性做比较，开销极小。 */
      function startSessionWatch(st) {
        if (st.sessionWatch) { return; }
        st.sessionWatch = setInterval(function () {
          if (bar !== st) { stopSessionWatch(st); return; }
          var c = transcript();
          if (!c) { return; }
          var sid = sessionIdOf(c);
          if (sid && st.sessionId && sid !== st.sessionId) {
            /* 切会话了：直接关掉查找条（用户要求） */
            closeFindBar();
          }
        }, 400);
      }
      function stopSessionWatch(st) {
        if (st.sessionWatch) {
          try { clearInterval(st.sessionWatch); } catch (e) {}
          st.sessionWatch = 0;
        }
      }

      function updateScopeLabel(st) {
        if (!st.scopeSel) { return; }
        try { st.scopeSel.value = st.scope; } catch (e) {}
        st.scopeSel.title = tr("find.scope.title", "已加载：只看当前已渲染的内容；单次加载：在第一处或没有命中时点「上一个」（▲）往上加载一页");
      }

      function updateNav(st) {
        var has = st.matches.length > 0;
        /* 「单次展开」档：上面还有待加载页时，「上一个」必须可点 —— 点它 = 加载一页
           （分子为 0 或 1 时也一样，这正是用户要的「点了就是加载一次」）。
           「下一个」仍按有没有命中决定。 */
        var paging = st.scope === "page" && !!st.query && !st.loading && !st.loadFailed;
        if (st.prevBtn) { st.prevBtn.disabled = !(has || paging); }
        if (st.nextBtn) { st.nextBtn.disabled = !has; }
      }

      function updateCount(st) {
        var el = st.count;
        if (!el) { return; }
        if (st.loading) {
          el.textContent = tr("find.count.loading", "加载历史…");
          el.title = tr("find.count.loading.title", "正在把历史加载到最早命中的那一处（只加载需要的部分，不拉全量）");
          updateNav(st);
          return;
        }
        if (st.loadError) {
          el.title = tr("find.count.error.title", "查找失败：{msg}", { msg: st.loadError });
          el.textContent = st.matches.length
            ? tr("find.count.format", "{cur} / {total}{cap}{suffix}", { cur: String(st.active + 1), total: String(st.matches.length), cap: "", suffix: "" })
            : tr("find.count.error", "加载失败");
          updateNav(st);
          return;
        }
        el.title = "";
        if (!st.query) { el.textContent = tr("find.count.zero", "0 / 0"); updateNav(st); return; }
        if (!st.matches.length) {
          if (st.scope === "page") {
            /* 「单次展开」档：当前已加载内容里没有命中，但上面可能还有 —— 显示 0 / 0（已加载） */
            el.textContent = tr("find.count.zero.loaded", "0 / 0（已加载）");
            el.title = tr("find.count.zero.loaded.title", "当前已加载内容里没有命中；点「上一个」（▲）往上加载一页");
          } else {
            el.textContent = tr("find.count.noresult", "无结果");
            el.title = "";
          }
          updateNav(st);
          return;
        }
        /* 「单次加载」档：分母是当前已加载内容里的命中数，上方可能还有 —— 用括号注明，
           否则用户会以为 1 / 2 就是全部（实际更早的历史里还有）。 */
        var cap = st.capped ? "+" : "";
        var suffix = st.scope === "page" ? tr("find.count.loaded.suffix", "（已加载）") : "";
        el.textContent = tr("find.count.format", "{cur} / {total}{cap}{suffix}",
          { cur: String(st.active + 1), total: String(st.matches.length), cap: cap, suffix: suffix });
        if (st.scope === "page") { el.title = tr("find.count.matches.title", "当前已加载内容里的命中；在第一处再点「上一个」（▲）可往上加载一页"); }
        updateNav(st);
      }

      /* 高亮：只在「命中集合或当前下标真的变了」时才重建。

         之前每次 recompute / focusOn 都无条件 new Highlight(...全部命中)。命中多时
         （上限 MAX_MATCHES=1000）这是一次很贵的操作：要重建 Range 集合、让浏览器重算
         高亮绘制。而 recompute 又被 MutationObserver 的 400ms 去抖反复调用 ——
         流式输出、加载历史、展开折叠都会触发 → 每 400ms 重建一次高亮，用户感觉「卡」。

         判据用「命中数量 + 第一个/最后一个命中的文本位置 + active 下标」，够用且极便宜。 */
      function highlightKey(st) {
        var n = st.matches.length;
        if (!n) { return "0"; }
        var first = st.matches[0], last = st.matches[n - 1];
        var fp = "", lp = "";
        try { fp = String(first.startContainer && first.startContainer.nodeValue || "").slice(0, 24) + "@" + first.startOffset; } catch (e1) {}
        try { lp = String(last.startContainer && last.startContainer.nodeValue || "").slice(0, 24) + "@" + last.startOffset; } catch (e2) {}
        return n + "|" + fp + "|" + lp + "|" + st.active;
      }
      function paintMatches(st) {
        try {
          if (!window.CSS || !window.CSS.highlights || typeof window.Highlight !== "function") { return; }
          var key = highlightKey(st);
          if (st.paintKey === key) { return; }      /* 没变：不重建，省掉一次昂贵的高亮计算 */
          st.paintKey = key;
          var layers = window.CSS.highlights;
          layers.delete("dshuiw-find-active");
          if (!st.matches.length) { layers.delete("dshuiw-find"); return; }
          try { layers.set("dshuiw-find", new window.Highlight(...st.matches)); } catch (e3) { layers.delete("dshuiw-find"); }
          if (st.active >= 0 && st.matches[st.active]) {
            try { layers.set("dshuiw-find-active", new window.Highlight(st.matches[st.active])); } catch (e4) {}
          }
        } catch (e) {}
      }

      function clearHighlights() {
        try { if (window.CSS && window.CSS.highlights) { window.CSS.highlights.delete("dshuiw-find"); window.CSS.highlights.delete("dshuiw-find-active"); } } catch (e) {}
        /* 清掉缓存键，下次 paintMatches 一定会重建（否则清了高亮却以为「没变」而跳过） */
        if (bar) { bar.paintKey = ""; }
      }

      /* 程序化写 scrollTop 会立刻产生 scroll + scrollend，DSH 会把它判成「用户滚到顶部」
         并自动加载历史（本机实测 99 → 492 轮）。做法与拖动滚动条一致：借共享盾
         historyShield 把 [data-chat-history].getBoundingClientRect 报成「很远」，
         让 confirmHistoryStart() 返回 false；释放延迟 800ms，避开 DSH 的 500ms 抽样周期。
         与滚动条共用引用计数 —— 滚动条正在持盾时，这里的释放不会把它的盾抹掉。

         **不要在这里派发 pointerdown/pointerup 去骗 DSH 的 historyPointer**：
         试过，副作用更大 —— DSH 的 events.history 回调会在 pointerdown 时立刻
         调 requestHistoryCheck()，而用户在顶部时这个检查必然通过，反而更容易触发加载。 */
      var findShieldHeld = false;
      var findShieldTimer = 0;
      function releaseFindShield(delay) {
        if (findShieldTimer) { try { clearTimeout(findShieldTimer); } catch (eT) {} findShieldTimer = 0; }
        if (!findShieldHeld) { return; }
        var doRelease = function () {
          findShieldTimer = 0;
          if (!findShieldHeld) { return; }
          findShieldHeld = false;
          historyShield.release("find");
        };
        if (delay) { findShieldTimer = setTimeout(doRelease, delay); } else { doRelease(); }
      }
      function shieldAutoLoad(on) {
        try {
          if (on) {
            if (findShieldTimer) { try { clearTimeout(findShieldTimer); } catch (eT) {} findShieldTimer = 0; }
            if (!findShieldHeld) { historyShield.acquire("find"); findShieldHeld = true; }
          } else {
            releaseFindShield(800);
          }
        } catch (e) {}
      }

      /* 视图在底部 25px 内时，先把 scrollTop 往上挪 40px（超过 DSH 的 25px 阈值），
         让 DSH 认定「用户不在底部」、followingTail 置假 —— 否则 prepend 历史 /
         onResize 时它会把 scrollTop 拽回底部（「闪一下又弹回」）。挪的距离小到几乎看不出。 */
      function holdFollowing(st) {
        var sc = null;
        try { sc = document.querySelector("[data-conversation-scroll]"); } catch (e) {}
        if (!sc) { return false; }
        var floor = sc.scrollHeight - sc.clientHeight;
        var dist = floor - sc.scrollTop;
        if (floor > 0 && dist >= 0 && dist <= 25) {
          try {
            shieldAutoLoad(true);
            sc.scrollTop = Math.max(0, floor - 40);
            shieldAutoLoad(false);
            st.didNudge = true;
          } catch (e2) { st.didNudge = false; }
        }
        return true;
      }

      /* 滚动定位（照参考实现 @ryuu-64/dsh-find-all 的「舒适区 + 稳定检测」重写）。

         之前闪动的根因：每次重定位都**无脑把命中推到视野中央**。命中本来就在视野里时
         也要推一把，于是「点下一个 / 切档 / DOM 变动」每次都会滚一下；而 rAF 重试逻辑
         （读不到矩形就重新 scrollToMatch）还会再滚一次，表现为「闪一下又弹回」。

         现在的做法：
           ① 先算「舒适区」——命中完整可见（上下各留 MARGIN）就**完全不滚**；
           ② 只有命中在舒适区外才写一次 scrollTop；
           ③ 写完后连续 2 帧采样（命中矩形 + scrollTop），差值都 ≤1px 才算落定；
              不稳定也不重写（重写才是闪动的来源）；
           ④ 最多纠偏 2 次（MAX_CORRECTIONS），超出就放弃，不再滚。
         读不到矩形时只**重新采样**（等布局落定），不写 scrollTop。 */
      var SCROLL_MARGIN = 40;        /* 舒适区上下余量 */
      var SCROLL_MAX_CORRECT = 2;    /* 最多纠偏次数（参考实现的 corrections 上限） */
      var SCROLL_SETTLE_FRAMES = 2;  /* 连续几帧稳定才算落定 */


      function scrollToMatch(st) {
        if (st.scrollRaf) { try { cancelAnimationFrame(st.scrollRaf); } catch (eC) {} }
        /* 新的一次定位：把上一轮的所有采样状态全部重置。
           之前这里**故意不重置 scrollWaitFrames**（怕第一帧判不出「在动」），
           结果上一轮残留的计数值会让这一轮直接跳过「等布局稳定」，
           或者反过来卡在等待里永不滚动 —— 用户看到的「点了没反应 / 闪一下」。 */
        st.scrollCorrect = 0;
        st.scrollPrevSample = null;
        st.scrollWaitFrames = 0;
        st.scrollWaitTotal = 0;
        st.scrollSettlePrev = null;
        st.scrollSettleCount = 0;
        st.scrollSettleFrames = 0;
        scheduleScrollStep(st);
      }

      function scheduleScrollStep(st) {
        st.scrollRaf = (typeof requestAnimationFrame === "function")
          ? requestAnimationFrame(function () { st.scrollRaf = 0; scrollStep(st); })
          : setTimeout(function () { st.scrollRaf = 0; scrollStep(st); }, 16);
      }

      function readMatchRect(st) {
        var range = st.matches[st.active];
        if (!range) { return null; }
        var rect = null;
        try { rect = range.getBoundingClientRect(); } catch (eR) { rect = null; }
        if (!rect || (!rect.width && !rect.height)) {
          var el0 = range.startContainer && range.startContainer.parentElement;
          if (el0) { try { rect = el0.getBoundingClientRect(); } catch (eR0) { rect = null; } }
        }
        if (!rect || (!rect.width && !rect.height)) { return null; }
        return rect;
      }

      function scrollStep(st) {
        if (bar !== st) { return; }
        var rect = readMatchRect(st);
        /* 矩形还没落定：只重新采样，**不写 scrollTop**（写早了就是闪动） */
        if (!rect) {
          if ((st.scrollWaitFrames || 0) < 6) {
            st.scrollWaitFrames = (st.scrollWaitFrames || 0) + 1;
            scheduleScrollStep(st);
          } else {
            st.scrollWaitFrames = 0;
          }
          return;
        }
        st.scrollWaitFrames = 0;
        var scroller = null;
        try { scroller = document.querySelector("[data-conversation-scroll]"); } catch (eS) {}
        if (!scroller) { return; }
        var sr = scroller.getBoundingClientRect();
        var max = scroller.scrollHeight - scroller.clientHeight;
        var cur = scroller.scrollTop;

        /* ⓪ 等布局稳定：**连续 SCROLL_SETTLE_FRAMES 帧都不动**才继续。
           只比较「当前帧 vs 上一帧」不够 —— 加载历史时内容会连续多帧变化，
           单帧比较会漏判，于是滚到一半又被 DSH 的锚点恢复推回去（用户看到的「闪一下
           又闪回来」）。这里累计「连续稳定帧数」，稳定够了才进入下一步。 */
        var sample = [rect.top, rect.bottom, scroller.scrollHeight];
        var prevS = st.scrollPrevSample;
        /* 第一帧（prevS 为 null）也算「稳定」：此时还没有可比较的基准，
           如果判成「在动」，就要白等 2 帧（约 32ms），而且下一个 rAF 里
           prevS 才有值 —— 对「命中已渲染」的常见情况纯属延迟。 */
        var still = !prevS || (Math.abs(sample[0] - prevS[0]) <= 1 &&
                    Math.abs(sample[1] - prevS[1]) <= 1 &&
                    Math.abs(sample[2] - prevS[2]) <= 1);
        st.scrollPrevSample = sample;
        st.scrollWaitFrames = still ? (st.scrollWaitFrames || 0) + 1 : 0;
        if (st.scrollWaitFrames < SCROLL_SETTLE_FRAMES) {
          /* 还在动（或刚起步）：继续采样，**不写 scrollTop**。
             兜底：最多等 20 帧（约 320ms），避免内容一直抖导致永远不滚。 */
          if (st.scrollWaitFrames >= 0 && (st.scrollWaitTotal || 0) < 20) {
            st.scrollWaitTotal = (st.scrollWaitTotal || 0) + 1;
            scheduleScrollStep(st);
            return;
          }
          st.scrollWaitTotal = 0;
        } else {
          st.scrollWaitTotal = 0;
        }

        /* ① 舒适区：命中完整可见且上下各留 MARGIN → 完全不滚 */
        var comfyTop = sr.top + SCROLL_MARGIN;
        var comfyBot = sr.bottom - SCROLL_MARGIN;
        if (rect.top >= comfyTop && rect.bottom <= comfyBot) {
          st.scrollCorrect = 0;
          return;
        }

        /* ② 需要滚。先脱开「跟随尾部」（holdFollowing 可能把 scrollTop 挪离
           底部一小段），必须在它之后重读 cur，否则 target 会基于旧值算错。 */
        holdFollowing(st);
        cur = scroller.scrollTop;
        /* 目标位置 = 当前 scrollTop + (命中相对滚动容器顶部的位置) - 容器高度的一半。
           注意 rect.top / sr.top 都是相对**视口**的，两者相减才得到命中在容器里的偏移；
           再减容器半高就是「让命中居中」需要的位移。 */
        var target = cur + (rect.top - sr.top) - (sr.height / 2) + (rect.height / 2);
        if (target < 0) { target = 0; }
        if (target > max) { target = max; }
        if (Math.abs(cur - target) <= 1) {
          st.scrollCorrect = 0;
          return;
        }
        /* 纠偏次数用尽就放弃（避免来回拉扯） */
        if ((st.scrollCorrect || 0) >= SCROLL_MAX_CORRECT) { return; }
        st.scrollCorrect = (st.scrollCorrect || 0) + 1;

        /* 写 scrollTop 会立刻产生 scroll + scrollend，被 DSH 判成「用户滚到顶部」而
           自动加载历史（实测 99 → 492 轮）。和拖动滚动条一样先屏蔽再写。 */
        shieldAutoLoad(true);
        scroller.scrollTop = target;
        shieldAutoLoad(false);

        /* ③ 稳定检测：连续 2 帧采样，差值都 ≤1px 就收工；不稳定也不重写
           （重写才是闪动的来源）。用独立的采样字段，避免和 scrollStep 的等待逻辑打架。 */
        st.scrollSettlePrev = null;
        st.scrollSettleCount = 0;
        st.scrollSettleFrames = 0;
        watchSettle(st);
      }

      function watchSettle(st) {
        if (bar !== st) { return; }
        st.scrollRaf = (typeof requestAnimationFrame === "function")
          ? requestAnimationFrame(function () { st.scrollRaf = 0; settleStep(st); })
          : setTimeout(function () { st.scrollRaf = 0; settleStep(st); }, 16);
      }

      function settleStep(st) {
        if (bar !== st) { return; }
        var rect = readMatchRect(st);
        var scroller = null;
        try { scroller = document.querySelector("[data-conversation-scroll]"); } catch (eS) {}
        if (!rect || !scroller) { return; }
        var sample = [rect.top, rect.bottom, rect.left, rect.right, scroller.scrollTop];
        var prev = st.scrollSettlePrev;
        var same = prev && sample.every(function (v, i) { return Math.abs(v - prev[i]) <= 1; });
        st.scrollSettleCount = same ? (st.scrollSettleCount || 0) + 1 : 0;
        st.scrollSettlePrev = sample;
        if (st.scrollSettleCount >= SCROLL_SETTLE_FRAMES) { return; }   /* 落定 */
        st.scrollSettleFrames = (st.scrollSettleFrames || 0) + 1;
        if (st.scrollSettleFrames > 30) { return; }                     /* 兜底，别无限采样 */
        watchSettle(st);
      }

      function collectMatches(container, query) {
        var out = [];
        if (!container || !query) { return { matches: out, capped: false }; }
        var re;
        try { re = new RegExp(String(query).replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "giu"); } catch (eRe) { return { matches: out, capped: false }; }
        var walker;
        try { walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT); } catch (eW) { return { matches: out, capped: false }; }
        var node;
        while ((node = walker.nextNode())) {
          var text = node.nodeValue || "";
          if (!text) { continue; }
          /* 廉价预筛：文本比关键词还短，必然不匹配，直接跳过（不用正则）。
             只做这一条 —— 大小写折叠的边界太多（İ、ß、全角），预筛判断错就会漏命中，
             而漏命中比慢更糟。真正的匹配仍交给下面的正则。 */
          if (text.length < String(query).length) { continue; }
          var pe = node.parentElement;
          if (!pe) { continue; }
          /* 跳过不可见/不该搜的容器。**不要用 getClientRects() 判可见性**：
             它对每个文本节点的父元素做一次布局查询，大会话里是几万次强制布局，
             这是「查出来之后很卡」的最大来源。选择器已经覆盖了真正不该搜的东西
             （script/style/button/aria-hidden/sr-only），隐藏元素里的命中本就无害。 */
          try {
            if (pe.closest("script,style,noscript,textarea,select,button,[role='button'],[aria-hidden='true'],[data-find-skip],.katex-mathml,.sr-only")) { continue; }
          } catch (eC) {}
          re.lastIndex = 0;
          var m;
          while ((m = re.exec(text)) !== null) {
            if (!m[0].length) { re.lastIndex++; continue; }
            var range = document.createRange();
            range.setStart(node, m.index);
            range.setEnd(node, m.index + m[0].length);
            out.push(range);
            if (out.length >= MAX_MATCHES) { return { matches: out, capped: true }; }
          }
        }
        return { matches: out, capped: false };
      }

      /* recompute 只做一件事：把 DOM 里当前的命中重新收集一遍，刷新计数与按钮状态。
         它**不改 active、不滚动** —— 焦点与滚动由调用方用一个明确的「重定位请求」表达
         （见 st.focusAfter）。之前这两个职责混在一起，靠 8 个标志位互相配合，
         结果每修一个症状就多一个标志位，越改越乱。 */
      function recompute(st) {
        if (bar !== st) { return; }
        var container = transcript();
        if (!container) {
          st.matches = []; st.capped = false;
          if (st.active >= st.matches.length) { st.active = -1; }
          paintMatches(st); updateCount(st); return;
        }
        var sid = sessionIdOf(container);
        if (sid !== st.sessionId) {
          /* 切会话：**直接关掉查找条**（用户要求）。 */
          if (st.sessionId) { closeFindBar(); return; }
          st.sessionId = sid;
        }
        observeTranscript(st, container);
        var q = String(st.input.value || "");
        st.query = q;
        var res = collectMatches(container, q);
        st.matches = res.matches; st.capped = res.capped;
        /* active 只做越界收敛，语义由调用方决定 */
        if (st.active >= st.matches.length) { st.active = st.matches.length ? st.matches.length - 1 : -1; }
        paintMatches(st); updateCount(st);
      }

      /* 重定位请求：把当前 active 命中滚到视野中央。
         mode = 'reset' 回到第 1 处；'keep' 保持当前下标；'afterLoad' 加载后落在
         新页里最靠近原来那一处的位置（用户要的 n/n+5）。 */
      function focusOn(st, mode) {
        if (bar !== st || !st.matches.length) { return; }
        if (mode === 'reset') {
          st.active = 0;
        } else if (mode === 'afterLoad') {
          var added = st.addedCount || 0;
          var base = typeof st.baseActive === "number" && st.baseActive >= 0 ? st.baseActive : 0;
          var idx = added > 0 ? (base + added - 1) : base;
          st.active = idx >= 0 && idx < st.matches.length ? idx : Math.max(0, st.matches.length - 1);
        } else if (st.active < 0) {
          st.active = 0;
        }
        st.addedCount = 0; st.baseActive = -1;
        paintMatches(st); updateCount(st);
        /* 自己滚。

           注意：**不要在这里点 DSH 的轮次导航按钮**。那个按钮走 navigateToTurn，
           会 scrollToTurn 到「那一轮的顶部」，不是我们命中的位置 —— 命中在长消息中间时
           就会滚到别处去（用户看到的「焦点不移动」）。而且它还会触发 DSH 自己的
           加载/滚动流程，和我们写的 scrollTop 打架（「闪动」）。

           命中已经在 DOM 里时，直接算位置滚就是最准的。 */
        scrollToMatch(st);
      }

      /* 「单次加载」档：**一次只加载一页**（官方 loadOlder），点一次往上翻一页。
         绝不一次加载整段历史（会卡死）；「完整会话」档已整体移除。 */
      function loadOnePage(st) {
        var sid = st.sessionId;
        if (!sid) { st.loadFailed = true; st.loadError = tr("find.load.noSessionId", "拿不到当前会话 id"); recompute(st); return; }
        var svc = sessionsForFind();
        var binding = null;
        try { binding = svc && typeof svc.binding === "function" ? svc.binding(sid) : null; } catch (e1) { binding = null; }
        var sess = binding && binding.session;
        if (!sess || typeof sess.loadOlder !== "function") {
          st.loadFailed = true; st.loadError = tr("find.load.noApi", "sessions.binding().session.loadOlder 不可用");
          recompute(st); return;
        }
        st.loading = true;
        st.loadSeq = (st.loadSeq || 0) + 1;
        var seq = st.loadSeq;
        /* 记下加载前的命中数与当前下标：加载完靠它算「新页里最靠近原来那一处」的位置 */
        st.addedCount = 0;
        st.baseActive = st.active;
        st.matchesBeforeLoad = st.matches.length;
        var heightBefore = 0;
        try {
          var sc0 = document.querySelector("[data-conversation-scroll]");
          if (sc0) { heightBefore = sc0.scrollHeight; }
        } catch (eH0) {}
        /* 加载前先把视图从底部挪开：DSH 的 followingTail 要 ~500ms 才置假，
           prepend 期间 onResize 会把 scrollTop 拽回底部（「闪一下又弹回」）。 */
        holdFollowing(st);
        updateCount(st);
        Promise.resolve().then(function () { return sess.loadOlder(); }).then(function () {
          if (bar !== st || st.loadSeq !== seq) { return; }
          st.loading = false;
          st.loadFailed = false; st.loadError = "";
          /* loadOlder() resolve 时 React 往往还没把新内容渲染进 DOM（scrollHeight 还是旧的）。
             此时立刻 recompute + focusOn 会拿到旧位置，随后 React 渲染完、DSH 的滚动锚点
             一恢复，scrollTop 就被推回去 —— 用户看到的「闪一下又闪回来」。
             所以先等 scrollHeight 真的变了（最多 20 帧），再重算与定位。 */
          var waitDom = function (tries) {
            if (bar !== st || st.loadSeq !== seq) { return; }
            var sc = null;
            try { sc = document.querySelector("[data-conversation-scroll]"); } catch (eW) {}
            var grew = sc && sc.scrollHeight > heightBefore + 1;
            if (!grew && tries < 20) {
              if (typeof requestAnimationFrame === "function") { requestAnimationFrame(function () { waitDom(tries + 1); }); }
              else { setTimeout(function () { waitDom(tries + 1); }, 16); }
              return;
            }
            afterLoad();
          };
          var afterLoad = function () {
            recompute(st);
            st.addedCount = st.matches.length - (st.matchesBeforeLoad || 0);
            /* 手动「上一个」触发加载：落在新页里最靠近原来那一处 = n/n+5 */
            focusOn(st, 'afterLoad');
          };
          waitDom(0);
        }).catch(function (err) {
          if (bar !== st || st.loadSeq !== seq) { return; }
          st.loading = false; st.loadFailed = true; st.loadError = String((err && err.message) || err || tr("find.load.failed", "加载失败"));
          recompute(st);
        });
      }

      function runFind(st) {
        if (bar !== st) { return; }
        st.loading = false;
        st.loadFailed = false; st.loadError = "";
        recompute(st);
        focusOn(st, 'reset');
      }
      function moveMatch(st, delta) {
        if (bar !== st) { return; }
        /* 「单次加载」档：已在第一处（或一处都没有）时按「上一个」= 往上加载一页。
           加载完由 loadOnePage 调 focusOn(st,'afterLoad') 落在 n/n+5。 */
        if (!st.matches.length) {
          if (st.scope === "page" && delta < 0 && st.query && !st.loading && !st.loadFailed) { loadOnePage(st); }
          return;
        }
        if (st.scope === "page" && delta < 0 && st.active <= 0 && !st.loading && !st.loadFailed) {
          loadOnePage(st);
          return;
        }
        st.active = (st.active + delta + st.matches.length) % st.matches.length;
        paintMatches(st); updateCount(st); scrollToMatch(st);
      }

      function closeFindBar() {
        var cur = bar;
        if (!cur) { return; }
        bar = null;
        try {
          if (cur.relive) {
            var ri = localeRerenderers.indexOf(cur.relive);
            if (ri >= 0) { localeRerenderers.splice(ri, 1); }
            cur.relive = null;
          }
        } catch (eR) {}
        try { lastFindQuery = String(cur.input && cur.input.value || ""); } catch (e0) {}
        try { if (cur.timer) { clearTimeout(cur.timer); } } catch (e1) {}
        try { if (cur.mutTimer) { clearTimeout(cur.mutTimer); } } catch (e2) {}
        cur.loadSeq = (cur.loadSeq || 0) + 1;
        detachObserver(cur);
        clearHighlights();
        try { shieldAutoLoad(false); } catch (eS) {}
        try { if (cur.root && cur.root.parentNode) { cur.root.parentNode.removeChild(cur.root); } } catch (e3) {}
        try { if (cur.restore && cur.restore !== document.body && typeof cur.restore.focus === "function") { cur.restore.focus(); } } catch (e4) {}
      }

      function buildFindBarDom(st) {
        function mkBtn(cls, label, title, aria) {
          var b = document.createElement("button");
          b.type = "button"; b.className = cls; b.textContent = label;
          if (title) { b.title = title; }
          if (aria) { b.setAttribute("aria-label", aria); }
          return b;
        }
        var root = document.createElement("div");
        root.className = "dshuiw-fb";
        root.setAttribute("data-theme", themeOf());
        root.setAttribute("role", "search");
        root.setAttribute("aria-label", tr("find.aria.root", "在当前会话中查找"));

        var input = document.createElement("input");
        input.type = "text";
        input.className = "dshuiw-fb-input";
        input.placeholder = tr("find.input.placeholder", "在当前会话中查找…");
        input.autocomplete = "off";
        input.spellcheck = false;
        input.setAttribute("aria-label", tr("find.input.aria", "在当前会话中查找关键字"));

        var count = document.createElement("span");
        count.className = "dshuiw-fb-count";
        count.setAttribute("aria-live", "polite");
        count.textContent = tr("find.count.zero", "0 / 0");

        var prevBtn = mkBtn("dshuiw-fb-btn", "▲", tr("find.prev.title", "上一个匹配 (Shift+Enter)"), tr("find.prev.aria", "上一个匹配"));
        var nextBtn = mkBtn("dshuiw-fb-btn", "▼", tr("find.next.title", "下一个匹配 (Enter)"), tr("find.next.aria", "下一个匹配"));

        /* 范围：下拉而不是按钮。两档：已加载 / 单次加载。 */
        var scopeSel = document.createElement("select");
        scopeSel.className = "dshuiw-fb-sel";
        scopeSel.setAttribute("aria-label", tr("find.scope.aria", "查找范围"));
        [["loaded", tr("find.scope.loaded", "已加载")], ["page", tr("find.scope.page", "单次加载")]].forEach(function (p) {
          var o = document.createElement("option");
          o.value = p[0]; o.textContent = p[1];
          scopeSel.appendChild(o);
        });

        var closeBtn = mkBtn("dshuiw-fb-btn", "✕", tr("find.close.title", "关闭 (Esc)"), tr("find.close.aria", "关闭会话查找"));

        /* 上行：搜索框 + 关闭；下行：计数 + 上下 + 范围。 */
        var row1 = document.createElement("div");
        row1.className = "dshuiw-fb-row";
        row1.appendChild(input); row1.appendChild(closeBtn);
        var row2 = document.createElement("div");
        row2.className = "dshuiw-fb-row";
        row2.appendChild(count); row2.appendChild(prevBtn); row2.appendChild(nextBtn);
        row2.appendChild(scopeSel);
        root.appendChild(row1); root.appendChild(row2);

        st.root = root; st.input = input; st.count = count; st.prevBtn = prevBtn;
        st.nextBtn = nextBtn; st.scopeSel = scopeSel; st.closeBtn = closeBtn;
          return { root: root, input: input, count: count, prevBtn: prevBtn, nextBtn: nextBtn,
                   scopeSel: scopeSel, closeBtn: closeBtn };
      }

      /* 语言切换重画：把查找条上所有文案按当前语言重赋一遍（按钮 title/aria、placeholder、
         下拉选项文本、计数与各类提示）。只在面板打开期间注册（openFindBar），关闭时移除
         （closeFindBar），避免泄漏。 */
      function applyFindI18n(st) {
        if (!st || !st.root) { return; }
        try {
          st.root.setAttribute("aria-label", tr("find.aria.root", "在当前会话中查找"));
          st.input.placeholder = tr("find.input.placeholder", "在当前会话中查找…");
          st.input.setAttribute("aria-label", tr("find.input.aria", "在当前会话中查找关键字"));
          st.prevBtn.title = tr("find.prev.title", "上一个匹配 (Shift+Enter)");
          st.prevBtn.setAttribute("aria-label", tr("find.prev.aria", "上一个匹配"));
          st.nextBtn.title = tr("find.next.title", "下一个匹配 (Enter)");
          st.nextBtn.setAttribute("aria-label", tr("find.next.aria", "下一个匹配"));
          st.closeBtn.title = tr("find.close.title", "关闭 (Esc)");
          st.closeBtn.setAttribute("aria-label", tr("find.close.aria", "关闭会话查找"));
          var opts = st.scopeSel.options;
          for (var i = 0; i < opts.length; i++) {
            opts[i].textContent = opts[i].value === "loaded"
              ? tr("find.scope.loaded", "已加载")
              : tr("find.scope.page", "单次加载");
          }
          updateScopeLabel(st);
          updateCount(st);
        } catch (e) {}
      }

      function openFindBar() {
        /* 构造查找条的 DOM（两行布局）。单独抽出来，openFindBar 只管状态与事件。 */
        if (bar) { try { bar.input.focus(); bar.input.select(); } catch (e) {} return; }
        /* 整段包 try/catch 并把错误写到 window.__dshuiwFindError：
           guard() 会把异常吞成 console.warn，用户看不到，只会觉得「Ctrl+F 没反应」。 */
        try {
        /* 必须先注入样式：漏掉这一步查找条会退化成普通文档流元素，
           跑到页面左下角（用户实测「Ctrl+F 修好了但条在左下角」）。 */
        ensureCss();
        var restore = null;
        try { restore = document.activeElement; } catch (e2) {}
        /* 范围按会话记住：先按当前会话 id 读，读不到用默认「单次加载」。 */
        var curSid = "";
        try { var c0 = transcript(); curSid = c0 ? sessionIdOf(c0) : ""; } catch (eS0) {}
        var st = { root: null, input: null, count: null, prevBtn: null, nextBtn: null, scopeSel: null, closeBtn: null,
          query: "", scope: readScopeFor(curSid) || lastFindScope || "page", matches: [], active: -1, capped: false, loading: false,
          loadError: "", loadFailed: false, sessionId: "", timer: 0, mutTimer: 0,
          observer: null, observerEl: null, loadSeq: 0, restore: restore,
          /* holdFollowing 挪过视图（仅标记，无其它副作用） */
          didNudge: false,
          /* 会话切换轮询的句柄（切会话时关闭查找条，见 startSessionWatch） */
          sessionWatch: 0,
          /* 加载一页后的定位：addedCount = 新增命中数，baseActive = 加载前 active。
             由 loadOnePage 写入、focusOn(st,'afterLoad') 读取并清空。 */
          addedCount: 0, baseActive: -1, matchesBeforeLoad: 0 };

        var ui = buildFindBarDom(st);
        var root = ui.root, input = ui.input, prevBtn = ui.prevBtn, nextBtn = ui.nextBtn;
        var scopeSel = ui.scopeSel, closeBtn = ui.closeBtn;
        updateScopeLabel(st);
        input.value = lastFindQuery || "";
        input.addEventListener("input", function () {
          lastFindQuery = input.value;
          if (st.timer) { try { clearTimeout(st.timer); } catch (eT) {} }
          st.timer = setTimeout(function () { st.timer = 0; if (bar === st) { runFind(st); } }, 200);
        });
        input.addEventListener("keydown", function (ev) {
          if (ev.key === "Enter") { ev.preventDefault(); moveMatch(st, ev.shiftKey ? -1 : 1); }
          else if (ev.key === "Escape") { ev.preventDefault(); ev.stopPropagation(); closeFindBar(); }
        });
        prevBtn.addEventListener("click", function () { moveMatch(st, -1); });
        nextBtn.addEventListener("click", function () { moveMatch(st, 1); });
        scopeSel.addEventListener("change", function () {
          st.scope = scopeSel.value;
          lastFindScope = st.scope;
          writeScopeFor(st.sessionId, st.scope);
          /* 切档要把「上一档」的加载残留全部清掉：加载后定位标记、进行中的 loadOlder。 */
          st.matchesBeforeLoad = 0; st.addedCount = 0; st.baseActive = -1;
          st.loadSeq = (st.loadSeq || 0) + 1; st.loading = false; st.loadError = ""; st.loadFailed = false;
          updateScopeLabel(st);
          runFind(st);
          try { input.focus(); } catch (eF) {}
        });
        closeBtn.addEventListener("click", closeFindBar);

        document.body.appendChild(root);
        bar = st;
        /* 语言切换重画：面板存在期间注册到 localeRerenderers，关闭时移除（见 closeFindBar） */
        st.relive = function () { if (bar === st) { applyFindI18n(st); } };
        if (localeRerenderers.indexOf(st.relive) < 0) { localeRerenderers.push(st.relive); }
        runFind(st);
        try { input.focus(); input.select(); } catch (e3) {}
        } catch (err) {
          try { window.__dshuiwFindError = String((err && err.stack) || err); } catch (eE) {}
          try { console.warn("[dsh-ui-tweaks] openFindBar failed:", err); } catch (eW) {}
        }
      }

      function onFindKey(ev) {
        try {
          if (bar && ev.key === "Escape") {
            ev.preventDefault();
            if (typeof ev.stopImmediatePropagation === "function") { ev.stopImmediatePropagation(); }
            ev.stopPropagation();
            closeFindBar();
            return;
          }
          if (ev.defaultPrevented || ev.isComposing) { return; }
          var mod = ev.ctrlKey || ev.metaKey;
          if (!mod || ev.altKey || ev.shiftKey) { return; }
          if (ev.code !== "KeyF" && ev.key !== "f" && ev.key !== "F") { return; }
          if (document.querySelector(".dshuiw-sr-mask,.dshuiw-mask")) { return; }
          if (!transcript()) { return; }
          ev.preventDefault();
          if (typeof ev.stopImmediatePropagation === "function") { ev.stopImmediatePropagation(); }
          ev.stopPropagation();
          openFindBar();
        } catch (e) {}
      }
      document.addEventListener("keydown", onFindKey, true);

      onDispose(function () {
        try { document.removeEventListener("keydown", onFindKey, true); } catch (e0) {}
        try { closeFindBar(); } catch (e1) {}
        /* 模块卸载时立即释放共享盾（closeFindBar 里是 800ms 延迟释放） */
        try { releaseFindShield(0); } catch (eS) {}
        try { var css = document.getElementById(CSS_ID); if (css && css.parentNode) { css.parentNode.removeChild(css); } } catch (e2) {}
        clearHighlights();
      });
    }

    /* 16. path-picker —— 应用内路径浏览器（宿主列目录），对其它插件开放：
         window.__DSHUIW_PICK__({ mode: "file" | "dir", accepts?: [".ora", ".txt"], start?: string, title?: string })
           → Promise<string | null>：绝对路径；取消为 null
         宿主：GET /api/ui-tweaks/list-dir?path=&files=0|1&ext=.ora,.txt
         记忆：localStorage dshuiw-lastdir-<mode>，start 为空时回到上次目录。
         用原生 DOM 实现、不依赖 React：别的插件不需要共享组件实例，只要这一个函数。 */
    function installPathPicker() {
      if (typeof window === "undefined" || typeof document === "undefined") {
        throw new Error("ui-tweaks: 无 DOM，跳过路径选择器");
      }
      var API = "/api/ui-tweaks/list-dir";
      var CSS_ID = "dshuiw-picker-css";
      var active = null;

      /* 选文件与选目录共用同一个「上次位置」：用户心智里就是「我刚去的那个目录」。
         0.4.0 之前按模式分开存，读的时候兜底读一次旧键，避免升级后丢位置。 */
      var SHARED_LAST_KEY = "dshuiw-lastdir";
      function readLast(mode) {
        try {
          var shared = window.localStorage.getItem(SHARED_LAST_KEY);
          if (shared) { return shared; }
          return window.localStorage.getItem("dshuiw-lastdir-" + mode) || "";
        } catch (e) { return ""; }
      }
      function writeLast(mode, dir) { try { if (dir) { window.localStorage.setItem(SHARED_LAST_KEY, dir); } } catch (e) { /* 不可用就算了 */ } }

      function ensureCss() {
        if (document.getElementById(CSS_ID)) { return; }
        var style = document.createElement("style");
        style.id = CSS_ID;
        style.textContent = [
          ".dshuiw-mask{position:fixed;inset:0;z-index:12000;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,.42);}",
          ".dshuiw-dlg{width:560px;max-width:calc(100vw - 32px);max-height:72vh;display:flex;flex-direction:column;gap:8px;padding:12px;border-radius:12px;font-size:13px;line-height:1.45;box-sizing:border-box;border:1px solid rgba(120,120,128,.32);background:#1e1e20;color:rgba(235,235,245,.92);box-shadow:0 18px 48px rgba(0,0,0,.5);}",
          ".dshuiw-dlg[data-theme=light]{background:#fff;color:#1c1c1e;border-color:rgba(60,60,67,.2);}",
          ".dshuiw-head{display:flex;align-items:center;gap:8px;font-weight:600;}",
          ".dshuiw-x{margin-left:auto;border:none;background:transparent;color:inherit;cursor:pointer;padding:2px 6px;border-radius:6px;font-size:15px;line-height:1;}",
          ".dshuiw-x:hover{background:rgba(120,120,128,.24);}",
          ".dshuiw-bar{display:flex;align-items:center;gap:6px;}",
          ".dshuiw-input{flex:1 1 auto;min-width:0;padding:5px 8px;border-radius:8px;border:1px solid rgba(120,120,128,.36);background:rgba(120,120,128,.12);color:inherit;font-family:ui-monospace,Consolas,monospace;font-size:12px;box-sizing:border-box;}",
          ".dshuiw-btn{flex:none;padding:5px 10px;border-radius:8px;border:1px solid rgba(120,120,128,.36);background:rgba(120,120,128,.16);color:inherit;cursor:pointer;font-size:12px;}",
          ".dshuiw-btn:hover{background:rgba(120,120,128,.28);}",
          ".dshuiw-btn[disabled]{opacity:.45;cursor:default;}",
          ".dshuiw-btn.primary{background:#0a84ff;border-color:transparent;color:#fff;}",
          ".dshuiw-list{flex:1 1 auto;min-height:180px;max-height:52vh;overflow:auto;border:1px solid rgba(120,120,128,.24);border-radius:10px;}",
          ".dshuiw-row{display:flex;align-items:center;gap:6px;width:100%;padding:5px 8px;border:none;background:transparent;color:inherit;cursor:pointer;text-align:left;font-size:12px;}",
          ".dshuiw-row:hover{background:rgba(120,120,128,.18);}",
          ".dshuiw-row.sel{background:rgba(120,120,128,.26);box-shadow:inset 0 0 0 1px rgba(120,120,128,.5);}",
          ".dshuiw-dlg[data-theme=light] .dshuiw-row.sel{background:rgba(60,60,67,.12);box-shadow:inset 0 0 0 1px rgba(60,60,67,.28);}",
          ".dshuiw-name{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}",
          ".dshuiw-empty{padding:10px;font-size:12px;opacity:.66;}",
          ".dshuiw-foot{display:flex;align-items:center;justify-content:flex-end;gap:6px;}",
          ".dshuiw-hint{margin-right:auto;font-size:12px;opacity:.6;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}"
        ].join("");
        document.head.appendChild(style);
      }

      /* 深/浅主题由页面实际背景亮度判定（不跟系统主题） */
      function themeOf() {
        try {
          var bg = window.getComputedStyle(document.body).backgroundColor || "";
          var m = bg.match(/rgba?\((\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i);
          if (!m) { return "dark"; }
          var lum = (Number(m[1]) * 299 + Number(m[2]) * 587 + Number(m[3]) * 114) / 1000;
          return lum > 150 ? "light" : "dark";
        } catch (e) { return "dark"; }
      }

      function close(result) {
        var cur = active;
        if (!cur) { return; }
        active = null;
        try { if (cur.root.parentNode) { cur.root.parentNode.removeChild(cur.root); } } catch (e) {}
        try { document.removeEventListener("keydown", cur.onKey, true); } catch (e) {}
        try { cur.resolve(result); } catch (e) {}
      }

      function pick(options) {
        ensureCss();
        var opts = options || {};
        var mode = opts.mode === "dir" ? "dir" : "file";
        var exts = Array.isArray(opts.accepts) ? opts.accepts.filter(Boolean) : [];
        if (active) { close(null); }
        return new Promise(function (resolve) {
          var root = document.createElement("div");
          root.className = "dshuiw-mask";
          var dlg = document.createElement("div");
          dlg.className = "dshuiw-dlg";
          dlg.setAttribute("data-theme", themeOf());
          root.appendChild(dlg);

          var head = document.createElement("div");
          head.className = "dshuiw-head";
          var title = document.createElement("span");
          var titleBase = opts.title || (mode === "dir" ? tr("picker.title.dir", "选择目录") : tr("picker.title.file", "选择文件"));
          var extsLabel = exts.length > 0 ? tr("picker.title.exts", "（仅 {exts}）", { exts: exts.join(" / ") }) : "";
          title.textContent = titleBase + extsLabel;
          var x = document.createElement("button");
          x.type = "button";
          x.className = "dshuiw-x";
          x.textContent = "✕";
          x.title = tr("picker.close.title", "关闭");
          head.appendChild(title);
          head.appendChild(x);

          var bar = document.createElement("div");
          bar.className = "dshuiw-bar";
          var up = document.createElement("button");
          up.type = "button";
          up.className = "dshuiw-btn";
          up.textContent = tr("picker.up", "↑ 上级");
          var input = document.createElement("input");
          input.className = "dshuiw-input";
          input.type = "text";
          input.spellcheck = false;
          input.setAttribute("aria-label", tr("picker.path.aria", "路径"));
          var go = document.createElement("button");
          go.type = "button";
          go.className = "dshuiw-btn";
          go.textContent = tr("picker.go", "转到");
          bar.appendChild(up);
          bar.appendChild(input);
          bar.appendChild(go);

          var list = document.createElement("div");
          list.className = "dshuiw-list";

          var foot = document.createElement("div");
          foot.className = "dshuiw-foot";
          var hint = document.createElement("span");
          hint.className = "dshuiw-hint";
          var cancel = document.createElement("button");
          cancel.type = "button";
          cancel.className = "dshuiw-btn";
          cancel.textContent = tr("picker.cancel", "取消");
          foot.appendChild(hint);
          foot.appendChild(cancel);
          var choose = document.createElement("button");
          choose.type = "button";
          choose.className = "dshuiw-btn primary";
          choose.textContent = mode === "dir" ? tr("picker.choose.dir", "选择这个目录") : tr("picker.choose.file", "选择这个文件");
          choose.disabled = true;
          foot.appendChild(choose);

          dlg.appendChild(head);
          dlg.appendChild(bar);
          dlg.appendChild(list);
          dlg.appendChild(foot);
          document.body.appendChild(root);

          var cur = { root: root, resolve: resolve, path: "", parent: "", selPath: "", onKey: null };
          active = cur;
          var extsParam = exts.length > 0 ? "&ext=" + encodeURIComponent(exts.join(",")) : "";
          var setHint = function (text) { hint.textContent = text || ""; };
          /* 提示条记下 (key, fallback, params)：语言切换时按当前语言重赋（见 applyPickerI18n） */
          var hintKey = "", hintFallback = "", hintParams = null;
          var setHint = function (key, fallback, params) {
            hintKey = key || ""; hintFallback = fallback || ""; hintParams = params || null;
            hint.textContent = key ? tr(key, fallback, params) : "";
          };
          /* 语言切换重画：标题 / 按钮 / 提示条按当前语言重赋（对话框关闭时注销） */
          function applyPickerI18n() {
            try {
              title.textContent = titleBase + extsLabel;
              x.title = tr("picker.close.title", "关闭");
              up.textContent = tr("picker.up", "↑ 上级");
              input.setAttribute("aria-label", tr("picker.path.aria", "路径"));
              go.textContent = tr("picker.go", "转到");
              cancel.textContent = tr("picker.cancel", "取消");
              choose.textContent = mode === "dir" ? tr("picker.choose.dir", "选择这个目录") : tr("picker.choose.file", "选择这个文件");
              hint.textContent = hintKey ? tr(hintKey, hintFallback, hintParams) : "";
            } catch (e) {}
          }
          cur.relive = function () { if (active === cur) { applyPickerI18n(); } };
          if (localeRerenderers.indexOf(cur.relive) < 0) { localeRerenderers.push(cur.relive); }
          applyPickerI18n();

          function rowOf(item, isFile) {
            var b = document.createElement("button");
            b.type = "button";
            b.className = "dshuiw-row";
            b.title = item.path;
            var glyph = document.createElement("span");
            glyph.textContent = isFile ? "📄" : "📁";
            var name = document.createElement("span");
            name.className = "dshuiw-name";
            name.textContent = item.name;
            b.appendChild(glyph);
            b.appendChild(name);
            if (!isFile) {
              var chev = document.createElement("span");
              chev.textContent = "›";
              b.appendChild(chev);
            }
            if (isFile) {
              /* 单击只选中，双击才确认（避免误点直接关窗） */
              b.addEventListener("click", function () {
                var rows = list.querySelectorAll(".dshuiw-row.sel");
                for (var k = 0; k < rows.length; k++) { rows[k].classList.remove("sel"); }
                b.classList.add("sel");
                cur.selPath = item.path;
                choose.disabled = false;
                setHint("picker.selected.hint", tr("picker.selected.hint", "已选中：{name}，双击或点右下角确认"), { name: item.name });
              });
              b.addEventListener("dblclick", function () { close(item.path); });
            } else {
              b.addEventListener("click", function () { load(item.path); });
            }
            return b;
          }

          function render(dirs, files, totalFiles) {
            list.textContent = "";
            for (var i = 0; i < dirs.length; i++) { list.appendChild(rowOf(dirs[i], false)); }
            for (var j = 0; j < files.length; j++) { list.appendChild(rowOf(files[j], true)); }
            if (dirs.length === 0 && files.length === 0) {
              var empty = document.createElement("div");
              empty.className = "dshuiw-empty";
              empty.textContent = totalFiles > 0
                ? tr("picker.empty.noMatch", "这个目录下没有匹配的文件（只显示 {exts}）", { exts: exts.join(" / ") })
                : tr("picker.empty.dir", "空目录");
              list.appendChild(empty);
            }
          }

          function load(target) {
            setHint("picker.loading", tr("picker.loading", "读取中…"));
            up.disabled = true;
            cur.selPath = "";
            choose.disabled = true;
            var url = API + "?path=" + encodeURIComponent(target || "") +
              "&files=" + (mode === "file" ? "1" : "0") + extsParam;
            fetch(url, { credentials: "same-origin" })
              .then(function (res) {
                return res.text().then(function (raw) {
                  var data = null;
                  try { data = JSON.parse(raw); } catch (e) { data = null; }
                  /* 宿主没重启时这条路由不存在：DSH 回的是纯文本 not found，不是 JSON */
                  if (!data) {
                  throw new Error(/not\s*found/i.test(raw)
                    ? tr("picker.error.apiGone", "接口不可用（/api/ui-tweaks/list-dir）：完全退出 DSH 再启动后重试")
                    : tr("picker.error.http", "读取目录失败：HTTP {status}{detail}", { status: res.status, detail: raw ? " · " + raw.slice(0, 80) : "" }));
                  }
                  return data;
                });
              })
              .then(function (data) {
                if (!data || !data.ok) { throw new Error((data && data.error) || tr("picker.error.read", "读取目录失败")); }
                var dirs = data.dirs || [];
                var files = data.files || [];
                cur.path = data.path || "";
                cur.parent = data.parent || "";
                input.value = cur.path;
                writeLast(mode, cur.path);
                up.disabled = !cur.parent;
                cur.selPath = "";
                choose.disabled = mode === "dir" ? !cur.path : true;
                var afterLoadKey = mode === "file" ? "picker.hint.file" : "picker.hint.dir";
                var afterLoadFallback = mode === "file" ? tr("picker.hintFile", "单击文件选中，双击或点右下角确认") : tr("picker.hintDir", "进入目录后点右下角确认");
                setHint(afterLoadKey, afterLoadFallback);
                render(dirs, files, Number(data.filesTotal) || files.length);
              })
              .catch(function (e) {
                var msg = String((e && e.message) || e);
                var empty = document.createElement("div");
                empty.className = "dshuiw-empty";
                empty.textContent = /未知接口/.test(msg) ? tr("picker.error.oldHost", "宿主还是旧版本，不认识这个接口：完全退出 DSH 再启动后重试") : msg;
                empty.textContent = /未知接口/.test(msg) ? tr("picker.error.oldHost", "宿主还是旧版本，不认识这个接口：完全退出 DSH 再启动后重试") : msg;
                list.textContent = "";
                list.appendChild(empty);
                setHint("");
              });
          }

          cur.onKey = function (e) {
            if (e.key === "Escape") {
              e.preventDefault();
              e.stopPropagation();
              close(null);
            }
          };
          document.addEventListener("keydown", cur.onKey, true);

          x.addEventListener("click", function () { close(null); });
          cancel.addEventListener("click", function () { close(null); });
          root.addEventListener("mousedown", function (e) { if (e.target === root) { close(null); } });
          up.addEventListener("click", function () { load(cur.parent); });
          go.addEventListener("click", function () { load(input.value); });
          input.addEventListener("keydown", function (e) { if (e.key === "Enter") { load(input.value); } });
          choose.addEventListener("click", function () {
            if (mode === "dir") { if (cur.path) { close(cur.path); } }
            else if (cur.selPath) { close(cur.selPath); }
          });

          var startAt = (opts.start && String(opts.start).trim()) || readLast(mode);
          load(startAt);
          try { input.focus(); input.select(); } catch (e) {}
        });
      }

      window.__DSHUIW_PICK__ = pick;
      return function () {
        try { close(null); } catch (e) {}
        try { if (window.__DSHUIW_PICK__ === pick) { delete window.__DSHUIW_PICK__; } } catch (e) {}
        try {
          var css = document.getElementById(CSS_ID);
          if (css && css.parentNode) { css.parentNode.removeChild(css); }
        } catch (e) {}
      };
    }

    /* 19. ime-selection-fix —— 中文输入法在选中的文字上开始组字时，DSH 的 Lexical 输入框
       会多吞掉选区后面一截。真机实测：微软拼音正常，搜狗会复现；且搜狗在 Windows 上不发
       keydown 229，直接 compositionstart（0.5.3 的 keydown 方案因此没命中）。
       0.5.5 试过在 compositionstart 时先 execCommand('delete') 预删选区，真机复测无效：
       搜狗仍按旧选区再替换一次（双重删除）。
       0.5.6 换思路：compositionstart 发生在非折叠选区上时，在 document 捕获阶段
       stopImmediatePropagation，不让 Lexical 的 root 监听收到这次事件 ——
       $handleCompositionStart 就不会为「非折叠选区」发 CONTROLLED_TEXT_INSERTION_COMMAND
       (COMPOSITION_START_CHAR) 把选区换成零宽字符，由浏览器原生完成「替换选区」。Lexical
       靠 input 事件（$updateSelectedTextFromDOM）和 compositionend 的收尾同步。
       只认 composer + 非折叠选区；普通折叠光标下的组字完全照旧。 */
    function installImeSelectionFix() {
      /* 真机诊断：只有组字相关的这一段会被记下来，最后一次事件后空闲 800ms 以 tag「ime-trace」
         上送 client-log（上限 60 条）。记录 keydown / composition* / beforeinput / input /
         acted（stopImmediatePropagation 已拦下 compositionstart 的次数）各自的 key、
         keyCode、isComposing、inputType、选区与草稿长度；并保留组字前最近的 8 次 composer
         keydown（keyCode 不一定是 229）。目的：确认真实输入法下的事件序列与拦截是否生效。 */
      var trace = [];
      var recent = [];
      var traceTimer = 0;
      var traceArmed = 0;
      var actedCount = 0;
      function composerOf(node) {
        try {
          var el = node && (node.nodeType === 1 ? node : node.parentElement);
          return el && el.closest ? el.closest('[data-composer-input]') : null;
        } catch (e0) { return null; }
      }
      function traceSnap() {
        var sel = window.getSelection ? window.getSelection() : null;
        var ed = null;
        try { ed = document.querySelector('[data-composer-input]'); } catch (e1) {}
        return {
          sel: sel ? sel.toString().slice(0, 40) : "",
          collapsed: sel ? sel.isCollapsed : null,
          textLen: ed ? ed.innerText.length : -1,
          text: ed ? ed.innerText.slice(0, 60) : ""
        };
      }
      function tracePush(type, e, extra) {
        try {
          var s = traceSnap();
          var item = { t: Date.now(), type: type, sel: s.sel, collapsed: s.collapsed, textLen: s.textLen, text: s.text };
          if (e) {
            item.key = e.key; item.keyCode = e.keyCode; item.isComposing = e.isComposing;
            if (e.inputType) { item.inputType = e.inputType; }
            if (e.data != null) { item.data = String(e.data).slice(0, 24); }
          }
          if (extra) { for (var k in extra) { item[k] = extra[k]; } }
          trace.push(item);
          if (trace.length > 60) { trace.shift(); }
          if (traceTimer) { clearTimeout(traceTimer); }
          traceTimer = setTimeout(traceFlush, 800);
        } catch (e2) {}
      }
      function traceFlush() {
        traceTimer = 0;
        traceArmed = 0;
        if (!trace.length) { return; }
        var data = { build: BUILD, acted: actedCount, trace: trace.slice() };
        trace = [];
        recent = [];
        try { hostPost("client-log", { tag: "ime-trace", data: data }, 4000); } catch (e3) {}
      }
      function onCompositionEvent(e) {
        try {
          if (!composerOf(e.target)) { return; }
          if (e.type === "compositionstart") {
            if (!traceArmed) { trace = recent.slice(); }
            traceArmed = Date.now();
            tracePush(e.type, e);
            /* 0.5.6：非折叠选区上的 compositionstart 不传给 Lexical（root 监听在冒泡阶段，
               document 捕获阶段 stopImmediatePropagation 即可拦住）。让浏览器原生替换选区，
               避免 Lexical 在组字开始时把选区换成 COMPOSITION_START_CHAR 打乱搜狗的区间。 */
            var sel = window.getSelection ? window.getSelection() : null;
            if (sel && sel.rangeCount && !sel.isCollapsed) {
              e.stopImmediatePropagation();
              actedCount++;
              tracePush("acted", null, { cmd: "stopImmediatePropagation", via: "compositionstart" });
            }
            return;
          }
          if (traceArmed && Date.now() - traceArmed < 8000) { tracePush(e.type, e); }
        } catch (err2) {}
      }
      function onKeyDown(e) {
        try {
          var tHost = composerOf(e.target);
          var sel = window.getSelection ? window.getSelection() : null;
          var sHost = sel && sel.anchorNode ? composerOf(sel.anchorNode) : null;
          if (!tHost && !sHost && !traceArmed) { return; }
          /* 组字前的任何 composer keydown 都留个底：真实 IME 的首键不一定是 229 */
          recent.push({ t: Date.now(), type: "keydown", key: e.key, keyCode: e.keyCode,
            isComposing: e.isComposing, collapsed: sel ? sel.isCollapsed : null });
          if (recent.length > 8) { recent.shift(); }
          if (traceArmed) { tracePush("keydown", e); }
        } catch (err) {}
      }
      document.addEventListener("keydown", onKeyDown, true);
      document.addEventListener("compositionstart", onCompositionEvent, true);
      document.addEventListener("compositionupdate", onCompositionEvent, true);
      document.addEventListener("compositionend", onCompositionEvent, true);
      document.addEventListener("beforeinput", onCompositionEvent, true);
      document.addEventListener("input", onCompositionEvent, true);
      onDispose(function () {
        try {
          document.removeEventListener("keydown", onKeyDown, true);
          document.removeEventListener("compositionstart", onCompositionEvent, true);
          document.removeEventListener("compositionupdate", onCompositionEvent, true);
          document.removeEventListener("compositionend", onCompositionEvent, true);
          document.removeEventListener("beforeinput", onCompositionEvent, true);
          document.removeEventListener("input", onCompositionEvent, true);
        } catch (e) {}
        if (traceTimer) { clearTimeout(traceTimer); traceTimer = 0; }
      });
    }

    /* ======================================================================
     * i18n 骨架：接 DSH 官方 locale 服务（阶段 0）
     *
     * 官方 API（已实证：@deepseek-ai/dsh-client-locale，ctx.provide("locale", locale)）：
     *   locale.register(ns, {zh, en})   —— 扁平 dotted key，**不支持嵌套对象**
     *   locale.bind(ns)                 —— 返回 t(key, params)
     *   插值只支持 {name} 占位符（正则 /\{(\w+)\}/g）
     *   缺 key 返回 key 本身（**不回退中文**，所以 zh 必须自己注册完整）
     *
     * 本插件无构建步骤、靠 window.__ModuleLoader__ 装载，require("./locale/zh.json") 不可靠，
     * 所以词典**内联成对象字面量**。
     *
     * tr(key, fallback, params)：T 尚未就绪（locale 服务未加载 / 不支持）时返回 fallback
     * （调用方传原中文串），保证 locale 服务缺失时界面完全不变。
     * ==================================================================== */
    var T = null;                // locale.bind("uiTweaks") 的结果，null = 服务未就绪
    var LOCALE_NS = "uiTweaks";
    var localeRerenderers = [];  // 语言切换时需重画的模块（命令式 DOM 不会自动重绘）
    var activeLocale = "";

    /* 词典：只放已翻译的 key。阶段 0 只放 4 条用于验证链路。 */
    var DICT = {
      zh: {
        "probe.hello": "你好，这是 i18n 测试",
        "probe.count": "共 {n} 项",
        "feature.inConversationFind.title": "Ctrl+F 当前会话查找",
        "feature.inConversationFind.hint": "在当前会话里按 Ctrl+F 查找（字面、大小写不敏感）；范围两档「已加载 / 单次加载」，单次加载在第一处按「上一个」才加载一页。关掉后 Ctrl+F 交还浏览器默认",
        "config.title": "界面微调 · 配置",
        "config.order.manualSort.title": "手动排序 + 当前会话置顶",
        "config.order.manualSort.hint": "官方默认按更新时间排序，手动拖过一次才变成纯手动。开启后统一切到手动，运行中的会话排到最前；关闭则不写任何顺序，保持官方机制",
        "config.order.forkFollow.title": "分叉会话跟随父会话",
        "config.order.forkFollow.hint": "新分叉的子会话排在父会话下方",
        "config.ui.configOnTop.title": "配置区置顶",
        "config.ui.configOnTop.hint": "把这块配置区提到 README 与组件列表之前",
        "config.ui.pluginListSort.title": "插件列表按字典序",
        "config.ui.pluginListSort.hint": "插件管理页的已安装列表按包名字母序排列，仅影响显示顺序",
        "config.ui.hideSelfRow.title": "隐藏与包名相同的组件行",
        "config.ui.hideSelfRow.hint": "插件详情页「包含的组件」里省略与包名同名的那条（它是浏览器半区的挂载点，只做隐藏）",
        "config.group.injected.title": "注入型功能（改动后需重启生效）",
        "config.group.injected.note": "这些功能在客户端启动时注入页面，运行中卸载会破坏界面，所以单独折叠在这里；改动后需重启生效（Web 端刷新页面即可）。",
        "config.feature.tablefix.title": "宽表格收敛",
        "config.feature.tablefix.hint": "宽表格收回正文列，可横向滚动，不再撑出对话区",
        "config.feature.scrollbar.title": "对话区自绘滚动条",
        "config.feature.scrollbar.hint": "左侧自绘滚动条，拖拽 / 点轨道 / 滚轮与原生一致",
        "config.feature.changes.title": "回合尾改动卡补位",
        "config.feature.changes.hint": "会话释放后，用会话日志补回官方的「本回合改动」卡",
        "config.feature.reviewUnified.title": "改动审查单栏",
        "config.feature.reviewUnified.hint": "审查页默认单栏显示，可手动切回双栏",
        "config.feature.anim.title": "动画修复",
        "config.feature.anim.hint": "系统关闭动画时，恢复被连带清掉的界面动画",
        "config.feature.layoutMemory.title": "窗口位置与侧边栏宽度记忆",
        "config.feature.layoutMemory.hint": "桌面端记住窗口位置 / 大小；右侧栏拖过的宽度下次打开还原",
        "config.feature.sidebarPins.title": "侧栏「更多」折叠记忆",
        "config.feature.sidebarPins.hint": "记住哪些入口被收进了「更多」，启动后自动收回",
        "config.feature.expandAll.title": "会话一次全展开",
        "config.feature.expandAll.hint": "Shift+点击或双击「展开其余 N 个会话」一次全部展开",
        "config.feature.updates.title": "插件更新检查",
        "config.feature.updates.hint": "「已安装」列表的批量检查与更新按钮",
        "config.feature.pathPicker.title": "路径选择器",
        "config.feature.pathPicker.hint": "应用内选文件 / 选目录，并向其它插件暴露 window.__DSHUIW_PICK__；关闭后该接口不存在",
        "config.feature.handleHover.title": "调宽条悬停跟随",
        "config.feature.handleHover.hint": "鼠标移到对话区调宽条上时，指示线就跟着指针走（官方只在按住拖动后才跟随）",
        "config.feature.globalSearchShortcut.title": "Ctrl+Shift+F 全文会话搜索",
        "config.feature.globalSearchShortcut.hint": "内置搜索所有普通会话的标题和已保存的正文（含思考与工具调用）；可在 DSH「键盘快捷键」里改键",
        "config.feature.ptcOpsPreset.title": "PTC 模式（OPS）预设",
        "config.feature.ptcOpsPreset.hint": "首次启动把预设写进 profile（官方 ptc 工具面 + 批量调用指导）；之后它归你自己在预设界面管理——删掉不会再被写回，卸载本插件也不影响",
        "config.feature.imeSelectionFix.title": "中文输入法选区修复",
        "config.feature.imeSelectionFix.hint": "选中文字后直接用中文输入法打字，不再多吞选区后面的字符（组字开始时不让编辑器把选区换成零宽字符，由浏览器原生替换选区）",
        /* 阶段 2：Ctrl+F 会话查找条 + 路径选择器（zh 值 = tr() fallback 原文，一字不改） */
        "find.scope.title": "已加载：只看当前已渲染的内容；单次加载：在第一处或没有命中时点「上一个」（▲）往上加载一页",
        "find.count.loading": "加载历史…",
        "find.count.loading.title": "正在把历史加载到最早命中的那一处（只加载需要的部分，不拉全量）",
        "find.count.error.title": "查找失败：{msg}",
        "find.count.format": "{cur} / {total}{cap}{suffix}",
        "find.count.error": "加载失败",
        "find.count.zero": "0 / 0",
        "find.count.zero.loaded": "0 / 0（已加载）",
        "find.count.zero.loaded.title": "当前已加载内容里没有命中；点「上一个」（▲）往上加载一页",
        "find.count.noresult": "无结果",
        "find.count.loaded.suffix": "（已加载）",
        "find.count.matches.title": "当前已加载内容里的命中；在第一处再点「上一个」（▲）可往上加载一页",
        "find.load.noSessionId": "拿不到当前会话 id",
        "find.load.noApi": "sessions.binding().session.loadOlder 不可用",
        "find.load.failed": "加载失败",
        "find.aria.root": "在当前会话中查找",
        "find.input.placeholder": "在当前会话中查找…",
        "find.input.aria": "在当前会话中查找关键字",
        "find.prev.title": "上一个匹配 (Shift+Enter)",
        "find.prev.aria": "上一个匹配",
        "find.next.title": "下一个匹配 (Enter)",
        "find.next.aria": "下一个匹配",
        "find.scope.aria": "查找范围",
        "find.scope.loaded": "已加载",
        "find.scope.page": "单次加载",
        "find.close.title": "关闭 (Esc)",
        "find.close.aria": "关闭会话查找",
        "picker.title.dir": "选择目录",
        "picker.title.file": "选择文件",
        "picker.title.exts": "（仅 {exts}）",
        "picker.close.title": "关闭",
        "picker.up": "↑ 上级",
        "picker.path.aria": "路径",
        "picker.go": "转到",
        "picker.cancel": "取消",
        "picker.choose.dir": "选择这个目录",
        "picker.choose.file": "选择这个文件",
        "picker.empty.noMatch": "这个目录下没有匹配的文件（只显示 {exts}）",
        "picker.empty.dir": "空目录",
        "picker.error.apiGone": "接口不可用（/api/ui-tweaks/list-dir）：完全退出 DSH 再启动后重试",
        "picker.error.http": "读取目录失败：HTTP {status}{detail}",
        "picker.error.read": "读取目录失败",
        "picker.error.oldHost": "宿主还是旧版本，不认识这个接口：完全退出 DSH 再启动后重试",
        "m3.noListBundles": "pluginManager.listBundles 不可用",
        "m3.notOnRegistry": "registry 上查不到此包（未发布或本地直装）",
        "m3.profileNoHmr": "这个 profile 只在启动时应用更改（未启用热重载）",
        "m3.pkgElsewhere": "插件包被解析到另一个目录，或替换了 DSH 自带的包",
        "m3.touchesDsh": "改动涉及 DSH 自身已加载的模块",
        "m3.notManaged": "改动涉及不受插件列表管理的插件",
        "m3.cannotConfirm": "无法确认已加载插件与磁盘文件是否一致",
        "m3.needsRestart": "有改动需要重启才能生效",
        "m3.inventoryUnavailable": "（插件清单服务不可用）",
        "m3.pmNotReady": "remote.pluginManager 未就绪；请升级 dsh 或稍后重试",
        "m3.cannotReadVersion": "：读不到已装版本",
        "m3.filesMissing": "安装文件缺失（package.json 读不到）",
        "m3.localLink": "profile 依赖声明为本地路径，不参与 registry 比对",
        "m3.gitLink": "profile 依赖声明为 git/URL 直装，不参与 registry 比对",
        "m3.inventoryFailed": "（读取插件清单失败）",
        "m3.desktopOwned": "该 profile 由桌面端独占管理，不能从这里安装",
        "m3.badSpec": "插件地址无法解析",
        "m3.unknownPlugin": "未知插件",
        "m3.invalidSpec": "安装 spec 非法",
        "m3.ambiguous": "目标不明确，无法确定要装哪个包",
        "m3.notBundle": "该包不是 dsh 组合包（缺少 bundle patch）",
        "m3.notRemovable": "该包不可卸载",
        "m3.stopping": "profile 正在停止，请稍后重试",
        "m3.inUse": "插件正在使用中，无法替换",
        "m3.staleApproval": "构建脚本授权已失效，需重新授权",
        "m3.incompatible": "版本与当前 dsh 不兼容",
        "m3.pnpmFailed": "安装命令执行失败（pnpm 非零退出）",
        "m3.alreadyInstalled": "该插件已安装，DSH 不允许直接覆盖同一个包",
        "m3.noResult": "安装请求未返回结果",
        "m3.none": "没有",
        "m3.fail.network": "没更新：连不上插件源，插件保持原样（未卸载）",
        "m3.fail.networkShort": "网络不可达",
        "m3.fail.noVersion": "没更新：插件源上没有这个版本，插件保持原样（未卸载）",
        "m3.fail.noVersionShort": "目标版本不存在",
        "m3.fail.noName": "没更新：缺少插件名，插件保持原样（未卸载）",
        "m3.fail.registryDown": "没更新：插件源暂时不可用，插件保持原样（未卸载）",
        "m3.registryReturned": "插件源返回 ",
        "m3.fail.noDownload": "没更新：安装包下载不到，插件保持原样（未卸载）",
        "m3.downloadFailed": "安装包下载失败（HTTP ",
        "m3.fail.badPackage": "没更新：安装包信息不完整，插件保持原样（未卸载）",
        "m3.fail.unconfirmed": "没更新：没能确认新版本可用，插件保持原样（未卸载）",
        "m3.rejectedIncompatible": "这个版本与本机 dsh 不兼容，已被安装器拒绝",
        "m3.badArgs": "安装参数不合法",
        "m3.cannotUpdateNoRemove": "这个插件不允许卸载，所以没法更新",
        "m3.uninstallInUse": "该插件正在使用中，安装器拒绝了卸载",
        "m3.unknownToInstaller": "安装器不认识这个插件，请点「重新检查」确认清单",
        "m3.installerFailed": "安装器执行失败",
        "m3.approvalExpired": "上一次安装的批准已过期，请重试",
        "m3.ambiguousChange": "这次依赖变更没指明唯一插件，请点「重新检查」确认",
        "m3.pmUnavailable": "remote.pluginManager 不可用",
        "m3.pnpmRunning": "pnpm 仍在运行（已 ",
        "m3.rollingBack": "正在回滚到 ",
        "m3.rollbackFailed": "；回滚也失败了（",
        "m3.reinstallManually": "），请手动重装 ",
        "m3.rolledBackTo": "；该插件已回滚到 ",
        "m3.rollbackFailManual": "；回滚失败，请手动重装 ",
        "m3.rollbackNotDone": "；未能回滚，请手动重装 ",
        "m3.uninstalledMidway": "；本次中途卸载过该插件，请手动重装 ",
        "m3.timeoutConfirming": "更新超时，正在确认 ",
        "m3.stillListed": "；该插件仍在清单中，版本请点「重新检查」确认",
        "m3.autoRollbackFailed": "；自动回滚失败（",
        "m3.autoRestored": "；已自动装回 ",
        "m3.recheckFailed": "；复查/回滚失败，请手动确认并重装 ",
        "m3.undecidable": "安装未返回可判定的结果",
        "m3.cancelled": "已取消",
        "m3.superseded": "已被另一次安装覆盖，请重试",
        "m3.unknownResult": "安装返回了无法识别的结果（application=",
        "m3.cannotRecover": "，且无法恢复，请点「重新检查」确认",
        "m3.requestGone": "；该请求已不在活动中，结果未知，请点「重新检查」确认",
        "m3.restoreFailed": "；恢复结果失败，请点「重新检查」确认",
        "m3.updatingRemoveFirst": "正在更新：先移除旧版，再安装 ",
        "m3.needUninstall": "；更新前需要先卸载这个插件，但卸载被拒（",
        "m3.autoReinstalled": "；已自动把旧版 ",
        "m3.reinstalledOk": " 装回，插件保持可用",
        "m3.oldVersion": "；旧版 ",
        "m3.reinstallFailed": " 也未能装回，请从「添加插件」重新安装 ",
        "m3.installRequestFailed": "安装请求失败：",
        "m3.effectiveAfterRestart": "重启后生效：",
        "m3.updateFailed": "更新失败",
        "m3.versionUnchanged": "安装已应用，但版本未变化：可能 registry 与 pnpm 实际解析不一致（如配置了镜像源）",
        "m3.cannotReadBack": "未能回读版本；点击重查确认",
        "m3.noSetBundleEnabled": "这个 dsh 版本的插件管理器没有 setBundleEnabled，请到官方插件页手动打开这几个插件。",
        "m3.tryAgain": "；可以再点一次。",
        "m3.cancelling": "正在取消 …",
        "m3.cancelUnavailable": "取消服务不可用，仍在等待它自行结束",
        "m3.tooLate": "已进入应用阶段，取消不了，正在等它结束",
        "m3.noLongerRunning": "该请求已不在运行，等待结果回传",
        "m3.cancelFailed": "取消请求失败：",
        "m3.stillWaiting": "；仍在等待它结束",
        "m3.copied": "已复制",
        "m3.copyCommand": "复制命令",
        "m3.copyFailed": "复制失败，请手动选中",
        "m3.comparing": "正在比对",
        "m3.upToDate": "已是最新",
        "m3.hasNewer": "有新版本",
        "m3.versionMismatch": "版本不符",
        "m3.checkFailed": "检查失败",
        "m3.localLinked": "本地链接",
        "m3.repoDirect": "仓库直装",
        "m3.cannotCompare": "无法比对",
        "m3.waitingUpdate": "等待更新",
        "m3.updating": "正在更新",
        "m3.deferred": "暂缓更新",
        "m3.unconfirmed": "未能确认",
        "m3.manualUpdate": "手动更新",
        "m3.needHigherDsh": "需要 DSH 更高版本",
        "m3.needDsh": "需要 DSH ",
        "m3.afterRestart": "重启后生效",
        "m3.localDirect": "本地直装",
        "m3.gitDirect": "Git/URL 直装",
        "m3.noInstalledVersion": "插件清单未提供已装版本",
        "m3.notCompared": "尚未比对",
        "m3.enabling": "正在启用 …",
        "m3.enablingUpdated": "启用已更新的 ",
        "m3.readingInventory": "正在读取插件清单…",
        "m3.clickRecheck": "点上方「重新检查」开始比对",
        "m3.restartClient": "重启客户端",
        "m3.restartDshRefresh": "重启 dsh 并刷新页面",
        "m3.title": "插件更新检查",
        "m3.selfNewer": "本插件有新版本，需手动更新",
        "m3.checking": "检查中…",
        "m3.refresh": "刷新",
        "m3.restartHint": "重启 dsh 让刚更新的插件生效；桌面端会先退出，再由客户端弹出重启对话框",
        "m3.restartNow": "重启 dsh",
        "m3.restartNowTitle": "重启 dsh 使已更新的插件生效",
        "m3.restart": "重启",
        "m3.fail.install": "安装失败",
        "m3.fail.kind": "分类：",
        "m3.fail.exitCode": "pnpm 退出码 ",
        "m3.fail.output": "输出：",
        "m3.fail.logPath": "日志：",
        "m3.fail.approveHint": "（需在官方插件页授权后重试）",
        "m3.fail.failedAt": "失败环节：",
        "m3.restartDsh": "重启 dsh",
        "m3.relaunchHelperFailed": "方案本来能重拉、但助手没起来",
        "m3.registryTimeout": "registry 请求超时（",
        "m3.registryTimeout2": " 秒，源 ",
        "m3.inventoryError": "插件清单报错 ",
        "m3.alreadyInProfile": "这个包名已经在 profile 依赖里",
        "m3.removeThenInstall": "先 removeBundle 再 installBundle",
        "m3.removeInstallArrow": "卸载 → 安装",
        "m3.didUninstall": "确实卸载过",
        "m3.uninstallRefused": "卸载被拒",
        "m3.rolledBack": "已回滚",
        "m3.stillNeedRemove": "仍需卸载",
        "m3.log": "日志 ",
        "m3.updateTimeout": "更新超时（",
        "m3.have": "有 ",
        "m3.pinWhereDropped": "拖到哪就钉在哪、之后再也不跟",
        "m3.pinOnceDragged": "拖过一次就再也不跟按钮/不跟滚动",
        "m3.afterRestart2": "重启生效",
        "m3.selfManual": "self=手动更新",
        "m3.manualUpdateSpan": ">手动更新</span>",
        "m3.updatedN": "已更新 ",
        "m3.selfUpdateTitle": "本插件不能从面板自更新：更新会先卸载自己，安装流程会中断。点击查看手动更新命令",
        "m3.fail.pendingBuilds": "待授权的构建脚本：",
        "m3.manualUpdateSpan": "手动更新",
        "m3.autoReviewWarning": "⚠ 有会话在用「自动审查」：装/更新插件容易失败，工具调用也可能被审查拦掉。建议先切「工作区内修改」，装完再切回。",
        "m3.updatedN2": " 个插件，其中 ",
        "m3.updatedN3": " 个需重启后生效",
        "m3.plugins": " 个插件",
        "m3.updateAll": "全部更新",
        "m3.pathNote1": "命令里的 &lt;客户端安装目录&gt; 请换成实际安装路径；重启客户端后会自动带上完整路径。",
        "m3.copyCommand": "复制命令",
        "m3.takeEffect": "生效。",
        "m3.nNewerSelf": " 个插件有新版本，本插件需手动更新",
        "m3.title": "插件更新检查",
        "m3.updating": "正在更新",
        "m3.recheckTitle": "重新读取插件清单并比对 registry",
        "m3.recheck": "重新检查",
        "m3.thirdPartyOnly": "官方 @deepseek-ai/ 连接器包也一并检查；更新失败时去官方插件页手动装。",
        "m3.titleShort": "插件更新",
        "m3.updateTimeout2": " 分钟未结束）；结果未知，请点「重新检查」确认",
        "m3.pnpmMin": " 分钟，最近一次输出在 ",
        "m3.pnpmSec": " 秒前）；要重链几十个包时可能超过 5 分钟，请再等等",
        "m3.checkingRollback": " 还在不在并自动回滚 …",
        "m3.enableFailedCount": " 个没启用成功：",
        "m3.updatedActive": " 个插件，已生效",
        "m3.stillDisabled": " 个仍是关闭状态",
        "m3.pathNote2": "命令里的路径按你本机客户端的安装位置自动生成。",
        "m3.selfUpdateNote": "本插件不能从面板自更新：更新会先卸载自己，面板随之中止，第二步装不回来。请直接在终端执行下面的命令（不需要先卸载任何东西）。",
        "m3.afterInstall": "装完",
        "m3.nNewer": " 个插件有新版本",
        "m3.gateImmature": "→ 卡住的是 {pkg}（发布于 {pub}），要到 {ready} 才满 24 小时。这期间整个 profile 都不能安装/更新/卸载（跟你要更新的包无关）。",
        "m3.gateImmatureNoTime": "→ 卡住的是 {pkg}，它发布未满 24 小时。这期间整个 profile 都不能安装/更新/卸载。",
        "changes.placeholderNoRecord": "由 dsh-ui-tweaks 补位 · 该回合没有官方的改动记录",
        "changes.placeholderToolOff": "由 dsh-ui-tweaks 补位 · 显示编码工具视图已关闭",
        "changes.openReview": "打开本回合改动审查",
        "changes.viewDiff": "查看 ",
        "changes.diffSuffix": " 的逐行对比",
        "changes.editedFiles": "已编辑 ",
        "changes.filesSuffix": " 个文件",
        "changes.collapse": "收起",
        "changes.all": "全部 ",
        "changes.itemsSuffix": " 个",
        "changes.unalignedSuffix": "（片段内行号）",
        "detail.resortByTime": "按时间重新排序该工作区",
        "detail.total": "共 ",
        "detail.totalSuffix": " 个",
        "search.openSessionUnavailable": "打不开会话：当前 DSH 未提供 uiWorkspace.openSession。",
        "search.scope.changed": "会话范围已改，按 Enter 重新搜索。",
        "search.result.untitled": "（未命名会话）",
        "search.scope.loading": "会话：加载中…",
        "search.scope.allUnavailable": "会话：全部（列表不可用）",
        "search.scope.all": "会话：全部（{n}）▾",
        "search.scope.none": "会话：未选（0 / {n}）▾",
        "search.scope.selected": "会话：已选 {sel} / {n} ▾",
        "search.scope.title": "选择要搜索的会话（默认全选）",
        "search.pick.selected": "已选 {sel} / {n}",
        "search.picker.loading": "正在加载会话列表…",
        "search.picker.unavailable": "会话列表不可用：{msg}",
        "search.picker.empty": "没有可选的会话",
        "search.picker.untitled.title": "这个会话还没有标题（通常是还没用过的空白会话，官方侧栏里同样没有名字）",
        "search.error.network": "网络错误",
        "search.emptyKeyword": "请输入关键字",
        "search.maxKeyword": "关键字最多 {n} 个字符",
        "search.needSession": "请至少选择一个会话",
        "search.searchingMore": "正在继续搜索…",
        "search.searching": "正在搜索…",
        "search.unavailable": "搜索不可用：当前 DSH 未提供所需的会话查询能力（sessionQuery）。",
        "search.cancelled": "搜索已取消",
        "search.cancelled.period": "搜索已取消。",
        "search.failed": "搜索失败：{msg}",
        "search.unknownReason": "未知原因",
        "search.partialNoHit": "这一批没有命中，还有会话没搜完。",
        "search.noMatch": "没有找到匹配的会话。",
        "search.foundCount": "找到 {n} 条（已扫描 {scanned} / {total} 个会话）",
        "search.moreScanning": "还有会话没扫完，可继续搜索。",
        "search.readFailed": "{n} 个会话读取失败，结果可能不全。",
        "search.candidatesCapped": "候选会话太多，只取了前 {n} 个。",
        "search.timeout": "搜索超时，请重试。",
        "search.title": "全文会话搜索",
        "search.subtitle": "标题 + 已保存的正文（含思考与工具调用）· Enter 搜索 · Esc 关闭",
        "search.closeTitle": "关闭",
        "search.close.aria": "关闭搜索",
        "search.input.placeholder": "搜索标题和已保存的正文（含思考与工具调用）…",
        "search.input.aria": "全文会话搜索关键字",
        "search.submit": "搜索",
        "search.picker.selectAll": "全选",
        "search.more": "继续搜索",
        "search.scope.unavailablePrefix": "会话列表不可用：{msg}",
        "search.scope.unavailableSuffix": "；仍会搜索全部可搜索会话。",
        "search.empty.hint": "输入关键字，搜索所选会话的标题、已保存的正文（含思考与工具调用）。",
        "picker.selected.hint": "已选中：{name}，双击或点右下角确认",
        "picker.loading": "读取中…",
        "picker.hintFile": "单击文件选中，双击或点右下角确认",
        "picker.hintDir": "进入目录后点右下角确认",
        "m3.coolingHint": "冷静期中，安装时会自动豁免门禁",
        "m3.coolingNewer": "已选冷静期内的 {v}；最新版 {nv} 还在冷静期，装它会锁住整个 profile。",
        "m3.forceUpdate": "仍要更新",
        "m3.immatureOnlyHint": "只有未成熟版本 {v}（发布未满 24h），装它会触发门禁",
        "m3.channelFiltered": "已按 {ch} 渠道限制选版（DSH ≤ {cv}）；更高版本要求更新的 DSH。",
        "m3.channelStable": "stable",
        "m3.policyReady": "解除于 ",
        "m3.policyBlocked": "⚠ 整个 profile 被门禁卡住：以下包发布未满 24 小时，期间无法安装/更新/卸载（跟你要更新的包无关）：",
      },
      en: {
        "probe.hello": "Hello, i18n works",
        "probe.count": "{n} item(s) in total",
        "feature.inConversationFind.title": "Find in current session (Ctrl+F)",
        "feature.inConversationFind.hint": "Find text in the current conversation; scope has two modes. Turning it off restores the browser default Ctrl+F",
        "config.title": "UI Tweaks · Settings",
        "config.order.manualSort.title": "Manual sorting + pin current session",
        "config.order.manualSort.hint": "The official default sorts by update time and only becomes fully manual after you drag once. Enabled: everything switches to manual with running sessions on top. Disabled: no order is written and the official behavior is kept",
        "config.order.forkFollow.title": "Forked sessions follow parent",
        "config.order.forkFollow.hint": "A newly forked child session is placed below its parent",
        "config.ui.configOnTop.title": "Move config area on top",
        "config.ui.configOnTop.hint": "Moves this config area above the README and the component list",
        "config.ui.pluginListSort.title": "Sort plugin list alphabetically",
        "config.ui.pluginListSort.hint": "The installed list on the plugin management page is sorted by package name; display order only",
        "config.ui.hideSelfRow.title": "Hide the row matching the package name",
        "config.ui.hideSelfRow.hint": "On the plugin detail page, the entry in the components list that shares the package name is omitted (it is just the browser-half mount point, hidden only)",
        "config.group.injected.title": "Injected features (restart to take effect)",
        "config.group.injected.note": "These features are injected into the page at client startup; unloading them while running would break the UI, so they are folded here. Changes require a restart (refreshing the page is enough on web)",
        "config.feature.tablefix.title": "Wide tables",
        "config.feature.tablefix.hint": "Wide tables are pulled back into the content column with horizontal scrolling, so they no longer stretch the conversation area",
        "config.feature.scrollbar.title": "Custom conversation scrollbar",
        "config.feature.scrollbar.hint": "Left-side custom scrollbar; drag, track clicks and wheel behave like the native one",
        "config.feature.changes.title": "Change cards at turn end",
        "config.feature.changes.hint": "After a session is released, rebuild the official change card of this turn from the session log",
        "config.feature.reviewUnified.title": "Single-column change review",
        "config.feature.reviewUnified.hint": "The review page shows a single column by default; you can switch back to two columns",
        "config.feature.anim.title": "Animation fixes",
        "config.feature.anim.hint": "When the system disables animations, restores the UI animations that were cleared along with them",
        "config.feature.layoutMemory.title": "Window position & sidebar width memory",
        "config.feature.layoutMemory.hint": "Desktop remembers window position / size; a sidebar width you dragged is restored on the next launch",
        "config.feature.sidebarPins.title": "Sidebar More collapse memory",
        "config.feature.sidebarPins.hint": "Remembers which entries were folded into More and restores them on launch",
        "config.feature.expandAll.title": "Expand all sessions at once",
        "config.feature.expandAll.hint": "Shift+click or double-click Expand remaining N sessions to expand everything at once",
        "config.feature.updates.title": "Plugin update check",
        "config.feature.updates.hint": "Batch check and update buttons in the Installed list",
        "config.feature.pathPicker.title": "Path picker",
        "config.feature.pathPicker.hint": "Pick files / folders in the app and expose window.__DSHUIW_PICK__ to other plugins; the API is gone when disabled",
        "config.feature.handleHover.title": "Width handle hover follow",
        "config.feature.handleHover.hint": "When the pointer moves over the conversation width handle, the guide line follows it (official only follows after you start dragging)",
        "config.feature.globalSearchShortcut.title": "Ctrl+Shift+F full-text session search",
        "config.feature.globalSearchShortcut.hint": "Searches titles and saved content (including thinking and tool calls) of all normal sessions; the shortcut can be remapped in DSH keyboard shortcuts",
        "config.feature.ptcOpsPreset.title": "PTC mode (OPS) preset",
        "config.feature.ptcOpsPreset.hint": "On first launch writes the preset into the profile (official ptc tool surface + batch invocation guide); after that you manage it in the preset UI — deleting it keeps it deleted, and uninstalling this plugin has no effect",
        "config.feature.imeSelectionFix.title": "IME selection fix",
        "config.feature.imeSelectionFix.hint": "Type with a Chinese IME right after selecting text without swallowing characters after the selection (the editor no longer swaps the selection for a zero-width character at composition start; the browser replaces the selection natively)",
        /* Phase 2: Ctrl+F in-session find bar + path picker */
        "find.scope.title": "Loaded: only the currently rendered content. Load one page: at the first match or with no matches, click Previous (▲) to load one page up",
        "find.count.loading": "Loading history…",
        "find.count.loading.title": "Loading history back to the earliest match (only the part that is needed, not everything)",
        "find.count.error.title": "Find failed: {msg}",
        "find.count.format": "{cur} / {total}{cap}{suffix}",
        "find.count.error": "Load failed",
        "find.count.zero": "0 / 0",
        "find.count.zero.loaded": "0 / 0 (loaded)",
        "find.count.zero.loaded.title": "No matches in the loaded content; click Previous (▲) to load one page up",
        "find.count.noresult": "No results",
        "find.count.loaded.suffix": "(loaded)",
        "find.count.matches.title": "Matches in the loaded content; click Previous (▲) again at the first match to load one page up",
        "find.load.noSessionId": "Cannot get the current session id",
        "find.load.noApi": "sessions.binding().session.loadOlder is unavailable",
        "find.load.failed": "Load failed",
        "find.aria.root": "Find in current session",
        "find.input.placeholder": "Find in current session…",
        "find.input.aria": "Find keyword in current session",
        "find.prev.title": "Previous match (Shift+Enter)",
        "find.prev.aria": "Previous match",
        "find.next.title": "Next match (Enter)",
        "find.next.aria": "Next match",
        "find.scope.aria": "Find scope",
        "find.scope.loaded": "Loaded",
        "find.scope.page": "Load one page",
        "find.close.title": "Close (Esc)",
        "find.close.aria": "Close session find",
        "picker.title.dir": "Choose directory",
        "picker.title.file": "Choose file",
        "picker.title.exts": "(only {exts})",
        "picker.close.title": "Close",
        "picker.up": "↑ Up one level",
        "picker.path.aria": "Path",
        "picker.go": "Go to",
        "picker.cancel": "Cancel",
        "picker.choose.dir": "Choose this directory",
        "picker.choose.file": "Choose this file",
        "picker.empty.noMatch": "No matching files in this directory (showing only {exts})",
        "picker.empty.dir": "Empty directory",
        "picker.error.apiGone": "API unavailable (/api/ui-tweaks/list-dir): fully quit DSH and restart, then retry",
        "picker.error.http": "Failed to read directory: HTTP {status}{detail}",
        "picker.error.read": "Failed to read directory",
        "picker.error.oldHost": "The host is still an old version and does not know this API: fully quit DSH and restart, then retry",
        "m3.noListBundles": "pluginManager.listBundles unavailable",
        "m3.notOnRegistry": "Not on the registry (unpublished or locally linked)",
        "m3.profileNoHmr": "This profile applies changes only at startup (hot reload is off)",
        "m3.pkgElsewhere": "The package resolves to another directory, or replaces a bundled DSH package",
        "m3.touchesDsh": "The change touches a module DSH has already loaded",
        "m3.notManaged": "The change touches a plugin outside the plugin list",
        "m3.cannotConfirm": "Cannot confirm loaded plugins match the files on disk",
        "m3.needsRestart": "Some changes need a restart to take effect",
        "m3.inventoryUnavailable": "(plugin inventory unavailable)",
        "m3.pmNotReady": "remote.pluginManager is not ready; upgrade dsh or retry later",
        "m3.cannotReadVersion": ": cannot read the installed version",
        "m3.filesMissing": "Installation files missing (package.json unreadable)",
        "m3.localLink": "Declared as a local path in the profile; not compared against the registry",
        "m3.gitLink": "Installed from git/URL; not compared against the registry",
        "m3.inventoryFailed": "(failed to read the plugin inventory)",
        "m3.desktopOwned": "This profile is managed exclusively by the desktop app; install from there",
        "m3.badSpec": "Cannot parse the plugin address",
        "m3.unknownPlugin": "Unknown plugin",
        "m3.invalidSpec": "Invalid install spec",
        "m3.ambiguous": "Ambiguous target; cannot tell which package to install",
        "m3.notBundle": "Not a dsh bundle (no bundle patch)",
        "m3.notRemovable": "This package cannot be uninstalled",
        "m3.stopping": "The profile is stopping; retry shortly",
        "m3.inUse": "The plugin is in use and cannot be replaced",
        "m3.staleApproval": "Build-script approval is stale; approve again",
        "m3.incompatible": "Version is incompatible with the current dsh",
        "m3.pnpmFailed": "The install command failed (pnpm exited non-zero)",
        "m3.alreadyInstalled": "Already installed; DSH does not overwrite the same package",
        "m3.noResult": "The install request returned no result",
        "m3.none": "none",
        "m3.fail.network": "Not updated: cannot reach the registry; the plugin is untouched (not uninstalled)",
        "m3.fail.networkShort": "network unreachable",
        "m3.fail.noVersion": "Not updated: that version is not on the registry; the plugin is untouched (not uninstalled)",
        "m3.fail.noVersionShort": "target version does not exist",
        "m3.fail.noName": "Not updated: missing plugin name; the plugin is untouched (not uninstalled)",
        "m3.fail.registryDown": "Not updated: the registry is temporarily unavailable; the plugin is untouched (not uninstalled)",
        "m3.registryReturned": "registry returned ",
        "m3.fail.noDownload": "Not updated: cannot download the package; the plugin is untouched (not uninstalled)",
        "m3.downloadFailed": "package download failed (HTTP ",
        "m3.fail.badPackage": "Not updated: incomplete package info; the plugin is untouched (not uninstalled)",
        "m3.fail.unconfirmed": "Not updated: could not confirm the new version is available; the plugin is untouched (not uninstalled)",
        "m3.rejectedIncompatible": "This version is incompatible with the local dsh and was rejected by the installer",
        "m3.badArgs": "Invalid install arguments",
        "m3.cannotUpdateNoRemove": "This plugin cannot be uninstalled, so it cannot be updated",
        "m3.uninstallInUse": "The plugin is in use; the installer refused to uninstall it",
        "m3.unknownToInstaller": "The installer does not recognize this plugin; click Recheck to confirm the list",
        "m3.installerFailed": "The installer failed",
        "m3.approvalExpired": "The previous install approval expired; retry",
        "m3.ambiguousChange": "This dependency change does not name a single plugin; click Recheck to confirm",
        "m3.pmUnavailable": "remote.pluginManager unavailable",
        "m3.pnpmRunning": "pnpm is still running (",
        "m3.rollingBack": "Rolling back to ",
        "m3.rollbackFailed": "; rollback also failed (",
        "m3.reinstallManually": "), reinstall manually: ",
        "m3.rolledBackTo": "; the plugin was rolled back to ",
        "m3.rollbackFailManual": "; rollback failed, reinstall manually: ",
        "m3.rollbackNotDone": "; could not roll back, reinstall manually: ",
        "m3.uninstalledMidway": "; the plugin was uninstalled mid-way, reinstall manually: ",
        "m3.timeoutConfirming": "Update timed out; checking whether ",
        "m3.stillListed": "; the plugin is still listed, click Recheck to confirm the version",
        "m3.autoRollbackFailed": "; automatic rollback failed (",
        "m3.autoRestored": "; automatically reinstalled ",
        "m3.recheckFailed": "; recheck/rollback failed, confirm manually and reinstall: ",
        "m3.undecidable": "The install returned no decidable result",
        "m3.cancelled": "Cancelled",
        "m3.superseded": "Superseded by another install; retry",
        "m3.unknownResult": "The install returned an unrecognized result (application=",
        "m3.cannotRecover": ", and could not recover; click Recheck to confirm",
        "m3.requestGone": "; the request is no longer active, result unknown, click Recheck to confirm",
        "m3.restoreFailed": "; restoring the result failed, click Recheck to confirm",
        "m3.updatingRemoveFirst": "Updating: removing the old version, then installing ",
        "m3.needUninstall": "; this plugin must be uninstalled before updating, but the uninstall was refused (",
        "m3.autoReinstalled": "; automatically reinstalled the old version ",
        "m3.reinstalledOk": " and the plugin is still usable",
        "m3.oldVersion": "; the old version ",
        "m3.reinstallFailed": " could not be reinstalled either, install again from Add plugin: ",
        "m3.installRequestFailed": "Install request failed: ",
        "m3.effectiveAfterRestart": "Takes effect after restart: ",
        "m3.updateFailed": "Update failed",
        "m3.versionUnchanged": "Installed but the version did not change: the registry and pnpm may resolve differently (e.g. a mirror is configured)",
        "m3.cannotReadBack": "Could not read the version back; click Recheck",
        "m3.noSetBundleEnabled": "This dsh version's plugin manager has no setBundleEnabled; enable these plugins on the official plugin page.",
        "m3.tryAgain": "; you can click again.",
        "m3.cancelling": "Cancelling…",
        "m3.cancelUnavailable": "Cancel service unavailable; still waiting for it to finish",
        "m3.tooLate": "Already in the apply stage; cannot cancel, waiting for it to finish",
        "m3.noLongerRunning": "The request is no longer running; waiting for the result",
        "m3.cancelFailed": "Cancel request failed: ",
        "m3.stillWaiting": "; still waiting for it to finish",
        "m3.copied": "Copied",
        "m3.copyCommand": "Copy command",
        "m3.copyFailed": "Copy failed, select manually",
        "m3.comparing": "Comparing",
        "m3.upToDate": "Up to date",
        "m3.hasNewer": "Update available",
        "m3.versionMismatch": "Version mismatch",
        "m3.checkFailed": "Check failed",
        "m3.localLinked": "Local link",
        "m3.repoDirect": "Repo install",
        "m3.cannotCompare": "Cannot compare",
        "m3.waitingUpdate": "Waiting to update",
        "m3.updating": "Updating",
        "m3.deferred": "Deferred",
        "m3.unconfirmed": "Unconfirmed",
        "m3.manualUpdate": "Manual update",
        "m3.needHigherDsh": "Requires a newer DSH",
        "m3.needDsh": "Requires DSH ",
        "m3.afterRestart": "After restart",
        "m3.localDirect": "Local install",
        "m3.gitDirect": "Git/URL install",
        "m3.noInstalledVersion": "Inventory gave no installed version",
        "m3.notCompared": "Not compared yet",
        "m3.enabling": "Enabling…",
        "m3.enablingUpdated": "Enabling updated ",
        "m3.readingInventory": "Reading the plugin inventory…",
        "m3.clickRecheck": "Click Recheck above to start comparing",
        "m3.restartClient": "Restart the client",
        "m3.restartDshRefresh": "Restart dsh and refresh the page",
        "m3.title": "Plugin update check",
        "m3.selfNewer": "This plugin has an update and needs a manual update",
        "m3.checking": "Checking…",
        "m3.refresh": "Refresh",
        "m3.restartHint": "Restart dsh to apply the updated plugins; on desktop it quits first and the client shows a restart dialog",
        "m3.restartNow": "Restart dsh",
        "m3.restartNowTitle": "Restart dsh to apply the updated plugins",
        "m3.restart": "Restart",
        "m3.fail.install": "Install failed",
        "m3.fail.kind": "Category: ",
        "m3.fail.exitCode": "pnpm exit code ",
        "m3.fail.output": "Output: ",
        "m3.fail.logPath": "Log: ",
        "m3.fail.approveHint": " (approve on the official plugin page and retry)",
        "m3.fail.failedAt": "Failed at: ",
        "m3.restartDsh": "Restart dsh",
        "m3.relaunchHelperFailed": "The relaunch plan could have worked, but the helper did not start",
        "m3.registryTimeout": "registry request timed out (",
        "m3.registryTimeout2": " s, source ",
        "m3.inventoryError": "Plugin inventory error ",
        "m3.alreadyInProfile": "This package name is already in the profile dependencies",
        "m3.removeThenInstall": "removeBundle then installBundle",
        "m3.removeInstallArrow": "Uninstall → install",
        "m3.didUninstall": "actually uninstalled",
        "m3.uninstallRefused": "uninstall refused",
        "m3.rolledBack": "rolled back",
        "m3.stillNeedRemove": "still needs uninstall",
        "m3.log": "Log ",
        "m3.updateTimeout": "Update timed out (",
        "m3.have": "So ",
        "m3.pinWhereDropped": "Pinned where dropped; never follows again",
        "m3.pinOnceDragged": "Once dragged, never follows the button or scrolling",
        "m3.afterRestart2": "After restart",
        "m3.selfManual": "self=manual update",
        "m3.manualUpdateSpan": ">Manual update</span>",
        "m3.updatedN": "Updated ",
        "m3.selfUpdateTitle": "This plugin cannot self-update from the panel: updating uninstalls itself and aborts the install. Click to view the manual update command",
        "m3.fail.pendingBuilds": "Build scripts awaiting approval: ",
        "m3.manualUpdateSpan": "Manual update",
        "m3.autoReviewWarning": "⚠ A session is using \"auto review\": installing or updating plugins easily fails and tool calls may be blocked. Switch to \"modify in workspace\" first, then switch back.",
        "m3.updatedN2": " plugin(s), ",
        "m3.updatedN3": " need a restart to take effect",
        "m3.plugins": " plugin(s)",
        "m3.updateAll": "Update all",
        "m3.pathNote1": "Replace &lt;client install dir&gt; in the command with the actual path; after restarting the client the full path is filled in automatically.",
        "m3.copyCommand": "Copy command",
        "m3.takeEffect": " to take effect.",
        "m3.nNewerSelf": " plugin(s) have updates; this plugin needs a manual update",
        "m3.title": "Plugin updates",
        "m3.updating": "Updating",
        "m3.recheckTitle": "Re-read the plugin inventory and compare against the registry",
        "m3.recheck": "Recheck",
        "m3.thirdPartyOnly": "Official @deepseek-ai/ connector packages are checked too; if an update fails, install it from the official plugin page.",
        "m3.titleShort": "Plugin updates",
        "m3.updateTimeout2": " minutes without finishing); result unknown, click Recheck to confirm",
        "m3.pnpmMin": " minutes, last output ",
        "m3.pnpmSec": " s ago); relinking dozens of packages can take over 5 minutes, please wait",
        "m3.checkingRollback": " is still there and rolling back…",
        "m3.enableFailedCount": " failed to enable: ",
        "m3.updatedActive": " plugin(s) updated and active",
        "m3.stillDisabled": " still disabled",
        "m3.pathNote2": "The paths in the command are generated from your client's install location.",
        "m3.selfUpdateNote": "This plugin cannot self-update from the panel: updating uninstalls itself, aborting the panel before the second step. Run the command below in a terminal instead (no need to uninstall anything first).",
        "m3.afterInstall": "After installing, ",
        "m3.nNewer": " plugin(s) have updates",
        "m3.gateImmature": "→ Blocked by {pkg} (published {pub}); it needs 24h, until {ready}. Until then the whole profile cannot install, update, or remove anything (unrelated to the package you are updating).",
        "m3.gateImmatureNoTime": "→ Blocked by {pkg}, published less than 24h ago. Until then the whole profile cannot install, update, or remove anything.",
        "changes.placeholderNoRecord": "Filled in by dsh-ui-tweaks · no official change record for this turn",
        "changes.placeholderToolOff": "Filled in by dsh-ui-tweaks · the coding tool view is off",
        "changes.openReview": "Open this turn's change review",
        "changes.viewDiff": "View ",
        "changes.diffSuffix": "'s line-by-line diff",
        "changes.editedFiles": "Edited ",
        "changes.filesSuffix": " file(s)",
        "changes.collapse": "Collapse",
        "changes.all": "All ",
        "changes.itemsSuffix": " item(s)",
        "changes.unalignedSuffix": "(line numbers within the fragment)",
        "detail.resortByTime": "Re-sort this workspace by time",
        "detail.total": "Total ",
        "detail.totalSuffix": " item(s)",
        "search.openSessionUnavailable": "Cannot open the session: this DSH version does not provide uiWorkspace.openSession.",
        "search.scope.changed": "Session scope changed; press Enter to search again.",
        "search.result.untitled": "(untitled session)",
        "search.scope.loading": "Sessions: loading…",
        "search.scope.allUnavailable": "Sessions: all (list unavailable)",
        "search.scope.all": "Sessions: all ({n}) ▾",
        "search.scope.none": "Sessions: none (0 / {n}) ▾",
        "search.scope.selected": "Sessions: {sel} / {n} selected ▾",
        "search.scope.title": "Choose sessions to search (all selected by default)",
        "search.pick.selected": "{sel} / {n} selected",
        "search.picker.loading": "Loading sessions…",
        "search.picker.unavailable": "Session list unavailable: {msg}",
        "search.picker.empty": "No sessions to choose",
        "search.picker.untitled.title": "This session has no title yet (usually an unused blank session; the official sidebar shows it unnamed too)",
        "search.error.network": "Network error",
        "search.emptyKeyword": "Enter a keyword",
        "search.maxKeyword": "At most {n} characters",
        "search.needSession": "Select at least one session",
        "search.searchingMore": "Searching more…",
        "search.searching": "Searching…",
        "search.unavailable": "Search unavailable: this DSH build does not provide the session query capability (sessionQuery).",
        "search.cancelled": "Search cancelled",
        "search.cancelled.period": "Search cancelled.",
        "search.failed": "Search failed: {msg}",
        "search.unknownReason": "unknown reason",
        "search.partialNoHit": "No hits in this batch; some sessions are not fully searched yet.",
        "search.noMatch": "No matching sessions found.",
        "search.foundCount": "Found {n} result(s) ({scanned} / {total} sessions scanned)",
        "search.moreScanning": "Some sessions are not fully scanned; search more.",
        "search.readFailed": "{n} session(s) failed to read; results may be incomplete.",
        "search.candidatesCapped": "Too many candidate sessions; only the first {n} were taken.",
        "search.timeout": "Search timed out; please retry.",
        "search.title": "Full-text session search",
        "search.subtitle": "Titles + saved content (incl. thinking and tool calls) · Enter to search · Esc to close",
        "search.closeTitle": "Close",
        "search.close.aria": "Close search",
        "search.input.placeholder": "Search titles and saved content (incl. thinking and tool calls)…",
        "search.input.aria": "Full-text session search keyword",
        "search.submit": "Search",
        "search.picker.selectAll": "Select all",
        "search.more": "Search more",
        "search.scope.unavailablePrefix": "Session list unavailable: {msg}",
        "search.scope.unavailableSuffix": "; will still search all searchable sessions.",
        "search.empty.hint": "Enter a keyword to search the selected sessions' titles and saved content (incl. thinking and tool calls).",
        "picker.selected.hint": "Selected: {name}. Double-click or click Confirm at bottom-right.",
        "picker.loading": "Loading…",
        "picker.hintFile": "Click to select, double-click or click Confirm at bottom-right.",
        "picker.hintDir": "Open the directory, then click Confirm at bottom-right.",
        "m3.coolingHint": "Cooling down: installing will automatically exempt this version from the release-age gate",
        "m3.coolingNewer": "Picked {v} (past the cooldown); newest {nv} is still cooling down and installing it would lock the whole profile.",
        "m3.forceUpdate": "Update anyway",
        "m3.immatureOnlyHint": "Only an immature version {v} exists (under 24h old); installing it trips the release-age gate",
        "m3.channelFiltered": "Picked for the {ch} channel (DSH ≤ {cv}); newer versions need a newer DSH.",
        "m3.channelStable": "stable",
        "m3.policyReady": "clears ",
        "m3.policyBlocked": "⚠ Whole profile blocked by the release-age gate: the packages below are younger than 24h, so nothing can be installed, updated, or removed until they clear (unrelated to the update you want):",
      }
    };

    /* 取词：T 未就绪 → 返回 fallback（原中文串）；T 返回 key 本身（缺词）→ 也返回 fallback */
    function tr(key, fallback, params) {
      if (!T) { return fallback; }
      var out = null;
      try { out = T(key, params || {}); } catch (e) { out = null; }
      if (out === null || out === undefined || out === key) { return fallback; }
      return out;
    }

    /* 语言切换：官方会 emit locale/change + 通知 subscribe；命令式 DOM 模块需自己重画 */
    function onLocaleChange() {
      for (var i = 0; i < localeRerenderers.length; i++) {
        try { localeRerenderers[i](); } catch (e) {}
      }
    }

    /* locale 服务只在 apply(ctx) 里拿得到 ctx：挂载点必须在所有模块 guard 之前调用 */
    function initLocaleSkeleton(ctx) {
      ctx.inject(["locale"], function (scope) {
        var locale = null;
        try { locale = (scope && scope.locale) || null; } catch (e0) { locale = null; }
        if (!locale || typeof locale.register !== "function") {
          try { console.warn("[dsh-ui-tweaks] locale 服务不可用，界面保持中文"); } catch (e1) {}
          return;
        }
        /* 注册词典：zh / en 各一套 */
        try {
          ctx.effect(function () {
            return locale.register(LOCALE_NS, DICT);
          }, "ui-tweaks: dictionaries");
        } catch (e2) {
          try { console.warn("[dsh-ui-tweaks] locale.register 失败:", e2); } catch (e3) {}
          return;
        }
        try { T = locale.bind(LOCALE_NS); } catch (e4) { T = null; }
        try {
          var snap = locale.getSnapshot ? locale.getSnapshot() : null;
          activeLocale = snap && snap.active ? String(snap.active) : "";
        } catch (e5) {}
        if (typeof locale.subscribe === "function") {
          try {
            ctx.effect(function () {
              return locale.subscribe(function () {
                try {
                  var s2 = locale.getSnapshot ? locale.getSnapshot() : null;
                  activeLocale = s2 && s2.active ? String(s2.active) : "";
                } catch (e6) {}
                onLocaleChange();
              });
            }, "ui-tweaks: locale subscribe");
          } catch (e7) {}
        }
      });
    }

    /* 自检：排查 locale 链路时读 window.__dshuiw.localeProbe() */
    try {
      var dbgLoc = window.__dshuiw || (window.__dshuiw = {});
      dbgLoc.localeProbe = function () {
        return {
          hasT: !!T,
          active: activeLocale,
          hello: tr("probe.hello", "<fallback>"),
          count: tr("probe.count", "<fallback>", { n: 5 }),
          rerenderers: localeRerenderers.length,
          dictKeys: DICT && DICT.zh ? Object.keys(DICT.zh).length : 0
        };
      };
    } catch (eDbg) {}

    function apply(ctx) {
      try { window.__DSHUIW_BUILD__ = BUILD; } catch (e) {}
      /* i18n 骨架必须在所有模块挂载之前完成注册（locale 服务不可用时 tr() 自动回退中文） */
      try { initLocaleSkeleton(ctx); } catch (eLocale0) {}
      /* 功能开关在启动时判定：关掉的模块直接不安装（下次启动生效） */
      if (featureOn("imeSelectionFix")) { guard("ime-selection-fix", installImeSelectionFix); }
      if (featureOn("expandAll")) { guard("expand-all", installExpandAll); }
      guard("detail-order", installDetailOrder);
      /* 路径选择器：默认开，关掉后 window.__DSHUIW_PICK__ 不安装（改动后需重启） */
      if (featureOn("pathPicker")) {
        guard("path-picker", function () {
          var offPicker = installPathPicker();
          if (typeof offPicker === "function") { onDispose(offPicker); }
        });
      }
      if (featureOn("handleHover")) { guard("width-handle-hover", installWidthHandleHover); }
      if (featureOn("globalSearchShortcut")) { guard("global-search-shortcut", function () { installGlobalSearchShortcut(ctx); }); }
      if (featureOn("inConversationFind")) {
        var findErr = guard("in-conversation-find", function () { installFindInSession(ctx); return null; });
        /* guard 把异常吞成 console.warn，用户看不到 —— 把结果暴露到 window，
           方便自查「Ctrl+F 没反应」是不是模块根本没装上。 */
        try {
          window.__dshuiw = window.__dshuiw || {};
          window.__dshuiw.findInstalled = !findErr;
        } catch (eFind) {}
      }
      guard("config-panel", function () { installConfigPanel(ctx); });
      if (featureOn("tablefix")) { guard("tablefix", installTableWidthFix); }
      if (featureOn("scrollbar")) { guard("scrollbar", installLeftScrollbar); }
      if (featureOn("updates")) { guard("updates", function () { installPluginUpdates(ctx); }); }
      if (featureOn("anim")) { guard("anim", installAnimationFix); }
      if (featureOn("reviewUnified")) { guard("review-unified", installReviewUnified); }
      if (featureOn("layoutMemory")) { guard("layout-memory", installLayoutMemory); }
      if (featureOn("sidebarPins")) { guard("sidebar-pins", installSidebarPins); }
      if (featureOn("changes")) { guard("changes", function () { ctx.inject(["uiConversation", "slots"], function (s) { installChangesCard(s, ctx); }); }); }
      guard("fork-order", function () {
        /* uiWorkspace 是 ui-workspace 插件提供的服务：必须通过 inject 声明才会注入，
           直接 ctx.get("uiWorkspace") 拿不到（真机 uiWorkspace=false） */
        try {
          ctx.inject(["uiSession"], function (s) {
            try { uiSessionService = (s && s.uiSession) || uiSessionService; } catch (e) {}
          });
        } catch (eS0) {}
        try {
          ctx.inject(["uiWorkspace"], function (s) {
            try {
              uiWorkspaceService = (s && s.uiWorkspace) || uiWorkspaceService;
              var v = uiWorkspaceService && uiWorkspaceService.view;
              console.info("[dsh-ui-tweaks:" + BUILD + "] fork-order · uiWorkspace 已注入 · viewKeys=" +
                (v ? Object.keys(v).join("/") : "-") +
                " · setSessionOrder=" + !!(v && typeof v.setSessionOrder === "function"));
            } catch (e) {}
          });
        } catch (eW) {}
        ctx.inject(["sessions", "workspaces"], function (scoped) { installForkOrdering(scoped, ctx); });
      });
      /* 统一卸载：插件被 HMR 重载/停用时，停掉旧实例的定时器、观察器与全局包装 */
      try {
        if (ctx && typeof ctx.effect === "function") {
          ctx.effect(function () {
            return function () {
              for (var i = 0; i < disposers.length; i++) {
                try { disposers[i](); } catch (e) {}
              }
              disposers.length = 0;
            };
          });
        }
      } catch (e) {}
    }

    module.exports = { name: "ui-tweaks", apply: apply, inject: ["remote", "remote.pluginManager", "remote.pluginInventory"] };
    return module.exports;
  }
});
