class Foo {
public:
  Foo();
  ~Foo();
  int operator+(int a) { return a; }
  Foo *next(Foo *f);
};
void Foo::run() {}
