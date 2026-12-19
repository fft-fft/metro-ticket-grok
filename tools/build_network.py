#!/usr/bin/env python3
"""把 OpenMetro 的上海地铁数据收成游戏用的 network.js。

来源：https://github.com/Naptie/openmetro  data/cn-shanghai （MPL-2.0）
快照生成时间以 lines.json 的 generated_at 为准。

只保留已开通线路。磁浮线源数据里没有，按龙阳路和浦东1号2号航站楼补一条。
市域机场线在源数据里的颜色是占位灰，改成公开线路色 #3D6B8A。
共线的轨道会错开，环线会把首尾接上。坐标做了示意投影，不是官方线路图。
"""

import json
import math
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "network.js"
RAW = "https://raw.githubusercontent.com/Naptie/openmetro/main/data/cn-shanghai"

# 识字题优先用常见、不太长的站名。缺的站会跳过。
QUIZ = [
    "人民广场", "徐家汇", "陆家嘴", "静安寺", "迪士尼",
    "豫园", "莘庄", "中山公园", "世纪大道", "龙阳路",
    "五角场", "南京东路", "南京西路", "世纪公园", "上海体育馆",
    "上海火车站", "上海南站", "虹桥火车站", "汉中路", "曹杨路",
    "宜山路", "交通大学", "衡山路", "常熟路", "滴水湖",
    "美兰湖", "花木路", "奉贤新城", "嘉定北", "上海松江站",
    "沈杜公路", "市光路", "顾村公园", "西岑", "花桥",
    "港城路", "曹路", "七莘路", "金海路",     "老西门",
    "龙华", "同济大学", "上海图书馆", "桂林路",
    "漕宝路", "莲花路", "上海马戏城", "陕西南路", "张江高科",
    "川沙", "唐镇", "野生动物园", "惠南", "朱家角",
    "东方体育中心", "中华艺术宫", "龙华中路", "上海科技馆",
    "江苏路", "娄山关路", "金沙江路", "镇坪路", "大连路",
    "富锦路", "打浦桥", "肇嘉浜路", "嘉善路", "徐家汇",
]

MAP_W = 1680
PAD = 72
FISH_K = 4.2
FISH_GAIN = 2.15
GAP = 11


def load(name):
    with urllib.request.urlopen(RAW + "/" + name, timeout=60) as resp:
        return json.load(resp)


def line_key(rec):
    if "浦江" in rec["name"]:
        return "pj"
    if "机场" in rec["name"]:
        return "air"
    return str(rec["short_name"])


def line_names(key, rec):
    if key == "pj":
        return "浦江", "浦江线"
    if key == "air":
        return "机场", "机场线"
    return str(rec["short_name"]), rec["name"]


def line_color(key, rec):
    if key == "air":
        return "#3D6B8A"
    return rec["color"]


def rank(key):
    if str(key).isdigit():
        return 100 - int(key)
    return {"air": 1, "mag": 2, "pj": 3}.get(key, 0)


def line_sort(key):
    if str(key).isdigit():
        return (0, int(key))
    return (1, str(key))


