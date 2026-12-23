//go:build darwin && !dev

#import <Cocoa/Cocoa.h>
#import <QuartzCore/QuartzCore.h>
#import <UniformTypeIdentifiers/UniformTypeIdentifiers.h>
#import <WebKit/WebKit.h>
#include "_cgo_export.h"

int view = 0; // 1: the window of lcat, which only shows files
int here = 0; // 1: opened from a terminal, shows one window over whatever is on screen
static NSMutableArray<NSString *> *pending;
static NSString *take(char *s) { // Go string -> NSString
  if (!s) return nil;
  NSString *r = [NSString stringWithUTF8String:s];
  free(s);
  return r;
}
static NSString *json(id v) {
  return [[NSString alloc] initWithData:[NSJSONSerialization dataWithJSONObject:v options:NSJSONWritingFragmentsAllowed error:nil] encoding:NSUTF8StringEncoding];
}
void addPending(const char *path) {
  if (!pending) pending = [NSMutableArray new];
  [pending addObject:[NSString stringWithUTF8String:path]];
}

// The normal app and ledit are two apps, so the choice is kept in a place both can read.
static NSString *theme(NSString *set) {
  NSUserDefaults *d = [[NSUserDefaults alloc] initWithSuiteName:@"local.lightedit.shared"];
  if (set) [d setObject:set forKey:@"theme"];
  NSString *mode = [d stringForKey:@"theme"] ?: @"";
  // No name follows the system. The page follows through prefers-color-scheme.
  NSApp.appearance = [mode isEqual:@"dark"] ? [NSAppearance appearanceNamed:NSAppearanceNameDarkAqua]
    : [mode isEqual:@"light"] ? [NSAppearance appearanceNamed:NSAppearanceNameAqua] : nil;
  return mode;
}

static NSURL *home(void) { return [NSURL URLWithString:view ? @"lightedit://app/index.html?view" : here ? @"lightedit://app/index.html?here" : @"lightedit://app/index.html"]; }

@interface App : NSObject <NSApplicationDelegate, NSWindowDelegate, WKNavigationDelegate, WKScriptMessageHandlerWithReply, WKURLSchemeHandler>
@property NSWindow *window;
@property WKWebView *web;
@property BOOL ready, mayQuit, dirty, mayLoad;
- (void)openPaths:(NSArray<NSString *> *)paths;
@end

// Dropped files open as documents. Everything else keeps the normal web behaviour.
@interface Page : WKWebView
@property(weak) App *app;
@property NSEvent *press; // the last mouse press, needed to start moving the window
@property NSTimeInterval used; // the last key, click or menu command
@end
@implementation Page
- (void)mouseDown:(NSEvent *)e { self.press = e; self.used = NSProcessInfo.processInfo.systemUptime; [super mouseDown:e]; }
- (void)keyDown:(NSEvent *)e {
  self.used = NSProcessInfo.processInfo.systemUptime;
  // Without ⌘ or ⌃ macOS gives a key to the text and not to the menu, so ⇧⌥F would type a letter.
  NSEventModifierFlags all = NSEventModifierFlagShift | NSEventModifierFlagOption | NSEventModifierFlagCommand | NSEventModifierFlagControl;
  NSString *c = e.charactersIgnoringModifiers.lowercaseString;
  BOOL f = [c isEqual:@"f"] || (e.keyCode == 3 && !(c.length && [c characterAtIndex:0] < 128)); // by place for a Korean keyboard
  if (f && (e.modifierFlags & all) == (NSEventModifierFlagShift | NSEventModifierFlagOption)) {
    if (!e.isARepeat) [self evaluateJavaScript:@"LE.run('format')" completionHandler:nil];
    return;
  }
  [super keyDown:e];
}
// Reloading or following a link from the menu would throw away unsaved text.
- (void)willOpenMenu:(NSMenu *)menu withEvent:(NSEvent *)e {
  [super willOpenMenu:menu withEvent:e];
  for (NSMenuItem *i in menu.itemArray.copy)
    for (NSString *bad in @[ @"Reload", @"OpenLink", @"OpenImage", @"OpenMedia", @"OpenFrame", @"Download", @"GoBack", @"GoForward" ])
      if ([i.identifier containsString:bad]) { [menu removeItem:i]; break; }
}
- (NSArray *)filesIn:(id<NSDraggingInfo>)info {
  return [info.draggingPasteboard readObjectsForClasses:@[ NSURL.class ] options:@{NSPasteboardURLReadingFileURLsOnlyKey : @YES}];
}
- (NSDragOperation)draggingEntered:(id<NSDraggingInfo>)i { return [self filesIn:i].count ? NSDragOperationCopy : [super draggingEntered:i]; }
- (NSDragOperation)draggingUpdated:(id<NSDraggingInfo>)i { return [self filesIn:i].count ? NSDragOperationCopy : [super draggingUpdated:i]; }
- (BOOL)prepareForDragOperation:(id<NSDraggingInfo>)i { return [self filesIn:i].count ? YES : [super prepareForDragOperation:i]; }
- (BOOL)performDragOperation:(id<NSDraggingInfo>)i {
  NSArray<NSURL *> *files = [self filesIn:i];
  if (!files.count) return [super performDragOperation:i];
  [self.app openPaths:[files valueForKey:@"path"]];
  return YES;
}
@end

