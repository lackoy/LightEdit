# LightEdit

A small macOS editor for code and Markdown. Build it with `./build.sh` (Go, Node and the Xcode command line tools).

Known limits:

- Syntax checks cover Go, JSON, JavaScript, TypeScript, Python, HTML, CSS, YAML, XML, Java, C, C++, Rust, PHP and SQL. Other languages are only coloured.
- Some new syntax is wrongly marked as an error, such as JavaScript import attributes (`with { type: 'json' }`) and C `int a[static 3]`.
- Files over 20 MB cannot be opened. Files over 10 million characters are not checked.
