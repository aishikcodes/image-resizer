/* ============================================================
   Resizr — client-side image resizing engine
   Everything here runs in the browser. No network, no uploads.
   ============================================================ */

// ---------- tiny DOM helpers ----------
function $<T extends HTMLElement = HTMLElement>(sel: string, root: ParentNode = document): T {
  const el = root.querySelector<T>(sel);
  if (!el) throw new Error(`Missing element: ${sel}`);
  return el;
}
function $all<T extends HTMLElement = HTMLElement>(sel: string, root: ParentNode = document): T[] {
  return Array.from(root.querySelectorAll<T>(sel));
}

// ---------- types ----------
type FitMode = 'contain' | 'cover' | 'stretch';
type Mode = 'dimensions' | 'percent' | 'preset';

interface Settings {
  mode: Mode;
  width: number | null;
  height: number | null;
  locked: boolean;
  fit: FitMode;
  percent: number;
  preset: number | null;
  format: string; // 'original' | 'image/jpeg' | 'image/png' | 'image/webp'
  quality: number; // 0..1
}

interface Item {
  id: string;
  file: File;
  name: string;
  srcType: string;
  img: HTMLImageElement | null;
  natW: number;
  natH: number;
  origBytes: number;
  origUrl: string;
  resultBlob: Blob | null;
  resultUrl: string | null;
  outW: number;
  outH: number;
  outMime: string;
  status: 'loading' | 'ready' | 'error';
  errored?: boolean;
  token?: number; // bumped each time we (re)process, to discard stale async results
}

// ---------- format helpers ----------
function humanBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(n < 10 * 1024 ? 1 : 0)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

const EXT: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};

function outputMime(settings: Settings, srcType: string): string {
  if (settings.format !== 'original') return settings.format;
  if (srcType === 'image/jpeg' || srcType === 'image/png' || srcType === 'image/webp') return srcType;
  return 'image/png'; // gif/bmp/svg/etc. → canvas can only re-encode to png/jpeg/webp
}

function renameFor(name: string, mime: string): string {
  const ext = EXT[mime] ?? 'png';
  const dot = name.lastIndexOf('.');
  const base = dot > 0 ? name.slice(0, dot) : name;
  return `${base}.${ext}`;
}

function debounce<F extends (...a: any[]) => void>(fn: F, ms: number): F {
  let t: number | undefined;
  return ((...args: any[]) => {
    if (t) clearTimeout(t);
    t = window.setTimeout(() => fn(...args), ms);
  }) as F;
}