@implementation App

- (void)js:(NSString *)code { [self.web evaluateJavaScript:code completionHandler:nil]; }
- (void)command:(NSMenuItem *)item { ((Page *)self.web).used = NSProcessInfo.processInfo.systemUptime; [self js:[NSString stringWithFormat:@"LE.run(%@)", json(item.representedObject)]]; }

- (void)openPaths:(NSArray<NSString *> *)paths {
  if (!self.ready) {
    if (!pending) pending = [NSMutableArray new];
    [pending addObjectsFromArray:paths];
    return;
  }
  [self js:[NSString stringWithFormat:@"LE.opened(%@)", take(goOpen((char *)json(paths).UTF8String))]];
  [self.window makeKeyAndOrderFront:nil];
}
- (void)application:(NSApplication *)a openURLs:(NSArray<NSURL *> *)urls {
  NSMutableArray *paths = [NSMutableArray new];
  for (NSURL *u in urls) if (u.isFileURL) [paths addObject:u.path];
  [self openPaths:paths];
}

// ---- requests from the page ----
- (void)userContentController:(WKUserContentController *)c didReceiveScriptMessage:(WKScriptMessage *)msg replyHandler:(void (^)(id, NSString *))reply {
  NSDictionary *b = msg.body;
  if (!msg.frameInfo.isMainFrame || ![b isKindOfClass:NSDictionary.class] || ![b[@"m"] isKindOfClass:NSString.class] || ![b[@"p"] isKindOfClass:NSString.class]) {
    reply(nil, @"bad request");
    return;
  }
  NSString *m = b[@"m"], *p = b[@"p"];
  NSDictionary *args = [NSJSONSerialization JSONObjectWithData:[p dataUsingEncoding:NSUTF8StringEncoding] options:0 error:nil];

  if (view && !goViewerMay((char *)m.UTF8String)) {
    reply(nil, @"this window only shows files");
    return;
  }
  if ([m isEqual:@"edit"]) { // from the viewer to an editor window
    BOOL asked = goMayEdit(NSProcessInfo.processInfo.systemUptime - ((Page *)self.web).used, NSWorkspace.sharedWorkspace.voiceOverEnabled);
    NSString *path = view && asked ? take(goPath([args[@"fid"] intValue])) : nil;
    NSTask *t = [NSTask new];
    t.executableURL = NSBundle.mainBundle.executableURL;
    t.arguments = @[ @"--here", @"--", path ?: @"" ];
    BOOL ok = path.length && [t launchAndReturnError:nil];
    if (ok) reply(@"{}", nil); else reply(nil, @"could not open the editor");
    if (ok) [NSApp terminate:nil];
  } else if ([m isEqual:@"ready"]) {
    self.ready = YES;
    NSArray *list = pending ?: @[];
    pending = nil;
    reply(take(goRestore((char *)json(list).UTF8String)), nil);
  } else if ([m isEqual:@"grab"]) { // the top bar was pressed
    NSEvent *press = ((Page *)self.web).press;
    if (press.clickCount == 2) {
      NSString *act = [NSUserDefaults.standardUserDefaults stringForKey:@"AppleActionOnDoubleClick"];
      if ([act isEqual:@"Minimize"]) [self.window performMiniaturize:nil];
      else if (![act isEqual:@"None"]) [self.window performZoom:nil];
    } else if (press && (NSEvent.pressedMouseButtons & 1)) [self.window performWindowDragWithEvent:press];
    reply(@"{}", nil);
  } else if ([m isEqual:@"theme"]) {
    reply(json(@{@"mode": theme(args[@"mode"])}), nil);
  } else if ([m isEqual:@"dirty"]) {
    self.dirty = [args[@"on"] boolValue];
    reply(@"{}", nil);
  } else if ([m isEqual:@"openDialog"]) {
    NSOpenPanel *panel = [NSOpenPanel openPanel];
    panel.allowsMultipleSelection = YES;
    panel.canChooseDirectories = YES; // a folder goes to the side bar
    [panel beginSheetModalForWindow:self.window completionHandler:^(NSModalResponse r) {
      NSArray *paths = r == NSModalResponseOK ? [panel.URLs valueForKey:@"path"] : @[];
      reply(take(goOpen((char *)json(paths).UTF8String)), nil);
    }];
  } else if ([m isEqual:@"saveDialog"]) {
    NSSavePanel *panel = [NSSavePanel savePanel];
    panel.nameFieldStringValue = args[@"name"];
    panel.canCreateDirectories = YES;
    panel.extensionHidden = NO;
    NSString *dir = take(goDir([args[@"fid"] intValue]));
    if (!dir.length && here) dir = NSFileManager.defaultManager.currentDirectoryPath;
    if (dir.length) panel.directoryURL = [NSURL fileURLWithPath:dir];
    [panel beginSheetModalForWindow:self.window completionHandler:^(NSModalResponse r) {
      reply(r == NSModalResponseOK ? take(goSaveAs((char *)panel.URL.path.UTF8String, (char *)p.UTF8String)) : @"{\"cancel\":true}", nil);
    }];
  } else if ([m isEqual:@"confirm"]) {
    NSAlert *a = [NSAlert new];
    a.messageText = args[@"title"];
    a.informativeText = args[@"detail"];
    for (NSString *t in args[@"buttons"]) {
      NSButton *btn = [a addButtonWithTitle:t];
      if ([t isEqual:@"Cancel"]) btn.keyEquivalent = @"\033";
    }
    [a beginSheetModalForWindow:self.window completionHandler:^(NSModalResponse r) {
      reply([NSString stringWithFormat:@"%ld", (long)(r - NSAlertFirstButtonReturn)], nil);
    }];
  } else if ([m isEqual:@"trash"]) { // asked here, so that no page code can skip the question
    int id = [args[@"id"] intValue];
    char *q = goTrashQuestion(id, [args[@"unsaved"] intValue]);
    if (!q) { reply(@"{\"err\":\"The file was not found.\"}", nil); return; }
    NSArray *text = [NSJSONSerialization JSONObjectWithData:[take(q) dataUsingEncoding:NSUTF8StringEncoding] options:0 error:nil];
    NSAlert *a = [NSAlert new];
    a.messageText = text[0];
    a.informativeText = text[1];
    [a addButtonWithTitle:@"Move to Trash"];
    [a addButtonWithTitle:@"Cancel"].keyEquivalent = @"\033";
    [a beginSheetModalForWindow:self.window completionHandler:^(NSModalResponse r) {
      if (r != NSAlertFirstButtonReturn) { reply(@"{\"cancel\":true}", nil); return; }
      dispatch_async(dispatch_get_global_queue(QOS_CLASS_USER_INITIATED, 0), ^{
        NSString *done = take(goTrash(id));
        dispatch_async(dispatch_get_main_queue(), ^{ reply(done, nil); });
      });
    }];
  } else if ([m isEqual:@"browse"]) {
    NSString *u = [args[@"url"] isKindOfClass:NSString.class] ? take(goWebLink((char *)[args[@"url"] UTF8String])) : nil;
    if (u) [NSWorkspace.sharedWorkspace openURL:[NSURL URLWithString:u]];
    reply(@"{}", nil);
  } else if ([m isEqual:@"quit"]) {
    self.mayQuit = YES;
    reply(@"{}", nil);
    [NSApp terminate:nil];
  } else { // off the main thread; a slow preview or check must not hold up saving
    static dispatch_queue_t files, preview, checks, order, folders, search;
    static dispatch_once_t once;
    dispatch_once(&once, ^{
      files = dispatch_queue_create("lightedit.files", DISPATCH_QUEUE_SERIAL);
      preview = dispatch_queue_create("lightedit.preview", DISPATCH_QUEUE_SERIAL);
      checks = dispatch_queue_create("lightedit.checks", DISPATCH_QUEUE_SERIAL);
      order = dispatch_queue_create("lightedit.format", DISPATCH_QUEUE_SERIAL);
      folders = dispatch_queue_create("lightedit.folders", DISPATCH_QUEUE_SERIAL); // may be on a slow volume
      search = dispatch_queue_create("lightedit.search", DISPATCH_QUEUE_SERIAL); // reads many folders
    });
    dispatch_queue_t q = [m isEqual:@"render"] ? preview : [m isEqual:@"lint"] ? checks : [m isEqual:@"format"] ? order : [m isEqual:@"list"] ? folders : [m isEqual:@"files"] ? search : files;
    dispatch_async(q, ^{
      NSString *r = take(goCall((char *)m.UTF8String, (char *)p.UTF8String));
      dispatch_async(dispatch_get_main_queue(), ^{ reply(r, nil); });
    });
  }
}

