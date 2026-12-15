/* 超级大乐透 Web —— 前端逻辑（与 app.js 双色球同构，5 前区 + 2 后区）
 *
 * 数据来源：static/data/dlt/*.json —— 预计算静态文件（由 dlt.export_static 生成，
 * GitHub Actions 每期开奖后自动更新并提交到 git），本地与 GitHub Pages 均可用。
 *
 * 号码推荐在浏览器端用 weights.json 中的基础得分完成，
 * 与后端模型一致（随机项在每次生成时加入）。
 */

const $ = (id) => document.getElementById(id);

/** 两位数字格式化 */
const pad = (n) => String(n).padStart(2, "0");

/* 大乐透号码范围 */
const FRONT_MIN = 1, FRONT_MAX = 35, FRONT_COUNT = 5;
const BACK_MIN = 1, BACK_MAX = 12, BACK_COUNT = 2;

// 大乐透页面暂不提供手动更新按钮：数据由 GitHub Actions 在开奖日自动更新
{
  const btn = $("btnUpdate");
  btn.style.display = "none";
  const note = document.createElement("span");
  note.className = "status";
  note.textContent = "数据由 GitHub Actions 在开奖日自动更新";
  btn.parentNode.appendChild(note);
}

/** 按频率生成前/后区热力背景（inline CSS 变量） */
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

/** 获取统计数据的静态文件 */
async function fetchStats(win) {
  const r = await fetch(`data/dlt/stats_${win}.json`);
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
      `共 ${s.total} 期历史数据（${s.range[0]} ~ ${s.range[1]}），开奖结果来自 500.com 体彩数据`;
    $("windowLabel").textContent = `（第 ${s.window_range[0]} ~ ${s.window_range[1]} 期）`;

    renderTags($("hotRed"), s.hot_front, "hot");
    renderTags($("coldRed"), s.cold_front, "cold");
    renderTags($("hotBlue"), s.hot_back, "hot");
    renderTags($("coldBlue"), s.cold_back, "cold");

    $("omitRed").innerHTML = s.omit_front
      .map(([n, v]) => `<span class="tag hot">${pad(n)} 遗漏${v}</span>`).join("");
    $("omitBlue").innerHTML = s.omit_back
      .map(([n, v]) => `<span class="tag cold">${pad(n)} 遗漏${v}</span>`).join("");

    renderOddEven(s.odd_even);
    renderHeat(s);
    renderRecent(s.recent);

    $("status").textContent = "";
    loadDataInfo();
  } catch (err) {
    $("status").textContent = "统计数据加载失败：" + err.message;
  }
}

/** 读取数据生成时间并附加到数据概况后（info.json 不可用时静默忽略） */
async function loadDataInfo() {
  try {
    const r = await fetch("data/dlt/info.json");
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
  $("oddEvenLegend").textContent = "统计期内前区奇偶形态占比";
}

function renderHeat(s) {
  const frontMax = Math.max(...Object.values(s.front_freq), 1);
  const backMax = Math.max(...Object.values(s.back_freq), 1);

  const redGrid = $("redGrid");
  redGrid.innerHTML = "";
  for (let n = FRONT_MIN; n <= FRONT_MAX; n++) {
    const f = s.front_freq[n] || 0;
    const el = ballEl(n, "heat-red", heatStyle(f, frontMax, true));
    el.title = `出现 ${f} 次，当前遗漏 ${s.front_omit[n]} 期`;
    redGrid.appendChild(el);
  }

  const blueGrid = $("blueGrid");
  blueGrid.innerHTML = "";
  for (let n = BACK_MIN; n <= BACK_MAX; n++) {
    const f = s.back_freq[n] || 0;
    const el = ballEl(n, "heat-blue", heatStyle(f, backMax, false));
    el.title = `出现 ${f} 次，当前遗漏 ${s.back_omit[n]} 期`;
    blueGrid.appendChild(el);
  }
}

function renderRecent(recent) {
  const tbody = $("recentBody");
  tbody.innerHTML = "";
  [...recent].reverse().forEach((d) => {
    const tr = document.createElement("tr");
    const fronts = d.front.map((n) => `<span class="ball small red">${pad(n)}</span>`).join("");
    const backs = d.back.map((n) => `<span class="ball small blue">${pad(n)}</span>`).join("");
    tr.innerHTML = `<td>${d.issue}</td><td>${d.date}</td><td>${fronts}</td><td>${backs}</td>`;
    tbody.appendChild(tr);
  });
}

/* ---------------- 号码推荐（客户端实现，与后端模型一致） ---------------- */

let weightsCache = null;

/** 读取推荐基础得分 */
async function getWeights() {
  if (weightsCache) return weightsCache;
  try {
    const r = await fetch("data/dlt/weights.json");
    if (r.ok) {
      weightsCache = await r.json();
      return weightsCache;
    }
  } catch (e) { /* 忽略 */ }
  return null;
}

/** 在基础得分上加入随机扰动（每次生成时重新扰动） */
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
function structurallySane(fronts) {
  const odd = fronts.filter((n) => n % 2).length;
  if (odd === 0 || odd === 5) return false;              // 全奇/全偶
  const sum = fronts.reduce((s, n) => s + n, 0);
  if (sum < 55 || sum > 125) return false;               // 和值极端（5 个 1-35，均值约 90）
  let consecutive = 0;
  for (let i = 1; i < fronts.length; i++) {
    if (fronts[i] - fronts[i - 1] === 1) consecutive++;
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
    p.fronts.forEach((n) => row.appendChild(ballEl(n, "red")));
    const plus = document.createElement("span");
    plus.className = "plus";
    plus.textContent = "+";
    row.appendChild(plus);
    p.backs.forEach((n) => row.appendChild(ballEl(n, "blue")));
    box.appendChild(row);
  });
  $("recSection").hidden = false;
  $("recSection").scrollIntoView({ behavior: "smooth", block: "nearest" });
}

