"""Local ASGI burst test. No TCP listener, network or actual GPS/Redis calls."""
import asyncio
from collections import Counter
import json
import os
from pathlib import Path
import sys
import time
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "Backend"))
import httpx
from starlette.responses import JSONResponse
from services.backend_role import BackendRoleMiddleware
from services.traffic_control import TrafficGuardMiddleware


async def burst(size, seconds=0):
    counts = Counter()
    payload = JSONResponse({"feed_state": "available", "count": 100, "buses": [
        {"bus_id": str(i), "latitude": 28.5, "longitude": 77.4} for i in range(100)]})

    def worker(*args):
        counts["calls"] += 1
        time.sleep(.04)
        return payload

    with patch.dict(os.environ, FLEET_REDIS_CACHE="0", COMBINE_WEB_FLEET="1"), \
         patch("services.backend_role._forward", side_effect=worker):
        api = BackendRoleMiddleware(None, ("api", "https://mock.invalid", "x"*32))
        transport = httpx.ASGITransport(app=TrafficGuardMiddleware(api))
        async with httpx.AsyncClient(transport=transport, base_url="https://mock.invalid") as client:
            async def read(index):
                if seconds:
                    await asyncio.sleep(max(0, start + index * seconds / size - time.perf_counter()))
                sent = time.perf_counter()
                res = await client.get("/api/buses?_refresh=" + str(index))
                counts[str(res.status_code)] += 1
                if res.status_code == 200:
                    assert res.content == payload.body
                    return (time.perf_counter() - (sent if seconds else start)) * 1000
                assert res.status_code == 429
            start = time.perf_counter()
            results = await asyncio.gather(*(read(i) for i in range(size)))
            timings = sorted(t for t in results if t is not None)
            print(json.dumps(dict(requests=size, spread_seconds=seconds, **counts,
                                  success_p95_ms=round(timings[(95*len(timings)-1)//100], 1))))
            assert (seconds or counts["calls"] == 1) and sum(counts[k] for k in ("200","429")) == size


if __name__ == "__main__":
    for size in (50, 100, 500, 1000):
        asyncio.run(burst(size))
    asyncio.run(burst(1000, 60))
