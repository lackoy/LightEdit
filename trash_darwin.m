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

int sameName(const char *a, const char *b) {
  @autoreleasepool {
    NSString *x = [NSString stringWithUTF8String:a], *y = [NSString stringWithUTF8String:b];
    return x && y && [x compare:y options:NSCaseInsensitiveSearch] == NSOrderedSame;
  }
}