/** 生成推荐号码：客户端用静态权重计算 */
async function genPicks() {
  const btn = $("btnRecommend");
  btn.disabled = true;
  $("status").textContent = "正在计算推荐号码…";
  try {
    const w = await getWeights();
    if (!w) throw new Error("权重数据不可用");
    const seen = new Set();
    const picks = [];
    let attempts = 0;
    while (picks.length < 10 && attempts < 5000) {
      attempts++;
      // 每组抽取前重新加入随机扰动，保证组间多样性（与后端 recommend 一致）
      const frontPool = jitterPool(w.front);
      const fronts = weightedPick(frontPool, FRONT_COUNT);
      const key = fronts.join(",");
      if (seen.has(key) || !structurallySane(fronts)) continue;
      seen.add(key);
      picks.push({ fronts, backs: weightedPick(jitterPool(w.back), BACK_COUNT) });
    }
    renderPicks(picks);
    $("status").textContent = "";
  } catch (err) {
    $("status").textContent = "推荐生成失败：" + err.message;
  } finally {
    btn.disabled = false;
  }
}

/** 一键复制全部推荐号码（剪贴板 API 不可用时降级为 execCommand） */
async function copyPicks() {
  if (!lastPicks.length) return;
  const lines = lastPicks.map((p, i) =>
    `${pad(i + 1)}. 前区 ${p.fronts.map(pad).join(" ")} + 后区 ${p.backs.map(pad).join(" ")}`);
  const text = "超级大乐透推荐号码（仅供娱乐参考，不构成投注建议）\n" + lines.join("\n");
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

/** 读取回测结果 */
async function fetchBacktest(win) {
  const r = await fetch(`data/dlt/backtest_${win}.json`);
  if (!r.ok) throw new Error("HTTP " + r.status);
  return r.json();
}

/** 渲染回测单元格：均值 ± 波动 · 后区任一命中率 */
function btCell(s) {
  return `${s.avg_front_hits}前 <small>±${s.std_front_hits} · 后 ${Math.round(s.back_any_rate * 100)}%</small>`;
}

async function loadBacktest() {
  const win = $("btWindow").value;
  try {
    const bt = await fetchBacktest(win);
    const ms = bt.summary.model, rs = bt.summary.random;
    $("btLabel").textContent =
      `（第 ${bt.range[0]} ~ ${bt.range[1]} 期，每期 ${bt.trials} 次抽样 × ${bt.count} 组取平均）`;
    $("btAvg").innerHTML = `模型 <b>${ms.avg_front_hits}</b> 个<small> vs 随机 ${rs.avg_front_hits} 个（±${ms.std_front_hits} / ±${rs.std_front_hits}）</small>`;
    $("btMax").innerHTML = `模型 <b>${ms.max_front_hits}</b> 个<small> vs 随机 ${rs.max_front_hits} 个</small>`;
    $("btBlue").innerHTML =
      `任一 <b>${Math.round(ms.back_any_rate * 100)}%</b><small> vs 随机 ${Math.round(rs.back_any_rate * 100)}%</small>` +
      `<br>全中 <b>${Math.round(ms.back_both_rate * 100)}%</b><small> vs 随机 ${Math.round(rs.back_both_rate * 100)}%</small>`;

    const tbody = $("btBody");
    tbody.innerHTML = "";
    [...bt.draws].reverse().forEach((r) => {
      const tr = document.createElement("tr");
      const actual = r.actual.front.map((n) => `<span class="ball small red">${pad(n)}</span>`).join("") +
        r.actual.back.map((n) => `<span class="ball small blue">${pad(n)}</span>`).join("");
      tr.innerHTML = `<td>${r.issue}</td><td>${actual}</td>` +
        `<td>${btCell(r.model)}</td><td>${btCell(r.random)}</td>`;
      tbody.appendChild(tr);
    });
  } catch (e) { /* 回测数据不可用时静默（不影响主功能） */ }
}

/* ---------------- 中奖查询 ---------------- */

/** 大乐透奖级表（与后端 dlt.PRIZE_TABLE 一致）："前区命中数-后区命中数" → [奖项, 奖金说明] */
const PRIZE_TABLE = {
  "5-2": ["一等奖", "浮动奖金（追加按 80% 加派）"],
  "5-1": ["二等奖", "浮动奖金（追加按 80% 加派）"],
  "5-0": ["三等奖", "10000 元（追加按 50% 加派）"],
  "4-2": ["四等奖", "3000 元（追加按 50% 加派）"],
  "4-1": ["五等奖", "300 元（追加按 50% 加派）"],
  "3-2": ["六等奖", "200 元（追加按 50% 加派）"],
  "4-0": ["七等奖", "100 元（追加按 50% 加派）"],
  "3-1": ["八等奖", "15 元（追加按 50% 加派）"],
  "2-2": ["八等奖", "15 元（追加按 50% 加派）"],
  "3-0": ["九等奖", "5 元（追加按 50% 加派）"],
  "2-1": ["九等奖", "5 元（追加按 50% 加派）"],
  "1-2": ["九等奖", "5 元（追加按 50% 加派）"],
  "0-2": ["九等奖", "5 元（追加按 50% 加派）"],
};
const PRIZE_ORDER = ["一等奖", "二等奖", "三等奖", "四等奖", "五等奖",
  "六等奖", "七等奖", "八等奖", "九等奖"];

let drawsCache = null;

/** 读取全量开奖数据 */
async function getDraws() {
  if (drawsCache) return drawsCache;
  try {
    const r = await fetch("data/dlt/draws.json");
    if (r.ok) {
      drawsCache = await r.json();
      return drawsCache;
    }
  } catch (e) { /* 忽略 */ }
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

/** 校验并展开前区胆拖投注。
 *
 * 规则：胆码 1-4 个，胆 + 拖合计 6-20 个（1-35 不重复、胆拖不重叠）；
 * 后区 2-12 个不重复。每注从拖码中选 (5-胆码数) 个与全部胆码组成 5 前区。
 */
function validateDantuo(dan, tuo, backs) {
  if (dan.length < 1 || dan.length > 4) return false;
  const need = FRONT_COUNT - dan.length;
  if (tuo.length < need) return false;
  if (dan.length + tuo.length > 20) return false;
  const all = new Set([...dan, ...tuo]);
  if (all.size !== dan.length + tuo.length) return false;
  if (![...all].every((n) => n >= FRONT_MIN && n <= FRONT_MAX)) return false;
  if (backs.length < BACK_COUNT || backs.length > BACK_MAX) return false;
  if (!backs.every((n) => n >= BACK_MIN && n <= BACK_MAX)) return false;
  return true;
}

function expandDantuo(dan, tuo, backs) {
  const need = FRONT_COUNT - dan.length;
  const sortedDan = [...dan].sort((a, b) => a - b);
  const sortedBacks = [...backs].sort((a, b) => a - b);
  const singles = [];
  for (const combo of combinations([...tuo].sort((a, b) => a - b), need)) {
    const fronts = [...sortedDan, ...combo].sort((a, b) => a - b);
    for (const bCombo of combinations(sortedBacks, BACK_COUNT)) {
      singles.push({ fronts, backs: bCombo });
    }
  }
  return singles;
}

/** 解析一行投注，支持单式、复式与前区胆拖。
 *
 * 单式：    "01 05 12 18 23 + 07 09"
 * 前区复式："01 05 12 18 23 30 + 07 09"      （6-20 前区 + 2 后区）
 * 后区复式："01 05 12 18 23 + 07 09 11"      （5 前区 + 3-12 后区）
 * 双区复式："01 05 12 18 23 30 + 07 09 11"   （6-20 前区 + 3-12 后区）
 * 胆拖：    "03 | 01 05 12 18 23 + 07 09"    （1-4 胆码 | 拖码 + 后区）
 *
 * 无 '+' 时默认最后 2 个数字为后区、其余为前区。
 * 返回 { type, singles, original, fronts, backs, dan, tuo }。
 */
function parseBetLine(line) {
  line = line.trim();
  if (!line) return null;

  // 前区胆拖：胆码 | 拖码 + 后区
  if (line.includes("|")) {
    const parts = line.split("|");
    if (parts.length !== 2 || !parts[1].includes("+")) return null;
    const dan = [...new Set(extractNums(parts[0]))].filter((n) => n >= FRONT_MIN && n <= FRONT_MAX);
    const [tuoPart, backPart] = parts[1].split("+").map((s) => s.trim());
    const tuo = [...new Set(extractNums(tuoPart))].filter((n) => n >= FRONT_MIN && n <= FRONT_MAX);
    const backs = [...new Set(extractNums(backPart))].filter((n) => n >= BACK_MIN && n <= BACK_MAX);
    if (!validateDantuo(dan, tuo, backs)) return null;
    return {
      type: "dantuo",
      singles: expandDantuo(dan, tuo, backs),
      original: line,
      dan, tuo, backs: [...backs].sort((a, b) => a - b),
    };
  }

  let frontNums, backNums;
  if (line.includes("+")) {
    const [frontPart, backPart] = line.split("+").map((s) => s.trim());
    frontNums = extractNums(frontPart);
    backNums = extractNums(backPart);
  } else {
    const nums = extractNums(line);
    if (nums.length < FRONT_COUNT + BACK_COUNT) return null;
    frontNums = nums.slice(0, -BACK_COUNT);
    backNums = nums.slice(-BACK_COUNT);
  }

  frontNums = [...new Set(frontNums)].filter((n) => n >= FRONT_MIN && n <= FRONT_MAX);
  backNums = [...new Set(backNums)].filter((n) => n >= BACK_MIN && n <= BACK_MAX);
  if (frontNums.length < FRONT_COUNT || frontNums.length > 20) return null;
  if (backNums.length < BACK_COUNT || backNums.length > BACK_MAX) return null;

  const sortedFronts = [...frontNums].sort((a, b) => a - b);
  const sortedBacks = [...backNums].sort((a, b) => a - b);
  const isCompound = sortedFronts.length > FRONT_COUNT || sortedBacks.length > BACK_COUNT;

  const singles = [];
  for (const fCombo of combinations(sortedFronts, FRONT_COUNT)) {
    for (const bCombo of combinations(sortedBacks, BACK_COUNT)) {
      singles.push({ fronts: fCombo, backs: bCombo });
    }
  }
  return {
    type: isCompound ? "compound" : "single",
    singles,
    original: line,
    fronts: sortedFronts, backs: sortedBacks,
  };
}

/** 计算一注彩票的奖项（与后端 check_prize 一致） */
function checkPrizeJs(fronts, backs, draw) {
  const hitFronts = fronts.filter((n) => draw.front.includes(n)).sort((a, b) => a - b);
  const hitBacks = backs.filter((n) => draw.back.includes(n)).sort((a, b) => a - b);
  const [prize, amount] = PRIZE_TABLE[`${hitFronts.length}-${hitBacks.length}`] || [null, null];
  return { frontHits: hitFronts.length, hitFronts, backHits: hitBacks.length, hitBacks, prize, amount };
}

const MAX_SINGLES_PER_LINE = 2000;  // 防止极端复式拖挂浏览器

function renderSingleBet(bet, res, draw) {
  const nums = bet.fronts.map((n) =>
    `<span class="ball small red${res.hitFronts.includes(n) ? " hit" : ""}">${pad(n)}</span>`
  ).join("") +
    `<span class="plus">+</span>` +
    bet.backs.map((n) =>
      `<span class="ball small blue${res.hitBacks.includes(n) ? " hit" : ""}">${pad(n)}</span>`
    ).join("");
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
    draw.front.map((n) => `<span class="ball small red">${pad(n)}</span>`).join("") +
    `<span class="plus">+</span>` +
    draw.back.map((n) => `<span class="ball small blue">${pad(n)}</span>`).join("");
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
    const summary = Object.entries(counts)
      .sort((a, b) => PRIZE_ORDER.indexOf(a[0]) - PRIZE_ORDER.indexOf(b[0]))
      .map(([p, c]) => `${p} × ${c}`).join(" · ") || "未中奖";

    const isDantuo = item.type === "dantuo";
    const wrap = document.createElement("div");
    wrap.className = `ck-bet compound${isDantuo ? " dantuo" : ""}`;
    const header = document.createElement("div");
    header.className = "ck-compound-header";
    header.innerHTML = isDantuo
      ? `<span>胆拖 ${item.dan.length} 胆 + ${item.tuo.length} 拖 + ${item.backs.length} 后区 = 共 ${item.singles.length} 注</span>` +
        `<span class="prize ${winning.length ? "win" : "none"}">${winning.length ? "🎉 " + summary : "未中奖"}</span>`
      : `<span>复式 ${item.fronts.length} 前区 + ${item.backs.length} 后区 = 共 ${item.singles.length} 注</span>` +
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
    $("ckStatus").textContent = "有号码行格式不正确：每行需 5-20 个前区号码（1-35 不重复）+ 2-12 个后区号码（1-12 不重复）；前区>5 或 后区>2 为复式；胆拖格式如“03 | 01 05 12 18 23 + 07 09”";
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
  if (!draws) {
    $("ckStatus").textContent = "开奖数据不可用，请稍后重试";
    return;
  }
  const draw = draws.find((d) => d.issue === issue);
  if (!draw) {
    $("ckStatus").textContent =
      `未找到 ${issue} 期开奖数据（当前 ${draws[0].issue} ~ ${draws[draws.length - 1].issue}）`;
    return;
  }
  const items = parsed.map((p) => {
    if (p.type === "single") {
      return { type: "single", bet: p.singles[0], res: checkPrizeJs(p.singles[0].fronts, p.singles[0].backs, draw) };
    }
    if (p.type === "dantuo") {
      return {
        type: "dantuo", dan: p.dan, tuo: p.tuo, backs: p.backs,
        singles: p.singles.map((s) => ({ bet: s, res: checkPrizeJs(s.fronts, s.backs, draw) })),
      };
    }
    return {
      type: "compound", fronts: p.fronts, backs: p.backs,
      singles: p.singles.map((s) => ({ bet: s, res: checkPrizeJs(s.fronts, s.backs, draw) })),
    };
  });
  renderCheckResult(draw, items);
}

/* ---------------- 拍照/上传识别（浏览器端 OCR，按需加载 Tesseract.js） ----------------
 *
 * OCR 容错规则总览（与双色球页同款管线，号码范围改为 1-35 / 1-12，期号 5 位）：
 *  1. 图片预处理：识别前先框选号码区域（避开“前区:/后区:”标签与背景——
 *     标签与首号粘连会被白名单整团丢弃）；裁剪后放大至约 2000px 宽
 *     （小区域最多 4 倍）+ 灰度 + 二值化，阈值取区域均值 × 0.85。
 *  2. 识别参数：字符白名单为数字 + 中英文括号，PSM=6；
 *     Tesseract v5 用 setParameters（对象），v4 用 setParameter（键值对）。
 *  3. 字母误读映射（cleanOcrLine）：O/Q→0、l/I/|/!→1、Z→2、S→5、B→8、G→6。
 *  4. 日期剥离（extractNums）：先剔除 20XX-XX-XX 形式的日期。
 *  5. 粘连拆分（extractNums）：恰好 4 位的数字串两半都在 1-35 内时拆开；
 *     >4 位的长串整体忽略。
 *  6. 期号（issueCandidates）：票面 5 位数字（YY+NNN，如 25140）；
 *     “期”字被吃成数字会粘成 6 位（取前 5 位，按 YYMMDD 合法性排除压缩日期）；
 *     传入本地开奖期号表时优先选表内候选。
 *  7. 纯号码行判定（isCleanNumberLine）：所有数字 token 都能解释为 1-35 的号码。
 *  8. 投注解析四级回退（parseOcrText）：
 *     ① 标签解析——按“前区/后区/胆/拖”等字样定位（parseByLabels）；
 *     ② 行内解析——一行一注，无 '+' 时最后 2 个数字作后区（extractBetsFromLine）；
 *     ③ 前后分行解析——纯号码前区行（≥5 个号且含 >12）+ 紧邻纯号码后区行
 *        （全 ≤12 且 ≥2 个）合并（parseStackedFrontBack）；
 *     ④ 版面块解析——按空行分段，从末尾找“全 ≤12 且非单独倍数”的块作后区
 *        （parseByBlocks），兜底前区多行折行的票面。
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

/** 解码图片文件：优先 createImageBitmap 并显式应用 EXIF 方向 */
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

/** 区域预处理：裁剪（rect 为原图坐标，null 为整张）+ 放大 + 灰度 + 二值化 */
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

/** 去掉 OCR 常见干扰文本：括号/方括号内的倍数、备注等；再清除括号不配对的残留碎片 */
function stripBrackets(text) {
  return text
    .replace(/[【\[(（].*?[】\])）]/g, " ")
    .replace(/[^\s]*[【\[\]（）()][^\s]*/g, " ");
}

/** 从一行文本提取数字序列（先剥离日期；长数字串整体忽略；
 *  4 位数字多为两个号码粘连，两半都在 1-35 内时拆开） */
function extractNums(line) {
  const cleaned = cleanOcrLine(line)
    .replace(/20\d{2}\s*[-/年.]\s*\d{1,2}\s*[-/月.]\s*\d{1,2}\s*日?/g, " ");
  const nums = [];
  (cleaned.match(/\d+/g) || []).forEach((tok) => {
    if (tok.length <= 2) {
      nums.push(Number(tok));
    } else if (tok.length === 4) {
      const a = Number(tok.slice(0, 2)), b = Number(tok.slice(2));
      if (a >= FRONT_MIN && a <= FRONT_MAX && b >= FRONT_MIN && b <= FRONT_MAX) nums.push(a, b);
    }
  });
  return nums;
}

/** 判断一行是否是“纯号码行”：所有数字 token 都能解释为 1-35 的号码 */
function isCleanNumberLine(line) {
  const cleaned = cleanOcrLine(stripBrackets(line))
    .replace(/20\d{2}\s*[-/年.]\s*\d{1,2}\s*[-/月.]\s*\d{1,2}\s*日?/g, " ");
  const toks = cleaned.match(/\d+/g) || [];
  if (!toks.length) return false;
  return toks.every((tok) => {
    if (tok.length <= 2) { const n = Number(tok); return n >= FRONT_MIN && n <= FRONT_MAX; }
    if (tok.length === 4) {
      const a = Number(tok.slice(0, 2)), b = Number(tok.slice(2));
      return a >= FRONT_MIN && a <= FRONT_MAX && b >= FRONT_MIN && b <= FRONT_MAX;
    }
    return false;
  });
}

/** 从一行 OCR 文本中提取投注（支持单式、前区复式、后区复式、双区复式）。
 *
 * 优先按 '+' 分隔前区/后区；无 '+' 时默认最后 2 个数字为后区、其余为前区。
 * 返回去重后的投注描述对象数组：
 *   { type: "single",   fronts: [5个], backs: [2个] }
 *   { type: "compound", fronts: [6-20个], backs: [2-12个] }
 */
function extractBetsFromLine(line) {
  const cleaned = stripBrackets(line).trim();
  if (!cleaned) return [];

  let frontNums, backNums;
  if (cleaned.includes("+")) {
    const [frontPart, backPart] = cleaned.split("+").map((s) => s.trim());
    frontNums = extractNums(frontPart);
    backNums = extractNums(backPart);
  } else {
    const nums = extractNums(cleaned);
    if (nums.length < FRONT_COUNT + BACK_COUNT) return [];
    frontNums = nums.slice(0, -BACK_COUNT);
    backNums = nums.slice(-BACK_COUNT);
  }

  frontNums = [...new Set(frontNums)];
  backNums = [...new Set(backNums)];

  const frontOk = frontNums.length >= FRONT_COUNT && frontNums.length <= 20
    && frontNums.every((n) => n >= FRONT_MIN && n <= FRONT_MAX);
  const backOk = backNums.length >= BACK_COUNT && backNums.length <= BACK_MAX
    && backNums.every((n) => n >= BACK_MIN && n <= BACK_MAX);
  if (!frontOk || !backOk) return [];

  const isCompound = frontNums.length > FRONT_COUNT || backNums.length > BACK_COUNT;
  if (isCompound) {
    return [{
      type: "compound",
      fronts: frontNums.sort((a, b) => a - b),
      backs: backNums.sort((a, b) => a - b),
    }];
  }
  return [{
    type: "single",
    fronts: frontNums.sort((a, b) => a - b),
    backs: backNums.sort((a, b) => a - b),
  }];
}

/** 将投注对象格式化为紧凑字符串（单式/复式通用）。 */
function formatBetString(bet) {
  return bet.fronts.map(pad).join(" ") + " + " + bet.backs.map(pad).join(" ");
}

/** 判断文本行是否全为可延续的前区数字行（无中文、数字均在 1-35）。 */
function isFrontContinuation(line) {
  const nums = extractNums(stripBrackets(line));
  const hasChinese = /[一-龥]/.test(line);
  return nums.length > 0 && !hasChinese && nums.every((n) => n >= FRONT_MIN && n <= FRONT_MAX);
}

/** 基于票面标签解析普通复式投注（前区/后区）。 */
function parseCompoundByLabels(lines) {
  const frontNums = [], backNums = [];
  let inFront = false;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const cleanLine = stripBrackets(line);
    const hasFront = /前[区复]?/.test(line);
    const hasBack = /后[区复]?/.test(line);

    if (hasFront && hasBack) {
      const backIdx = line.search(/后[区复]?/);
      frontNums.push(...extractNums(stripBrackets(line.slice(0, backIdx))));
      backNums.push(...extractNums(stripBrackets(line.slice(backIdx))));
      inFront = false;
    } else if (hasBack) {
      backNums.push(...extractNums(cleanLine));
      inFront = false;
    } else if (hasFront) {
      frontNums.push(...extractNums(cleanLine));
      inFront = true;
    } else if (inFront && isFrontContinuation(line)) {
      frontNums.push(...extractNums(cleanLine));
    } else {
      inFront = false;
    }
  }

  const fronts = [...new Set(frontNums)].filter((n) => n >= FRONT_MIN && n <= FRONT_MAX);
  const backs = [...new Set(backNums)].filter((n) => n >= BACK_MIN && n <= BACK_MAX);
  if (fronts.length < FRONT_COUNT || backs.length < BACK_COUNT) return null;

  return [fronts.map(pad).join(" ") + " + " + backs.map(pad).join(" ")];
}

/** 基于票面标签解析前区胆拖投注（胆/拖/后区）。 */
function parseDantuoByLabels(lines) {
  const dan = [], tuo = [], backNums = [];
  let inTuo = false;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const cleanLine = stripBrackets(line);
    const hasDan = /[胆D]/.test(line);
    const hasTuo = /[拖T]/.test(line);
    const hasBack = /后[区复]?/.test(line);

    if (hasBack) {
      backNums.push(...extractNums(cleanLine));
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
    } else if (inTuo && isFrontContinuation(line)) {
      tuo.push(...extractNums(cleanLine));
    } else {
      inTuo = false;
    }
  }

  const danSet = [...new Set(dan)].filter((n) => n >= FRONT_MIN && n <= FRONT_MAX);
  const tuoSet = [...new Set(tuo)].filter((n) => n >= FRONT_MIN && n <= FRONT_MAX);
  const backs = [...new Set(backNums)].filter((n) => n >= BACK_MIN && n <= BACK_MAX);

  if (validateDantuo(danSet, tuoSet, backs)) {
    return [`${danSet.map(pad).join(" ")} | ${tuoSet.map(pad).join(" ")} + ${backs.map(pad).join(" ")}`];
  }
  return null;
}

