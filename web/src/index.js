// One bundle for both windows: ledit and the app edit, lcat only shows.
if (location.search === "?view") import("./view.js"); else import("./main.js");
