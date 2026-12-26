"""Test NVIDIA's Kimi endpoint. Usage:  NVIDIA_API_KEY=nvapi-... python kimi_test.py"""
import os
import requests

URL = "https://integrate.api.nvidia.com/v1/chat/completions"
MODEL = os.environ.get("NVIDIA_MODEL", "moonshotai/kimi-k3.1-pro")

key = os.environ.get("NVIDIA_API_KEY")
if not key:
    raise SystemExit("Set NVIDIA_API_KEY first.")

payload = {
    "model": MODEL,
    "messages": [{"role": "user", "content": [
        {"type": "text", "text": "What is in this image?"},
        {"type": "image_url", "image_url": {
            "url": "https://assets.ngc.nvidia.com/products/api-catalog/phi-3-5-vision/example1b.jpg"}},
    ]}],
    "max_tokens": 16384,
    "seed": 0,
    "stream": True,
    "reasoning_effort": "low",
}
headers = {"Authorization": f"Bearer {key}", "Accept": "text/event-stream"}

with requests.post(URL, headers=headers, json=payload, stream=True, timeout=(10, 300)) as r:
    print("HTTP", r.status_code)
    if not r.ok:
        raise SystemExit(r.text[:500])
    for line in r.iter_lines():
        if line:
            print(line.decode("utf-8"))
