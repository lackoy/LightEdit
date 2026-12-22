// Chrome's pickers, answered with files from the private file system of the browser.
window.picks = [];
window.showDirectoryPicker = async () => picks.shift();
window.showOpenFilePicker = async () => [picks.shift()];
window.showSaveFilePicker = async o => { window.suggested = o.suggestedName; const p = picks.shift(); if (!p) throw new DOMException("", "AbortError"); return p; };
