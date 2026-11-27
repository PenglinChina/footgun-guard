// JavaScript 反例样本：干净写法必须零发现。

export function closures() {
  const fns = [];
  for (let i = 0; i < 3; i++) {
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

export function bound() {
  const fn = counter.bump.bind(counter);
  fn();
}

export function strict(a) {
  return a === 1;
}

export function probe(x) {
  if (x !== null && typeof x === 'object') {
    return x.y;
  }
  return null;
}

export function notANumber(v) {
  return Number.isNaN(v);
}

export function each(items) {
  items.forEach((item) => console.log(item));
}

export function sorted(items) {
  return [...items].sort((a, b) => a - b);
}

export async function later(fn) {
  await new Promise((resolve) => setTimeout(resolve, 0));
  fn();
  return true;
}
