@objc(foo) class Foo {
  @available(iOS 13, *) func bar() {}
  nonisolated func baz() {}
  class var shared = 1
}
