# LightEdit

A small macOS editor for code and Markdown. Build it with `./build.sh` (Go, Node and the Xcode command line tools).

Files are saved a second after you stop typing. When a file was changed or removed by another program, LightEdit does not overwrite it but waits until you press `⌘S` and choose. A new document needs `⌘S` once, to pick its name and place.

`./install.sh` also adds the `ledit` command. `ledit notes.md` opens one window over the current screen and saves to that file. A name that does not exist yet is created when you type something. `ledit -w` waits until the window closes, for example as `git config core.editor "ledit -w"`.

`lcat notes.md` only shows a file, in a window made for reading: Markdown as a finished page, code in colour, and an outline of the headings or functions beside it. `E` edits the file, `M` switches Markdown to its text, the left and right arrows go through several files, and `Esc` or `Q` closes the window.

The side bar shows the folder of the open file. Open a folder with `⌘O`, by dropping it on the window, or with `ledit folder`. `⌘B` hides and shows the side bar. Right-click in it to make a file or folder, rename (`F2`), or move to the Trash (`⌘⌫`).

Jupyter notebooks (`.ipynb`) are shown as a page too: Markdown, code in colour, and saved text and picture output. Nothing runs, and HTML output is left out. `lcat` shows the page.

In the editor a notebook is written as Markdown, with the page next to it. A block between ` ``` ` marks is a code cell, and the text around it becomes text cells. The file stays a `.ipynb`: output, attached pictures and everything else the text does not show are kept, and a cell that you do not change stays as it was. `<!-- cell -->` on its own line divides two text cells. A code block that is only part of a text cell has `{text}` behind its first ` ``` `. "Notebook Source (JSON)" in the language list shows the file itself; notebooks that are damaged or older than version 4 always open that way.

`⇧⌥F`, or Format at the bottom, puts code in order: one statement on a line, indented by its depth. It works for Go, JSON, JavaScript, TypeScript, CSS, HTML, Vue, XML, Python, Java, C, C++, Rust and PHP. Only white space changes, except in Go, where it is `gofmt`, and in Python, where a new line takes the place of `;`. A file with syntax errors stays as it is. In `lcat`, `F` shows the code in order without changing the file.

`⌘P` finds a file by a few letters of its name, first among the open files, then in the folder. When the side bar shows your home folder only because a file in it is open, the folders in it are not searched. `⌘L` picks the language the same way. `⌘1` to `⌘8` go to a tab and `⌘9` to the last one.

Each step of indentation has its own colour. LightEdit finds out from the file whether a step is a tab or a number of spaces.

Choose the white mode, the dark mode or the system setting at the bottom right. The choice is remembered.

`ledit --default` makes LightEdit open the text files that opened in Xcode, Visual Studio Code or TextEdit until now, and `ledit --undo-default` goes back to the apps used before. Files that opened in any other app stay with that app.

In a Markdown file, type `/` at the start of a line or after a space to insert headings, lists, tables, code blocks, links, images, the date and math.
`/table 3x4` makes 3 columns and 4 rows, and `/code js` picks the language. Korean names such as `/표` work too. Tab and Shift-Tab move between table cells. LaTeX goes between `$…$` or on lines between `$$` marks.

`./build-web.sh` makes the web version in `site/`, plain files for any web server (`vercel deploy --prod site`). Markdown and the checks for Go and JSON are the same Go code, as WebAssembly. Files stay on the computer. Chrome and Edge can open folders and save to the opened file while you type, unless it was changed somewhere else; Safari and Firefox save as downloads. It cannot rename files or move them to the Trash, and `⌘N`, `⌘T` and `⌘W` belong to the browser.

`./dmg.sh` makes the disk image. The app takes 2 MB on the disk because macOS keeps it compressed there; its files add up to 4 MB, which is what a copy made with `cp` takes.

`./test.sh` runs all tests. The page tests use a hidden WebKit window.

Known limits:

- Syntax checks cover Go, JSON, JavaScript, TypeScript, Python, HTML, Vue, CSS, YAML, XML, Java, C, C++, Rust, PHP and SQL. Other languages are only coloured.
- Some new syntax is wrongly marked as an error, such as JavaScript import attributes (`with { type: 'json' }`) and C `int a[static 3]`.
- In a Vue file, `{{ }}`, scripts and plain CSS are checked. The values of `v-`, `:`, `@` and `#` attributes, SCSS and Pug are not.
- Files over 20 MB cannot be opened. Files over 10 million characters are not checked.