// ---- page content ----
- (void)webView:(WKWebView *)w startURLSchemeTask:(id<WKURLSchemeTask>)task {
  int size = 0;
  char *kind = NULL;
  void *data = goServe((char *)task.request.URL.path.UTF8String, &size, &kind);
  if (!data) {
    [task didFailWithError:[NSError errorWithDomain:NSURLErrorDomain code:NSURLErrorFileDoesNotExist userInfo:nil]];
    return;
  }
  NSDictionary *h = @{@"Content-Type" : take(kind), @"Content-Security-Policy" : take(goCSP()), @"X-Content-Type-Options" : @"nosniff"};
  [task didReceiveResponse:[[NSHTTPURLResponse alloc] initWithURL:task.request.URL statusCode:200 HTTPVersion:@"HTTP/1.1" headerFields:h]];
  [task didReceiveData:[NSData dataWithBytesNoCopy:data length:size freeWhenDone:YES]];
  [task didFinish];
}
- (void)webView:(WKWebView *)w stopURLSchemeTask:(id<WKURLSchemeTask>)task {}
- (void)webView:(WKWebView *)w decidePolicyForNavigationAction:(WKNavigationAction *)n decisionHandler:(void (^)(WKNavigationActionPolicy))decide {
  NSURL *u = n.request.URL;
  BOOL ok = self.mayLoad && [u.scheme isEqual:@"lightedit"] && [u.path isEqual:@"/index.html"];
  self.mayLoad = NO; // only loads that the app itself starts
  decide(ok ? WKNavigationActionPolicyAllow : WKNavigationActionPolicyCancel);
}
- (void)webViewWebContentProcessDidTerminate:(WKWebView *)w {
  self.ready = NO;
  self.mayLoad = YES;
  [w loadRequest:[NSURLRequest requestWithURL:home()]];
}

