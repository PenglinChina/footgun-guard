// C++ 反例样本：干净写法必须零发现。
#include <memory>
#include <vector>

struct Base {
    virtual ~Base() = default;
    virtual void run() {}
};

struct Derived : Base {
    void run() override {}
};

void take(const Base &b);

void slice_call()
{
    Derived d;
    take(d);
}

int *dangling()
{
    static int x = 0;
    return &x;
}

struct Ctor {
    Ctor() {}
    virtual void virt() {}
};

void no_leak()
{
    auto p = std::make_unique<int>(3);
}

void erase_while_iterating(std::vector<int> &v)
{
    for (auto it = v.begin(); it != v.end();) {
        it = *it ? v.erase(it) : it + 1;
    }
}

void wild()
{
    int *p = nullptr;
    int value = 1;
    p = &value;
    *p = 2;
}
