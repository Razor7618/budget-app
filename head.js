// Safari makes the home-screen icon from the address of the page if the manifest names no start page, and that address carries the key.
// Every other browser shares its storage with the installed app, so there the app simply starts at the front.
{ const l = document.createElement("link"); l.rel = "manifest"; l.href = "standalone" in navigator ? "apple.webmanifest" : "manifest.webmanifest"; document.head.append(l); }
