/* 双色球 Web —— 前端逻辑
 *
 * 数据来源（优先级从高到低）：
 *   1. static/data/*.json —— 预计算静态文件（由 ssq.export_static 生成，
 *      GitHub Actions 每期开奖后自动更新并提交到 git），GitHub Pages 上同样可用；
 *   2. /api/* —— 本地 python3 ssq_web.py 启动时的后端接口（兜底）。
 *
 * 号码推荐在浏览器端用 weights.json 中的基础得分完成，
 * 与后端 score_weights 模型一致（随机项在每次生成时加入）。
 */

const $ = (id) => document.getElementById(id);

/** 是否部署在 GitHub Pages（静态托管，无后端，数据由 Actions 更新） */
const IS_PAGES = location.hostname.endsWith("github.io");

/** 两位数字格式化 */
const pad = (n) => String(n).padStart(2, "0");

if (IS_PAGES) {
  const btn = $("btnUpdate");
  btn.style.display = "none";
  const note = document.createElement("span");
  note.className = "status";
  note.textContent = "数据由 GitHub Actions 在开奖日自动更新";
  btn.parentNode.appendChild(note);
}

/** 按频率生成红/蓝球热力背景（inline CSS 变量） */
function heatStyle(freq, max, isRed) {
  const t = max > 0 ? freq / max : 0;
  let c1, c2;
  if (isRed) {
    c1 = t > 0.6 ? "#ff8a7a" : t > 0.3 ? "#ffc0b8" : "#ffe3df";
    c2 = t > 0.6 ? "#e60012" : t > 0.3 ? "#f0524a" : "#ff9d94";
  } else {
    c1 = t > 0.6 ? "#7aa5ff" : t > 0.3 ? "#b3ccff" : "#dfeaff";
    c2 = t > 0.6 ? "#1e50a2" : t > 0.3 ? "#4a79c4" : "#8fb0e8";
  }
  const text = t > 0.3 ? "#fff" : "#555";
  return `--c1:${c1};--c2:${c2};color:${text}`;
}

/** 渲染单个号码球 */
function ballEl(num, cls = "", style = "") {
  const el = document.createElement("span");
  el.className = `ball ${cls}`;
  el.textContent = pad(num);
  if (style) el.style.cssText = style;
  return el;
}

/** 获取统计数据的静态文件优先，后端接口兜底 */
async function fetchStats(win) {
  try {
    const r = await fetch(`data/stats_${win}.json`);
    if (r.ok) return await r.json();
  } catch (e) { /* 静态文件不存在时走后端 */ }
  const r = await fetch(`/api/stats?window=${win}`);
  if (!r.ok) throw new Error("HTTP " + r.status);
  return r.json();
}

/** 加载并渲染统计数据（切换窗口时只读取对应的静态 JSON 文件） */
async function loadStats() {
  const windowSize = $("window").value;
  $("status").textContent = "统计数据加载中…";
  try {
    const s = await fetchStats(windowSize);

    $("dataRange").textContent =
      `共 ${s.total} 期历史数据（${s.range[0]} ~ ${s.range[1]}），开奖结果来自中国福彩官网`;
    $("windowLabel").textContent = `（第 ${s.window_range[0]} ~ ${s.window_range[1]} 期）`;

    renderTags($("hotRed"), s.hot_red, "hot");
    renderTags($("coldRed"), s.cold_red, "cold");
    renderTags($("hotBlue"), s.hot_blue, "hot");
    renderTags($("coldBlue"), s.cold_blue, "cold");

    $("omitRed").innerHTML = s.omit_red
      .map(([n, v]) => `<span class="tag hot">${pad(n)} 遗漏${v}</span>`).join("");
    $("omitBlue").innerHTML = s.omit_blue
      .map(([n, v]) => `<span class="tag cold">${pad(n)} 遗漏${v}</span>`).join("");

    renderOddEven(s.odd_even);
    renderHeat(s);
    renderRecent(s.recent);

    $("status").textContent = "";
    loadDataInfo();
  } catch (err) {
    $("status").innerHTML = "统计数据加载失败：" + err.message +
      "<br>💡 本地运行请使用 <code>python3 ssq_web.py</code> 并访问 " +
      "<code>http://127.0.0.1:8000</code>，不要直接双击打开 html 文件。";
  }
}

/** 读取数据生成时间并附加到数据概况后（info.json 不可用时静默忽略） */
async function loadDataInfo() {
  try {
    const r = await fetch("data/info.json");
    if (!r.ok) return;
    const info = await r.json();
    if (info.generated_at) {
      $("dataRange").textContent += `，数据更新于 ${info.generated_at.replace("T", " ")}`;
    }
  } catch (e) { /* 忽略 */ }
}

function renderTags(container, pairs, cls) {
  container.innerHTML = "";
  pairs.forEach(([n, c]) => {
    const tag = document.createElement("span");
    tag.className = `tag ${cls}`;
    tag.textContent = `${pad(n)} × ${c}`;
    container.appendChild(tag);
  });
}

function renderOddEven(oe) {
  const total = oe.odd + oe.even + oe.balanced || 1;
  const pct = (v) => ((v / total) * 100).toFixed(1) + "%";
  $("oddEvenBar").innerHTML =
    `<span class="b-odd" style="width:${pct(oe.odd)}">奇多 ${oe.odd}</span>` +
    `<span class="b-balance" style="width:${pct(oe.balanced)}">均衡 ${oe.balanced}</span>` +
    `<span class="b-even" style="width:${pct(oe.even)}">偶多 ${oe.even}</span>`;
  $("oddEvenLegend").textContent = "统计期内红球奇偶形态占比";
}

function renderHeat(s) {
  const redMax = Math.max(...Object.values(s.red_freq), 1);
  const blueMax = Math.max(...Object.values(s.blue_freq), 1);

  const redGrid = $("redGrid");
  redGrid.innerHTML = "";
  for (let n = 1; n <= 33; n++) {
    const f = s.red_freq[n] || 0;
    const el = ballEl(n, "heat-red", heatStyle(f, redMax, true));
    el.title = `出现 ${f} 次，当前遗漏 ${s.red_omit[n]} 期`;
    redGrid.appendChild(el);
  }

  const blueGrid = $("blueGrid");
  blueGrid.innerHTML = "";
  for (let n = 1; n <= 16; n++) {
    const f = s.blue_freq[n] || 0;
    const el = ballEl(n, "heat-blue", heatStyle(f, blueMax, false));
    el.title = `出现 ${f} 次，当前遗漏 ${s.blue_omit[n]} 期`;
    blueGrid.appendChild(el);
  }
}

function renderRecent(recent) {
  const tbody = $("recentBody");
  tbody.innerHTML = "";
  [...recent].reverse().forEach((d) => {
    const tr = document.createElement("tr");
    const reds = d.red.map((n) => `<span class="ball small red">${pad(n)}</span>`).join("");
    tr.innerHTML =
      `<td>${d.issue}</td><td>${d.date}</td>` +
      `<td>${reds}</td><td><span class="ball small blue">${pad(d.blue)}</span></td>`;
    tbody.appendChild(tr);
  });
}

/* ---------------- 号码推荐（客户端实现，与后端模型一致） ---------------- */

let weightsCache = null;

/** 读取推荐基础得分（静态文件优先，后端兜底由 genPicks 处理） */
async function getWeights() {
  if (weightsCache) return weightsCache;
  try {
    const r = await fetch("data/weights.json");
    if (r.ok) {
      weightsCache = await r.json();
      return weightsCache;
    }
  } catch (e) { /* 忽略，走后端接口 */ }
  return null;
}

/** 在基础得分上加入随机扰动（对应后端 score_weights 的随机项，每次生成时重新扰动） */
function jitterPool(entries) {
  return entries.map(([n, w]) => [n, w + 0.2 * Math.random()]);
}

