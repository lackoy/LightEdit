#!/bin/bash
# Builds LightEdit, puts it in ~/Applications and adds the "ledit" command to ~/.local/bin.
set -e
cd "$(dirname "$0")"
./build.sh
mkdir -p ~/Applications ~/.local/bin
rm -rf ~/Applications/LightEdit.app
cp -R LightEdit.app ~/Applications/
cat > ~/.local/bin/ledit <<'E'
#!/bin/sh
# ledit [-w] [file ...]   edit files in a LightEdit window; -w waits until it closes
app="$HOME/Applications/LightEdit.app/Contents/MacOS/LightEdit"
[ -x "$app" ] || { echo "ledit: $app not found. Run install.sh again." >&2; exit 1; }
[ "$1" = "-w" ] && { shift; exec "$app" --here "$@" 2>/dev/null; }
nohup "$app" --here "$@" >/dev/null 2>&1 &
E
chmod +x ~/.local/bin/ledit
echo "ledit is ready"