// ============================================================
//  Main
// ============================================================
export function initResizer(): void {
  const state: Item[] = [];
  let idSeq = 0;
  let tokenSeq = 0;

  // ----- elements -----
  const dropzone = $('#dropzone');
  const fileInput = $<HTMLInputElement>('#file-input');
  const browseBtn = $('#browse-btn');
  const controls = $('#controls');
  const actionbar = $('#actionbar');
  const grid = $('#grid');
  const themeToggle = $('#theme-toggle');

  const widthInput = $<HTMLInputElement>('#width-input');
  const heightInput = $<HTMLInputElement>('#height-input');
  const lockBtn = $('#lock-aspect');
  const fitLine = $('#fit-line');
  const percentRange = $<HTMLInputElement>('#percent-range');
  const percentOut = $('#percent-out');
  const qualityRange = $<HTMLInputElement>('#quality-range');
  const qualityOut = $('#quality-out');
  const qualityField = $('#quality-field');
  const formatSelect = $<HTMLSelectElement>('#format-select');
  const segThumb = $('.seg-thumb');
  const statCount = $('#stat-count');
  const statSaved = $('#stat-saved');

  const modal = $('#modal');
  const cmpBefore = $<HTMLImageElement>('#cmp-before');
  const cmpAfter = $<HTMLImageElement>('#cmp-after');
  const cmpHandle = $('#cmp-handle');
  const modalMeta = $('#modal-meta');

  // ----- settings state -----
  const settings: Settings = {
    mode: 'dimensions',
    width: null,
    height: null,
    locked: true,
    fit: 'contain',
    percent: 50,
    preset: null,
    format: 'original',
    quality: 0.9,
  };

  // ======================= Theme =======================
  themeToggle.addEventListener('click', () => {
    const cur = document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';
    const next = cur === 'dark' ? 'light' : 'dark';
    document.documentElement.dataset.theme = next;
    try { localStorage.setItem('resizr-theme', next); } catch { /* ignore */ }
  });

  // ======================= Toasts =======================
  const toasts = $('#toasts');
  function toast(msg: string, kind: 'ok' | 'err' | 'info' = 'info', ms = 3200): void {
    const el = document.createElement('div');
    el.className = `toast ${kind}`;
    el.innerHTML = `<span class="dot"></span><span></span>`;
    (el.lastElementChild as HTMLElement).textContent = msg;
    toasts.appendChild(el);
    window.setTimeout(() => {
      el.classList.add('out');
      el.addEventListener('animationend', () => el.remove(), { once: true });
    }, ms);
  }

  // ======================= Adding files =======================
  browseBtn.addEventListener('click', (e) => { e.stopPropagation(); fileInput.click(); });
  dropzone.addEventListener('click', () => fileInput.click());
  dropzone.addEventListener('keydown', (e) => {
    const k = (e as KeyboardEvent).key;
    if (k === 'Enter' || k === ' ') { e.preventDefault(); fileInput.click(); }
  });
  $('#add-more').addEventListener('click', () => fileInput.click());

  fileInput.addEventListener('change', () => {
    if (fileInput.files) addFiles(fileInput.files);
    fileInput.value = '';
  });

  // Drag & drop (with a counter so child elements don't flicker the state)
  let dragDepth = 0;
  const stop = (e: Event) => { e.preventDefault(); e.stopPropagation(); };
  ['dragenter', 'dragover'].forEach((ev) =>
    dropzone.addEventListener(ev, (e) => {
      stop(e);
      if (ev === 'dragenter') dragDepth++;
      dropzone.classList.add('is-dragging');
    })
  );
  dropzone.addEventListener('dragleave', (e) => {
    stop(e);
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) dropzone.classList.remove('is-dragging');
  });
  dropzone.addEventListener('drop', (e) => {
    stop(e);
    dragDepth = 0;
    dropzone.classList.remove('is-dragging');
    const dt = (e as DragEvent).dataTransfer;
    if (dt?.files?.length) addFiles(dt.files);
  });
  // Prevent the browser from navigating away when a file is dropped elsewhere
  window.addEventListener('dragover', (e) => e.preventDefault());
  window.addEventListener('drop', (e) => e.preventDefault());

  // Paste from clipboard
  window.addEventListener('paste', (e) => {
    const items = (e as ClipboardEvent).clipboardData?.items;
    if (!items) return;
    const files: File[] = [];
    for (const it of items) {
      if (it.kind === 'file' && it.type.startsWith('image/')) {
        const f = it.getAsFile();
        if (f) files.push(f);
      }
    }
    if (files.length) { addFiles(files); toast(`Pasted ${files.length} image${files.length > 1 ? 's' : ''}`, 'ok'); }
  });

  function addFiles(list: FileList | File[]): void {
    const files = Array.from(list).filter((f) => f.type.startsWith('image/'));
    const rejected = Array.from(list).length - files.length;
    if (rejected > 0) toast(`Skipped ${rejected} non-image file${rejected > 1 ? 's' : ''}`, 'err');
    if (!files.length) return;

    for (const file of files) {
      const item: Item = {
        id: `img-${idSeq++}`,
        file,
        name: file.name || 'image',
        srcType: file.type,
        img: null,
        natW: 0,
        natH: 0,
        origBytes: file.size,
        origUrl: URL.createObjectURL(file),
        resultBlob: null,
        resultUrl: null,
        outW: 0,
        outH: 0,
        outMime: file.type,
        status: 'loading',
      };
      state.push(item);
      renderCard(item);

      const img = new Image();
      img.onload = () => {
        item.img = img;
        item.natW = img.naturalWidth || img.width;
        item.natH = img.naturalHeight || img.height;
        item.status = 'ready';
        // Seed the width field from the first image so the UI feels alive.
        if (settings.width == null && settings.height == null && settings.mode === 'dimensions' && state.length === 1) {
          // leave inputs as "auto" — but capture ratio for hints
        }
        processItem(item);
        syncUI();
      };
      img.onerror = () => {
        item.status = 'error';
        item.errored = true;
        toast(`Couldn't read "${item.name}"`, 'err');
        renderCard(item);
        syncUI();
      };
      img.src = item.origUrl;
    }

    controls.hidden = false;
    actionbar.hidden = false;
    positionSegThumb();
    syncUI();
  }

  // ======================= Compute output geometry =======================
  interface Render { cw: number; ch: number; sx: number; sy: number; sw: number; sh: number; dx: number; dy: number; dw: number; dh: number; }

  function clampDim(n: number): number { return Math.max(1, Math.min(20000, Math.round(n))); }

  function computeRender(natW: number, natH: number): Render {
    const full = (cw: number, ch: number): Render => ({ cw, ch, sx: 0, sy: 0, sw: natW, sh: natH, dx: 0, dy: 0, dw: cw, dh: ch });

    if (settings.mode === 'percent') {
      const s = settings.percent / 100;
      return full(clampDim(natW * s), clampDim(natH * s));
    }

    if (settings.mode === 'preset') {
      const L = settings.preset ?? Math.max(natW, natH);
      const longest = Math.max(natW, natH);
      const s = Math.min(L / longest, 1); // presets never upscale
      return full(clampDim(natW * s), clampDim(natH * s));
    }

    // dimensions
    const W = settings.width;
    const H = settings.height;

    if (settings.locked) {
      if (W != null && H != null) {
        const s = Math.min(W / natW, H / natH);
        return full(clampDim(natW * s), clampDim(natH * s));
      }
      if (W != null) return full(clampDim(W), clampDim(natH * (W / natW)));
      if (H != null) return full(clampDim(natW * (H / natH)), clampDim(H));
      return full(natW, natH);
    }

    // unlocked
    if (W != null && H != null) {
      const cw = clampDim(W), ch = clampDim(H);
      if (settings.fit === 'stretch') return { cw, ch, sx: 0, sy: 0, sw: natW, sh: natH, dx: 0, dy: 0, dw: cw, dh: ch };
      if (settings.fit === 'cover') {
        const s = Math.max(cw / natW, ch / natH);
        const sw = cw / s, sh = ch / s;
        return { cw, ch, sx: (natW - sw) / 2, sy: (natH - sh) / 2, sw, sh, dx: 0, dy: 0, dw: cw, dh: ch };
      }
      // contain (letterbox, transparent padding)
      const s = Math.min(cw / natW, ch / natH);
      const dw = natW * s, dh = natH * s;
      return { cw, ch, sx: 0, sy: 0, sw: natW, sh: natH, dx: (cw - dw) / 2, dy: (ch - dh) / 2, dw, dh };
    }
    if (W != null) return full(clampDim(W), natH);
    if (H != null) return full(natW, clampDim(H));
    return full(natW, natH);
  }

  // ======================= Processing =======================
  async function processItem(item: Item): Promise<void> {
    if (item.status !== 'ready' || !item.img) return;
    const token = ++tokenSeq;
    item.token = token;
    const r = computeRender(item.natW, item.natH);
    const mime = outputMime(settings, item.srcType);

    // A fresh canvas per call: processItem is async (toBlob), so a shared
    // canvas would be stomped by concurrent batch items mid-encode.
    const canvas = document.createElement('canvas');
    canvas.width = r.cw;
    canvas.height = r.ch;
    const ctx = canvas.getContext('2d');
    if (!ctx) { toast('Canvas not supported in this browser', 'err'); return; }

    // JPEG has no transparency → fill white so it doesn't turn black.
    if (mime === 'image/jpeg') { ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, r.cw, r.ch); }
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(item.img, r.sx, r.sy, r.sw, r.sh, r.dx, r.dy, r.dw, r.dh);

    const quality = mime === 'image/png' ? undefined : settings.quality;
    const blob: Blob | null = await new Promise((res) => canvas.toBlob(res, mime, quality));

    if (item.token !== token) return; // a newer reprocess superseded this one
    if (!blob) { toast(`Couldn't encode "${item.name}"`, 'err'); return; }

    if (item.resultUrl) URL.revokeObjectURL(item.resultUrl);
    item.resultBlob = blob;
    item.resultUrl = URL.createObjectURL(blob);
    item.outW = r.cw;
    item.outH = r.ch;
    item.outMime = mime;
    renderCard(item);
    syncUI(); // refresh stats + enable downloads now that a result exists
  }

  const reprocessAll = debounce(() => {
    for (const item of state) if (item.status === 'ready') void processItem(item);
    // stats update after a short delay so blobs are ready
    window.setTimeout(updateStats, 250);
  }, 140);

  // ======================= Rendering cards =======================
  function renderCard(item: Item): void {
    let card = document.getElementById(item.id);
    const isNew = !card;
    if (!card) {
      card = document.createElement('article');
      card.id = item.id;
      card.className = 'card';
    }

    if (item.status === 'error') {
      card.classList.add('done');
      card.innerHTML = `
        <div class="card-thumb"><div class="card-zoom" style="opacity:1;background:transparent;color:var(--danger)">Unsupported image</div></div>
        <div class="card-body">
          <div class="card-name" title="${escapeHtml(item.name)}">${escapeHtml(item.name)}</div>
          <div class="card-actions"><button class="card-remove" data-remove aria-label="Remove">✕</button></div>
        </div>`;
    } else {
      const done = item.resultBlob != null;
      const grew = done && item.resultBlob!.size > item.origBytes;
      const pct = done ? Math.round((1 - item.resultBlob!.size / item.origBytes) * 100) : 0;
      const badgeText = !done ? '' : grew ? `+${Math.abs(pct)}%` : pct > 0 ? `−${pct}%` : 'same';
      const badgeClass = grew ? 'grow' : 'save';
      const thumbUrl = item.resultUrl ?? item.origUrl;

      card.className = `card${done ? ' done' : ''}`;
      card.innerHTML = `
        <div class="card-thumb" data-open title="Click to compare original vs resized">
          <img src="${thumbUrl}" alt="${escapeHtml(item.name)}" loading="lazy" />
          <span class="card-badge ${badgeClass}${done ? ' show' : ''}">${badgeText}</span>
          <div class="card-zoom">
            <svg viewBox="0 0 24 24" fill="none"><path fill="currentColor" d="M15.5 14h-.8l-.3-.3a6.5 6.5 0 1 0-.7.7l.3.3v.8l5 5 1.5-1.5-5-5Zm-6 0a4.5 4.5 0 1 1 0-9 4.5 4.5 0 0 1 0 9Z"/></svg>
            Compare
          </div>
        </div>
        <div class="card-body">
          <div class="card-name" title="${escapeHtml(item.name)}">${escapeHtml(item.name)}</div>
          <div class="card-dims">
            <span>${item.natW}×${item.natH}</span>
            <span class="arrow">→</span>
            <span class="to">${done ? `${item.outW}×${item.outH}` : '…'}</span>
          </div>
          <div class="card-sizes">
            <span class="old">${humanBytes(item.origBytes)}</span>
            <span class="arrow">→</span>
            <span class="new">${done ? humanBytes(item.resultBlob!.size) : 'working…'}</span>
          </div>
          <div class="card-progress"><span class="bar" style="width:${done ? 100 : 70}%"></span></div>
          <div class="card-actions">
            <button class="card-dl" data-dl ${done ? '' : 'disabled'}>
              <svg viewBox="0 0 24 24" width="16" height="16"><path fill="currentColor" d="M12 16 6 10l1.4-1.4L11 12.2V3h2v9.2l3.6-3.6L18 10l-6 6Zm-7 5v-2h14v2H5Z"/></svg>
              Download
            </button>
            <button class="card-remove" data-remove aria-label="Remove image" title="Remove">
              <svg viewBox="0 0 24 24" width="16" height="16"><path fill="currentColor" d="M7 21a2 2 0 0 1-2-2V6H4V4h5V3h6v1h5v2h-1v13a2 2 0 0 1-2 2H7Z"/></svg>
            </button>
          </div>
        </div>`;
    }

    if (isNew) {
      card.style.animationDelay = `${Math.min(state.length, 8) * 40}ms`;
      grid.appendChild(card);
      wireCard(card, item);
    } else {
      wireCard(card, item);
    }
  }

  function wireCard(card: HTMLElement, item: Item): void {
    card.querySelector('[data-remove]')?.addEventListener('click', (e) => { e.stopPropagation(); removeItem(item); });
    card.querySelector('[data-dl]')?.addEventListener('click', (e) => { e.stopPropagation(); downloadItem(item); });
    card.querySelector('[data-open]')?.addEventListener('click', () => openCompare(item));
  }

  function removeItem(item: Item): void {
    const card = document.getElementById(item.id);
    const finish = () => {
      const i = state.indexOf(item);
      if (i >= 0) state.splice(i, 1);
      URL.revokeObjectURL(item.origUrl);
      if (item.resultUrl) URL.revokeObjectURL(item.resultUrl);
      card?.remove();
      if (state.length === 0) { controls.hidden = true; actionbar.hidden = true; }
      syncUI();
    };
    if (card) { card.classList.add('removing'); card.addEventListener('animationend', finish, { once: true }); }
    else finish();
  }

  // ======================= Downloads =======================
  function triggerDownload(blob: Blob, filename: string): void {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function downloadItem(item: Item): void {
    if (!item.resultBlob) return;
    triggerDownload(item.resultBlob, renameFor(item.name, item.outMime));
    toast('Saved 1 image', 'ok', 1800);
  }

  $('#download-all').addEventListener('click', async () => {
    const ready = state.filter((i) => i.resultBlob);
    if (!ready.length) { toast('Nothing ready to download yet', 'info'); return; }
    if (ready.length === 1) { downloadItem(ready[0]); return; }

    const used = new Set<string>();
    const files: { name: string; data: Uint8Array }[] = [];
    for (const it of ready) {
      let name = renameFor(it.name, it.outMime);
      let n = 2;
      const dot = name.lastIndexOf('.');
      while (used.has(name.toLowerCase())) {
        name = dot > 0 ? `${name.slice(0, dot)} (${n})${name.slice(dot)}` : `${name} (${n})`;
        n++;
      }
      used.add(name.toLowerCase());
      files.push({ name, data: new Uint8Array(await it.resultBlob!.arrayBuffer()) });
    }
    const zip = makeZip(files);
    triggerDownload(zip, `resizr-images-${files.length}.zip`);
    toast(`Zipped ${files.length} images`, 'ok');
  });

  $('#clear-all').addEventListener('click', () => {
    if (!state.length) return;
    for (const it of [...state]) { URL.revokeObjectURL(it.origUrl); if (it.resultUrl) URL.revokeObjectURL(it.resultUrl); }
    state.length = 0;
    grid.innerHTML = '';
    controls.hidden = true;
    actionbar.hidden = true;
    syncUI();
    toast('Cleared all images', 'info', 1600);
  });

  // ======================= Stats =======================
  function updateStats(): void {
    const ready = state.filter((i) => i.resultBlob);
    statCount.textContent = String(state.length);
    if (!ready.length) { statSaved.textContent = 'processing…'; statSaved.className = 'ab-saved'; return; }
    const origTotal = ready.reduce((s, i) => s + i.origBytes, 0);
    const newTotal = ready.reduce((s, i) => s + i.resultBlob!.size, 0);
    const diff = origTotal - newTotal;
    const pct = origTotal ? Math.round((diff / origTotal) * 100) : 0;
    if (diff > 0) {
      statSaved.textContent = `saved ${pct}%  ·  ${humanBytes(origTotal)} → ${humanBytes(newTotal)}`;
      statSaved.className = 'ab-saved good';
    } else {
      statSaved.textContent = `${humanBytes(origTotal)} → ${humanBytes(newTotal)}`;
      statSaved.className = 'ab-saved';
    }
  }

  function syncUI(): void {
    statCount.textContent = String(state.length);
    ($('#download-all') as HTMLButtonElement).disabled = !state.some((i) => i.resultBlob);
    updateStats();
  }

  // ======================= Settings wiring =======================
  // Mode segmented control
  $all('.seg').forEach((btn) => {
    btn.addEventListener('click', () => {
      $all('.seg').forEach((b) => { b.classList.remove('is-active'); b.setAttribute('aria-selected', 'false'); });
      btn.classList.add('is-active');
      btn.setAttribute('aria-selected', 'true');
      settings.mode = (btn.dataset.mode as Mode) ?? 'dimensions';
      $all('.mode-panel').forEach((p) => { (p as HTMLElement).hidden = (p as HTMLElement).dataset.panel !== settings.mode; });
      positionSegThumb();
      updateFitVisibility();
      reprocessAll();
    });
  });

  function positionSegThumb(): void {
    const active = document.querySelector<HTMLElement>('.seg.is-active');
    if (!active) return;
    segThumb.style.width = `${active.offsetWidth}px`;
    segThumb.style.transform = `translateX(${active.offsetLeft - 4}px)`;
  }

  // Width / height with aspect linking
  function refFromFirst(): { w: number; h: number } | null {
    const ready = state.find((i) => i.status === 'ready');
    return ready ? { w: ready.natW, h: ready.natH } : null;
  }

  widthInput.addEventListener('input', () => {
    const v = parseInt(widthInput.value, 10);
    settings.width = Number.isFinite(v) && v > 0 ? v : null;
    if (settings.locked && settings.width != null) {
      const ref = refFromFirst();
      if (ref) { settings.height = Math.round(settings.width * (ref.h / ref.w)); heightInput.value = String(settings.height); }
    } else if (settings.width == null && settings.locked) {
      settings.height = null; heightInput.value = '';
    }
    updateFitVisibility();
    reprocessAll();
  });

  heightInput.addEventListener('input', () => {
    const v = parseInt(heightInput.value, 10);
    settings.height = Number.isFinite(v) && v > 0 ? v : null;
    if (settings.locked && settings.height != null) {
      const ref = refFromFirst();
      if (ref) { settings.width = Math.round(settings.height * (ref.w / ref.h)); widthInput.value = String(settings.width); }
    } else if (settings.height == null && settings.locked) {
      settings.width = null; widthInput.value = '';
    }
    updateFitVisibility();
    reprocessAll();
  });

  lockBtn.addEventListener('click', () => {
    settings.locked = !settings.locked;
    lockBtn.classList.toggle('is-locked', settings.locked);
    lockBtn.setAttribute('aria-pressed', String(settings.locked));
    // Re-link if turning lock on and width already set
    if (settings.locked && settings.width != null) {
      const ref = refFromFirst();
      if (ref) { settings.height = Math.round(settings.width * (ref.h / ref.w)); heightInput.value = String(settings.height); }
    }
    updateFitVisibility();
    reprocessAll();
    toast(settings.locked ? 'Aspect ratio locked' : 'Aspect ratio unlocked — you can set width & height freely', 'info', 2200);
  });

  function updateFitVisibility(): void {
    const show = settings.mode === 'dimensions' && !settings.locked && settings.width != null && settings.height != null;
    fitLine.hidden = !show;
  }

  $all('.chip').forEach((chip) => {
    chip.addEventListener('click', () => {
      $all('.chip').forEach((c) => { c.classList.remove('is-active'); c.setAttribute('aria-checked', 'false'); });
      chip.classList.add('is-active');
      chip.setAttribute('aria-checked', 'true');
      settings.fit = (chip.dataset.fit as FitMode) ?? 'contain';
      reprocessAll();
    });
  });

  // Percent
  const paintRange = (el: HTMLInputElement) => {
    const min = Number(el.min || 0), max = Number(el.max || 100);
    const pct = ((Number(el.value) - min) / (max - min)) * 100;
    el.style.setProperty('--_fill', `${pct}%`);
  };
  percentRange.addEventListener('input', () => {
    settings.percent = Number(percentRange.value);
    percentOut.textContent = String(settings.percent);
    paintRange(percentRange);
    reprocessAll();
  });

  // Presets
  $all('.preset-card').forEach((card) => {
    card.addEventListener('click', () => {
      $all('.preset-card').forEach((c) => c.classList.remove('is-active'));
      card.classList.add('is-active');
      settings.preset = Number(card.dataset.preset);
      reprocessAll();
    });
  });

  // Format + quality
  formatSelect.addEventListener('change', () => {
    settings.format = formatSelect.value;
    const noQuality = settings.format === 'image/png';
    qualityField.classList.toggle('is-disabled', noQuality);
    reprocessAll();
  });
  qualityRange.addEventListener('input', () => {
    settings.quality = Number(qualityRange.value) / 100;
    qualityOut.textContent = qualityRange.value;
    paintRange(qualityRange);
    reprocessAll();
  });

  // ======================= Compare modal =======================
  let compareItem: Item | null = null;
  function openCompare(item: Item): void {
    if (item.status === 'error' || !item.resultUrl) { if (item.status !== 'error') toast('Still working on this one…', 'info', 1500); return; }
    compareItem = item;
    cmpBefore.src = item.origUrl;
    cmpAfter.src = item.resultUrl;
    modalMeta.textContent = `${item.natW}×${item.natH} · ${humanBytes(item.origBytes)}  →  ${item.outW}×${item.outH} · ${humanBytes(item.resultBlob!.size)}`;
    modal.hidden = false;
    setCompare(50);
    document.body.style.overflow = 'hidden';
  }
  function closeCompare(): void { modal.hidden = true; compareItem = null; document.body.style.overflow = ''; }
  $all('[data-close]', modal).forEach((el) => el.addEventListener('click', closeCompare));
  window.addEventListener('keydown', (e) => { if ((e as KeyboardEvent).key === 'Escape' && !modal.hidden) closeCompare(); });

  function setCompare(pct: number): void {
    const p = Math.max(0, Math.min(100, pct));
    compareArea.style.setProperty('--pos', `${p}%`);
    cmpHandle.setAttribute('aria-valuenow', String(Math.round(p)));
  }
  const compareArea = $('#compare');
  let dragging = false;
  const moveFromEvent = (clientX: number) => {
    const rect = compareArea.getBoundingClientRect();
    setCompare(((clientX - rect.left) / rect.width) * 100);
  };
  compareArea.addEventListener('pointerdown', (e) => { dragging = true; (e.target as Element).setPointerCapture?.((e as PointerEvent).pointerId); moveFromEvent((e as PointerEvent).clientX); });
  window.addEventListener('pointermove', (e) => { if (dragging) moveFromEvent((e as PointerEvent).clientX); });
  window.addEventListener('pointerup', () => { dragging = false; });
  cmpHandle.addEventListener('keydown', (e) => {
    const k = (e as KeyboardEvent).key;
    const cur = Number(cmpHandle.getAttribute('aria-valuenow') || 50);
    if (k === 'ArrowLeft') { e.preventDefault(); setCompare(cur - 4); }
    if (k === 'ArrowRight') { e.preventDefault(); setCompare(cur + 4); }
  });

  // ======================= misc =======================
  window.addEventListener('resize', debounce(positionSegThumb, 120));
  paintRange(percentRange);
  paintRange(qualityRange);
  positionSegThumb();
}