/** 按权重不放回抽取 k 个号码（轮盘赌算法） */
function weightedPick(pool, k) {
  const p = pool.slice();
  const out = [];
  for (let i = 0; i < k; i++) {
    const total = p.reduce((s, e) => s + e[1], 0);
    let r = Math.random() * total;
    let acc = 0;
    let hit = -1;
    for (let j = 0; j < p.length; j++) {
      acc += p[j][1];
      if (r <= acc) {
        hit = j;
        break;
      }
    }
    if (hit < 0) hit = p.length - 1;   // 浮点边界兜底
    out.push(p[hit][0]);
    p.splice(hit, 1);
  }
  return out.sort((a, b) => a - b);
}

/** 结构过滤：与历史形态保持大体一致（移植自后端 structurally_sane） */
function structurallySane(reds) {
  const odd = reds.filter((n) => n % 2).length;
  if (odd === 0 || odd === 6) return false;              // 全奇/全偶
  const sum = reds.reduce((s, n) => s + n, 0);
  if (sum < 60 || sum > 130) return false;               // 和值极端
  let consecutive = 0;
  for (let i = 1; i < reds.length; i++) {
    if (reds[i] - reds[i - 1] === 1) consecutive++;
  }
  return consecutive < 3;                                 // 3 组以上连号
}

let lastPicks = [];

function renderPicks(picks) {
  lastPicks = picks;
  const box = $("picks");
  box.innerHTML = "";
  picks.forEach((p, i) => {
    const row = document.createElement("div");
    row.className = "pick";
    const idx = document.createElement("span");
    idx.className = "idx";
    idx.textContent = pad(i + 1);
    row.appendChild(idx);
    p.reds.forEach((n) => row.appendChild(ballEl(n, "red")));
    const plus = document.createElement("span");
    plus.className = "plus";
    plus.textContent = "+";
    row.appendChild(plus);
    row.appendChild(ballEl(p.blue, "blue"));
    box.appendChild(row);
  });
  $("recSection").hidden = false;
  $("recSection").scrollIntoView({ behavior: "smooth", block: "nearest" });
}

/** 生成推荐号码：优先客户端用静态权重计算，失败时回退后端接口 */
async function genPicks() {
  const btn = $("btnRecommend");
  btn.disabled = true;
  $("status").textContent = "正在计算推荐号码…";
  try {
    const w = await getWeights();
    if (w) {
      const seen = new Set();
      const picks = [];
      let attempts = 0;
      while (picks.length < 10 && attempts < 5000) {
        attempts++;
        // 每组抽取前重新加入随机扰动，保证组间多样性（与后端 recommend 一致）
        const redPool = jitterPool(w.red);
        const reds = weightedPick(redPool, 6);
        const key = reds.join(",");
        if (seen.has(key) || !structurallySane(reds)) continue;
        seen.add(key);
        picks.push({ reds, blue: weightedPick(jitterPool(w.blue), 1)[0] });
      }
      renderPicks(picks);
      $("status").textContent = "";
    } else {
      const res = await fetch("/api/recommend?n=10");
      if (!res.ok) throw new Error("HTTP " + res.status);
      const data = await res.json();
      renderPicks(data.picks);
      $("status").textContent = "";
    }
  } catch (err) {
    $("status").textContent = "推荐生成失败：" + err.message +
      "（请先确认服务已启动：python3 ssq_web.py）";
  } finally {
    btn.disabled = false;
  }
}

/** 联网更新数据（仅本地后端模式可用；Pages 由 GitHub Actions 自动更新） */
async function updateData() {
  const btn = $("btnUpdate");
  btn.disabled = true;
  $("status").textContent = "正在从福彩官网更新数据，请稍候…";
  try {
    const res = await fetch("/api/update", { method: "POST" });
    const data = await res.json();
    $("status").textContent = data.message;
    if (data.ok) {
      weightsCache = null;   // 权重更新后清除缓存
      await loadStats();
    }
  } catch (err) {
    $("status").textContent = "更新失败：" + err.message;
  } finally {
    btn.disabled = false;
  }
}

/** 一键复制全部推荐号码（剪贴板 API 不可用时降级为 execCommand） */
async function copyPicks() {
  if (!lastPicks.length) return;
  const lines = lastPicks.map((p, i) =>
    `${pad(i + 1)}. 红球 ${p.reds.map(pad).join(" ")} + 蓝球 ${pad(p.blue)}`);
  const text = "双色球推荐号码（仅供娱乐参考，不构成投注建议）\n" + lines.join("\n");
  try {
    await navigator.clipboard.writeText(text);
  } catch (e) {
    const ta = document.createElement("textarea");
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    document.execCommand("copy");
    ta.remove();
  }
  $("status").textContent = "✅ 已复制 10 组号码到剪贴板";
}

/* ---------------- 历史回测（模型 vs 纯随机基线） ---------------- */

/** 读取回测结果（静态文件优先，本地后端兜底） */
async function fetchBacktest(win) {
  try {
    const r = await fetch(`data/backtest_${win}.json`);
    if (r.ok) return await r.json();
  } catch (e) { /* 静态文件不存在时走后端 */ }
  const r = await fetch(`/api/backtest?window=${win}`);
  if (!r.ok) throw new Error("HTTP " + r.status);
  return r.json();
}

/** 渲染回测单元格：均值 ± 波动 · 蓝球命中率 */
function btCell(s) {
  return `${s.avg_red_hits}红 <small>±${s.std_red_hits} · 蓝 ${Math.round(s.blue_any_rate * 100)}%</small>`;
}

async function loadBacktest() {
  const win = $("btWindow").value;
  try {
    const bt = await fetchBacktest(win);
    const ms = bt.summary.model, rs = bt.summary.random;
    $("btLabel").textContent =
      `（第 ${bt.range[0]} ~ ${bt.range[1]} 期，每期 ${bt.trials} 次抽样 × ${bt.count} 组取平均）`;
    $("btAvg").innerHTML = `模型 <b>${ms.avg_red_hits}</b> 个<small> vs 随机 ${rs.avg_red_hits} 个（±${ms.std_red_hits} / ±${rs.std_red_hits}）</small>`;
    $("btMax").innerHTML = `模型 <b>${ms.max_red_hits}</b> 个<small> vs 随机 ${rs.max_red_hits} 个</small>`;
    $("btBlue").innerHTML = `模型 <b>${Math.round(ms.blue_any_rate * 100)}%</b><small> vs 随机 ${Math.round(rs.blue_any_rate * 100)}%</small>`;

    const tbody = $("btBody");
    tbody.innerHTML = "";
    [...bt.draws].reverse().forEach((r) => {
      const tr = document.createElement("tr");
      const actual = r.actual.red.map((n) => `<span class="ball small red">${pad(n)}</span>`).join("") +
        `<span class="ball small blue">${pad(r.actual.blue)}</span>`;
      tr.innerHTML = `<td>${r.issue}</td><td>${actual}</td>` +
        `<td>${btCell(r.model)}</td><td>${btCell(r.random)}</td>`;
      tbody.appendChild(tr);
    });
  } catch (e) { /* 回测数据不可用时静默（不影响主功能） */ }
}

/* ---------------- 中奖查询 ---------------- */

/** 双色球奖级表（与后端 ssq.PRIZE_TABLE 一致）："红命中数-蓝是否命中" → [奖项, 奖金说明] */
const PRIZE_TABLE = {
  "6-1": ["一等奖", "浮动奖金（封顶 1000 万元）"],
  "6-0": ["二等奖", "浮动奖金"],
  "5-1": ["三等奖", "3000 元"],
  "5-0": ["四等奖", "200 元"],
  "4-1": ["四等奖", "200 元"],
  "4-0": ["五等奖", "10 元"],
  "3-1": ["五等奖", "10 元"],
  "2-1": ["六等奖", "5 元"],
  "1-1": ["六等奖", "5 元"],
  "0-1": ["六等奖", "5 元"],
};

