// Chrome's pickers, answered with files from the private file system of the browser.
window.picks = [];
window.showDirectoryPicker = async () => picks.shift();
window.showOpenFilePicker = async () => [picks.shift()];
window.showSaveFilePicker = async o => { window.suggested = o.suggestedName; const p = picks.shift(); if (!p) throw new DOMException("", "AbortError"); return p; };
// The question whether the page may write. onask is what happens while it is on screen.
window.perm = "granted";
FileSystemHandle.prototype.queryPermission = async () => perm;
FileSystemHandle.prototype.requestPermission = async () => perm = await onask();
