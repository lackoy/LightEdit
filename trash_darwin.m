#import <Foundation/Foundation.h>

// Moves a file or folder to the Trash. Returns NULL, or why it did not work.
char *moveToTrash(const char *path) {
  @autoreleasepool {
    NSError *e = nil;
    NSURL *u = [NSURL fileURLWithFileSystemRepresentation:path isDirectory:NO relativeToURL:nil];
    if ([NSFileManager.defaultManager trashItemAtURL:u resultingItemURL:nil error:&e]) return NULL;
    return strdup(e.localizedDescription.UTF8String ?: "?");
  }
}