let drawsCache = null;

/** 读取全量开奖数据（静态文件优先；本地后端兜底时返回 null，走 /api/check） */
async function getDraws() {
  if (drawsCache) return drawsCache;
  try {
    const r = await fetch("data/draws.json");
    if (r.ok) {
      drawsCache = await r.json();
      return drawsCache;
    }
  } catch (e) { /* 走后端 */ }
  return null;
}

/** 从一行文本生成 k 个数的所有组合（用于复式拆单） */
function combinations(arr, k) {
  const res = [];
  const path = [];
  function backtrack(start) {
    if (path.length === k) {
      res.push([...path]);
      return;
    }
    for (let i = start; i <= arr.length - k + path.length; i++) {
      path.push(arr[i]);
      backtrack(i + 1);
      path.pop();
    }
  }
  backtrack(0);
  return res;
}

/** 校验并展开双色球胆拖投注。
 *
 * 规则：红球胆码 1-5 个，拖码至少 (6-胆码数) 个，胆+拖 ≤ 20 且不重复；
 * 蓝球 1-16 个不重复。每注必须从拖码中选 (6-胆码数) 个与全部胆码组成 6 红。
 */
function validateDantuo(dan, tuo, blues) {
  if (dan.length < 1 || dan.length > 5) return false;
  const need = 6 - dan.length;
  if (tuo.length < need) return false;
  if (dan.length + tuo.length > 20) return false;
  const all = new Set([...dan, ...tuo]);
  if (all.size !== dan.length + tuo.length) return false;
  if (![...all].every((n) => n >= 1 && n <= 33)) return false;
  if (blues.length < 1 || blues.length > 16) return false;
  if (!blues.every((n) => n >= 1 && n <= 16)) return false;
  return true;
}

function expandDantuo(dan, tuo, blues) {
  const need = 6 - dan.length;
  const sortedDan = [...dan].sort((a, b) => a - b);
  const singles = [];
  for (const combo of combinations([...tuo].sort((a, b) => a - b), need)) {
    const reds = [...sortedDan, ...combo].sort((a, b) => a - b);
    for (const blue of [...blues].sort((a, b) => a - b)) {
      singles.push({ reds, blue });
    }
  }
  return singles;
}

/** 解析一行投注，支持单式、复式与胆拖。
 *
 * 单式：  "01 05 12 18 23 30 + 07"
 * 红复式："01 05 12 18 23 30 31 + 07"
 * 蓝复式："01 05 12 18 23 30 + 07 09"
 * 全复式："01 05 12 18 23 30 31 + 07 09"
 * 胆拖：  "25 | 02 05 06 14 17 18 20 22 27 33 + 01 09 11 16"（胆码 | 拖码 + 蓝球）
 *         或 "红胆:25 红拖:02 05 ... + 01 09 11 16"
 *
 * 返回 { type, singles, original, reds, blues, dan, tuo }；
 * singles 为拆好的所有单式；type 为 "single"/"compound"/"dantuo"。
 */
function parseBetLine(line) {
  line = line.trim();
  if (!line) return null;

  let redPart, bluePart;
  if (line.includes("+")) {
    [redPart, bluePart] = line.split("+").map((s) => s.trim());
  } else {
    const nums = extractNums(line);
    if (nums.length < 7) return null;
    redPart = line.replace(/\s*\d+\s*$/, ""); // 去掉最后一个数字（蓝球）
    bluePart = String(nums[nums.length - 1]);
  }

  const blueNums = [...new Set(extractNums(bluePart))].filter((n) => n >= 1 && n <= 16);
  if (blueNums.length < 1 || blueNums.length > 16) return null;

  // 尝试胆拖：红区含 "|" 或同时含 "胆"/"拖" 标签
  let dan = [], tuo = [];
  const isDantuoSyntax = redPart.includes("|") || (/[胆D]/.test(redPart) && /[拖T]/.test(redPart));
  if (isDantuoSyntax) {
    if (redPart.includes("|")) {
      const [danPart, tuoPart] = redPart.split("|").map((s) => s.trim());
      dan = extractNums(danPart);
      tuo = extractNums(tuoPart);
    } else {
      // 标签格式：提取“胆”到“拖”之间的数字为胆码，“拖”之后的数字为拖码
      const m = redPart.match(/(?:.*?[胆D]\s*:?\s*)([\d\s]+)(?:[拖T]\s*:?\s*)([\d\s]+)/);
      if (m) {
        dan = extractNums(m[1]);
        tuo = extractNums(m[2]);
      }
    }
    dan = [...new Set(dan)].filter((n) => n >= 1 && n <= 33);
    tuo = [...new Set(tuo)].filter((n) => n >= 1 && n <= 33);
    if (validateDantuo(dan, tuo, blueNums)) {
      return {
        type: "dantuo",
        singles: expandDantuo(dan, tuo, blueNums),
        original: line,
        dan, tuo, blues: [...blueNums].sort((a, b) => a - b),
      };
    }
  }

  // 普通复式/单式
  const redNums = [...new Set(extractNums(redPart))].filter((n) => n >= 1 && n <= 33);
  const redOk = redNums.length >= 6 && redNums.length <= 20;
  if (!redOk) return null;

  const sortedReds = [...redNums].sort((a, b) => a - b);
  const sortedBlues = [...blueNums].sort((a, b) => a - b);
  const isCompound = sortedReds.length > 6 || sortedBlues.length > 1;

  const singles = [];
  for (const combo of combinations(sortedReds, 6)) {
    for (const blue of sortedBlues) {
      singles.push({ reds: combo, blue });
    }
  }
  return {
    type: isCompound ? "compound" : "single",
    singles,
    original: line,
    reds: sortedReds, blues: sortedBlues,
  };
}

/** 计算一注彩票的奖项（与后端 check_prize 一致） */
function checkPrizeJs(reds, blue, draw) {
  const hitReds = reds.filter((n) => draw.red.includes(n)).sort((a, b) => a - b);
  const blueHit = blue === draw.blue;
  const [prize, amount] = PRIZE_TABLE[`${hitReds.length}-${blueHit ? 1 : 0}`] || [null, null];
  return { redHits: hitReds.length, hitReds, blueHit, prize, amount };
}

const MAX_SINGLES_PER_LINE = 2000;  // 防止极端复式（如 20 红 × 16 蓝）拖挂浏览器

function renderSingleBet(bet, res, draw) {
  const nums = bet.reds.map((n) =>
    `<span class="ball small red${res.hitReds.includes(n) ? " hit" : ""}">${pad(n)}</span>`
  ).join("") +
    `<span class="plus">+</span>` +
    `<span class="ball small blue${res.blueHit ? " hit" : ""}">${pad(bet.blue)}</span>`;
  const badge = res.prize
    ? `<span class="prize win">🎉 ${res.prize} · ${res.amount}</span>`
    : `<span class="prize none">未中奖</span>`;
  return `<div class="ck-bet-nums">${nums}</div>${badge}`;
}

