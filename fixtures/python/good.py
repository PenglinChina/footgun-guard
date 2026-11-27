"""Python 反例样本：干净写法必须零发现。"""

_cache = None


def load(items=None):
    if items is None:
        items = []
    for item in items:
        _cache.append(item)
    return _cache


def closures():
    fns = []
    for i in range(3):
        fns.append(lambda i=i: i)
    return fns


def check(value):
    if value == 3:
        return True
    return False


def prune(items):
    keep = [x for x in items if x >= 0]
    items[:] = keep


def bump(mapping):
    for k in list(mapping.keys()):
        mapping[k] = mapping[k] + 1


class Registry:
    def __init__(self):
        self.cache = {}

    def remember(self, key, value):
        self.cache[key] = value


def nearly(a, b):
    import math

    return math.isclose(a + b, 0.3, rel_tol=1e-9, abs_tol=1e-12)
