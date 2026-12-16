"""Bounded access to one operator-configured danmaku provider; no client secrets."""
import base64
import hashlib
import hmac
import json
import os
import re
import threading
import time
from collections import OrderedDict
from urllib.parse import urljoin, urlparse

import requests

_cache = OrderedDict()
_lock = threading.RLock()
MAX_BYTES = 3 * 1024 * 1024


class DanmakuError(Exception):
    pass


def _aggregator():
    return os.environ.get("DANMAKU_PROVIDER", "").strip() == "danmu_api"


def _custom_base():
    # Only deployment configuration chooses the destination. The prefix can
    # include a provider-specific path, so it must never reach the room page.
    base = os.environ.get("DANMAKU_API_BASE", "").strip()
    if os.environ.get("DANMAKU_PROVIDER", "").strip() not in ("", "danmu_api") or (_aggregator() and not base):
        raise DanmakuError("请检查弹幕服务类型和地址。")
    if not base:
        return ""
    try:
        u = urlparse(base)
        local = u.hostname in ("127.0.0.1", "::1", "localhost")
        sidecar = _aggregator() and base.rstrip("/") == "http://danmu-api:9321/api/v2"
        if (not u.hostname or u.username is not None or u.password is not None
                or u.port == 0 or u.params or u.query or u.fragment
                or re.search(r"[\\\s?#]", base) or len(base) > 2048
                or not (u.scheme == "https" or (local and u.scheme == "http") or sidecar)):
            raise ValueError()
        if _aggregator():
            # danmu_api expects /{TOKEN}/api/v2, not an Authorization header.
            prefix = base.rstrip("/").removesuffix("/api/v2")
            token = os.environ.get("DANMAKU_API_TOKEN", "").strip()
            if token and not re.fullmatch(r"[A-Za-z0-9_-]{1,128}", token):
                raise ValueError()
            if sidecar and not token:
                raise ValueError()
            return prefix + ("/" + token if token else "") + "/api/v2"
    except ValueError:
        raise DanmakuError("自定义弹幕服务地址配置不正确。") from None
    return base.rstrip("/")


def configured():
    try:
        return bool(_custom_base() or (os.environ.get("DANDANPLAY_APP_ID", "").strip()
                                       and os.environ.get("DANDANPLAY_APP_SECRET", "").strip()))
    except DanmakuError:
        return False


def status():
    custom = bool(os.environ.get("DANMAKU_API_BASE", "").strip() or os.environ.get("DANMAKU_PROVIDER", "").strip())
    # Selections saved for different libraries must not share numeric IDs.
    scope = "official"
    if custom:
        secret = os.environ.get("SECRET_KEY", "").encode()
        prefix = os.environ.get("DANMAKU_API_BASE", "").strip().rstrip("/")
        scope = hmac.new(secret, prefix.encode(),
                         hashlib.sha256).hexdigest()[:24]
    if _aggregator():
        return {"available": configured(), "custom": True, "scope": "aggregate-" + scope,
                "provider": "聚合弹幕", "aggregate": True}
    return {"available": configured(), "custom": custom, "scope": scope,
            "provider": "自定义弹幕服务" if custom else "弹弹play开放弹幕网络"}


def _get(path, params):
    base = _custom_base()
    app_id = os.environ.get("DANDANPLAY_APP_ID", "").strip()
    secret = os.environ.get("DANDANPLAY_APP_SECRET", "").strip()
    token = os.environ.get("DANMAKU_API_TOKEN", "").strip() if base and not _aggregator() else ""
    if not base and (not app_id or not secret):
        raise DanmakuError("管理员尚未配置公共弹幕服务；好友弹幕仍可使用。")
    key = (base, hashlib.sha256(token.encode()).digest() if base else app_id, path, tuple(sorted(params.items())))
    with _lock:
        cached = _cache.get(key)
        if cached and cached[0] > time.monotonic():
            _cache.move_to_end(key)
            return cached[1]
    headers = {"Accept": "application/json", "Accept-Encoding": "gzip"}
    if base:
        url = base + path.removeprefix("/api/v2")
        if token:
            headers["Authorization"] = "Bearer " + token
    else:
        url = "https://api.dandanplay.net" + path
        stamp = str(int(time.time()))
        signature = base64.b64encode(hashlib.sha256((app_id + stamp + path + secret).encode()).digest()).decode()
        headers.update({"X-AppId": app_id, "X-Timestamp": stamp, "X-Signature": signature})
    try:
        for hop in range(3):
            with requests.get(url, params=params if hop == 0 else None, headers=headers,
                              timeout=(4, 15 if _aggregator() else 8), allow_redirects=False, stream=True) as response:
                if response.status_code in (301, 302, 303, 307, 308):
                    if base:
                        raise DanmakuError("自定义弹幕服务发生跳转，请配置最终接口地址。")
                    target = urljoin(url, response.headers.get("Location", ""))
                    parsed = urlparse(target)
                    if (hop == 2 or len(target) > 8192 or not path.startswith('/api/v2/comment/') or parsed.scheme != 'https'
                            or parsed.hostname not in {'cas.dandanplay.net', 'api.dandanplay.net'}
                            or parsed.port not in (None, 443) or parsed.username or parsed.password
                            or not re.fullmatch(r'/api/(?:v2/)?comment/[1-9][0-9]{0,18}', parsed.path)):
                        raise DanmakuError("弹幕服务返回了未支持的跳转，请稍后重试。")
                    # Official comments redirect to the acceleration service.
                    # Never forward developer authentication headers to that host.
                    url, headers = target, {"Accept": "application/json", "Accept-Encoding": "gzip"}
                    continue
                if response.status_code != 200:
                    raise DanmakuError("公共弹幕服务暂不可用，请稍后重试或检查服务额度。")
                raw = bytearray()
                for part in response.iter_content(65536):
                    raw.extend(part)
                    if len(raw) > MAX_BYTES:
                        raise DanmakuError("这集弹幕数据过大，暂未加载。")
                data = json.loads(raw)
                break
        if not isinstance(data, dict) or data.get("success") is False:
            raise DanmakuError("公共弹幕服务没有返回可用结果。")
    except (requests.RequestException, ValueError) as exc:
        raise DanmakuError("公共弹幕加载失败，不影响视频播放。") from exc
    # danmu_api allocates IDs from a runtime counter and caches its own
    # results. Never reuse our copy across a restart of that service.
    if _aggregator():
        return data
    with _lock:
        _cache[key] = (time.monotonic() + 600, data)
        while len(_cache) > 4:
            _cache.popitem(last=False)
    return data