function renderCheckResult(draw, items) {
  const box = $("ckResult");
  box.innerHTML = "";
  const head = document.createElement("div");
  head.className = "ck-draw";
  head.innerHTML = `<b>${draw.issue}</b> 期开奖号码：` +
    draw.red.map((n) => `<span class="ball small red">${pad(n)}</span>`).join("") +
    `<span class="plus">+</span><span class="ball small blue">${pad(draw.blue)}</span>`;
  box.appendChild(head);

  items.forEach((item) => {
    if (item.type === "single") {
      const row = document.createElement("div");
      row.className = "ck-bet";
      row.innerHTML = renderSingleBet(item.bet, item.res, draw);
      box.appendChild(row);
      return;
    }

    // 复式/胆拖：先展示汇总，再列出中奖的单注
    const winning = item.singles.filter((s) => s.res.prize);
    const counts = {};
    winning.forEach((s) => { counts[s.res.prize] = (counts[s.res.prize] || 0) + 1; });
    const prizeOrder = ["一等奖", "二等奖", "三等奖", "四等奖", "五等奖", "六等奖"];
    const summary = Object.entries(counts)
      .sort((a, b) => prizeOrder.indexOf(a[0]) - prizeOrder.indexOf(b[0]))
      .map(([p, c]) => `${p} × ${c}`).join(" · ") || "未中奖";

    const isDantuo = item.type === "dantuo";
    const wrap = document.createElement("div");
    wrap.className = `ck-bet compound${isDantuo ? " dantuo" : ""}`;
    const header = document.createElement("div");
    header.className = "ck-compound-header";
    header.innerHTML = isDantuo
      ? `<span>胆拖 ${item.dan.length} 胆 + ${item.tuo.length} 拖 + ${item.blues.length} 蓝 = 共 ${item.singles.length} 注</span>` +
        `<span class="prize ${winning.length ? "win" : "none"}">${winning.length ? "🎉 " + summary : "未中奖"}</span>`
      : `<span>复式 ${item.reds.length} 红 + ${item.blues.length} 蓝 = 共 ${item.singles.length} 注</span>` +
        `<span class="prize ${winning.length ? "win" : "none"}">${winning.length ? "🎉 " + summary : "未中奖"}</span>`;
    wrap.appendChild(header);

    if (winning.length && winning.length <= 20) {
      const list = document.createElement("div");
      list.className = "ck-singles";
      winning.forEach((s) => {
        const row = document.createElement("div");
        row.className = "ck-bet";
        row.innerHTML = renderSingleBet(s.bet, s.res, draw);
        list.appendChild(row);
      });
      wrap.appendChild(list);
    } else if (winning.length > 20) {
      const note = document.createElement("div");
      note.className = "ck-note";
      note.textContent = `中奖注数较多，仅显示汇总；共 ${winning.length} 注中奖`;
      wrap.appendChild(note);
    }
    box.appendChild(wrap);
  });
}

async function checkTickets() {
  const issue = $("ckIssue").value.trim();
  const lines = $("ckBets").value.split("\n").map((l) => l.trim()).filter(Boolean);
  $("ckResult").innerHTML = "";
  if (!issue) { $("ckStatus").textContent = "请先填写期号"; return; }
  if (!lines.length) { $("ckStatus").textContent = "请输入至少一注彩票号码"; return; }

  const parsed = lines.map(parseBetLine);
  if (parsed.some((p) => !p)) {
    $("ckStatus").textContent = "有号码行格式不正确：每行需 6-20 个红球（1-33 不重复）+ 1-16 个蓝球（不重复）；红球>6 或 蓝球>1 为复式；胆拖格式如“25 | 02 05 ... + 01 09";
    return;
  }

  // 防止复式/胆拖组合爆炸
  let totalSingles = 0;
  for (const p of parsed) {
    if (p.singles.length > MAX_SINGLES_PER_LINE) {
      $("ckStatus").textContent =
        `第 ${parsed.indexOf(p) + 1} 行组合数过多（${p.singles.length} 注），请缩小复式/胆拖范围后重试`;
      return;
    }
    totalSingles += p.singles.length;
  }
  if (totalSingles > 5000) {
    $("ckStatus").textContent = "总投注组合数过多（>5000 注），请拆分为多行或减小复式/胆拖范围";
    return;
  }

  $("ckStatus").textContent = "";
  const draws = await getDraws();
  if (draws) {
    const draw = draws.find((d) => d.issue === issue);
    if (!draw) {
      $("ckStatus").textContent =
        `未找到 ${issue} 期开奖数据（当前 ${draws[0].issue} ~ ${draws[draws.length - 1].issue}）`;
      return;
    }
    const items = parsed.map((p) => {
      if (p.type === "single") {
        return { type: "single", bet: p.singles[0], res: checkPrizeJs(p.singles[0].reds, p.singles[0].blue, draw) };
      }
      if (p.type === "dantuo") {
        return {
          type: "dantuo", dan: p.dan, tuo: p.tuo, blues: p.blues,
          singles: p.singles.map((s) => ({ bet: s, res: checkPrizeJs(s.reds, s.blue, draw) })),
        };
      }
      return {
        type: "compound", reds: p.reds, blues: p.blues,
        singles: p.singles.map((s) => ({ bet: s, res: checkPrizeJs(s.reds, s.blue, draw) })),
      };
    });
    renderCheckResult(draw, items);
    return;
  }

  // 本地后端兜底：批量调用 /api/check_batch（避免复式/胆拖产生大量 HTTP 请求）
  try {
    const allSingles = parsed.flatMap((p) => p.singles);
    const r = await fetch(
      `/api/check_batch?issue=${encodeURIComponent(issue)}&bets=${encodeURIComponent(JSON.stringify(allSingles))}`
    );
    const data = await r.json();
    if (!data.ok) throw new Error(data.error);

    let idx = 0;
    const items = parsed.map((p) => {
      if (p.type === "single") {
        const s = p.singles[0];
        return { type: "single", bet: s, res: data.results[idx++] };
      }
      const slice = data.results.slice(idx, idx + p.singles.length);
      idx += p.singles.length;
      if (p.type === "dantuo") {
        return { type: "dantuo", dan: p.dan, tuo: p.tuo, blues: p.blues, singles: slice.map((res, i) => ({ bet: p.singles[i], res })) };
      }
      return {
        type: "compound", reds: p.reds, blues: p.blues,
        singles: slice.map((res, i) => ({ bet: p.singles[i], res })),
      };
    });
    renderCheckResult(data.draw, items);
  } catch (e) {
    $("ckStatus").textContent = e.message;
  }
}

/* ---------------- 拍照/上传识别（浏览器端 OCR，按需加载 Tesseract.js） ----------------
 *
 * OCR 容错规则总览（彩票票面实测踩坑沉淀，改动解析逻辑前请先读）：
 *  1. 图片预处理：识别前先框选号码区域（cropWrap，避开“红球:/蓝球:”标签与背景——
 *     标签与首号粘连会被白名单整团丢弃，是手机端漏号的主因）；裁剪后放大至约 2000px 宽
 *     （小区域最多 4 倍，笔画更粗）+ 灰度 + 二值化，阈值取区域均值 × 0.85。
 *  2. 识别参数：字符白名单为数字 + 中英文括号（保留 "[2倍]" 括号结构以便剥离倍数），
 *     PSM=6（按整块文本识别），减少杂字干扰；
 *     Tesseract v5 用 setParameters（对象），v4 用 setParameter（键值对），按可用 API 自适应。
 *  3. 字母误读映射（cleanOcrLine）：O/Q→0、l/I/|/!→1、Z→2、S→5、B→8、G→6，
 *     中文标点（，。、；）归一为空格。
 *  4. 日期剥离（extractNums）：先剔除 20XX-XX-XX 形式的日期，防止年份/日期被当成号码。
 *  5. 粘连拆分（extractNums）：恰好 4 位的数字串多为两个号码粘连（如 "3104" ← "31-04"
 *     横杠被 OCR 读丢），两半都在 1-33 内才拆开；>4 位的长串（期号、机号、条码）整体忽略。
 *  6. 期号（issueCandidates）：票面 20XXXXX 形式 7 位数字；"期"字被吃成数字会粘成 8 位
 *     （取前 7 位，按月/日合法性排除压缩日期）；传入本地开奖期号表时优先选表内候选。
 *  7. 纯号码行判定（isCleanNumberLine）：一行的所有数字 token 都能解释为 1-33 的号码
 *     （防伪码/机号/日期行必含长串或超范围数字），是 ③④ 两级解析防垃圾混入的基础。
 *  8. 投注解析四级回退（parseOcrText）：
 *     ① 标签解析——按“红球/蓝球/红胆/红拖”等字样定位（parseByLabels）；
 *     ② 行内解析——一行一注，无 '+' 时最后一个数字作蓝球（extractBetsFromLine）；
 *     ③ 红蓝分行解析——纯号码红球行（≥6 个号）+ 紧邻纯号码蓝球行（全 ≤16）合并
 *        （parseStackedRedBlue），兜底蓝复式等红蓝各占一行、标签被白名单吃掉的票面；
 *     ④ 版面块解析——按空行分段，从末尾找“全 ≤16 且非单独倍数”的块作蓝球
 *        （parseByBlocks），兜底红球多行折行的票面。
 */

