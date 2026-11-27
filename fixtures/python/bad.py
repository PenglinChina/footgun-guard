"""Python 正例样本：每条 footgun 各埋一处。"""

_cache = []


def load(items=[]):
    for item in items:
        _cache.append(item)
    return _cache


def closures():
    fns = []
    for i in range(3):
        fns.append(lambda: i)
    return fns


def check(value):
    if value is 3:
        return True
    return False


def prune(items):
    for x in items:
        if x < 0:
            items.remove(x)


def bump(mapping):
    for k in mapping:
        mapping[k] = mapping[k] + 1


class Registry:
    cache = {}

    def remember(self, key, value):
        self.cache[key] = value


def nearly(a, b):
    return 0.1 + 0.2 == 0.3
