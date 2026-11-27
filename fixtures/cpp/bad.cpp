// C++ 正例样本：每条 footgun 各埋一处。
#include <vector>

struct Base {
    virtual ~Base() = default;
    virtual void run() {}
};

struct Derived : Base {
    void run() override {}
};

void take(Base b);

void slice_call()
{
    Derived d;
    take(d);
}

int &dangling()
{
    int x = 0;
    return x;
}

struct Ctor {
    Ctor() { virt(); }
    virtual void virt() {}
};

void leak()
{
    int *p = new int(3);
}

void erase_while_iterating(std::vector<int> &v)
{
    for (auto it = v.begin(); it != v.end(); ++it) {
        if (*it) {
            v.erase(it);
        }
    }
}

void wild()
{
    int *p;
    *p = 1;
}
