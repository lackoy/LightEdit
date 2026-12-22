//go:build dev

package main

import "embed"

//go:embed web/index.html web/style.css web/dist/app.js web/dist/math.css
var files embed.FS

func asset(name string) ([]byte, error) { return files.ReadFile(name) }
