"""Mesh convergence and automatic sizing built on the static solver."""
from analysis import analyze
from cli import select


def request_for(step, fix, load, size=None, **extra):
    """Build a static request, choosing faces by position such as x-min."""
    view = analyze({"type": "faces", "step": step})
    return {
        "step": step,
        "size": view["size"] if size is None else size,
        "fix": select(view, fix),
        "load": select(view, load),
        "force": [0, 0, 0],
        **extra,
    }


def extrapolate(sizes, values):
    """Richardson estimate from three meshes refined by one ratio. None if not converging."""
    first, second = values[-2] - values[-3], values[-1] - values[-2]
    if first == 0 or second == 0:
        return values[-1]
    shrink = second / first
    if not 0 < shrink < 1:
        return None
    return values[-1] + second * shrink / (1 - shrink)


def converge(request, steps=3, ratio=0.7):
    if steps < 3 or not 0 < ratio < 1:
        raise ValueError("Use at least 3 steps and a ratio between 0 and 1")
    runs = []
    for i in range(steps):
        size = float(request["size"]) * ratio**i
        out = analyze({**request, "size": size})
        runs.append({
            "size": size,
            "elements": out["elements"],
            "maxDisplacement": out["maxDisplacement"],
            "maxVonMises": out["maxVonMises"],
        })
    sizes = [r["size"] for r in runs]
    estimate = {
        key: extrapolate(sizes, [r[key] for r in runs]) for key in ("maxDisplacement", "maxVonMises")
    }
    return {"runs": runs, "estimate": estimate}


def smallest(evaluate, low, high, tolerance=0.01, limit=20):
    """Smallest value in [low, high] that passes, assuming bigger is always stronger."""
    if not 0 < low < high:
        raise ValueError("Need 0 < low < high")
    best = evaluate(high)
    if not best["ok"]:
        raise ValueError("Even the largest size fails. Raise the upper bound or change material.")
    at_low = evaluate(low)
    if at_low["ok"]:
        return low, at_low
    for _ in range(limit):
        if high - low <= tolerance * high:
            break
        middle = (low + high) / 2
        result = evaluate(middle)
        if result["ok"]:
            high, best = middle, result
        else:
            low = middle
    return high, best


def size_part(make, name, low, high, fix, load, loads, safety=2.0, deflection=None, mesh=None, **dims):
    """Find the smallest dimension `name` of a part that meets the safety factor and deflection."""

    def evaluate(value):
        step = make(**{**dims, name: value})
        out = analyze(request_for(step, fix, load, mesh, **loads))
        ok = out["safetyFactor"] is not None and out["safetyFactor"] >= safety
        if deflection is not None:
            ok = ok and out["maxDisplacement"] <= deflection
        return {
            "ok": ok,
            "safetyFactor": out["safetyFactor"],
            "maxDisplacement": out["maxDisplacement"],
            "massKg": out["massKg"],
        }

    value, result = smallest(evaluate, low, high)
    return {name: value, **result}