def main():
    line_recs = load("lines.json")
    station_recs = load("stations.json")
    pattern_recs = load("patterns.json")
    stop_recs = load("stops.json")
    generated = line_recs["generated_at"]

    stations = {s["id"]: s for s in station_recs["records"]}
    stops = {s["id"]: s for s in stop_recs["records"]}

    def station_of(stop_id):
        return stations[stops[stop_id]["station_id"]]

    # 人民广场作投影中心。
    origin = next(s for s in stations.values() if s["name"] == "人民广场")
    lon0 = origin["location"]["lon"]
    lat0 = origin["location"]["lat"]
    cos0 = math.cos(math.radians(lat0))

    def to_km(lon, lat):
        x = (lon - lon0) * 111.320 * cos0
        y = (lat0 - lat) * 110.574
        return x, y

    def fish(x, y):
        radius = math.hypot(x, y)
        if radius < 1e-8:
            return 0.0, 0.0
        warped = FISH_GAIN * FISH_K * math.asinh(radius / FISH_K)
        scale = warped / radius
        return x * scale, y * scale

    km_of = {}
    for sid, station in stations.items():
        loc = station["location"]
        km_of[sid] = fish(*to_km(loc["lon"], loc["lat"]))

    xs = [p[0] for p in km_of.values()]
    ys = [p[1] for p in km_of.values()]
    min_x, max_x = min(xs), max(xs)
    min_y, max_y = min(ys), max(ys)
    span_x = max_x - min_x or 1
    span_y = max_y - min_y or 1
    width = MAP_W
    height = PAD * 2 + (width - PAD * 2) * (span_y / span_x)
    scale = (width - PAD * 2) / span_x

    def to_px(sid):
        x, y = km_of[sid]
        return (
            PAD + (x - min_x) * scale,
            PAD + (y - min_y) * scale,
        )

    px = {sid: to_px(sid) for sid in km_of}
    # 虹桥枢纽这类靠得很近的站，稍微掰开，避免几个站叠成一个点。
    order = list(px)
    for _ in range(16):
        moved = False
        for i in range(len(order)):
            for j in range(i + 1, len(order)):
                a, b = order[i], order[j]
                ax, ay = px[a]
                bx, by = px[b]
                dx, dy = bx - ax, by - ay
                dist = math.hypot(dx, dy)
                if dist >= 18 or dist < 0.05:
                    continue
                push = (18 - dist) / 2
                ux, uy = dx / dist, dy / dist
                px[a] = (ax - ux * push, ay - uy * push)
                px[b] = (bx + ux * push, by + uy * push)
                moved = True
        if not moved:
            break

    meta = []
    for rec in line_recs["records"]:
        if rec["status"] != "operating":
            continue
        key = line_key(rec)
        short, name = line_names(key, rec)
        meta.append({
            "id": key,
            "name": name,
            "short": short,
            "color": line_color(key, rec),
            "loop": bool(rec["loop"]),
            "source_id": rec["id"],
        })

    by_source = {item["source_id"]: item for item in meta}

    # 每条线路的站序（车站 id）。
    paths = {item["id"]: [] for item in meta}
    for pattern in pattern_recs["records"]:
        item = by_source.get(pattern["line_id"])
        if not item:
            continue
        ids = []
        for stop_id in pattern["stop_ids"]:
            sid = stops[stop_id]["station_id"]
            if not ids or ids[-1] != sid:
                ids.append(sid)
        if item["loop"] and len(ids) > 2 and ids[0] != ids[-1]:
            ax, ay = km_of[ids[0]]
            bx, by = km_of[ids[-1]]
            # 鱼眼之后的距离只用来判断是不是相邻站。
            if math.hypot(ax - bx, ay - by) < 8:
                ids = ids + [ids[0]]
            else:
                raise SystemExit("环线首尾离得太远：" + item["name"])
        paths[item["id"]].append(ids)

    # 磁浮线：源数据没有这条线，两站都在已有车站上。
    longyang = next(sid for sid, s in stations.items() if s["name"] == "龙阳路")
    airport = next(sid for sid, s in stations.items() if s["name"] == "浦东1号2号航站楼")
    meta.append({
        "id": "mag",
        "name": "磁浮线",
        "short": "磁浮",
        "color": "#1C5F5B",
        "loop": False,
        "source_id": None,
    })
    paths["mag"] = [[longyang, airport]]

    # 共线区间：同一对车站、多于一条线。
    edge_lines = {}
    for key, line_paths in paths.items():
        for ids in line_paths:
            for a, b in zip(ids, ids[1:]):
                edge = frozenset((a, b))
                edge_lines.setdefault(edge, set()).add(key)
    shared = {edge: members for edge, members in edge_lines.items() if len(members) > 1}

    def normal(a, b):
        ax, ay = px[a]
        bx, by = px[b]
        if (bx, by) < (ax, ay):
            ax, ay, bx, by = bx, by, ax, ay
        dx, dy = bx - ax, by - ay
        length = math.hypot(dx, dy) or 1
        return -dy / length, dx / length

    def draw_path(ids, key):
        if len(ids) < 2:
            return []
        points = []

        def add(pt):
            if not points or abs(points[-1][0] - pt[0]) > 0.4 or abs(points[-1][1] - pt[1]) > 0.4:
                points.append(pt)

        index = 0
        while index < len(ids) - 1:
            edge = frozenset((ids[index], ids[index + 1]))
            members = shared.get(edge)
            if not members:
                add(px[ids[index]])
                index += 1
                continue
            end = index + 1
            while end < len(ids) - 1 and shared.get(frozenset((ids[end], ids[end + 1]))) == members:
                end += 1
            ordered = sorted(members, key=line_sort)
            slot = ordered.index(key) - (len(ordered) - 1) / 2
            nx, ny = normal(ids[index], ids[end])
            ox, oy = nx * slot * GAP, ny * slot * GAP
            run = ids[index:end + 1]
            add(px[run[0]])
            if len(run) == 2:
                ax, ay = px[run[0]]
                bx, by = px[run[1]]
                for t in (0.32, 0.68):
                    add((ax + (bx - ax) * t + ox, ay + (by - ay) * t + oy))
            else:
                for sid in run[1:-1]:
                    x, y = px[sid]
                    add((x + ox, y + oy))
            add(px[run[-1]])
            index = end
        add(px[ids[-1]])
        return [[round(x, 1), round(y, 1)] for x, y in points]

    lines_out = []
    for item in sorted(meta, key=lambda it: rank(it["id"])):
        drawn = [draw_path(ids, item["id"]) for ids in paths[item["id"]]]
        drawn = [path for path in drawn if len(path) >= 2]
        lines_out.append({
            "id": item["id"],
            "name": item["name"],
            "short": item["short"],
            "color": item["color"],
            "paths": drawn,
        })

    station_lines = {sid: set() for sid in stations}
    for key, line_paths in paths.items():
        for ids in line_paths:
            for sid in ids:
                station_lines[sid].add(key)

    stations_out = []
    for sid, station in stations.items():
        lines = sorted(station_lines.get(sid) or [], key=line_sort)
        if not lines:
            continue
        x, y = px[sid]
        stations_out.append({
            "id": sid.replace("cn-shanghai-", ""),
            "name": station["name"],
            "x": round(x, 1),
            "y": round(y, 1),
            "lines": lines,
        })
    stations_out.sort(key=lambda s: (s["name"], -len(s["lines"]), s["id"]))

    have = {s["name"] for s in stations_out}
    quiz = []
    missing = []
    for name in QUIZ:
        if name in have:
            if name not in quiz and len(name) <= 6 and "·" not in name and not any(ch.isdigit() for ch in name):
                quiz.append(name)
        else:
            missing.append(name)

    # 中心附近相邻站的像素距离，用来肉眼核对疏密。
    center_names = ["人民广场", "南京东路", "陆家嘴", "静安寺", "徐家汇", "上海火车站", "豫园", "南京西路"]
    located = {s["name"]: s for s in stations_out}
    print("generated", generated)
    print("lines", len(lines_out), "stations", len(stations_out), "quiz", len(quiz))
    print("missing", " ".join(missing) or "-")
    print("map", round(width), "x", round(height), "scale_px_per_fish_km", round(scale, 2))
    for left, right in (
        ("人民广场", "南京东路"),
        ("人民广场", "陆家嘴"),
        ("人民广场", "静安寺"),
        ("人民广场", "徐家汇"),
        ("人民广场", "上海火车站"),
        ("人民广场", "豫园"),
        ("徐家汇", "上海体育馆"),
        ("龙阳路", "世纪公园"),
        ("滴水湖", "惠南"),
        ("虹桥火车站", "虹桥2号航站楼"),
    ):
        a, b = located[left], located[right]
        print(f"  {left}-{right} {math.hypot(a['x']-b['x'], a['y']-b['y']):.0f}px")

    # 最近邻，看市中心会不会挤成一团。
    nearest = []
    for name in center_names:
        src = located[name]
        best = min(
            math.hypot(src["x"] - other["x"], src["y"] - other["y"])
            for other in stations_out
            if other["id"] != src["id"]
        )
        nearest.append((best, name))
    print("center nearest", ", ".join(f"{name}:{dist:.0f}" for dist, name in nearest))

    payload = {
        "source": "OpenMetro cn-shanghai " + generated[:10],
        "width": round(width),
        "height": round(height),
        "lines": lines_out,
        "stations": stations_out,
        "quiz": quiz,
    }
    header = """/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 *
 * 上海地铁站名、线路和坐标改编自 OpenMetro 的 data/cn-shanghai（MPL-2.0）：
 * https://github.com/Naptie/openmetro
 * 快照：%s
 * 投影、共线错开、环线闭合，以及补上的磁浮线，是这个游戏做的修改。
 * 这不是上海地铁官方线路图，也不含官方标志。
 * 21 号线、22 号线在这份数据里尚未开通，因此没有画入。
 */
""" % (generated,)
    OUT.write_text(header + "window.SH_METRO = " + json.dumps(payload, ensure_ascii=False, indent=2) + ";\n", encoding="utf-8")
    print("wrote", OUT, "bytes", OUT.stat().st_size)


if __name__ == "__main__":
    main()
