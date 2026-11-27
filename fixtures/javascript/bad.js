// JavaScript 正例样本：每条 footgun 各埋一处。

export function closures() {
  const fns = [];
  for (var i = 0; i < 3; i++) {
    fns.push(() => i);
  }
  return fns;
}

const counter = {
  n: 0,
  bump() {
    this.n += 1;
  },
};

export function detached() {
  const fn = counter.bump;
  fn();
}

export function loose(a) {
  return a == 1;
}

export function probe(x) {
  if (typeof x === 'object') {
    return x.y;
  }
  return null;
}

export function notANumber(v) {
  return v === NaN;
}

export function index(items) {
  for (const i in items) {
    console.log(i);
  }
}

export function sorted(items) {
  return items.sort();
}

export function later() {
  let done = false;
  setTimeout(() => {
    done = true;
  }, 0);
  return done;
}

// 过时 API（common-deprecated-api）
export function legacy() {
  document.write('<p>hi</p>');
  return 'abc'.substr(1);
}