let tesseractLoading = null;

const TESSERACT_CDNS = [
  "https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js",
  "https://unpkg.com/tesseract.js@5/dist/tesseract.min.js",
];

function loadScript(src) {
  return new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = src;
    s.onload = resolve;
    s.onerror = reject;
    document.head.appendChild(s);
  });
}

/** 按需加载 Tesseract.js（多 CDN 兜底），仅在用户点击拍照时下载 */
function loadTesseract() {
  if (window.Tesseract) return Promise.resolve();
  if (tesseractLoading) return tesseractLoading;
  tesseractLoading = (async () => {
    for (const src of TESSERACT_CDNS) {
      try {
        await loadScript(src);
        return;
      } catch (e) { /* 尝试下一个 CDN */ }
    }
    tesseractLoading = null;
    throw new Error("识别引擎加载失败（网络问题），请重试或手动输入");
  })();
  return tesseractLoading;
}

/** 解码图片文件：优先 createImageBitmap 并显式应用 EXIF 方向——手机相册照片常带
 * 旋转标记，部分浏览器把 <img> 画进 canvas 时按原始像素方向绘制，票面会横躺导致 OCR 失败。
 */
async function decodeImage(file) {
  if (window.createImageBitmap) {
    try {
      return await createImageBitmap(file, { imageOrientation: "from-image" });
    } catch (e) { /* 回退到 <img> 解码 */ }
  }
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("图片读取失败")); };
    img.src = url;
  });
}

function imgW(s) { return s.naturalWidth || s.width; }
function imgH(s) { return s.naturalHeight || s.height; }

/** 区域预处理：裁剪（rect 为原图坐标，null 为整张）+ 放大 + 灰度 + 二值化。
 * 小区域最多放大 4 倍——框选号码区后文字笔画更粗，识别率显著提升。 */
function preprocessRegion(source, rect) {
  const sx = rect ? rect.x : 0, sy = rect ? rect.y : 0;
  const sw = rect ? rect.w : imgW(source);
  const sh = rect ? rect.h : imgH(source);
  const scale = Math.min(4, Math.max(1, 2000 / sw));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(sw * scale);
  canvas.height = Math.round(sh * scale);
  const ctx = canvas.getContext("2d");
  ctx.drawImage(source, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
  const im = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const d = im.data;
  const gray = new Uint8Array(canvas.width * canvas.height);
  let sum = 0;
  for (let i = 0, j = 0; i < d.length; i += 4, j++) {
    const g = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
    gray[j] = g;
    sum += g;
  }
  const thr = (sum / gray.length) * 0.85;  // 票面偏亮，阈值略低于均值
  for (let i = 0, j = 0; i < d.length; i += 4, j++) {
    const v = gray[j] > thr ? 255 : 0;
    d[i] = d[i + 1] = d[i + 2] = v;
  }
  ctx.putImageData(im, 0, 0);
  return canvas;
}

/** OCR 常见误读修正：O→0、l/I/|→1、Z→2、S→5、B→8、G→6 */
function cleanOcrLine(line) {
  return line
    .replace(/[OoQq]/g, "0").replace(/[lI|!]/g, "1").replace(/[Zz]/g, "2")
    .replace(/[Ss]/g, "5").replace(/[Bb]/g, "8").replace(/[Gg]/g, "6")
    .replace(/[，。、；;·]/g, " ");
}

/** 从一行文本提取数字序列（先剥离日期；期号/机号等长数字串整体忽略；
 *  4 位数字多为两个号码粘连，如 "3104" ← "31-04"，两半都在号码范围内时拆开） */
function extractNums(line) {
  const cleaned = cleanOcrLine(line)
    .replace(/20\d{2}\s*[-/年.]\s*\d{1,2}\s*[-/月.]\s*\d{1,2}\s*日?/g, " ");
  const nums = [];
  (cleaned.match(/\d+/g) || []).forEach((tok) => {
    if (tok.length <= 2) {
      nums.push(Number(tok));
    } else if (tok.length === 4) {
      const a = Number(tok.slice(0, 2)), b = Number(tok.slice(2));
      if (a >= 1 && a <= 33 && b >= 1 && b <= 33) nums.push(a, b);
    }
  });
  return nums;
}

/** 判断一行是否是“纯号码行”：剥括号/日期后，所有数字 token 都能解释为 1-33 的号码
 * （≤2 位在范围内，或 4 位粘连两半都在范围内），且至少有一个号码。
 * 用于区分票面真正的号码行与防伪码/机号/日期等垃圾行——后者必含长数字串或超范围数字。
 */
function isCleanNumberLine(line) {
  const cleaned = cleanOcrLine(stripBrackets(line))
    .replace(/20\d{2}\s*[-/年.]\s*\d{1,2}\s*[-/月.]\s*\d{1,2}\s*日?/g, " ");
  const toks = cleaned.match(/\d+/g) || [];
  if (!toks.length) return false;
  return toks.every((tok) => {
    if (tok.length <= 2) { const n = Number(tok); return n >= 1 && n <= 33; }
    if (tok.length === 4) {
      const a = Number(tok.slice(0, 2)), b = Number(tok.slice(2));
      return a >= 1 && a <= 33 && b >= 1 && b <= 33;
    }
    return false;
  });
}

/** 从一行 OCR 文本中提取投注（支持单式、红复式、蓝复式、全复式）。
 *
 * 优先按 '+' 分隔红球区/蓝球区；无 '+' 时默认前 N-1 个数字为红球、最后一个为蓝球。
 * 返回去重后的投注描述对象数组：
 *   { type: "single",   reds: [6个], blue: n }
 *   { type: "compound", reds: [7-20个], blues: [1-16个] }
 */
function extractBetsFromLine(line) {
  const cleaned = stripBrackets(line).trim();
  if (!cleaned) return [];

  let redNums, blueNums;
  if (cleaned.includes("+")) {
    const [redPart, bluePart] = cleaned.split("+").map((s) => s.trim());
    redNums = extractNums(redPart);
    blueNums = extractNums(bluePart);
  } else {
    const nums = extractNums(cleaned);
    if (nums.length < 7) return [];
    redNums = nums.slice(0, -1);
    blueNums = nums.slice(-1);
  }

  redNums = [...new Set(redNums)];
  blueNums = [...new Set(blueNums)];

  const redOk = redNums.length >= 6 && redNums.length <= 20
    && redNums.every((n) => n >= 1 && n <= 33);
  const blueOk = blueNums.length >= 1 && blueNums.length <= 16
    && blueNums.every((n) => n >= 1 && n <= 16);
  if (!redOk || !blueOk) return [];

  const isCompound = redNums.length > 6 || blueNums.length > 1;
  if (isCompound) {
    return [{ type: "compound", reds: redNums.sort((a, b) => a - b), blues: blueNums.sort((a, b) => a - b) }];
  }
  return [{ type: "single", reds: redNums, blue: blueNums[0] }];
}

/** 将投注对象格式化为紧凑字符串（单式/复式通用）。 */
function formatBetString(bet) {
  return bet.type === "single"
    ? bet.reds.map(pad).join(" ") + " + " + pad(bet.blue)
    : bet.reds.map(pad).join(" ") + " + " + bet.blues.map(pad).join(" ");
}

/** 去掉 OCR 常见干扰文本：括号/方括号内的倍数、备注等（如 [1倍]、（1倍））；
 * 再清除括号不配对的残留碎片 token（如 "247)" ← "[2倍]" 丢了开括号），
 * 防止碎片使真正的号码行被“纯号码行”判定误杀。 */
function stripBrackets(text) {
  return text
    .replace(/[【\[(（].*?[】\])）]/g, " ")
    .replace(/[^\s]*[【\[\]（）()][^\s]*/g, " ");
}

/** 判断文本行是否全为可延续的红球数字行（无中文、数字均在 1-33）。 */
function isRedContinuation(line) {
  const nums = extractNums(stripBrackets(line));
  const hasChinese = /[\u4e00-\u9fa5]/.test(line);
  return nums.length > 0 && !hasChinese && nums.every((n) => n >= 1 && n <= 33);
}

/** 基于票面标签解析普通复式投注（红复/蓝复/红球/蓝球）。 */
function parseCompoundByLabels(lines) {
  const redNums = [], blueNums = [];
  let inRed = false;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const cleanLine = stripBrackets(line);
    const hasRed = /红[复球区]?/.test(line);
    const hasBlue = /蓝[复球区]?/.test(line);

    if (hasRed && hasBlue) {
      const blueIdx = line.search(/蓝[复球区]?/);
      redNums.push(...extractNums(stripBrackets(line.slice(0, blueIdx))));
      blueNums.push(...extractNums(stripBrackets(line.slice(blueIdx))));
      inRed = false;
    } else if (hasBlue) {
      blueNums.push(...extractNums(cleanLine));
      inRed = false;
    } else if (hasRed) {
      redNums.push(...extractNums(cleanLine));
      inRed = true;
    } else if (inRed && isRedContinuation(line)) {
      redNums.push(...extractNums(cleanLine));
    } else {
      inRed = false;
    }
  }

  const reds = [...new Set(redNums)].filter((n) => n >= 1 && n <= 33);
  const blues = [...new Set(blueNums)].filter((n) => n >= 1 && n <= 16);
  if (reds.length < 6 || blues.length < 1) return null;

  const isCompound = reds.length > 6 || blues.length > 1;
  return [isCompound
    ? reds.map(pad).join(" ") + " + " + blues.map(pad).join(" ")
    : reds.map(pad).join(" ") + " + " + pad(blues[0])];
}