_AGGREGATE_TITLE = re.compile(
    r"(?P<title>.+?)(?:\s*\((?P<year>(?:19|20)\d{2}|N/A|未知|null|undefined)\))?"
    r"\s*【(?P<category>[^】]{1,24})】\s*from\s+(?P<platform>[\w&＆.+-]{1,40})", re.I)


def _aggregate_metadata(row):
    # Only remove the known envelope, not part of a series/season name.
    match = _AGGREGATE_TITLE.fullmatch(row["title"].strip())
    if match:
        row.update(title=match["title"].strip(), platform=match["platform"],
                   category=match["category"])
        if (match["year"] or "").isdigit():
            row["year"] = match["year"]
    row["episode"] = re.sub(r"^\s*【[a-zA-Z0-9_&＆.+-]{1,64}】\s*", "", row["episode"])


def search(query, episode_number=""):
    query = " ".join(str(query).split())[:80]
    if len(query) < 2:
        return []
    params = {"anime": query} if _aggregator() else {"anime": query, "v2": "true"}
    if episode_number and re.fullmatch(r"[1-9][0-9]{0,4}", episode_number):
        params["episode"] = episode_number
    data = _get("/api/v2/search/episodes", params)
    rows = []
    animes = data.get("animes") or []
    if not isinstance(animes, list):
        raise DanmakuError("公共弹幕搜索结果格式异常，请稍后重试。")
    for anime in animes[:30]:
        if not isinstance(anime, dict):
            continue
        episodes = anime.get("episodes") or []
        if not isinstance(episodes, list):
            continue
        for episode in episodes[:500]:
            if not isinstance(episode, dict):
                continue
            ident = str(episode.get("episodeId", ""))
            if re.fullmatch(r"[1-9][0-9]{0,18}", ident):
                row = {"id": ident, "title": str(anime.get("animeTitle") or "")[:120],
                       "episode": str(episode.get("episodeTitle") or "")[:80]}
                number = str(episode.get("episodeNumber", ""))
                if re.fullmatch(r"0*[1-9][0-9]{0,4}", number) and len(number) <= 6:
                    row["number"] = int(number)
                    row["episode"] = row["episode"] or f"第{int(number)}集"
                if _aggregator():
                    _aggregate_metadata(row)
                rows.append(row)
            if len(rows) >= 500:
                return rows
    return rows


def comments(episode_id):
    if not re.fullmatch(r"[1-9][0-9]{0,18}", episode_id):
        raise DanmakuError("弹幕集数编号无效。")
    params = {"format": "json"} if _aggregator() else {"withRelated": "true"}
    data = _get("/api/v2/comment/" + episode_id, params)
    rows = []
    entries = data.get("comments") or []
    if not isinstance(entries, list):
        raise DanmakuError("公共弹幕数据格式异常，请稍后重试。")
    for entry in entries[:30000]:
        if not isinstance(entry, dict):
            continue
        parts = str(entry.get("p", "")).split(",")
        try:
            position = float(parts[0])
        except (ValueError, IndexError):
            continue
        text = str(entry.get("m", "")).strip()[:80]
        if text and 0 <= position <= 604800:
            rows.append({"id": "public-" + str(len(rows)), "time": position, "text": text, "kind": "public"})
        if len(rows) >= 10000:
            break
    return rows
