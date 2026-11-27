// Rust 反例样本：干净写法必须零发现。
use std::cell::RefCell;

pub fn sequential_borrow() {
    let cell = RefCell::new(0);
    {
        let mut b = cell.borrow_mut();
        *b += 1;
    }
    let a = cell.borrow();
    println!("{}", *a);
}

struct Quiet;

impl Drop for Quiet {
    fn drop(&mut self) {
        let _ = self;
    }
}

fn main() {
    let _ = Quiet;
}