/** 基于票面标签解析胆拖投注（红胆/红拖/蓝球）。 */
function parseDantuoByLabels(lines) {
  const dan = [], tuo = [], blueNums = [];
  let inTuo = false;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const cleanLine = stripBrackets(line);
    const hasDan = /[胆D]/.test(line);
    const hasTuo = /[拖T]/.test(line);
    const hasBlue = /蓝[复球区]?/.test(line);

    if (hasBlue) {
      blueNums.push(...extractNums(cleanLine));
      inTuo = false;
      continue;
    }
    if (hasDan && hasTuo) {
      const tuoIdx = line.search(/[拖T]/);
      dan.push(...extractNums(stripBrackets(line.slice(0, tuoIdx))));
      tuo.push(...extractNums(stripBrackets(line.slice(tuoIdx))));
      inTuo = true;
    } else if (hasDan) {
      dan.push(...extractNums(cleanLine));
    } else if (hasTuo) {
      tuo.push(...extractNums(cleanLine));
      inTuo = true;
    } else if (inTuo && isRedContinuation(line)) {
      tuo.push(...extractNums(cleanLine));
    } else {
      inTuo = false;
    }
  }

  const danSet = [...new Set(dan)].filter((n) => n >= 1 && n <= 33);
  const tuoSet = [...new Set(tuo)].filter((n) => n >= 1 && n <= 33);
  const blues = [...new Set(blueNums)].filter((n) => n >= 1 && n <= 16);

  if (validateDantuo(danSet, tuoSet, blues)) {
    return [`${danSet.map(pad).join(" ")} | ${tuoSet.map(pad).join(" ")} + ${blues.map(pad).join(" ")}`];
  }
  return null;
}

/** 判断一个段落是否可能只是“倍数”行（单独一个 1-5 的小数字、无中文）。 */
function isLikelyMultiplierGroup(lines, nums) {
  if (nums.length !== 1) return false;
  const hasChinese = lines.some((line) => /[\u4e00-\u9fa5]/.test(line));
  return nums[0] <= 5 && !hasChinese;
}

/** 无标签时的块解析：按“红球数字块 + 蓝球数字块”的版面布局识别。
 *
 * 适用场景：OCR 没有识别出“红复/蓝复/红球/蓝球”等文字标签，
 * 只保留了一行一行的数字块（如用户的识别原文）。
 * 入参 blocks 是“按空行分割后的段落数组”，每个段落可含一行或多行。
 * 规则：
 *   - 先去掉含期号行的块；
 *   - 计算每个块的有效号码（1-33）；
 *   - 含有 >16 数字的块必为红球；
 *   - 从末尾往前找第一个“全 ≤16”且不是单独倍数的块作为蓝球；
 *   - 前面的块合并为红球。
 */
function parseByBlocks(blocks) {
  // 1. 只保留“每行都是纯号码行”的块——防伪码/机号/日期等垃圾块含长数字串或
  //    超范围数字，会被整行剔除，防止合并进红球区造成静默错号
  const groups = blocks
    .filter((blk) => blk.every(isCleanNumberLine))
    .map((blk) => {
      const nums = blk.flatMap((line) => extractNums(stripBrackets(line)))
        .filter((n) => n >= 1 && n <= 33);
      return { lines: blk, nums };
    })
    .filter((g) => g.nums.length > 0);

  if (groups.length < 2) return null;

  // 2. 从后往前找蓝球块：全 ≤16 且不像单独倍数
  let blueIdx = -1;
  for (let i = groups.length - 1; i >= 0; i--) {
    const hasLarge = groups[i].nums.some((n) => n > 16);
    if (!hasLarge && !isLikelyMultiplierGroup(groups[i].lines, groups[i].nums)) {
      blueIdx = i;
      break;
    }
  }
  if (blueIdx <= 0) return null;

  const reds = [];
  for (let i = 0; i < blueIdx; i++) {
    reds.push(...groups[i].nums);
  }
  const blues = groups[blueIdx].nums;

  const redSet = [...new Set(reds)].sort((a, b) => a - b);
  const blueSet = [...new Set(blues)].sort((a, b) => a - b);
  if (redSet.length < 6 || redSet.length > 20) return null;
  if (blueSet.length < 1 || blueSet.length > 16) return null;

  const isCompound = redSet.length > 6 || blueSet.length > 1;
  return [isCompound
    ? redSet.map(pad).join(" ") + " + " + blueSet.map(pad).join(" ")
    : redSet.map(pad).join(" ") + " + " + pad(blueSet[0])];
}

/** 基于票面标签解析复式或胆拖投注。
 *
 * 优先检测“胆/拖”字样识别为胆拖；否则按红/蓝区识别为普通复式。
 * 返回数组 [compactString] 或 null（无法按标签解析时）。
 */
function parseByLabels(lines) {
  const hasDanTuo = lines.some((l) => /[胆拖]/.test(l));
  if (hasDanTuo) {
    const dantuo = parseDantuoByLabels(lines);
    if (dantuo) return dantuo;
  }
  return parseCompoundByLabels(lines);
}

/** 从一行 OCR 文本中按期号格式收集候选（按出现顺序）。
 *
 * 期号是 20XXXXX 形式的 7 位数字。数字白名单会把“期”等汉字吃成数字，
 * 与期号粘连成 8 位串（如 "20261320" ← "第2026132期"+"期"读成 0），此时取前 7 位。
 * 8 位压缩日期（如 "20261117" ← "2026-11-17" 横杠丢失）按月/日合法性排除。
 */
