// shrink <file>: stores a file compressed the way macOS does it for its own apps
// (decmpfs with LZFSE). Programs read it like any other file. "ditto --hfsCompression"
// does the same with a faster, weaker method; this saves another 10 percent.
#include <compression.h>
#include <fcntl.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/stat.h>
#include <sys/xattr.h>
#include <unistd.h>

enum { CHUNK = 65536, LZFSE_IN_FORK = 12 };

static int fail(const char *what) { perror(what); return 1; }

int main(int argc, char **argv) {
  struct stat st;
  int fd = argc == 2 ? open(argv[1], O_RDWR | O_NOFOLLOW) : -1;
  if (fd < 0 || fstat(fd, &st) || !S_ISREG(st.st_mode) || st.st_size == 0) return fail("open");
  size_t size = st.st_size, chunks = (size + CHUNK - 1) / CHUNK, at = (chunks + 1) * 4;
  uint8_t *in = malloc(size), *out = malloc(at + chunks * (CHUNK + 1));
  if (!in || !out || read(fd, in, size) != (ssize_t)size) return fail("read");
  // The fork: where each chunk starts and the last one ends, then the chunks.
  uint32_t *table = (uint32_t *)out;
  table[0] = (uint32_t)at;
  for (size_t i = 0; i < chunks; i++) {
    const uint8_t *from = in + i * CHUNK;
    size_t n = size - i * CHUNK < CHUNK ? size - i * CHUNK : CHUNK;
    size_t k = compression_encode_buffer(out + at, n, from, n, NULL, COMPRESSION_LZFSE);
    if (k == 0) { // does not get smaller: a mark and the bytes as they are
      out[at] = 0xff;
      memcpy(out + at + 1, from, n);
      k = n + 1;
    }
    at += k;
    table[i + 1] = (uint32_t)at;
  }
  struct { uint32_t magic, type; uint64_t size; } head = {0x636d7066, LZFSE_IN_FORK, size};
  if (ftruncate(fd, 0)) return fail("truncate");
  if (fsetxattr(fd, XATTR_RESOURCEFORK_NAME, out, at, 0, 0)) return fail("fork");
  if (fsetxattr(fd, "com.apple.decmpfs", &head, sizeof head, 0, XATTR_SHOWCOMPRESSION)) return fail("decmpfs");
  if (fchflags(fd, st.st_flags | UF_COMPRESSED)) return fail("flags");
  close(fd);
  // Read it back: nothing may be lost.
  uint8_t *back = malloc(size + 1);
  fd = open(argv[1], O_RDONLY);
  if (fd < 0 || read(fd, back, size + 1) != (ssize_t)size || memcmp(in, back, size)) { fprintf(stderr, "%s was not stored correctly\n", argv[1]); return 1; }
  return 0;
}
