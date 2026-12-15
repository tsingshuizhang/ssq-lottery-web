#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
超级大乐透分析与号码推荐程序

规则：前区 5 个（1-35 不重复）+ 后区 2 个（1-12 不重复），2 元/注（追加 +1 元）

功能（与 ssq.py 双色球同构）：
  1. 历史开奖数据（dlt_data.json），支持从 500.com 联网更新
  2. 统计分析：频率、遗漏值、奇偶比
  3. 基于加权概率模型推荐号码（频率 50% + 遗漏 30% + 随机 20%）
  4. 蒙特卡洛历史回测（模型 vs 纯随机基线）
  5. 中奖查询（单式/复式/胆拖）

免责声明：每期开奖均为独立随机事件，历史数据不影响未来结果。
本程序仅供娱乐参考，不构成任何投注建议。
"""

import argparse
import itertools
import json
import random
import re
import ssl
import sys
import urllib.request
from datetime import datetime
from pathlib import Path

FRONT_MIN, FRONT_MAX, FRONT_COUNT = 1, 35, 5
BACK_MIN, BACK_MAX, BACK_COUNT = 1, 12, 2
ISSUES_PER_YEAR = 154  # 大乐透每年约 153-154 期（每周一/三/六开奖，春节休市）
DATA_FILE = Path(__file__).parent / "dlt_data.json"
STATIC_DIR = Path(__file__).parent / "static" / "data" / "dlt"
WINDOWS = (20, 30, 50, 100)


# ---------------------------------------------------------------- 数据管理

def validate_draw(d):
    """校验单条开奖记录（期号 5 位：YY+NNN，如 26140；前区 5 个 1-35，后区 2 个 1-12）。"""
    try:
        fronts = d["front"]
        backs = d["back"]
        return (
            isinstance(d["issue"], str) and re.fullmatch(r"\d{5}", d["issue"])
            and len(fronts) == FRONT_COUNT and len(set(fronts)) == FRONT_COUNT
            and all(FRONT_MIN <= n <= FRONT_MAX for n in fronts)
            and len(backs) == BACK_COUNT and len(set(backs)) == BACK_COUNT
            and all(BACK_MIN <= n <= BACK_MAX for n in backs)
        )
    except (KeyError, TypeError):
        return False


def load_data():
    """加载历史开奖数据，按期号升序返回。"""
    if not DATA_FILE.exists():
        sys.exit(f"未找到数据文件：{DATA_FILE}")
    draws = json.loads(DATA_FILE.read_text(encoding="utf-8"))
    draws.sort(key=lambda d: d["issue"])
    return draws


def _open_with_ssl_fallback(req, timeout):
    """打开 URL；证书校验失败（代理环境）时降级为不校验重试。"""
    try:
        return urllib.request.urlopen(req, timeout=timeout)
    except (ssl.SSLError, urllib.error.URLError):
        ctx = ssl.create_default_context()
        ctx.check_hostname = False
        ctx.verify_mode = ssl.CERT_NONE
        return urllib.request.urlopen(req, timeout=timeout, context=ctx)


def fetch_500(start_issue, end_issue, allow_empty=False):
    """从 500.com 大乐透历史数据页抓取特定期号范围（GBK 编码 HTML）。

    期号为官方 5 位短号（YY+NNN，如 26140），直接使用无需转换。
    页面行结构：<tr class="t_tr1"> 内依次为 序号、期号、5 个前区、2 个后区、……、开奖日期。
    """
    url = (f"https://datachart.500.com/dlt/history/newinc/history.php"
           f"?start={start_issue}&end={end_issue}")
    req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
    with _open_with_ssl_fallback(req, 30) as resp:
        text = resp.read().decode("gb18030", errors="ignore")
    draws = []
    for row in re.findall(r'<tr class="t_tr1">(.*?)</tr>', text, re.S):
        cells = [re.sub(r"<[^>]+>", "", c).strip()
                 for c in re.findall(r"<td[^>]*>(.*?)</td>", row, re.S)]
        idx = next((i for i, c in enumerate(cells) if re.fullmatch(r"\d{5}", c)), None)
        if idx is None:
            continue
        try:
            fronts = sorted(int(c) for c in cells[idx + 1: idx + 6])
            backs = sorted(int(c) for c in cells[idx + 6: idx + 8])
        except ValueError:
            continue
        date = next((c for c in cells if re.fullmatch(r"20\d{2}-\d{2}-\d{2}", c)), "")
        draws.append({"issue": cells[idx], "date": date, "front": fronts, "back": backs})
    if not draws and not allow_empty:
        raise RuntimeError("500.com 未解析到任何开奖数据")
    return [d for d in draws if validate_draw(d)]


def fetch_500_incremental(latest_issue, back=5, forward=30):
    """围绕已知最新期号做增量抓取，自动处理期号跨年滚动（与 ssq 同款逻辑）。

    期号格式 YYNNN，NNN 每年从 001 重新计数。跨年拆成
    "本年尾部 + 次年开头"两段抓取后合并。
    """
    year, nn = int(latest_issue[:2]), int(latest_issue[2:])
    ranges = [(f"{year:02d}{max(nn - back, 1):03d}", f"{year:02d}{nn + forward:03d}")]
    if nn + forward > ISSUES_PER_YEAR:
        overflow = nn + forward - ISSUES_PER_YEAR
        ranges.append((f"{year + 1:02d}001", f"{year + 1:02d}{overflow:03d}"))
    merged = {}
    for start, end in ranges:
        for d in fetch_500(start, end, allow_empty=True):
            merged[d["issue"]] = d
    if not merged:
        raise RuntimeError("500.com 未解析到任何开奖数据")
    return sorted(merged.values(), key=lambda d: d["issue"])


def update_data(count=100):
    """更新历史数据：体彩官网接口有 WAF 反爬（返回人机校验页），
    与 GitHub Actions runner 兼容性一致，直接使用 500.com 数据源。

    已有数据库：围绕最新期号抓增量窗口（自动跨年）；
    首次建库：按年分段拉取最近 3 个年度（每年约 154 期，不存在的期自动跳过）。
    """
    old_draws = load_data() if DATA_FILE.exists() else []
    if old_draws:
        latest = old_draws[-1]["issue"]
        fetched = fetch_500_incremental(latest)
    else:
        year = datetime.now().year % 100
        fetched = []
        for y in range(year - 2, year + 1):
            fetched += fetch_500(f"{y:02d}001", f"{y:02d}{ISSUES_PER_YEAR:03d}",
                                 allow_empty=True)
    print(f"数据源：500.com（{len(fetched)} 期）")

    old = {d["issue"]: d for d in old_draws}
    skipped = 0
    for d in fetched:
        if not validate_draw(d):
            skipped += 1
            continue
        if not d["date"] and d["issue"] in old:
            d["date"] = old[d["issue"]]["date"]
        old[d["issue"]] = d
    if skipped:
        print(f"⚠️ 跳过 {skipped} 条格式异常的数据")
    merged = sorted(old.values(), key=lambda d: d["issue"])
    DATA_FILE.write_text(
        json.dumps(merged, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )
    export_static(merged)
    print(f"数据更新完成，共 {len(merged)} 期（{merged[0]['issue']} ~ {merged[-1]['issue']}）")


def export_static(draws):
    """预生成前端所需的静态 JSON 文件（static/data/dlt/）。

    - stats_<窗口>.json：各统计窗口的完整统计结果；
    - weights.json：推荐模型基础得分（频率 50% + 遗漏 30%，随机项前端生成时加入）；
    - backtest_<窗口>.json：固定种子可复现的历史回测；
    - draws.json：全量开奖数据（中奖查询按期号查找）；
    - info.json：数据概况与生成时间。
    """
    STATIC_DIR.mkdir(parents=True, exist_ok=True)
    for w in WINDOWS:
        payload = stats_dict(draws, min(w, len(draws)))
        (STATIC_DIR / f"stats_{w}.json").write_text(
            json.dumps(payload, ensure_ascii=False) + "\n", encoding="utf-8"
        )
    front_base, back_base = base_scores(draws)
    weights = {"front": sorted(front_base.items()), "back": sorted(back_base.items())}
    (STATIC_DIR / "weights.json").write_text(
        json.dumps(weights, ensure_ascii=False) + "\n", encoding="utf-8"
    )
    for w in WINDOWS:
        bt = backtest(draws, window=min(w, max(1, len(draws) // 5)))
        (STATIC_DIR / f"backtest_{w}.json").write_text(
            json.dumps(bt, ensure_ascii=False) + "\n", encoding="utf-8"
        )
    (STATIC_DIR / "draws.json").write_text(
        json.dumps(draws, ensure_ascii=False) + "\n", encoding="utf-8"
    )
    info_range = [draws[0]["issue"], draws[-1]["issue"]]
    info_file = STATIC_DIR / "info.json"
    generated_at = datetime.now().isoformat(timespec="seconds")
    if info_file.exists():
        try:
            old_info = json.loads(info_file.read_text(encoding="utf-8"))
            if old_info.get("total") == len(draws) and old_info.get("range") == info_range:
                generated_at = old_info.get("generated_at", generated_at)
        except (ValueError, OSError):
            pass
    info = {
        "total": len(draws),
        "range": info_range,
        "generated_at": generated_at,
    }
    info_file.write_text(
        json.dumps(info, ensure_ascii=False) + "\n", encoding="utf-8"
    )
    print(f"静态统计文件已生成 → {STATIC_DIR}")


# ---------------------------------------------------------------- 统计分析

def frequency(draws, window=None):
    """统计前区/后区出现次数。window 指定只统计最近 N 期。"""
    scope = draws[-window:] if window else draws
    front_freq = {i: 0 for i in range(FRONT_MIN, FRONT_MAX + 1)}
    back_freq = {i: 0 for i in range(BACK_MIN, BACK_MAX + 1)}
    for d in scope:
        for n in d["front"]:
            front_freq[n] += 1
        for n in d["back"]:
            back_freq[n] += 1
    return front_freq, back_freq


def omission(draws):
    """遗漏值：自该号码最近一次开出至今的期数。"""
    front_omit = {i: len(draws) for i in range(FRONT_MIN, FRONT_MAX + 1)}
    back_omit = {i: len(draws) for i in range(BACK_MIN, BACK_MAX + 1)}
    for back, d in enumerate(reversed(draws), start=1):
        for n in d["front"]:
            if front_omit[n] == len(draws):
                front_omit[n] = back - 1
        for n in d["back"]:
            if back_omit[n] == len(draws):
                back_omit[n] = back - 1
    return front_omit, back_omit


def stats_dict(draws, window=30):
    """返回结构化统计信息（供 CLI 与 Web 共用）。

    包含：样本范围、前/后区热冷号、当前遗漏、奇偶分布、
    全量频率表（用于前端热力图）以及最近 10 期开奖号码。
    """
    scope = draws[-window:]
    front_freq, back_freq = frequency(draws, window)
    front_omit, back_omit = omission(draws)

    odd_even = {"odd": 0, "even": 0, "balanced": 0}
    for d in scope:
        odd = sum(n % 2 for n in d["front"])
        odd_even["odd" if odd >= 4 else "even" if odd <= 1 else "balanced"] += 1

    return {
        "total": len(draws),
        "range": [draws[0]["issue"], draws[-1]["issue"]],
        "window": len(scope),
        "window_range": [scope[0]["issue"], scope[-1]["issue"]],
        "hot_front": sorted(front_freq.items(), key=lambda kv: kv[1], reverse=True)[:8],
        "cold_front": sorted(front_freq.items(), key=lambda kv: kv[1])[:8],
        "hot_back": sorted(back_freq.items(), key=lambda kv: kv[1], reverse=True)[:5],
        "cold_back": sorted(back_freq.items(), key=lambda kv: kv[1])[:5],
        "omit_front": sorted(front_omit.items(), key=lambda kv: kv[1], reverse=True)[:6],
        "omit_back": sorted(back_omit.items(), key=lambda kv: kv[1], reverse=True)[:4],
        "front_freq": front_freq,
        "back_freq": back_freq,
        "front_omit": front_omit,
        "back_omit": back_omit,
        "odd_even": odd_even,
        "recent": draws[-10:],
    }


def show_stats(draws, window=30):
    """打印最近 window 期的统计分析。"""
    s = stats_dict(draws, window)
    print(f"\n{'='*60}")
    print(f" 最近 {s['window']} 期统计（{s['window_range'][0]} ~ {s['window_range'][1]}）")
    print(f"{'='*60}")

    print("\n前区热号 TOP8 :", " ".join(f"{n:02d}({c})" for n, c in s["hot_front"]))
    print("前区冷号 TOP8 :", " ".join(f"{n:02d}({c})" for n, c in s["cold_front"]))

    print("\n后区热号 TOP5 :", " ".join(f"{n:02d}({c})" for n, c in s["hot_back"]))
    print("后区冷号 TOP5 :", " ".join(f"{n:02d}({c})" for n, c in s["cold_back"]))

    print("\n前区当前最大遗漏:", " ".join(f"{n:02d}(遗漏{v})" for n, v in s["omit_front"]))
    print("后区当前最大遗漏:", " ".join(f"{n:02d}(遗漏{v})" for n, v in s["omit_back"]))

    oe = s["odd_even"]
    print(f"\n奇偶分布: 奇多:{oe['odd']}  偶多:{oe['even']}  均衡:{oe['balanced']}")


# ---------------------------------------------------------------- 推荐算法

def base_scores(draws, w_freq=0.5, w_omit=0.3, decay=0.97):
    """计算前区/后区基础得分（频率项 + 遗漏项，不含随机扰动）。"""
    n = len(draws)
    front_w = {i: 0.0 for i in range(FRONT_MIN, FRONT_MAX + 1)}
    back_w = {i: 0.0 for i in range(BACK_MIN, BACK_MAX + 1)}
    for idx, d in enumerate(draws):
        weight = decay ** (n - idx - 1)
        for f in d["front"]:
            front_w[f] += weight
        for b in d["back"]:
            back_w[b] += weight

    front_omit, back_omit = omission(draws)

    def normalize(d):
        lo, hi = min(d.values()), max(d.values())
        span = (hi - lo) or 1.0
        return {k: (v - lo) / span for k, v in d.items()}

    front_w_n, back_w_n = normalize(front_w), normalize(back_w)
    front_o_n, back_o_n = normalize(front_omit), normalize(back_omit)

    front_base = {i: w_freq * front_w_n[i] + w_omit * front_o_n[i] for i in front_w_n}
    back_base = {i: w_freq * back_w_n[i] + w_omit * back_o_n[i] for i in back_w_n}
    return front_base, back_base


def weighted_pick(weights, k):
    """按权重不放回抽取 k 个号码。"""
    pool = dict(weights)
    picked = []
    for _ in range(k):
        total = sum(pool.values())
        r = random.uniform(0, total)
        acc = 0.0
        hit = None
        for num, w in pool.items():
            acc += w
            if r <= acc:
                hit = num
                break
        if hit is None:
            hit = next(reversed(pool))
        picked.append(hit)
        del pool[hit]
    return sorted(picked)


def structurally_sane(fronts):
    """结构过滤：与历史形态保持大体一致（非强制，仅减少极端形态）。"""
    odd = sum(n % 2 for n in fronts)
    if odd in (0, 5):            # 全奇/全偶，历史极少出现
        return False
    if sum(fronts) < 55 or sum(fronts) > 125:   # 和值极端区间（5 个 1-35，均值约 90）
        return False
    consecutive = sum(1 for a, b in zip(fronts, fronts[1:]) if b - a == 1)
    if consecutive >= 3:         # 3 组以上连号
        return False
    return True


def _recommend_from_base(front_base, back_base, count, w_rand=0.2, max_attempts=500):
    """在已算好的基础得分上生成 count 组推荐（回测蒙特卡洛抽样的内层循环）。"""
    picks, seen = [], set()
    attempts = 0
    while len(picks) < count and attempts < max_attempts * count:
        attempts += 1
        front_w = {i: s + w_rand * random.random() for i, s in front_base.items()}
        fronts = tuple(weighted_pick(front_w, FRONT_COUNT))
        if fronts in seen:
            continue
        if not structurally_sane(fronts):
            continue
        back_w = {i: s + w_rand * random.random() for i, s in back_base.items()}
        backs = tuple(weighted_pick(back_w, BACK_COUNT))
        seen.add(fronts)
        picks.append((list(fronts), list(backs)))
    return picks


def recommend(draws, count=10, max_attempts=500, w_rand=0.2):
    """生成 count 组推荐号码（前区组合不重复）。

    每组抽取前都在基础得分上重新加入随机扰动，避免组间号码高度雷同。
    """
    front_base, back_base = base_scores(draws)
    return _recommend_from_base(front_base, back_base, count, w_rand, max_attempts)


# ---------------------------------------------------------------- 历史回测

def backtest(draws, window=20, count=10, trials=50, seed=42):
    """蒙特卡洛历史回测：对最近 window 期，逐期用"该期之前的数据"训练，
    用 trials 个不同种子各生成 count 组推荐，命中取统计均值；
    纯随机基线同口径对照。所有种子固定，结果完全可复现。

    评估口径：每次试验取"命中最好的一注"（先比前区命中数，再比后区命中数），
    另统计后区 2 码在 count 注中"任一命中"与"全部命中"的比率。

    返回 {"draws": [逐期明细], "summary": {"model"/"random": 汇总指标}}。
    """
    if len(draws) <= window:
        raise ValueError(f"数据不足：共 {len(draws)} 期，无法回测最近 {window} 期")
    records = []
    for i in range(len(draws) - window, len(draws)):
        train, actual = draws[:i], draws[i]
        a_front, a_back = set(actual["front"]), set(actual["back"])
        front_base, back_base = base_scores(train)

        def run_trials(kind):
            hits, back_anys, back_boths = [], [], []
            for t in range(trials):
                random.seed(f"{kind}-{seed}-{actual['issue']}-{t}")
                if kind == "model":
                    picks = _recommend_from_base(front_base, back_base, count)
                else:
                    picks = [
                        (sorted(random.sample(range(FRONT_MIN, FRONT_MAX + 1), FRONT_COUNT)),
                         sorted(random.sample(range(BACK_MIN, BACK_MAX + 1), BACK_COUNT)))
                        for _ in range(count)
                    ]
                best = max(picks, key=lambda p: (
                    len(set(p[0]) & a_front), len(set(p[1]) & a_back)))
                hits.append(len(set(best[0]) & a_front))
                back_anys.append(any(set(p[1]) & a_back for p in picks))
                back_boths.append(any(len(set(p[1]) & a_back) == BACK_COUNT for p in picks))
            avg = sum(hits) / len(hits)
            var = sum((h - avg) ** 2 for h in hits) / len(hits)
            return {
                "avg_front_hits": round(avg, 2),
                "std_front_hits": round(var ** 0.5, 2),
                "max_front_hits": max(hits),
                "back_any_rate": round(sum(back_anys) / len(back_anys), 2),
                "back_both_rate": round(sum(back_boths) / len(back_boths), 2),
            }

        records.append({
            "issue": actual["issue"], "date": actual["date"],
            "actual": {"front": actual["front"], "back": actual["back"]},
            "model": run_trials("model"),
            "random": run_trials("random"),
        })

    def summarize(key):
        avgs = [r[key]["avg_front_hits"] for r in records]
        return {
            "avg_front_hits": round(sum(avgs) / len(avgs), 2),
            "std_front_hits": round(
                sum(r[key]["std_front_hits"] for r in records) / len(records), 2),
            "max_front_hits": max(r[key]["max_front_hits"] for r in records),
            "back_any_rate": round(
                sum(r[key]["back_any_rate"] for r in records) / len(records), 2),
            "back_both_rate": round(
                sum(r[key]["back_both_rate"] for r in records) / len(records), 2),
        }

    return {
        "window": window, "count": count, "trials": trials,
        "range": [records[0]["issue"], records[-1]["issue"]],
        "draws": records,
        "summary": {"model": summarize("model"), "random": summarize("random")},
    }


def show_backtest(draws, window=20, count=10, trials=50):
    """打印蒙特卡洛历史回测结果（模型 vs 纯随机基线）。"""
    bt = backtest(draws, window=window, count=count, trials=trials)
    ms, rs = bt["summary"]["model"], bt["summary"]["random"]
    print(f"\n{'='*84}")
    print(f" 历史回测：最近 {bt['window']} 期（{bt['range'][0]} ~ {bt['range'][1]}）"
          f"，每期 {bt['trials']} 次抽样 × {bt['count']} 组")
    print(f"{'='*84}")
    print(f" {'期号':<7} {'实际开奖':<24} {'模型（均值±波动, 后区）':<28} {'随机（均值±波动, 后区）'}")
    print("-" * 84)
    for r in bt["draws"]:
        actual = (" ".join(f"{n:02d}" for n in r["actual"]["front"]) +
                  " + " + " ".join(f"{n:02d}" for n in r["actual"]["back"]))
        m, rd = r["model"], r["random"]
        m_txt = f"{m['avg_front_hits']:.1f}前±{m['std_front_hits']:.1f} 任一{m['back_any_rate']:.0%}/全{m['back_both_rate']:.0%}"
        r_txt = f"{rd['avg_front_hits']:.1f}前±{rd['std_front_hits']:.1f} 任一{rd['back_any_rate']:.0%}/全{rd['back_both_rate']:.0%}"
        print(f" {r['issue']:<7} {actual:<24} {m_txt:<28} {r_txt}")
    print("-" * 84)
    print(f" 前区平均命中（每期最佳一注的抽样均值）：模型 {ms['avg_front_hits']}±{ms['std_front_hits']}  vs  随机 {rs['avg_front_hits']}±{rs['std_front_hits']}")
    print(f" 前区单场最高命中：模型 {ms['max_front_hits']} 个  vs  随机 {rs['max_front_hits']} 个")
    print(f" 后区命中率：任一 模型 {ms['back_any_rate']:.0%} vs 随机 {rs['back_any_rate']:.0%}；全中 模型 {ms['back_both_rate']:.0%} vs 随机 {rs['back_both_rate']:.0%}")
    print(f"\n* 每期只用该期之前的数据训练；每期 {bt['trials']} 个不同种子各推荐 {bt['count']} 组取平均，")
    print("  排除单一种子的运气成分；所有种子固定，结果可复现。")
    print("  模型若优于随机基线不代表未来有效——历史命中好可能是过拟合或运气。")
    return bt


# ---------------------------------------------------------------- 中奖查询

# (前区命中数, 后区命中数) → (奖项, 单注基本奖金)；一等奖/二等奖为浮动奖金
PRIZE_TABLE = {
    (5, 2): ("一等奖", "浮动奖金（追加按 80% 加派）"),
    (5, 1): ("二等奖", "浮动奖金（追加按 80% 加派）"),
    (5, 0): ("三等奖", "10000 元（追加按 50% 加派）"),
    (4, 2): ("四等奖", "3000 元（追加按 50% 加派）"),
    (4, 1): ("五等奖", "300 元（追加按 50% 加派）"),
    (3, 2): ("六等奖", "200 元（追加按 50% 加派）"),
    (4, 0): ("七等奖", "100 元（追加按 50% 加派）"),
    (3, 1): ("八等奖", "15 元（追加按 50% 加派）"),
    (2, 2): ("八等奖", "15 元（追加按 50% 加派）"),
    (3, 0): ("九等奖", "5 元（追加按 50% 加派）"),
    (2, 1): ("九等奖", "5 元（追加按 50% 加派）"),
    (1, 2): ("九等奖", "5 元（追加按 50% 加派）"),
    (0, 2): ("九等奖", "5 元（追加按 50% 加派）"),
}
PRIZE_ORDER = ["一等奖", "二等奖", "三等奖", "四等奖", "五等奖",
               "六等奖", "七等奖", "八等奖", "九等奖"]


def find_draw(draws, issue):
    """按期号查找开奖记录，未找到返回 None。"""
    issue = str(issue).strip()
    for d in draws:
        if d["issue"] == issue:
            return d
    return None


def validate_ticket(fronts, backs):
    """校验一注单式彩票（前区 5 个 1-35 不重复，后区 2 个 1-12 不重复）。"""
    return (len(fronts) == FRONT_COUNT and len(set(fronts)) == FRONT_COUNT
            and all(FRONT_MIN <= n <= FRONT_MAX for n in fronts)
            and len(backs) == BACK_COUNT and len(set(backs)) == BACK_COUNT
            and all(BACK_MIN <= n <= BACK_MAX for n in backs))


def check_prize(fronts, backs, draw):
    """对照开奖记录计算一注彩票的奖项。

    返回 {"front_hits", "hit_fronts", "back_hits", "hit_backs", "prize", "amount"}。
    """
    hit_fronts = sorted(set(fronts) & set(draw["front"]))
    hit_backs = sorted(set(backs) & set(draw["back"]))
    prize, amount = PRIZE_TABLE.get((len(hit_fronts), len(hit_backs)), (None, None))
    return {
        "front_hits": len(hit_fronts), "hit_fronts": hit_fronts,
        "back_hits": len(hit_backs), "hit_backs": hit_backs,
        "prize": prize, "amount": amount,
    }


def validate_compound(fronts, backs):
    """校验复式投注合法性。

    前区复式：6-20 个前区 + 2 个后区
    后区复式：5 个前区 + 3-12 个后区
    双区复式：6-20 个前区 + 3-12 个后区
    返回 True 表示是合法的复式投注（单式返回 False，由 validate_ticket 处理）。
    """
    fronts = list(dict.fromkeys(fronts))
    backs = list(dict.fromkeys(backs))
    front_ok = (
        FRONT_COUNT <= len(fronts) <= 20
        and all(FRONT_MIN <= n <= FRONT_MAX for n in fronts)
    )
    back_ok = (
        BACK_COUNT <= len(backs) <= BACK_MAX
        and all(BACK_MIN <= n <= BACK_MAX for n in backs)
    )
    is_compound = len(fronts) > FRONT_COUNT or len(backs) > BACK_COUNT
    return front_ok and back_ok and is_compound


def expand_compound(fronts, backs):
    """将复式投注拆分为所有单式组合（前区 C(n,5) × 后区 C(m,2) 注）。"""
    fronts = sorted(set(fronts))
    backs = sorted(set(backs))
    singles = []
    for f_combo in itertools.combinations(fronts, FRONT_COUNT):
        for b_combo in itertools.combinations(backs, BACK_COUNT):
            singles.append({"fronts": sorted(f_combo), "backs": sorted(b_combo)})
    return singles


def validate_dantuo(dan, tuo, backs):
    """校验前区胆拖投注：胆码 1-4 个 + 拖码补齐后前区总数 6-20，后区 2-12 个。"""
    dan = sorted(set(dan))
    tuo = sorted(set(tuo))
    backs = sorted(set(backs))
    if not (1 <= len(dan) <= 4):
        return False
    if set(dan) & set(tuo):
        return False
    all_front = dan + tuo
    return (6 <= len(all_front) <= 20
            and all(FRONT_MIN <= n <= FRONT_MAX for n in all_front)
            and BACK_COUNT <= len(backs) <= BACK_MAX
            and all(BACK_MIN <= b <= BACK_MAX for b in backs))


def expand_dantuo(dan, tuo, backs):
    """将前区胆拖拆分为单式组合：拖码中补 (5 - 胆码数) 个 × 后区 C(m,2)。"""
    dan = sorted(set(dan))
    tuo = sorted(set(tuo))
    backs = sorted(set(backs))
    singles = []
    need = FRONT_COUNT - len(dan)
    for t_combo in itertools.combinations(tuo, need):
        fronts = sorted(dan + list(t_combo))
        for b_combo in itertools.combinations(backs, BACK_COUNT):
            singles.append({"fronts": fronts, "backs": sorted(b_combo)})
    return singles


def _extract_ints(text):
    """从文本中提取所有整数（用于解析投注行）。"""
    return [int(x) for x in re.findall(r"\b\d+\b", text)]


def parse_ticket_line(line):
    """解析一行投注文本，支持单式/复式/前区胆拖。

    格式：
      单式：    "01 05 12 18 23 + 07 09"
      前区复式："01 05 12 18 23 30 + 07 09"        （6-20 前区 + 2 后区）
      后区复式："01 05 12 18 23 + 07 09 11"        （5 前区 + 3-12 后区）
      双区复式："01 05 12 18 23 30 + 07 09 11"     （6-20 前区 + 3-12 后区）
      前区胆拖："03 | 01 05 12 18 23 + 07 09"      （1-4 胆码 | 拖码 + 后区）

    若行中无 '+'，则默认最后 2 个数字为后区、其余为前区。
    返回 {"type": "single"/"compound"/"dantuo", "singles": [...], "original": line,
          "fronts": [...], "backs": [...]}；解析失败返回 None。
    """
    line = line.strip()
    if not line:
        return None

    # 前区胆拖：胆码 | 拖码 + 后区
    if "|" in line:
        dan_part, rest = re.split(r"\s*\|\s*", line, maxsplit=1)
        if "+" in rest:
            tuo_part, back_part = re.split(r"\s*\+\s*", rest, maxsplit=1)
        else:
            return None
        dan = sorted(set(_extract_ints(dan_part)))
        tuo = sorted(set(_extract_ints(tuo_part)))
        backs = sorted(set(_extract_ints(back_part)))
        if validate_dantuo(dan, tuo, backs):
            return {
                "type": "dantuo",
                "singles": expand_dantuo(dan, tuo, backs),
                "original": line,
                "fronts": sorted(set(dan + tuo)),
                "backs": backs,
                "dan": dan, "tuo": tuo,
            }
        return None

    if "+" in line:
        front_part, back_part = re.split(r"\s*\+\s*", line, maxsplit=1)
        front_nums = _extract_ints(front_part)
        back_nums = _extract_ints(back_part)
    else:
        nums = _extract_ints(line)
        if len(nums) < FRONT_COUNT + BACK_COUNT:
            return None
        front_nums = nums[:-BACK_COUNT]
        back_nums = nums[-BACK_COUNT:]

    fronts = list(dict.fromkeys(front_nums))
    backs = list(dict.fromkeys(back_nums))

    # 先尝试单式
    if validate_ticket(fronts, backs):
        return {
            "type": "single",
            "singles": [{"fronts": sorted(fronts), "backs": sorted(backs)}],
            "original": line,
            "fronts": sorted(fronts), "backs": sorted(backs),
        }

    # 再尝试复式
    if validate_compound(fronts, backs):
        return {
            "type": "compound",
            "singles": expand_compound(fronts, backs),
            "original": line,
            "fronts": sorted(fronts), "backs": sorted(backs),
        }
    return None


# ---------------------------------------------------------------- 入口

def main():
    parser = argparse.ArgumentParser(description="超级大乐透历史数据分析与号码推荐")
    parser.add_argument("-n", "--count", type=int, default=10, help="推荐号码组数（默认 10）")
    parser.add_argument("-w", "--window", type=int, default=30, help="统计窗口期数（默认 30）")
    parser.add_argument("-s", "--stats", action="store_true", help="只显示统计分析，不推荐号码")
    parser.add_argument("--seed", type=int, default=None, help="随机种子（固定后推荐结果可复现）")
    parser.add_argument("-b", "--backtest", type=int, metavar="N", nargs="?", const=20,
                        help="历史回测最近 N 期（默认 20）：模型 vs 纯随机基线")
    parser.add_argument("--trials", type=int, default=50,
                        help="回测每期的蒙特卡洛抽样次数（默认 50）")
    parser.add_argument("--check", metavar="ISSUE", help="查询彩票是否中奖（配合 --front / --back）")
    parser.add_argument("--front", metavar="N1,N2,…,N5", help="彩票前区号码，逗号或空格分隔")
    parser.add_argument("--back", metavar="N1,N2", help="彩票后区号码，逗号或空格分隔")
    parser.add_argument("-u", "--update", type=int, metavar="N", nargs="?", const=100,
                        help="更新最近 N 期数据（默认 100）")
    args = parser.parse_args()

    if args.seed is not None:
        random.seed(args.seed)

    if args.update:
        update_data(args.update)
        return

    draws = load_data()
    print(f"已加载 {len(draws)} 期历史数据（{draws[0]['issue']} ~ {draws[-1]['issue']}）")

    if args.check:
        if not args.front or not args.back:
            parser.error("--check 需要同时提供 --front 和 --back")
        try:
            fronts = sorted(int(x) for x in re.split(r"[,\s]+", args.front.strip()) if x)
            backs = sorted(int(x) for x in re.split(r"[,\s]+", args.back.strip()) if x)
        except ValueError:
            sys.exit("号码格式错误，示例：--front \"01,05,12,18,23\" --back \"07,09\"")

        parsed = parse_ticket_line(" ".join(f"{n:02d}" for n in fronts) +
                                   " + " + " ".join(f"{b:02d}" for b in backs))
        if parsed is None:
            sys.exit("号码不合法：前区 5-20 个（1-35 不重复），后区 2-12 个（1-12 不重复）；"
                     "前区>5 或 后区>2 即为复式投注")
        draw = find_draw(draws, args.check)
        if draw is None:
            sys.exit(f"未找到 {args.check} 期开奖数据（当前数据 {draws[0]['issue']} ~ {draws[-1]['issue']}）")

        actual = (" ".join(f"{n:02d}" for n in draw["front"]) +
                  " + " + " ".join(f"{n:02d}" for n in draw["back"]))
        print(f"\n{draw['issue']} 期开奖号码：{actual}")
        if parsed["type"] in ("compound", "dantuo"):
            label = "复式" if parsed["type"] == "compound" else "前区胆拖"
            print(f"您的投注为{label}：共 {len(parsed['singles'])} 注单式")
            prize_counts = {}
            for s in parsed["singles"]:
                r = check_prize(s["fronts"], s["backs"], draw)
                if r["prize"]:
                    prize_counts[r["prize"]] = prize_counts.get(r["prize"], 0) + 1
            if prize_counts:
                summary = "  ·  ".join(f"{p} × {c}" for p, c in sorted(
                    prize_counts.items(), key=lambda kv: PRIZE_ORDER.index(kv[0])))
                print(f"🎉 中奖情况：{summary}")
            else:
                print("未中奖，再接再厉！")
        else:
            s = parsed["singles"][0]
            r = check_prize(s["fronts"], s["backs"], draw)
            ticket = (" ".join(f"{n:02d}" for n in s["fronts"]) +
                      " + " + " ".join(f"{n:02d}" for n in s["backs"]))
            print(f"您的彩票号码　　：{ticket}")
            print(f"命中：前区 {r['front_hits']} 个（{' '.join(f'{n:02d}' for n in r['hit_fronts']) or '无'}）"
                  f"，后区 {r['back_hits']} 个（{' '.join(f'{n:02d}' for n in r['hit_backs']) or '无'}）")
            if r["prize"]:
                print(f"🎉 恭喜！中{r['prize']}（{r['amount']}）")
            else:
                print("未中奖，再接再厉！")
        return

    if args.backtest:
        show_backtest(draws, window=args.backtest, count=args.count, trials=args.trials)
        return

    show_stats(draws, args.window)
    if args.stats:
        return

    picks = recommend(draws, count=args.count)
    print(f"\n{'='*60}")
    print(f" 基于加权概率模型推荐 {len(picks)} 组号码")
    print(f"{'='*60}")
    print(f" {'序号':<4} {'前区':<24} {'后区':<8}")
    print("-" * 60)
    for i, (fronts, backs) in enumerate(picks, 1):
        print(f" {i:<5} {' '.join(f'{n:02d}' for n in fronts):<26} {' '.join(f'{n:02d}' for n in backs)}")

    print("\n* 每期开奖均为独立随机事件，以上号码仅供娱乐参考，不构成投注建议。")


if __name__ == "__main__":
    main()