/** 判断一个段落是否可能只是“倍数”行（单独一个 1-5 的小数字、无中文）。 */
function isLikelyMultiplierGroup(lines, nums) {
  if (nums.length !== 1) return false;
  const hasChinese = lines.some((line) => /[一-龥]/.test(line));
  return nums[0] <= 5 && !hasChinese;
}

/** 无标签时的块解析：按“前区数字块 + 后区数字块”的版面布局识别。
 *
 * 规则：
 *   - 只保留“每行都是纯号码行”的块（垃圾块含长数字串或超范围数字）；
 *   - 从末尾往前找“全 ≤12、2-12 个号、非单独倍数”的块作后区；
 *   - 前面的块合并为前区。
 */
function parseByBlocks(blocks) {
  const groups = blocks
    .filter((blk) => blk.every(isCleanNumberLine))
    .map((blk) => {
      const nums = blk.flatMap((line) => extractNums(stripBrackets(line)))
        .filter((n) => n >= FRONT_MIN && n <= FRONT_MAX);
      return { lines: blk, nums };
    })
    .filter((g) => g.nums.length > 0);

  if (groups.length < 2) return null;

  let backIdx = -1;
  for (let i = groups.length - 1; i >= 0; i--) {
    const nums = groups[i].nums;
    const allBack = nums.every((n) => n <= BACK_MAX);
    const countOk = nums.length >= BACK_COUNT && nums.length <= BACK_MAX;
    if (allBack && countOk && !isLikelyMultiplierGroup(groups[i].lines, nums)) {
      backIdx = i;
      break;
    }
  }
  if (backIdx <= 0) return null;

  const fronts = [];
  for (let i = 0; i < backIdx; i++) {
    fronts.push(...groups[i].nums);
  }
  const backs = groups[backIdx].nums;

  const frontSet = [...new Set(fronts)].sort((a, b) => a - b);
  const backSet = [...new Set(backs)].sort((a, b) => a - b);
  if (frontSet.length < FRONT_COUNT || frontSet.length > 20) return null;
  if (backSet.length < BACK_COUNT || backSet.length > BACK_MAX) return null;

  return [frontSet.map(pad).join(" ") + " + " + backSet.map(pad).join(" ")];
}

