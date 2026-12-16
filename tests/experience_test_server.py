"""Local integration fixture only; never used by the production entry point."""
import json
import os
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlsplit
import app as application


class Library(BaseHTTPRequestHandler):
    def do_GET(self):
        url = urlsplit(self.path)
        if self.headers.get("Authorization") != "Bearer test-only" or self.headers.get("X-AppId"):
            return self.send_error(401)
        if url.path == "/test/api/v2/search/episodes":
            args = parse_qs(url.query)
            if args.get("anime") != ["集成测试影片"]:
                return self.send_error(400)
            n = int(args.get("episode", ["1"])[0])
            data = {"animes": [{"animeTitle": "集成测试影片", "episodes": [
                {"episodeId": 122+n, "episodeTitle": f"第{n}话", "episodeNumber": str(n)}
            ]}]}
        elif url.path in ("/test/api/v2/comment/123", "/test/api/v2/comment/124"):
            message = "公共弹幕测试" if url.path.endswith("123") else "第二集弹幕"
            data = {"comments": [{"p": "85,1,16777215,0", "m": message}]}
        else:
            return self.send_error(404)
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.end_headers()
        self.wfile.write(json.dumps(data).encode())


if os.environ.get("TW_TEST_DANMU_PORT"):
    port = int(os.environ["TW_TEST_DANMU_PORT"])
    os.environ["DANMAKU_PROVIDER"] = "danmu_api"
    os.environ["DANMAKU_API_BASE"] = f"http://127.0.0.1:{port}/api/v2"
else:
    os.environ["DANMAKU_PROVIDER"] = ""
    library = ThreadingHTTPServer(("127.0.0.1", 0), Library)
    threading.Thread(target=library.serve_forever, daemon=True).start()
    os.environ["DANMAKU_API_BASE"] = f"http://127.0.0.1:{library.server_port}/test/api/v2"
os.environ["DANMAKU_API_TOKEN"] = "test-only"
application.socketio.run(application.app, host='127.0.0.1', port=int(os.environ['PORT']), allow_unsafe_werkzeug=True)