// ---- closing asks the page about unsaved files first ----
- (BOOL)windowShouldClose:(NSWindow *)w { [NSApp terminate:nil]; return NO; }
- (NSApplicationTerminateReply)applicationShouldTerminate:(NSApplication *)a {
  if (self.mayQuit || !self.dirty) return NSTerminateNow;
  [self js:@"LE.run('quit')"];
  return NSTerminateCancel;
}

// ---- menu ----
- (NSMenu *)menu:(NSString *)title in:(NSMenu *)bar {
  NSMenuItem *i = [bar addItemWithTitle:title action:nil keyEquivalent:@""];
  i.submenu = [[NSMenu alloc] initWithTitle:title];
  return i.submenu;
}
- (void)add:(NSString *)title run:(NSString *)cmd key:(NSString *)key mods:(NSEventModifierFlags)mods to:(NSMenu *)menu {
  NSMenuItem *i = [menu addItemWithTitle:title action:@selector(command:) keyEquivalent:key];
  i.target = self;
  i.representedObject = cmd;
  i.keyEquivalentModifierMask = mods;
}
- (void)buildMenu {
  NSEventModifierFlags cmd = NSEventModifierFlagCommand, shift = cmd | NSEventModifierFlagShift, ctrl = NSEventModifierFlagControl;
  NSMenu *bar = [NSMenu new], *m = [self menu:@"LightEdit" in:bar];
  [m addItemWithTitle:@"Hide LightEdit" action:@selector(hide:) keyEquivalent:@"h"];
  [m addItem:NSMenuItem.separatorItem];
  [m addItemWithTitle:@"Quit LightEdit" action:@selector(terminate:) keyEquivalent:@"q"];
  if (view) {
    m = [self menu:@"File" in:bar];
    [self add:@"Open in Editor" run:@"edit" key:@"e" mods:cmd to:m];
    [self add:@"Close" run:@"close" key:@"w" mods:cmd to:m];
    m = [self menu:@"Edit" in:bar];
    [m addItemWithTitle:@"Copy" action:@selector(copy:) keyEquivalent:@"c"];
    [m addItemWithTitle:@"Paste" action:@selector(paste:) keyEquivalent:@"v"]; // for the search field
    [self add:@"Select All" run:@"selectAll" key:@"a" mods:cmd to:m];
    [self add:@"Find" run:@"find" key:@"f" mods:cmd to:m];
    m = [self menu:@"View" in:bar];
    [self add:@"Zoom In" run:@"bigger" key:@"=" mods:cmd to:m];
    [self add:@"Zoom Out" run:@"smaller" key:@"-" mods:cmd to:m];
    [self add:@"Actual Size" run:@"actual" key:@"0" mods:cmd to:m];
    NSApp.mainMenu = bar;
    return;
  }
  m = [self menu:@"File" in:bar];
  [self add:@"New File" run:@"new" key:@"n" mods:cmd to:m];
  [self add:@"Open…" run:@"open" key:@"o" mods:cmd to:m];
  [self add:@"Find File…" run:@"findFile" key:@"p" mods:cmd to:m];
  [m addItem:NSMenuItem.separatorItem];
  [self add:@"Save" run:@"save" key:@"s" mods:cmd to:m];
  [self add:@"Save As…" run:@"saveAs" key:@"s" mods:shift to:m];
  [m addItem:NSMenuItem.separatorItem];
  [self add:@"Close Tab" run:@"close" key:@"w" mods:cmd to:m];
  m = [self menu:@"Edit" in:bar];
  [self add:@"Undo" run:@"undo" key:@"z" mods:cmd to:m];
  [self add:@"Redo" run:@"redo" key:@"z" mods:shift to:m];
  [m addItem:NSMenuItem.separatorItem];
  [m addItemWithTitle:@"Cut" action:@selector(cut:) keyEquivalent:@"x"];
  [m addItemWithTitle:@"Copy" action:@selector(copy:) keyEquivalent:@"c"];
  [m addItemWithTitle:@"Paste" action:@selector(paste:) keyEquivalent:@"v"];
  [m addItemWithTitle:@"Select All" action:@selector(selectAll:) keyEquivalent:@"a"];
  [m addItem:NSMenuItem.separatorItem];
  [self add:@"Find and Replace" run:@"find" key:@"f" mods:cmd to:m];
  [self add:@"Format Code" run:@"format" key:@"f" mods:NSEventModifierFlagShift | NSEventModifierFlagOption to:m];
  [self add:@"Choose Language…" run:@"findLang" key:@"l" mods:cmd to:m];
  m = [self menu:@"View" in:bar];
  [self add:@"Show Folder" run:@"side" key:@"b" mods:cmd to:m];
  [self add:@"Markdown Preview" run:@"preview" key:@"p" mods:shift to:m];
  [self add:@"Split View" run:@"split" key:@"\\" mods:cmd to:m];
  [self add:@"Go to Other Pane" run:@"other" key:@"`" mods:ctrl to:m];
  [m addItem:NSMenuItem.separatorItem];
  [self add:@"Next Tab" run:@"next" key:@"\t" mods:ctrl to:m];
  [self add:@"Previous Tab" run:@"prev" key:@"\t" mods:ctrl | NSEventModifierFlagShift to:m];
  [m addItem:NSMenuItem.separatorItem];
  [self add:@"Zoom In" run:@"bigger" key:@"=" mods:cmd to:m];
  [self add:@"Zoom Out" run:@"smaller" key:@"-" mods:cmd to:m];
  [self add:@"Actual Size" run:@"actual" key:@"0" mods:cmd to:m];
  NSApp.mainMenu = bar;
}

