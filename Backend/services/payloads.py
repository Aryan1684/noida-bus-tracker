"""Wire compression is limited to public fleet data. Model compression is opt-in."""
import os
import zlib
from starlette.datastructures import Headers, MutableHeaders
from starlette.middleware.gzip import GZipMiddleware

MAGIC = b"NBTZ1"


def encode_model(data):
    if os.getenv("COMPRESS_MODEL_UPLOADS") != "1":
        return data
    packed = MAGIC + zlib.compress(data, 3)
    return packed if len(packed) < len(data) else data


def decode_model(data):
    return zlib.decompress(data[len(MAGIC):]) if data.startswith(MAGIC) else data


def accepts_br(header):
    for token in header.lower().split(","):
        name, *params = token.strip().split(";")
        if name.strip() == "br":
            try:
                return all(0 < float(p.strip()[2:]) <= 1 for p in params if p.strip().startswith("q="))
            except ValueError:
                return False
    return False


class FleetCompression:
    def __init__(self, app):
        self.app = app
        self.gzip = GZipMiddleware(app, minimum_size=1000, compresslevel=4)

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http" or scope["path"] not in {"/api/buses", "/api/buses/nearby"}:
            return await self.gzip(scope, receive, send)
        if not accepts_br(Headers(scope=scope).get("accept-encoding", "")):
            return await self.gzip(scope, receive, send)
        import brotli
        from starlette.concurrency import run_in_threadpool
        start = None

        async def respond(message):
            nonlocal start
            if message["type"] == "http.response.start":
                start = message
                return
            if start is not None:
                headers = MutableHeaders(scope=start)
                headers.add_vary_header("Accept-Encoding")
                body = message.get("body", b"")
                if (start["status"] == 200 and "content-encoding" not in headers
                        and len(body) >= 1000 and not message.get("more_body", False)
                        and headers.get("content-type", "").startswith("application/json")):
                    packed = await run_in_threadpool(brotli.compress, body, quality=3)
                    if len(packed) < len(body):
                        headers["Content-Encoding"] = "br"
                        headers["Content-Length"] = str(len(packed))
                        message = dict(message, body=packed)
                await send(start)
                start = None
            await send(message)
        await self.app(scope, receive, respond)
