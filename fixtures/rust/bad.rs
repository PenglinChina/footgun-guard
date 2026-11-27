// Rust 正例样本：编译器管不到的运行时语义。
use std::cell::RefCell;

pub fn double_borrow() {
    let cell = RefCell::new(0);
    let a = cell.borrow();
    let b = cell.borrow_mut();
    println!("{} {}", *a, *b);
}

struct Boom;

impl Drop for Boom {
    fn drop(&mut self) {
        panic!("boom");
    }
}

fn main() {
    let _ = Boom;
}

// 自引用：节点持有指向同类型的引用（arena 之外的常见写法）
struct Node<'a> {
    value: u32,
    next: Option<&'a Node<'a>>,
}
