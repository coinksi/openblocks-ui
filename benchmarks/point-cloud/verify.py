import sys, json, csv, math, statistics as stats
from pathlib import Path

p = Path(sys.argv[1]) if len(sys.argv) > 1 else Path("artifacts/cloud-results")
rows = list(csv.DictReader((p / "runs.csv").open()))
renderers = ["svg", "canvas2d", "webgl2"]
counts = [1000, 5000, 16000, 50000, 100000, 500000]
assert len(rows) == 54
result = []
for count in counts:
    for renderer in renderers:
        runs = [
            r for r in rows if int(r["count"]) == count and r["renderer"] == renderer
        ]
        assert sorted(r["trial"] for r in runs) == ["1", "2", "3"]
        gaps = []
        for r in runs:
            raw = json.loads((p / f"{count}-{renderer}-{r['trial']}.json").read_text())
            a, b = raw["a"], raw["b"]
            dt = b["time"] - a["time"]
            frames = raw["frameTimesMs"]
            assert len(frames) == int(r["frames"]) and frames == sorted(frames)
            assert abs(len(frames) * 1000 / dt - float(r["fps"])) < 0.0051
            assert a["time"] <= frames[0] <= frames[-1] < b["time"]
            ids = {x["id"]: x["cpuTime"] for x in a["processInfo"]}
            cpu = (
                sum(
                    x["cpuTime"] - ids[x["id"]]
                    for x in b["processInfo"]
                    if x["id"] in ids
                )
                * 1e5
                / dt
            )
            assert abs(cpu - float(r["cpu"])) < 0.0051
            assert len(raw["gc"]) == int(r["gc"]) and len(raw["longTasks"]) == int(
                r["longTasks"]
            )
            local = sorted(y - x for x, y in zip(frames, frames[1:]))
            if local:
                for percentile in [50, 95, 99]:
                    assert (
                        abs(
                            local[math.ceil(len(local) * percentile / 100) - 1]
                            - float(r["p" + str(percentile)])
                        )
                        < 0.0051
                    )
            gaps.extend(local)
        rec = dict(count=count, renderer=renderer)
        for k in [
            "fps",
            "p50",
            "p95",
            "p99",
            "cpu",
            "mainCPU",
            "gpuCPU",
            "scriptMs",
            "mainBusy",
            "heapMiB",
            "rssMiB",
            "gc",
            "longTasks",
        ]:
            values = [float(r[k]) for r in runs if r[k]]
            rec[k] = stats.median(values) if len(values) == 3 else ""
        rec["framesTotal"] = sum(int(r["frames"]) for r in runs)
        rec["pooled1pctLow"] = (
            round(
                1000
                / stats.mean(sorted(gaps, reverse=True)[: math.ceil(len(gaps) * 0.01)]),
                2,
            )
            if len(gaps) >= 100
            else ""
        )
        result.append(rec)
with (p / "median.csv").open("w") as f:
    writer = csv.DictWriter(f, fieldnames=result[0].keys(), lineterminator="\n")
    writer.writeheader()
    writer.writerows(result)
print((p / "median.csv").read_text())
extra = p / "extended"
if extra.is_dir():
    for renderer in renderers:
        raw = json.loads((extra / f"500000-{renderer}-1.json").read_text())
        duration = raw["b"]["time"] - raw["a"]["time"]
        assert duration > 29900
        fps = len(raw["frameTimesMs"]) * 1000 / duration
        assert abs(raw["summary"]["fps"] - fps) < 0.0051
        print("500000", renderer, round(fps, 2))