function issueCandidates(line) {
  const cleaned = cleanOcrLine(line);
  const out = [];
  for (const m of cleaned.matchAll(/20\d{5,6}/g)) {
    const tok = m[0];
    if (tok.length === 7) {
      out.push(tok);
    } else if (!/^20\d{2}(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])$/.test(tok)) {
      out.push(tok.slice(0, 7));
    }
  }
  return out;
}

/** 从“疑似标签与首号粘连”的行首 3 位 token 中抢救号码：
 * 票面“红球:01”常被读成一个 3 位数（如 "301"），其余号码完整。
 * 规则：行首恰有一个 3 位 token、其后所有 token 都是 1-33 的有效号码且 ≥5 个、
 * 该 token 的末两位在 1-33 内 → 把末两位当作被粘连的首号；否则返回 null（放弃）。 */
function salvageGluedLeadingNum(line) {
  const cleaned = cleanOcrLine(stripBrackets(line))
    .replace(/20\d{2}\s*[-/年.]\s*\d{1,2}\s*[-/月.]\s*\d{1,2}\s*日?/g, " ").trim();
  const toks = cleaned.match(/\d+/g) || [];
  if (toks.length < 6) return null;
  const [head, ...rest] = toks;
  if (head.length !== 3) return null;
  if (!rest.every((t) => t.length <= 2 && Number(t) >= 1 && Number(t) <= 33)) return null;
  const glued = Number(head.slice(1));
  if (glued < 1 || glued > 33) return null;
  return [glued, ...rest.map(Number)];
}

/** 无标签“红蓝分行”解析：红球一行（≥6 个号）、蓝球紧邻下一行（数字全 ≤16），合并成一注。
 *
 * 适用：数字白名单把“红球:/蓝球:”标签吃掉、红蓝两行又落在同一版面段落（无空行分隔），
 * 导致标签解析与块解析都失效的票面（典型：蓝复式票）。
 * 必须放在行内解析之后调用，避免把两行独立的单式票误并成一注复式。
 */
function parseStackedRedBlue(lines) {
  // 非纯号码行先尝试“标签粘连首号”抢救，救不了置 null 作为段落分隔
  const lineNums = lines.map((l) =>
    isCleanNumberLine(l) ? extractNums(stripBrackets(l)) : salvageGluedLeadingNum(l));
  const bets = [], partials = [];
  let i = 0;
  while (i < lineNums.length) {
    if (!lineNums[i]) { i++; continue; }
    // 连续纯号码行构成一个候选段落 [i..j]
    let j = i;
    while (j + 1 < lineNums.length && lineNums[j + 1]) j++;
    // 段落内贪心切分：最短红球段（累计 ≥6 个号且含 >16）+ 最短蓝球段（全 ≤16），
    // 逐注消费，兼容红球折行（如 6+2）与一段多注
    let p = i;
    while (p <= j) {
      let done = false;
      for (let k = p; k < j && !done; k++) {
        const reds = [...new Set(lineNums.slice(p, k + 1).flat())].sort((a, b) => a - b);
        if (reds.length > 20) break;
        if (reds.length < 6 || !reds.some((n) => n > 16)) {
          // 近似命中：5 个红球（标签把第一个号吃掉/照片截掉一个）+ 合法蓝球段，
          // 无法补全号码，记下来由界面预填并提示用户核对补齐
          if (reds.length === 5 && reds.some((n) => n > 16) && k + 1 <= j) {
            const blues = [...new Set(lineNums.slice(k + 1, j + 1).flat())].sort((a, b) => a - b);
            if (blues.length >= 1 && blues.length <= 16 && !blues.some((n) => n > 16)) {
              partials.push(reds.map(pad).join(" ") + " + " + blues.map(pad).join(" "));
            }
          }
          continue;
        }
        for (let m = k + 1; m <= j; m++) {
          const blues = [...new Set(lineNums.slice(k + 1, m + 1).flat())].sort((a, b) => a - b);
          if (blues.length > 16 || blues.some((n) => n > 16)) break;
          bets.push(reds.map(pad).join(" ") + " + " + blues.map(pad).join(" "));
          p = m + 1;
          done = true;
          break;
        }
      }
      if (!done) break;
    }
    i = j + 1;
  }
  return { bets, partials };
}

/** 从 OCR 全文中提取开奖期号与候选投注（去重）。
 *
 * 期号取票面 20XXXXX 形式的 7 位数字（兼容 8 位粘连，见 issueCandidates）；
 * 传入 validIssues（本地开奖期号集合）时优先选表内候选，防伪票号/流水号串误认。
 * 投注区不再假设“一定在期号行之前”——不同彩票票面期号可能在上、在中或在下；
 * 因此解析使用“除期号行外的所有行/段落”，依靠空行分隔的版面块和“红球/蓝球/红胆/红拖”等强标签定位投注。
 */
function parseOcrText(text, validIssues) {
  const lines = text.split("\n").map((l) => l.trim()).filter(Boolean);

  // 按空行分割成段落（保留票面区块结构），每个段落是行的数组
  const paragraphs = text
    .split(/\n\s*\n/)
    .map((p) => p.split("\n").map((l) => l.trim()).filter(Boolean))
    .filter((blk) => blk.length > 0);

  // 期号按行收集候选；优先取本地开奖表内已有的期号
  const hits = [];
  for (let i = 0; i < lines.length; i++) {
    const cands = issueCandidates(lines[i]);
    if (cands.length) hits.push({ idx: i, cands });
  }
  let issue = null, issueLineIdx = -1;
  if (validIssues) {
    for (const h of hits) {
      const c = h.cands.find((x) => validIssues.has(x));
      if (c) { issue = c; issueLineIdx = h.idx; break; }
    }
  }
  if (!issue && hits.length) {
    issue = hits[0].cands[0];
    issueLineIdx = hits[0].idx;
  }
  const candidateLines = issueLineIdx >= 0
    ? lines.slice(0, issueLineIdx).concat(lines.slice(issueLineIdx + 1))
    : lines;

  // 段落中只过滤掉期号行，保留同一段落内的其它投注相关行
  const candidateParas = paragraphs
    .map((blk) => blk.filter((line) => issueCandidates(line).length === 0))
    .filter((blk) => blk.length > 0);

  // 1. 优先按“红球/蓝球/红胆/红拖”等标签解析
  const labelBets = parseByLabels(candidateLines);
  if (labelBets && labelBets.length) {
    return { issue, bets: labelBets };
  }

  // 2. 回退到行内解析（一行一注）
  const seen = new Set();
  const bets = [];
  candidateLines.forEach((line) => {
    extractBetsFromLine(line).forEach((bet) => {
      const s = formatBetString(bet);
      if (!seen.has(s)) {
        seen.add(s);
        bets.push(s);
      }
    });
  });
  if (bets.length) return { issue, bets };

  // 3. 红蓝分行解析（蓝复式等红球/蓝球各占一行的票面）
  const stacked = parseStackedRedBlue(candidateLines);
  if (stacked.bets.length) return { issue, bets: stacked.bets };

  // 4. 最后兜底：数字块版面解析（红球多行折行时跨块合并）
  const blockBets = parseByBlocks(candidateParas);
  if (blockBets && blockBets.length) return { issue, bets: blockBets };

  // 全部失败时带回近似命中（如 5 个红球 + 合法蓝球），由界面预填并提示补齐
  return { issue, bets: [], partials: stacked.partials };
}

/* ---- 识别前裁剪框选：先框选号码区域再 OCR，避开标签/背景干扰 ---- */

let cropState = null;  // { bmp, canvas, previewScale, rect, dragging, start }

