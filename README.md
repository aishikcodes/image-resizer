<div align="center">

# 🖼️ Resizr

### A fast, private, 100% in-browser image resizer

Resize, convert, and compress images — one at a time or in bulk — **without anything ever leaving your device**. No uploads, no servers, no sign-up, no tracking. Just open it and go.

[![Built with Astro](https://img.shields.io/badge/built%20with-Astro-6366f1?logo=astro&logoColor=white)](https://astro.build)
[![Processing](https://img.shields.io/badge/processing-100%25%20client--side-16a34a)](#-privacy-how-we-know-nothing-is-uploaded)
[![No dependencies](https://img.shields.io/badge/runtime%20deps-0-8b5cf6)](#-tech-stack--design-decisions)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue)](#-license)

</div>

---

## 📖 Table of contents

- [What is this?](#-what-is-this)
- [Features](#-features)
- [Quick start](#-quick-start)
- [How to use it (step by step)](#-how-to-use-it-step-by-step)
- [How it works under the hood](#-how-it-works-under-the-hood)
- [Privacy: how we *know* nothing is uploaded](#-privacy-how-we-know-nothing-is-uploaded)
- [Project structure](#-project-structure)
- [Tech stack & design decisions](#-tech-stack--design-decisions)
- [Deploying](#-deploying)
- [Browser support](#-browser-support)
- [FAQ](#-faq)
- [Contributing](#-contributing)
- [License](#-license)

---

## 🤔 What is this?

**Resizr** is a single-page web app for changing the size and format of images. Most online resizers upload your photos to a server you have to trust. Resizr doesn't — every pixel is processed **locally in your browser** using the HTML `<canvas>` API. That makes it:

- **Private** — your images never touch the network.
- **Fast** — no upload/download round-trip; resizing is instant.
- **Offline-capable** — once the page loads, it works with no connection.
- **Free & unlimited** — no accounts, no quotas, no watermarks.

It's built with [Astro](https://astro.build) and ships as a tiny static site you can host anywhere (or even open from your own disk).

---

## ✨ Features

| | Feature | Details |
|---|---|---|
| 📥 | **Flexible input** | Drag & drop, click to browse, or **paste** an image copied to your clipboard. Add one or many at once. |
| 📐 | **Resize by size** | Type an exact **width and/or height** in pixels. A lock keeps the original aspect ratio so the other dimension fills in automatically. |
| 📊 | **Resize by percent** | Scale from **1% to 200%** with a slider — great for "just make everything half size." |
| ⚡ | **Presets** | One tap for common sizes: Thumbnail (320), Small (640), Social (1080), HD 720p (1280), Full HD (1920), 2K (2560). |
| 🎯 | **Fit modes** | When you unlock the ratio and set both width & height: **Fit inside**, **Fill & crop**, or **Stretch**. |
| 🔄 | **Format conversion** | Keep the original, or export as **JPG**, **PNG**, or **WebP**. |
| 🎚️ | **Quality control** | A quality slider for JPG/WebP to trade file size against sharpness. |
| 👀 | **Live previews** | Every image card updates instantly as you tweak settings, showing new dimensions and how much smaller the file got. |
| 🔍 | **Before/after compare** | Click any image to open a draggable slider comparing the original and the result. |
| 📦 | **Batch download** | Save one image, or download **all of them at once as a ZIP** (built with a tiny, dependency-free ZIP writer). |
| 🌗 | **Light & dark themes** | Auto-detects your system preference and remembers your choice. |
| ♿ | **Accessible** | Keyboard-navigable, ARIA-labelled, plain-language copy, and it honours `prefers-reduced-motion`. |
| 🎨 | **Polished motion** | Staggered card entrances, animated progress, ambient background, and smooth micro-interactions. |

---

## 🚀 Quick start

You'll need [Node.js](https://nodejs.org) (v18.20.8, v20.3.0, or v22+).

```bash
# 1. install dependencies
npm install

# 2. start the dev server
npm run dev
```

Open the URL it prints (default **http://localhost:4321**) and start dropping images.

> **Note for this machine:** npm 12 blocks package install scripts by default. If the
> build ever complains about esbuild, run `npm install-scripts approve esbuild` once.

### Other commands

| Command | What it does |
|---|---|
| `npm run dev` | Start the local dev server with hot-reload. |
| `npm run build` | Produce an optimized static site in `dist/`. |
| `npm run preview` | Serve the built `dist/` locally to preview the production build. |

---

## 🧭 How to use it (step by step)

1. **Add images.** Drag files onto the drop zone, click **browse your files**, or copy an image anywhere and press <kbd>Ctrl/Cmd</kbd> + <kbd>V</kbd> on the page. You can add as many as you like.
2. **Pick how to resize** using the three tabs:
   - **By size** — enter a width. With the 🔒 lock on, the height is calculated for you. Turn the lock off to set both and choose a fit mode.
   - **By percent** — drag the slider (e.g. 50% = half the dimensions).
   - **Presets** — tap a common target size.
3. **Choose an output format** (or leave it on *Keep original*) and adjust **quality** for JPG/WebP.
4. **Watch the previews.** Each card shows `old size → new size` and a badge with the percentage saved.
5. **Download.** Use each card's **Download** button, or **Download all (ZIP)** in the toolbar.
6. *(Optional)* **Compare.** Click any thumbnail to drag a before/after slider.

That's it — no menus to learn, and nothing is uploaded.

---

## 🔧 How it works under the hood

```
File  ──►  <img> (object URL)  ──►  <canvas> (drawn at target size)  ──►  toBlob(format, quality)  ──►  download / ZIP
```

1. A dropped or selected file is turned into an in-memory **object URL** and loaded into an `<img>` element to read its natural dimensions.
2. Whenever settings change, each image is drawn onto its **own** `<canvas>` at the computed target size. (Each image gets a *fresh* canvas — because encoding is asynchronous, a shared canvas could be overwritten by another image mid-encode. A per-image token also discards stale results from rapid slider changes.)
3. `canvas.toBlob(mime, quality)` re-encodes the result to the chosen format.
4. Single downloads use a temporary object URL + `<a download>`. **Download all** packs the result blobs into a ZIP using a small **store-method** (uncompressed) encoder with a proper CRC-32 and central directory — images are already compressed, so there's nothing to gain from deflate, and this keeps the app dependency-free.

All of this logic lives in [`src/scripts/resizer.ts`](src/scripts/resizer.ts).

---

## 🔒 Privacy: how we *know* nothing is uploaded

There is **no backend**. The entire app is static HTML/CSS/JS. You can verify it yourself:

1. Open your browser's **DevTools → Network** tab.
2. Add and resize some images.
3. You'll see **zero** network requests for your image data — because it's all handled by the Canvas API in memory.

You can even disconnect from the internet after the page loads and it keeps working.

---

## 📁 Project structure

```
image-resizer/
├── public/
│   └── favicon.svg              # app icon
├── src/
│   ├── layouts/
│   │   └── Layout.astro         # HTML shell, no-flash theme bootstrap, ambient background
│   ├── pages/
│   │   └── index.astro          # all page markup (semantic + ARIA, plain-language copy)
│   ├── scripts/
│   │   └── resizer.ts           # the engine: resizing, ZIP writer, compare slider, toasts
│   └── styles/
│       └── global.css           # design tokens, light/dark theming, animations, responsive
├── astro.config.mjs
├── tsconfig.json
└── package.json
```

---

## 🧱 Tech stack & design decisions

- **[Astro](https://astro.build)** — ships a static page with a single tiny JS island. No framework runtime bloat.
- **Vanilla TypeScript** for the logic — the interactivity is small and self-contained, so a UI framework would be overkill.
- **Canvas API** for resizing/encoding — supported everywhere, no WASM download needed.
- **Zero runtime dependencies** — the ZIP writer is ~60 lines of hand-rolled code, so there's nothing to audit, update, or bloat the bundle.
- **CSS custom properties** for theming, with `prefers-reduced-motion` and `prefers-color-scheme` respected.

---

## 🌍 Deploying

`npm run build` outputs a fully static site to `dist/`. Deploy it to any static host:

- **Netlify / Vercel / Cloudflare Pages** — point at the repo; build command `npm run build`, publish directory `dist`.
- **GitHub Pages** — push `dist/` (or use an action). Set `site` / `base` in `astro.config.mjs` if serving from a sub-path.
- **Anywhere** — it's just files. Copy `dist/` to any web server, or open `dist/index.html` locally.

---

## 🧪 Browser support

Works in all modern browsers (Chrome, Edge, Firefox, Safari). **WebP export** requires a
reasonably recent browser; where it isn't available the app falls back cleanly to PNG/JPG.

---

## ❓ FAQ

**Are my images uploaded anywhere?**
No. Everything runs in your browser. See [Privacy](#-privacy-how-we-know-nothing-is-uploaded).

**Is there a file-size or count limit?**
No hard limit — it's bounded only by your device's memory. Very large batches of huge images will use more RAM.

**Why did my PNG get bigger when I resized up / kept it as PNG?**
PNG is lossless; re-encoding can differ slightly. For photos, choose **JPG** or **WebP** for much smaller files.

**Can I resize animated GIFs?**
The first frame is used (canvas can't re-encode animation). Output is a static image.

**Does it upscale?**
Percent and exact-dimension modes can upscale if you ask them to. Presets never upscale (to avoid blurry results).

---

## 🤝 Contributing

Issues and pull requests are welcome! To hack on it:

```bash
git clone https://github.com/aishikcodes/image-resizer.git
cd image-resizer
npm install
npm run dev
```

Keep the app dependency-free where practical, and preserve accessibility (labels, keyboard support, reduced-motion).

---

## 📄 License

Released under the **MIT License** — free to use, modify, and distribute. See [`LICENSE`](LICENSE).

---

<div align="center">

Built with ❤️ and [Astro](https://astro.build). Your images never leave your device.

</div>