/** 基于票面标签解析复式或胆拖投注。 */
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
 * 大乐透期号是 5 位数字（YY+NNN，如 25140）。数字白名单会把“期”吃成数字
 * 与期号粘连成 6 位串（如 "251400"），此时取前 5 位；6 位压缩日期
 * （YYMMDD，如 "261215" ← 2026-12-15 横杠丢失）按月/日合法性排除。
 * 结构校验：NNN 在 1-160 内（每年约 154 期）。
 */
function issueCandidates(line) {
  const cleaned = cleanOcrLine(line);
  const out = [];
  const valid = (tok) => {
    const nn = Number(tok.slice(2));
    return nn >= 1 && nn <= 160;
  };
  for (const m of cleaned.matchAll(/\d{5,6}/g)) {
    const tok = m[0];
    if (tok.length === 5) {
      if (valid(tok)) out.push(tok);
    } else {
      const yy = Number(tok.slice(0, 2)), mm = Number(tok.slice(2, 4)), dd = Number(tok.slice(4));
      const isDate = mm >= 1 && mm <= 12 && dd >= 1 && dd <= 31;
      const cand = tok.slice(0, 5);
      if (!isDate && valid(cand)) out.push(cand);
    }
  }
  return out;
}

/** 从“疑似标签与首号粘连”的行首 3 位 token 中抢救号码：
 * 票面“前区:01”常被读成一个 3 位数（如 "301"），其余号码完整。
 * 规则：行首恰有一个 3 位 token、其后所有 token 都是 1-35 的有效号码且 ≥4 个、
 * 该 token 的末两位在 1-35 内 → 把末两位当作被粘连的首号；否则返回 null。 */