// ---------- html escaping ----------
function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
}

// ============================================================
//  Minimal ZIP writer (store / no compression)
//  Images are already compressed, so storing keeps it simple & fast.
// ============================================================
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[i] = c >>> 0;
  }
  return t;
})();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function dosDateTime(d: Date): { time: number; date: number } {
  const time = ((d.getHours() & 0x1f) << 11) | ((d.getMinutes() & 0x3f) << 5) | ((Math.floor(d.getSeconds() / 2)) & 0x1f);
  const date = (((d.getFullYear() - 1980) & 0x7f) << 9) | (((d.getMonth() + 1) & 0x0f) << 5) | (d.getDate() & 0x1f);
  return { time, date };
}

function makeZip(files: { name: string; data: Uint8Array }[]): Blob {
  const enc = new TextEncoder();
  const now = dosDateTime(new Date());
  const chunks: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;

  for (const f of files) {
    const nameBytes = enc.encode(f.name);
    const crc = crc32(f.data);
    const size = f.data.length;

    // Local file header (30 bytes + name)
    const lh = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(lh.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);        // version needed
    lv.setUint16(6, 0x0800, true);    // flags: UTF-8 filename
    lv.setUint16(8, 0, true);         // method: store
    lv.setUint16(10, now.time, true);
    lv.setUint16(12, now.date, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, size, true);     // compressed size
    lv.setUint32(22, size, true);     // uncompressed size
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true);        // extra length
    lh.set(nameBytes, 30);

    chunks.push(lh, f.data);

    // Central directory record (46 bytes + name)
    const ch = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(ch.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);        // version made by
    cv.setUint16(6, 20, true);        // version needed
    cv.setUint16(8, 0x0800, true);    // flags
    cv.setUint16(10, 0, true);        // method
    cv.setUint16(12, now.time, true);
    cv.setUint16(14, now.date, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, size, true);
    cv.setUint32(24, size, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, 0, true);        // extra
    cv.setUint16(32, 0, true);        // comment
    cv.setUint16(34, 0, true);        // disk number
    cv.setUint16(36, 0, true);        // internal attrs
    cv.setUint32(38, 0, true);        // external attrs
    cv.setUint32(42, offset, true);   // local header offset
    ch.set(nameBytes, 46);
    central.push(ch);

    offset += lh.length + size;
  }

  const centralSize = central.reduce((s, c) => s + c.length, 0);
  const centralOffset = offset;

  // End of central directory (22 bytes)
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, files.length, true);
  ev.setUint16(10, files.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, centralOffset, true);
  ev.setUint16(20, 0, true);

  return new Blob([...chunks, ...central, eocd], { type: 'application/zip' });
}