function drawCropPreview() {
  const { bmp, canvas, rect } = cropState;
  const ctx = canvas.getContext("2d");
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height);
  if (rect) {
    // 选中区域外的半透明遮罩 + 红框
    ctx.fillStyle = "rgba(0,0,0,0.45)";
    ctx.fillRect(0, 0, canvas.width, rect.y);
    ctx.fillRect(0, rect.y + rect.h, canvas.width, canvas.height - rect.y - rect.h);
    ctx.fillRect(0, rect.y, rect.x, rect.h);
    ctx.fillRect(rect.x + rect.w, rect.y, canvas.width - rect.x - rect.w, rect.h);
    ctx.strokeStyle = "#e53935";
    ctx.lineWidth = 2;
    ctx.strokeRect(rect.x, rect.y, rect.w, rect.h);
  }
}

function cropPos(e) {
  const r = cropState.canvas.getBoundingClientRect();
  const kx = cropState.canvas.width / r.width;
  const ky = cropState.canvas.height / r.height;
  return {
    x: Math.min(Math.max(e.clientX - r.left, 0), r.width) * kx,
    y: Math.min(Math.max(e.clientY - r.top, 0), r.height) * ky,
  };
}

/** 拍照/上传后的入口：解码图片并进入裁剪框选 */
async function ocrPhoto(file) {
  try {
    $("ckStatus").textContent = "正在载入图片…";
    const bmp = await decodeImage(file);
    const canvas = $("cropCanvas");
    const maxW = Math.min(720, window.innerWidth - 40);
    const previewScale = Math.min(1, maxW / imgW(bmp));
    canvas.width = Math.round(imgW(bmp) * previewScale);
    canvas.height = Math.round(imgH(bmp) * previewScale);
    cropState = { bmp, canvas, previewScale, rect: null, dragging: false, start: null };
    drawCropPreview();
    $("cropWrap").hidden = false;
    $("cropWrap").scrollIntoView({ behavior: "smooth", block: "nearest" });
    $("ckStatus").textContent =
      "已载入照片：拖框选中号码区域后点「识别选中区域」（识别率最高），或直接「识别整张」";
  } catch (e) {
    $("ckStatus").textContent = "图片读取失败：" + e.message + "，可改为手动输入";
  }
}

/** 对指定区域（原图坐标，null 为整张）做预处理 + OCR + 解析回填 */
async function recognizeRegion(bmp, rect) {
  $("ckStatus").textContent = "正在加载识别引擎（首次需几秒）…";
  try {
    await loadTesseract();
    $("ckStatus").textContent = "正在预处理图片…";
    const canvas = preprocessRegion(bmp, rect);
    const worker = await Tesseract.createWorker("eng");
    // v5 用 setParameters（对象）；v4 用 setParameter（键值对），按可用 API 自适应
    // 白名单含中英文括号：保留 "[2倍]" 的括号结构，让 stripBrackets 能把倍数整体剥掉，
    // 否则倍数会被读成垃圾数字混进蓝球行
    const tessParams = {
      tessedit_char_whitelist: " 0123456789[]()（）【】",
      tessedit_pageseg_mode: "6",
    };
    if (typeof worker.setParameters === "function") {
      await worker.setParameters(tessParams);
    } else if (typeof worker.setParameter === "function") {
      for (const [k, v] of Object.entries(tessParams)) {
        await worker.setParameter(k, v);
      }
    }
    $("ckStatus").textContent = "正在识别照片中的号码…";
    const { data } = await worker.recognize(canvas);
    await worker.terminate();
    if ($("ckRaw")) {
      $("ckRaw").textContent = data.text || "（空）";
      $("ckRawWrap").hidden = false;
    }
    // 用本地开奖期号表校验 OCR 期号候选（防伪票号/流水号串误认）；取不到则不校验
    const draws = await getDraws().catch(() => null);
    const validIssues = draws ? new Set(draws.map((d) => String(d.issue))) : null;
    const { issue, bets, partials } = parseOcrText(data.text || "", validIssues);
    if (issue) $("ckIssue").value = issue;
    if (!bets.length) {
      // 未识别出号码：展开原文面板，保留裁剪区便于重新框选
      if ($("ckRawWrap")) $("ckRawWrap").open = true;
      if (partials && partials.length) {
        // 近似命中（如红球漏识别一个）：预填结果让用户补齐，比全部手输省事
        $("ckBets").value = partials.join("\n");
        $("ckStatus").textContent = (issue ? `已识别期号 ${issue}，` : "") +
          `识别到 ${partials.length} 注但不完整（红球可能漏识别，已预填）——请对照票面核对补齐后再点「查询是否中奖」`;
        return;
      }
      $("ckStatus").textContent = (issue ? `已识别期号 ${issue}，但` : "") +
        "未能识别出有效号码——可重新框选（只留号码行、避开标签与背景）再试，或对照下方识别原文手动输入";
      return;
    }
    $("cropWrap").hidden = true;
    cropState = null;
    $("ckBets").value = bets.join("\n");
    $("ckStatus").textContent =
      (issue ? `已识别期号 ${issue}、` : "") +
      `识别到 ${bets.length} 注号码，请核对无误后再点「查询是否中奖」`;
  } catch (e) {
    $("ckStatus").textContent = "识别失败：" + e.message + "，可改为手动输入";
  }
}

/* 裁剪交互：拖框选择 */
$("cropCanvas").addEventListener("pointerdown", (e) => {
  if (!cropState) return;
  e.preventDefault();
  try { cropState.canvas.setPointerCapture(e.pointerId); } catch (err) { /* 某些浏览器合成事件会抛错，忽略 */ }
  cropState.start = cropPos(e);
  cropState.rect = null;
  cropState.dragging = true;
  drawCropPreview();
});
$("cropCanvas").addEventListener("pointermove", (e) => {
  if (!cropState || !cropState.dragging) return;
  const p = cropPos(e), s = cropState.start;
  cropState.rect = {
    x: Math.min(s.x, p.x),
    y: Math.min(s.y, p.y),
    w: Math.abs(p.x - s.x),
    h: Math.abs(p.y - s.y),
  };
  drawCropPreview();
});
["pointerup", "pointercancel"].forEach((ev) =>
  $("cropCanvas").addEventListener(ev, () => {
    if (!cropState) return;
    cropState.dragging = false;
    // 过小的框视为误触
    if (cropState.rect && (cropState.rect.w < 12 || cropState.rect.h < 12)) {
      cropState.rect = null;
      drawCropPreview();
    }
  }));

$("btnCropGo").addEventListener("click", () => {
  if (!cropState) return;
  if (!cropState.rect) {
    $("ckStatus").textContent = "请先在图片上拖框选中号码区域，或点「识别整张」";
    return;
  }
  const s = cropState.previewScale, r = cropState.rect;
  recognizeRegion(cropState.bmp, { x: r.x / s, y: r.y / s, w: r.w / s, h: r.h / s });
});
$("btnCropFull").addEventListener("click", () => {
  if (cropState) recognizeRegion(cropState.bmp, null);
});
$("btnCropCancel").addEventListener("click", () => {
  $("cropWrap").hidden = true;
  cropState = null;
  $("ckStatus").textContent = "";
});

$("btnCheck").addEventListener("click", checkTickets);
// 拍照：带 capture="environment"，手机端直接调起相机
$("btnOcr").addEventListener("click", () => $("ckPhoto").click());
// 上传：不带 capture，手机端弹「相册/文件」选择器，桌面端打开文件对话框
$("btnOcrUpload").addEventListener("click", () => $("ckUpload").click());
["ckPhoto", "ckUpload"].forEach((id) => {
  $(id).addEventListener("change", (e) => {
    if (e.target.files[0]) ocrPhoto(e.target.files[0]);
    e.target.value = "";
  });
});
// 期号默认填最新一期
getDraws().then((d) => {
  if (d && !$("ckIssue").value) $("ckIssue").value = d[d.length - 1].issue;
});

$("btnRecommend").addEventListener("click", genPicks);
$("btnCopy").addEventListener("click", copyPicks);
$("btnUpdate").addEventListener("click", updateData);
$("window").addEventListener("change", loadStats);
$("btWindow").addEventListener("change", loadBacktest);

loadStats();
loadBacktest();
