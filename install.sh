#!/bin/bash
# Builds LightEdit, puts it in /Applications and adds the "ledit" and "lcat" commands to ~/.local/bin.
set -e
cd "$(dirname "$0")"
./build.sh
apps=/Applications share=~/.local/share/lightedit bin=~/.local/bin
mkdir -p "$apps" "$share" "$bin"

# Puts a finished copy in place, so a failed copy never leaves the app missing.
swap() {
  rm -rf "$2.old"
  if [ -e "$2" ]; then mv "$2" "$2.old"; fi
  mv "$1" "$2" || { [ -e "$2.old" ] && mv "$2.old" "$2"; exit 1; }
  rm -rf "$2.old"
}

# ledit windows run as an app of their own. Otherwise macOS would send files
# opened in Finder to a ledit window that happens to be open.
rm -rf "$share/new.app" "$apps/.LightEdit-new.app"
cp -cR LightEdit.app "$share/new.app" 2>/dev/null || ditto LightEdit.app "$share/new.app"
plist="$share/new.app/Contents/Info.plist"
/usr/libexec/PlistBuddy -c "Set :CFBundleIdentifier local.lightedit.ledit" -c "Delete :CFBundleDocumentTypes" -c "Add :LSUIElement bool true" "$plist"
codesign --force --sign - "$share/new.app" 2>/dev/null
web/dist/shrink "$share/new.app/Contents/MacOS/LightEdit" # signing wrote it out in full
swap "$share/new.app" "$share/ledit.app"

cp -cR LightEdit.app "$apps/.LightEdit-new.app" 2>/dev/null || ditto LightEdit.app "$apps/.LightEdit-new.app"
swap "$apps/.LightEdit-new.app" "$apps/LightEdit.app"
# macOS should know only the installed copy, not the one in this folder.
ls=/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister
"$ls" -u "$PWD/LightEdit.app" 2>/dev/null || true
# Earlier versions were installed in ~/Applications. Two copies would confuse macOS.
old=~/Applications/LightEdit.app
if [ "$(/usr/libexec/PlistBuddy -c "Print :CFBundleIdentifier" "$old/Contents/Info.plist" 2>/dev/null)" = local.lightedit ]; then
  "$ls" -u "$old" 2>/dev/null || true
  rm -rf "$old"
fi
"$ls" -f "$apps/LightEdit.app"

cat > "$bin/.ledit-new" <<'E'
#!/bin/sh
usage="usage: ledit [-w] [--] [file ...]
  -w               wait until the window closes
  --default        take over text files from Xcode, VS Code and TextEdit
  --undo-default   go back to the apps used before"
app="$HOME/.local/share/lightedit/ledit.app/Contents/MacOS/LightEdit"
main="/Applications/LightEdit.app/Contents/MacOS/LightEdit"
[ -x "$app" ] || { echo "ledit: $app not found. Run install.sh again." >&2; exit 1; }
wait=
while [ $# -gt 0 ]; do
  case "$1" in
    -w) wait=1; shift ;;
    --) shift; break ;;
    -h|--help) echo "$usage"; exit 0 ;;
    --default) exec "$main" --set-default ;;
    --undo-default) exec "$main" --undo-default ;;
    -*) echo "ledit: unknown option $1 (for a file, use: ledit -- $1)" >&2; exit 2 ;;
    *) break ;;
  esac
done
[ -n "$wait" ] && exec "$app" --here -- "$@" 2>/dev/null
nohup "$app" --here -- "$@" >/dev/null 2>&1 &
E
chmod +x "$bin/.ledit-new"
mv -f "$bin/.ledit-new" "$bin/ledit"

cat > "$bin/.lcat-new" <<'E'
#!/bin/sh
usage="usage: lcat [--] file ...
  Shows files in a window and changes nothing.
  E edits the file, M shows Markdown as text, Esc or Q closes the window."
app="$HOME/.local/share/lightedit/ledit.app/Contents/MacOS/LightEdit"
[ -x "$app" ] || { echo "lcat: $app not found. Run install.sh again." >&2; exit 1; }
case "$1" in
  -h|--help) echo "$usage"; exit 0 ;;
  --) shift ;;
  -*) echo "lcat: unknown option $1 (for a file, use: lcat -- $1)" >&2; exit 2 ;;
esac
[ $# -gt 0 ] || { echo "$usage" >&2; exit 2; }
for f; do
  if [ -d "$f" ]; then echo "lcat: $f is a folder" >&2; exit 1; fi
  if [ ! -e "$f" ]; then echo "lcat: $f does not exist" >&2; exit 1; fi
  if [ ! -r "$f" ]; then echo "lcat: $f cannot be read" >&2; exit 1; fi
done
nohup "$app" --view -- "$@" >/dev/null 2>&1 &
E
chmod +x "$bin/.lcat-new"
mv -f "$bin/.lcat-new" "$bin/lcat"
case ":$PATH:" in
  *":$bin:"*) echo "ledit and lcat are ready" ;;
  *) echo "ledit and lcat are installed. Add $bin to your PATH to use them." ;;
esac
