"""Match public catalogue labels without removing season or edition identity."""
import re
import unicodedata


def _season_text(value):
    digits = "〇一二三四五六七八九"

    def convert(match):
        n, unit = match.groups()
        if n.isascii():
            count = int(n)
        elif "十" in n:
            tens, ones = n.replace("两", "二").split("十")
            count = (digits.index(tens) if tens else 1) * 10 + (digits.index(ones) if ones else 0)
        else:
            count = digits.index(n.replace("两", "二"))
        return f"第{count}{unit}"

    text = unicodedata.normalize("NFKC", value).lower()
    text = re.sub(r"(?<![a-z0-9])(?:season\s*|s)([0-9]{1,3})(?![a-z0-9])",
                  lambda m: f"第{int(m[1])}季", text)
    return re.sub(r"第\s*([0-9]{1,3}|[一二两三四五六七八九]?十[一二两三四五六七八九]?|[一二两三四五六七八九])\s*([季部])", convert, text)


def matches_title(title, query):
    def compact(s):
        return re.sub(r"[\s\u200b-\u200d\ufeff·•:._—-]+", "", s)
    haystack = compact(_season_text(title))
    return all(compact(word) in haystack for word in _season_text(query).split())