function salvageGluedLeadingNum(line) {
  const cleaned = cleanOcrLine(stripBrackets(line))
    .replace(/20\d{2}\s*[-/年.]\s*\d{1,2}\s*[-/月.]\s*\d{1,2}\s*日?/g, " ").trim();
  const toks = cleaned.match(/\d+/g) || [];
  if (toks.length < 5) return null;
  const [head, ...rest] = toks;
  if (head.length !== 3) return null;
  if (!rest.every((t) => t.length <= 2 && Number(t) >= FRONT_MIN && Number(t) <= FRONT_MAX)) return null;
  const glued = Number(head.slice(1));
  if (glued < FRONT_MIN || glued > FRONT_MAX) return null;
  return [glued, ...rest.map(Number)];
}

/** 无标签“前后分行”解析：前区一行（≥5 个号且含 >12）、后区紧邻下一行
 * （数字全 ≤12 且去重后 ≥2 个），合并成一注。
 *
 * 适用：数字白名单把“前区:/后区:”标签吃掉、前后两行又落在同一版面段落，
 * 导致标签解析与块解析都失效的票面（典型：后区复式票）。
 * 必须放在行内解析之后调用，避免把两行独立的单式票误并成一注复式。
 */
function parseStackedFrontBack(lines) {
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
    // 段落内贪心切分：最短前区段（累计 ≥5 个号且含 >12）+ 最短后区段（全 ≤12 且 ≥2 个），
    // 逐注消费，兼容前区折行与一段多注
    let p = i;
    while (p <= j) {
      let done = false;
      for (let k = p; k < j && !done; k++) {
        const fronts = [...new Set(lineNums.slice(p, k + 1).flat())].sort((a, b) => a - b);
        if (fronts.length > 20) break;
        if (fronts.length < FRONT_COUNT || !fronts.some((n) => n > BACK_MAX)) {
          // 近似命中：4 个前区号（标签把第一个号吃掉）+ 合法后区段，
          // 无法补全号码，记下来由界面预填并提示用户核对补齐
          if (fronts.length === FRONT_COUNT - 1 && fronts.some((n) => n > BACK_MAX) && k + 1 <= j) {
            const backs = [...new Set(lineNums.slice(k + 1, j + 1).flat())].sort((a, b) => a - b);
            if (backs.length >= BACK_COUNT && backs.length <= BACK_MAX
                && !backs.some((n) => n > BACK_MAX)) {
              partials.push(fronts.map(pad).join(" ") + " + " + backs.map(pad).join(" "));
            }
          }
          continue;
        }
        for (let m = k + 1; m <= j; m++) {
          const backs = [...new Set(lineNums.slice(k + 1, m + 1).flat())].sort((a, b) => a - b);
          if (backs.length > BACK_MAX || backs.some((n) => n > BACK_MAX)) break;
          if (backs.length >= BACK_COUNT) {
            bets.push(fronts.map(pad).join(" ") + " + " + backs.map(pad).join(" "));
            p = m + 1;
            done = true;
            break;
          }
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
 * 期号取票面 5 位数字（YY+NNN，兼容 6 位粘连，见 issueCandidates）；
 * 传入 validIssues（本地开奖期号集合）时优先选表内候选，防伪票号/流水号串误认。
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

  // 1. 优先按“前区/后区/胆/拖”等标签解析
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

  // 3. 前后分行解析（后区复式等前区/后区各占一行的票面）
  const stacked = parseStackedFrontBack(candidateLines);
  if (stacked.bets.length) return { issue, bets: stacked.bets };

  // 4. 最后兜底：数字块版面解析（前区多行折行时跨块合并）
  const blockBets = parseByBlocks(candidateParas);
  if (blockBets && blockBets.length) return { issue, bets: blockBets };

  // 全部失败时带回近似命中（如 4 个前区号 + 合法后区），由界面预填并提示补齐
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
        // 近似命中（如前区漏识别一个）：预填结果让用户补齐，比全部手输省事
        $("ckBets").value = partials.join("\n");
        $("ckStatus").textContent = (issue ? `已识别期号 ${issue}，` : "") +
          `识别到 ${partials.length} 注但不完整（前区可能漏识别，已预填）——请对照票面核对补齐后再点「查询是否中奖」`;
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
$("window").addEventListener("change", loadStats);
$("btWindow").addEventListener("change", loadBacktest);

loadStats();
loadBacktest();
