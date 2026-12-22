//go:build darwin && !dev

package main

/*
#cgo LDFLAGS: -lcompression
#include <compression.h>
#include <stdlib.h>
static size_t unpack(void *dst, size_t room, const void *src, size_t n) {
  return compression_decode_buffer(dst, room, src, n, NULL, COMPRESSION_LZMA);
}
*/
import "C"

import (
	"embed"
	"io/fs"
	"path"
	"sync"
	"unsafe"
)

// build.sh compresses the page, which keeps the app small.
//
//go:embed web/dist/packed
var packed embed.FS

// The script takes 20 ms to unpack, so main starts with it while the window is made.
var script = sync.OnceValues(func() ([]byte, error) { return unpack("app.js") })

func asset(name string) ([]byte, error) {
	if path.Base(name) == "app.js" {
		return script()
	}
	return unpack(path.Base(name))
}

const maxAsset = 4 << 20

func unpack(name string) ([]byte, error) {
	src, err := packed.ReadFile("web/dist/packed/" + name)
	if err != nil {
		return nil, err
	}
	room := C.malloc(maxAsset)
	defer C.free(room)
	n := C.unpack(room, maxAsset, unsafe.Pointer(&src[0]), C.size_t(len(src)))
	if n == 0 || n == maxAsset {
		return nil, fs.ErrInvalid
	}
	return C.GoBytes(room, C.int(n)), nil
}