- (void)applicationWillFinishLaunching:(NSNotification *)n {
  [self buildMenu];
  // Always opens tall: as many lines as the screen can hold. The width is 760 for the
  // text and 190 for the side bar (--side in style.css).
  NSSize room = NSScreen.mainScreen.visibleFrame.size;
  NSRect r = NSMakeRect(0, 0, MIN(view ? 980 : 760 + 190, room.width * 0.95), MIN(1200, room.height));
  // The colours of --bar in style.css, so the window does not change when the page comes.
  NSColor *back = [NSColor colorWithName:nil dynamicProvider:^(NSAppearance *a) {
    BOOL dark = [[a bestMatchFromAppearancesWithNames:@[ NSAppearanceNameAqua, NSAppearanceNameDarkAqua ]] isEqual:NSAppearanceNameDarkAqua];
    return [NSColor colorWithSRGBRed:dark ? 0x11 / 255. : 0xe4 / 255. green:dark ? 0x11 / 255. : 0xe4 / 255. blue:dark ? 0x11 / 255. : 0xe4 / 255. alpha:1];
  }];
  self.window = [[NSWindow alloc] initWithContentRect:r styleMask:NSWindowStyleMaskTitled | NSWindowStyleMaskClosable | NSWindowStyleMaskMiniaturizable | NSWindowStyleMaskResizable | NSWindowStyleMaskFullSizeContentView backing:NSBackingStoreBuffered defer:NO];
  self.window.backgroundColor = back;
  self.window.title = @"LightEdit";
  self.window.titleVisibility = NSWindowTitleHidden;
  self.window.titlebarAppearsTransparent = YES;
  self.window.toolbar = [NSToolbar new]; // centres the window buttons in the 40px bar
  self.window.toolbarStyle = NSWindowToolbarStyleUnifiedCompact;
  self.window.minSize = NSMakeSize(560, 320);
  self.window.releasedWhenClosed = NO;
  self.window.delegate = self;
  [self.window center];
  // Come to the space in use, full screen ones included, instead of switching to the desktop.
  if (here) self.window.collectionBehavior = NSWindowCollectionBehaviorMoveToActiveSpace | NSWindowCollectionBehaviorFullScreenAuxiliary;
  [self.window makeKeyAndOrderFront:nil];
  [CATransaction flush]; // on screen now; making the web view takes about as long as all of the above

  WKWebViewConfiguration *cfg = [WKWebViewConfiguration new];
  [cfg setURLSchemeHandler:self forURLScheme:@"lightedit"];
  [cfg.userContentController addScriptMessageHandlerWithReply:self contentWorld:WKContentWorld.pageWorld name:@"le"];
  Page *page = [[Page alloc] initWithFrame:r configuration:cfg];
  page.app = self;
  page.navigationDelegate = self;
  page.underPageBackgroundColor = back;
  self.web = page;
  self.window.contentView = page;
  self.mayLoad = YES;
  [page loadRequest:[NSURLRequest requestWithURL:home()]];
  [self.window makeFirstResponder:page];
}
- (void)applicationDidFinishLaunching:(NSNotification *)n { [NSApp activateIgnoringOtherApps:YES]; }
- (BOOL)applicationSupportsSecureRestorableState:(NSApplication *)a { return YES; }
@end

