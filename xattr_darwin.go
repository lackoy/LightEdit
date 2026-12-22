package main

/*
#include <copyfile.h>
#include <stdlib.h>
static int copyMeta(const char *from, const char *to) { return copyfile(from, to, NULL, COPYFILE_XATTR | COPYFILE_ACL); }
*/
import "C"

import "unsafe"

// copyMeta carries Finder tags, the quarantine mark and access lists over to the new file.
func copyMeta(from, to string) error {
	a, b := C.CString(from), C.CString(to)
	defer C.free(unsafe.Pointer(a))
	defer C.free(unsafe.Pointer(b))
	if r, err := C.copyMeta(a, b); r != 0 {
		return err
	}
	return nil
}
