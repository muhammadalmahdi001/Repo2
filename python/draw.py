"""Runs an AutoDraw program on this laptop inside the Deno sandbox."""
import json, os, shutil, subprocess

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CACHE = os.environ.get("DENO_DIR") or os.path.join(ROOT, "deno-cache")


def draw(script, seconds=300):
    deno = os.environ.get("DENO") or shutil.which("deno")
    if not deno:
        raise ValueError("Drawing is not set up on this laptop. Run the setup command again.")
    # A minimal environment: the pairing key is never visible to the drawing program.
    env = {k: os.environ[k] for k in ("PATH", "SYSTEMROOT", "TEMP", "TMP", "HOME", "USERPROFILE") if k in os.environ}
    env["DENO_DIR"] = CACHE
    env["NO_COLOR"] = "1"
    try:
        run = subprocess.run(
            [deno, "run", "--no-prompt", "--cached-only", "--no-remote", f"--allow-read={CACHE}",
             "--config", os.path.join(ROOT, "draw", "deno.json"), os.path.join(ROOT, "draw", "run.mjs")],
            input=json.dumps({"script": script}), capture_output=True, text=True, encoding="utf-8",
            env=env, timeout=seconds)
    except subprocess.TimeoutExpired:
        raise ValueError(f"Drawing stopped after {seconds} s.")
    if run.returncode != 0:
        lines = [l for l in run.stderr.splitlines() if "error" in l.lower()]
        raise ValueError((lines or ["The drawing program failed."])[0][:400])
    return json.loads(run.stdout.strip().splitlines()[-1])