void runApp(void) {
  @autoreleasepool {
    static App *app;
    app = [App new];
    [NSApplication sharedApplication];
    theme(nil); // before the window appears, so it never flashes in the other mode
    // Go reads the arguments itself.
    [NSUserDefaults.standardUserDefaults registerDefaults:@{@"NSTreatUnknownArgumentsAsOpen" : @"NO"}];
    NSApp.activationPolicy = here ? NSApplicationActivationPolicyAccessory : NSApplicationActivationPolicyRegular;
    NSApp.delegate = app;
    [NSApp run];
  }
}

// ---- default app for file types ----
char *typeFor(const char *ext) { @autoreleasepool { return strdup([UTType typeWithFilenameExtension:@(ext)].identifier.UTF8String ?: ""); } }
char *appFor(const char *type) {
  @autoreleasepool {
    UTType *t = [UTType typeWithIdentifier:@(type)];
    return strdup((t ? [NSWorkspace.sharedWorkspace URLForApplicationToOpenContentType:t].path.UTF8String : NULL) ?: "");
  }
}
int setApp(const char *type, const char *app) {
  @autoreleasepool {
    UTType *t = [UTType typeWithIdentifier:@(type)];
    if (!t) return 0;
    __block int ok = -1;
    [NSWorkspace.sharedWorkspace setDefaultApplicationAtURL:[NSURL fileURLWithPath:@(app)] toOpenContentType:t completionHandler:^(NSError *e) {
      dispatch_async(dispatch_get_main_queue(), ^{ ok = e == nil; });
    }];
    NSDate *end = [NSDate dateWithTimeIntervalSinceNow:600];
    while (ok < 0 && end.timeIntervalSinceNow > 0) [NSRunLoop.currentRunLoop runUntilDate:[NSDate dateWithTimeIntervalSinceNow:0.01]];
    return ok == 1;
  }
}
