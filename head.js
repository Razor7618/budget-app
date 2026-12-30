// An iPhone's home screen needs a manifest that brings the key along, which store.js makes. Every other browser shares its storage with
// the installed app, so there the app simply starts at the front.
if (!("standalone" in navigator)) document.head.append(Object.assign(document.createElement("link"), { rel: "manifest", href: "manifest.webmanifest" }));
