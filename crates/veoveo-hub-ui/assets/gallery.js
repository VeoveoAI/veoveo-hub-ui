// A gallery of what a server lists, with a picture of each and a closer look. It knows nothing of
// what it shows: a server's adapter says how to list items, get a picture and open one. Every name
// here is a stranger's text, so it only ever reaches the page as text.
//
//   veoveoGallery((ui) => ({
//     title, aspect, placeholder, remoteSearch, refresh, modes,
//     list: async ({ at, search, cursor, mode }) => ({ items, next, trail, empty, pictures, recheckAfter, notice }),
//     // A continuation can instead return { restart: true } when the listing changed.
//     thumbnail: async (item, size) => ({ mediaType, data, status, reason }),
//     thumbnails: async (items, size) => [{ mediaType, data, status, reason }], // cache readiness
//     open: (item) => url,
//     openLabel, related: (item) => ({ label, url }),
//     location: { encode: (item) => args, key: (args) => itemKey, resolve: async (args) => item },
//     enter: (item) => at,            // for an item with `folder`
//     covers: async (items) => [[items]], // for items with `folder`: whose pictures show on each card
//   }));
//
// The adapter receives `ui`, whose `go(at)` moves the gallery to a place it would `list`, for a page
// that holds a gallery beside something else.
//
// An item is { key, name, kind, about, fields, badge, group, folder, disabled, cover, into }. `about` is
// one short fact for its card. `fields` is the record a server holds of it, shown as it is, never as a
// sentence. `cover` is whose pictures show a folder, when the page knows. `into` is where a closer look
// can lead on to.

// A record's fields as [name, value] rows: each value under its own name, a nested one under a dotted
// name, and nothing for what is empty.
const veoveoFieldRows = (record, within = "") => Object.entries(record || {}).flatMap(([name, value]) => {
  const path = within ? `${within}.${name}` : name;
  if (value === null || value === undefined || value === "") return [];
  if (Array.isArray(value)) return value.length ? [[path, JSON.stringify(value)]] : [];
  if (typeof value === "object") return veoveoFieldRows(value, path);
  return [[path, String(value)]];
});

// Keep capacity for a selected preview and for readiness checks while cold pictures draw.
const veoveoGalleryPictureQueue = () => {
  const waiting = [];
  const running = { selected: 0, ready: 0, draw: 0 };
  const pump = () => {
    while (running.selected + running.ready + running.draw < 6 && waiting.length) {
      const preferred = waiting.findLastIndex((job) => job.lane === "selected");
      const visible = running.ready < 2
        ? waiting.findLastIndex((job) => job.lane === "ready" && job.inViewport()) : -1;
      const ready = running.ready < 2 ? waiting.findLastIndex((job) => job.lane === "ready") : -1;
      const draw = running.draw < 3 ? waiting.findLastIndex((job) => job.lane === "draw") : -1;
      const next = [preferred, visible, ready, draw].find((index) => index >= 0);
      if (next === undefined) return;
      const [job] = waiting.splice(next, 1);
      if (!job.needed()) {
        job.resolve(null);
        continue;
      }
      running[job.lane] += 1;
      job.run().then(job.resolve, job.reject).finally(() => { running[job.lane] -= 1; pump(); });
    }
  };
  return (run, needed, lane = "draw", inViewport = () => false) => new Promise((resolve, reject) => {
    waiting.push({ run, needed, lane, inViewport, resolve, reject });
    pump();
  });
};

const veoveoGallery = (configure) => {
  const PICTURE_TIMEOUT = 240000;
  const PICTURE_RETRIES = [500, 1500];
  // What the cards coming on screen ask for gathers this long, so a screenful is one request of
  // at most this many.
  const GATHER_MS = 30;
  const TOGETHER = 24;
  const $ = (id) => document.getElementById(id);

  const ICONS = {
    repository: '<path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H19v15H6.5A2.5 2.5 0 0 0 4 20.5z"/><path d="M4 20.5A2.5 2.5 0 0 0 6.5 23H19v-5"/>',
    folder: '<path d="M3 6.5A1.5 1.5 0 0 1 4.5 5H10l2 2.5h7.5A1.5 1.5 0 0 1 21 9v9.5a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 18.5z"/>',
    link: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>',
    image: '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="8.5" cy="9.5" r="1.5"/><path d="m21 16-5-5-8 9"/>',
    video: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m10 9 5 3-5 3z"/>',
    audio: '<path d="M9 18V6l11-2v12"/><circle cx="6.5" cy="18" r="2.5"/><circle cx="17.5" cy="16" r="2.5"/>',
    document: '<path d="M6 3h8l5 5v13H6z"/><path d="M14 3v5h5M9 13h7M9 17h7"/>',
    model: '<path d="m12 3 8 4.5v9L12 21l-8-4.5v-9z"/><path d="m4 7.5 8 4.5 8-4.5M12 12v9"/>',
    scene: '<path d="m12 3 8 4.5v9L12 21l-8-4.5v-9z"/><path d="m4 7.5 8 4.5 8-4.5M12 12v9"/>',
    other: '<path d="M6 3h8l5 5v13H6z"/><path d="M14 3v5h5"/>',
  };
  const icon = (kind) => `<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[kind] || ICONS.other}</svg>`;
  const FILTERS = [["all", "All"], ["image", "Images"], ["video", "Video"], ["model", "3D"], ["document", "Documents"], ["audio", "Audio"], ["other", "Other"]];
  const filterOf = (item) => (item.kind === "scene" ? "model" : item.kind);

  const size = (bytes) => {
    if (typeof bytes !== "number") return "";
    const units = ["B", "KB", "MB", "GB", "TB"];
    let value = bytes;
    let unit = 0;
    while (value >= 1024 && unit < units.length - 1) { value /= 1024; unit += 1; }
    return `${unit === 0 ? value : value.toFixed(value < 10 ? 1 : 0)} ${units[unit]}`;
  };
  const extensionOf = (name) => {
    const dot = name.lastIndexOf(".");
    return dot > 0 ? name.slice(dot + 1).toLowerCase() : "";
  };
  /** What a file holds, by its name, then by its media type. */
  const kindOf = (name, mediaType = "") => {
    const extension = extensionOf(name);
    if (["usd", "usda", "usdc", "usdz"].includes(extension)) return "scene";
    if (["glb", "gltf", "fbx", "obj", "stl", "ply", "dae", "3ds", "off", "step", "stp", "iges", "igs", "brep", "3mf", "dxf", "dwg", "abc", "wrl", "vrml", "ifc", "drc", "pts"].includes(extension)) return "model";
    if (["png", "jpg", "jpeg", "gif", "webp", "bmp", "tif", "tiff", "heic", "heif", "avif", "ico", "psd", "svg", "tga", "exr", "hdr", "jp2"].includes(extension)) return "image";
    if (["mp4", "m4v", "mov", "mkv", "webm", "avi", "wmv", "flv", "mpg", "mpeg", "ogv", "3gp"].includes(extension)) return "video";
    if (["mp3", "wav", "flac", "ogg", "oga", "m4a", "aac", "opus", "wma", "aiff"].includes(extension)) return "audio";
    if (["pdf", "doc", "docx", "odt", "rtf", "xls", "xlsx", "ods", "csv", "tsv", "ppt", "pptx", "odp", "md", "markdown", "txt", "log", "html", "htm", "xhtml", "json", "yaml", "yml", "toml", "xml", "rs", "py", "js", "ts", "tsx", "jsx", "c", "h", "cpp", "hpp", "go", "java", "sh", "css", "sql"].includes(extension)) return "document";
    if (mediaType.startsWith("image/")) return "image";
    if (mediaType.startsWith("video/")) return "video";
    if (mediaType.startsWith("audio/")) return "audio";
    if (mediaType.startsWith("model/")) return "model";
    if (mediaType.startsWith("text/") || mediaType === "application/pdf") return "document";
    return "other";
  };

  const ui = { tool: veoveoApp.tool, read: veoveoApp.read, size, kindOf, extensionOf, PICTURE_TIMEOUT };
  const config = configure(ui);
  if (config.aspect) document.documentElement.style.setProperty("--aspect", config.aspect);
  if (config.placeholder) {
    $("search").placeholder = config.placeholder;
    $("search").setAttribute("aria-label", config.placeholder);
  }
  $("refresh").hidden = !config.refresh;
  const modes = $("mode");
  for (const { value, label } of config.modes || []) {
    const option = document.createElement("option");
    option.value = value;
    option.textContent = label;
    modes.append(option);
  }
  modes.hidden = modes.options.length < 2;

  // What is showing.
  let at = null;
  let items = [];
  let trail = [];
  let emptyText = "";
  let cursor = null;
  let shown = [];
  let filter = "all";
  let rows = false;
  let loads = 0;
  const cardsByKey = new Map();

  // Pictures: the newest visible work first, with one place reserved for the dialog.
  const pictures = new Map();
  const drawing = new Map();
  let pictureVersion = 0;
  const revalidatePictures = () => {
    pictureVersion += 1;
    pictures.clear();
    drawing.clear();
  };
  const inTurn = veoveoGalleryPictureQueue();
  const pictureState = (answer) => {
    if (answer?.data && /^image\//.test(answer.mediaType || "")) {
      return { status: "ready", url: `data:${answer.mediaType};base64,${answer.data}` };
    }
    if (answer?.status === "error") return { status: "error" };
    return { status: "unavailable", reason: answer?.reason };
  };
  const keepPicture = (key, state, version = pictureVersion) => {
    if (version !== pictureVersion) return null;
    if (state.status !== "error") pictures.set(key, state);
    return state;
  };
  const drawSmall = (item, needed) => {
    const key = item.key;
    if (pictures.has(key)) return Promise.resolve(pictures.get(key));
    const existing = drawing.get(key);
    if (existing) {
      existing.waiters.push(needed);
      return existing.attempt;
    }
    const waiters = [needed];
    const version = pictureVersion;
    const attempt = inTurn(async () => {
      try {
        return keepPicture(key, pictureState(await config.thumbnail(item, "small")), version);
      } catch {
        return { status: "error" };
      }
    }, () => version === pictureVersion && waiters.some((waiting) => waiting()), "draw");
    drawing.set(key, { attempt, waiters });
    void attempt.then(() => { if (drawing.get(key)?.attempt === attempt) drawing.delete(key); });
    return attempt;
  };
  const gathering = (send, viewportFirst = false) => {
    let asked = [];
    let timer = null;
    const flush = () => {
      timer = null;
      const current = asked.filter((job) => {
        if (job.needed()) return true;
        job.done?.(null);
        return false;
      });
      asked = [];
      const groups = viewportFirst ? [[], []] : [current];
      if (viewportFirst) {
        for (const job of current) groups[job.inViewport() ? 0 : 1].push(job);
      }
      for (const group of groups) {
        for (let first = 0; first < group.length; first += TOGETHER) send(group.slice(first, first + TOGETHER));
      }
    };
    return (job) => {
      asked.push(job);
      timer ??= setTimeout(flush, GATHER_MS);
    };
  };
  // One request answers what is ready. A picture still to be drawn takes its own turn, so a slow
  // draw never holds up a screen.
  const askReady = gathering((jobs) => {
    const run = async () => {
      const visible = jobs.filter(({ needed, done }) => {
        if (needed()) return true;
        done(null);
        return false;
      });
      try {
        const answers = await config.thumbnails(visible.map(({ item }) => item), "small");
        visible.forEach(({ item, needed, mayDraw, done, version }, index) => {
          if (version !== pictureVersion) {
            done(null);
            return;
          }
          const answer = answers[index];
          if (!answer || answer.pending || answer.status === "pending") {
            if (needed() && mayDraw()) void drawSmall(item, needed).then(done);
            else done(null);
            return;
          }
          done(keepPicture(item.key, pictureState(answer), version));
        });
      } catch {
        visible.forEach(({ done }) => done({ status: "error" }));
      }
      return true;
    };
    void inTurn(run, () => jobs.some(({ needed }) => needed()), "ready",
      () => jobs.some(({ inViewport }) => inViewport())).then((ran) => {
      if (!ran) jobs.forEach(({ done }) => done(null));
    });
  }, true);
  const smallPicture = (item, needed, inViewport = needed, mayDraw = () => !item.deferPreview) => {
    const known = pictures.get(item.key);
    if (known) return Promise.resolve(known);
    if (!config.thumbnails) return mayDraw() ? drawSmall(item, needed) : Promise.resolve(null);
    return new Promise((done) => askReady({ item, needed, mayDraw, inViewport, done, version: pictureVersion }));
  };
  const watcher = new IntersectionObserver((seen) => {
    for (const { isIntersecting, target } of seen) {
      target._onScreen?.(isIntersecting);
    }
  }, { rootMargin: "240px" });
  const place = (holder, url, loaded = () => {}, failed = () => {}) => {
    const image = new Image();
    image.alt = "";
    image.decoding = "async";
    image.addEventListener("load", () => { image.classList.add("ready"); loaded(); }, { once: true });
    image.addEventListener("error", () => { image.remove(); failed(); }, { once: true });
    image.src = url;
    holder.append(image);
  };

  const fillPicture = async (thumb, item, needed, inViewport, mayDraw, retry = 0) => {
    if (thumb.classList.contains("drawing")) return;
    const previous = thumb.querySelector("img.ready");
    if (previous && previous.src === pictures.get(item.key)?.url) return;
    const version = pictureVersion;
    const finish = (result) => {
      thumb.classList.remove("drawing");
      if (version !== pictureVersion || !thumb.isConnected) return;
      if (!result?.url) {
        previous?.remove();
        thumb.classList.remove("has-picture");
      }
      thumb.dataset.preview = result?.status || "";
      thumb.title = result?.status === "error" ? "Preview temporarily unavailable"
        : result?.status === "unavailable" ? previewReason(result.reason) : "";
      if (result?.status === "error" && retry < PICTURE_RETRIES.length) {
        setTimeout(() => {
          if (version === pictureVersion && needed()) void fillPicture(thumb, item, needed, inViewport, mayDraw, retry + 1);
        }, PICTURE_RETRIES[retry]);
      }
    };
    thumb.classList.add("drawing");
    const result = await smallPicture(item, needed, inViewport, mayDraw);
    if (!result?.url || version !== pictureVersion || !thumb.isConnected || previous?.src === result.url) return finish(result);
    place(thumb, result.url, () => {
      if (version === pictureVersion && thumb.isConnected) {
        previous?.remove();
        thumb.classList.add("has-picture");
      }
      finish(result);
    }, () => {
      const key = item.key;
      if (version === pictureVersion && pictures.get(key) === result) pictures.delete(key);
      finish({ status: "error" });
    });
  };
  // A card's cover is what the server says shows it, by one request for the screen. Its pictures
  // are asked for after that request's turn ends: a turn that waited for them would hold the place
  // they need. Each shows as it comes, so a picture still to be drawn hides none that is ready.
  const showCover = (thumb, inside, needed) => {
    const mosaic = document.createElement("div");
    mosaic.className = "mosaic";
    let count = 0;
    inside.slice(0, 4).forEach(async (one) => {
      const result = await smallPicture(one, needed);
      if (!result?.url) return;
      const cell = document.createElement("span");
      place(cell, result.url);
      mosaic.append(cell);
      count += 1;
      mosaic.dataset.count = String(count);
      if (count === 1) {
        thumb.append(mosaic);
        thumb.classList.add("has-picture");
      }
    });
  };
  const askCover = gathering((jobs) => {
    void inTurn(async () => {
      const answers = await config.covers(jobs.map((job) => job.item)).catch(() => []);
      jobs.forEach(({ thumb, needed }, index) => showCover(thumb, answers[index] || [], needed));
    }, () => jobs.some(({ needed }) => needed()));
  });

  const card = (item) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "card";
    button.dataset.kind = item.kind;
    button.disabled = Boolean(item.disabled);
    const thumb = document.createElement("span");
    thumb.className = "thumb";
    thumb.innerHTML = icon(item.kind);
    const badge = item.badge ?? (item.folder ? "" : extensionOf(item.name).toUpperCase());
    if (badge) {
      const mark = document.createElement("span");
      mark.className = "badge";
      mark.textContent = badge;
      thumb.append(mark);
    }
    const title = document.createElement("span");
    title.className = "name";
    title.textContent = item.name;
    title.title = item.name;
    const facts = document.createElement("span");
    facts.className = "about";
    facts.textContent = item.about || " ";
    facts.title = item.about || "";
    button.append(thumb, title, facts);
    if (item.disabled) return button;
    const observe = (paint, once = false) => {
      let visible = false;
      button._onScreen = (on) => {
        visible = on;
        if (!on) return;
        if (once) watcher.unobserve(button);
        const needed = () => (once || visible) && button.isConnected;
        const inViewport = () => {
          if (!needed()) return false;
          const { top, bottom } = button.getBoundingClientRect();
          return bottom > 0 && top < window.innerHeight;
        };
        paint(needed, inViewport);
      };
      watcher.observe(button);
    };
    if (item.folder) {
      button.addEventListener("click", () => go(config.enter(item)));
      if (item.cover) observe((needed) => showCover(thumb, item.cover, needed), true);
      else if (config.covers) observe((needed) => askCover({ item, thumb, needed }), true);
    } else {
      cardsByKey.set(item.key, button);
      button._item = item;
      button.addEventListener("click", () => look(button._item, { write: true, opener: button }));
      if (item.preview !== false) observe((needed, inViewport) => fillPicture(
        thumb, button._item, needed, inViewport, () => !button._item.deferPreview));
    }
    return button;
  };

  const showNote = (text) => { $("note").textContent = text; $("note").hidden = !text; };
  let retryListing = null;
  const showProblem = (text, retry = null) => {
    $("problem-text").textContent = text;
    $("problem").hidden = !text;
    $("again").hidden = !retry;
    retryListing = retry;
  };

  const drawCrumbs = () => {
    const holder = $("crumbs");
    holder.replaceChildren();
    const steps = trail.length ? trail : [{ label: config.title }];
    steps.forEach((step, index) => {
      if (index) {
        const sep = document.createElement("span");
        sep.className = "sep";
        sep.textContent = "/";
        holder.append(sep);
      }
      if (index < steps.length - 1) {
        const button = document.createElement("button");
        button.type = "button";
        button.textContent = step.label;
        button.title = step.label;
        button.addEventListener("click", () => go(step.at));
        holder.append(button);
      } else {
        const here = document.createElement("span");
        here.className = "here";
        here.textContent = step.label;
        here.setAttribute("aria-current", "location");
        holder.append(here);
      }
    });
  };

  const drawChips = () => {
    const holder = $("chips");
    holder.replaceChildren();
    const present = new Set(items.filter((item) => !item.folder && !item.disabled).map(filterOf));
    const offered = FILTERS.filter(([key]) => key === "all" || present.has(key));
    holder.hidden = offered.length < 3;
    if (!offered.some(([key]) => key === filter)) filter = "all";
    for (const [key, label] of offered) {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = label;
      button.setAttribute("aria-pressed", String(key === filter));
      button.addEventListener("click", () => { filter = key; drawChips(); draw(); });
      holder.append(button);
    }
  };

  const grid = () => {
    const holder = document.createElement("div");
    holder.className = rows ? "grid rows" : "grid";
    return holder;
  };

  const showing = (list) => {
    const wanted = config.remoteSearch ? "" : $("search").value.trim().toLowerCase();
    const named = (item) => !wanted || item.name.toLowerCase().includes(wanted);
    return list.filter((item) => named(item) && (filter === "all" || (!item.folder && !item.disabled && filterOf(item) === filter)));
  };
  // A next page joins what is showing, so what is on screen stays as it is, however long the list.
  const drawMore = (added) => {
    for (const item of showing(added)) {
      const looked = !item.folder && !item.disabled;
      if (looked) shown.push(item);
      groupCards(item.group || "").append(card(item));
    }
    updateSteps();
  };
  // The cards of a group, the newest group last, as `draw` leaves them.
  const groupCards = (name) => {
    const holder = $("groups");
    const sections = holder.querySelectorAll("section.group");
    const last = sections[sections.length - 1];
    if (!name) {
      let cards = holder.querySelector(":scope > .grid");
      if (!cards) {
        cards = grid();
        holder.prepend(cards);
      }
      return cards;
    }
    if (last && last.querySelector("h2").textContent === name) return last.querySelector(".grid");
    const section = document.createElement("section");
    section.className = "group";
    const title = document.createElement("h2");
    title.textContent = name;
    const cards = grid();
    section.append(title, cards);
    holder.append(section);
    return cards;
  };

  const draw = (reuse = false) => {
    const visible = showing(items);
    // Folders first, as a listing has them, and only files take a closer look.
    shown = visible.filter((item) => !item.folder && !item.disabled);
    const holder = $("groups");
    const previous = new Map();
    if (reuse) {
      for (const [key, button] of cardsByKey) {
        const { top, bottom } = button.getBoundingClientRect();
        if (bottom > 0 && top < window.innerHeight && !button.querySelector(".drawing")) previous.set(key, button);
      }
    }
    holder.replaceChildren();
    watcher.disconnect();
    cardsByKey.clear();
    const groups = new Map();
    for (const item of visible) {
      const name = item.group || "";
      if (!groups.has(name)) groups.set(name, []);
      groups.get(name).push(item);
    }
    for (const [name, inGroup] of groups) {
      const cards = grid();
      cards.append(...inGroup.map((item) => {
        const old = previous?.get(item.key);
        if (!old) return card(item);
        const { deferPreview, ...itemFacts } = item;
        const { deferPreview: oldDeferred, ...oldFacts } = old._item;
        if (JSON.stringify(oldFacts) !== JSON.stringify(itemFacts)) return card(item);
        old._item = item;
        cardsByKey.set(item.key, old);
        if (old._onScreen) watcher.observe(old);
        return old;
      }));
      if (!name) {
        holder.append(cards);
        continue;
      }
      const section = document.createElement("section");
      section.className = "group";
      const title = document.createElement("h2");
      title.textContent = name;
      section.append(title, cards);
      holder.append(section);
    }
    if (visible.length) showNote("");
    else showNote(items.length ? "Nothing here matches." : emptyText || "Nothing here yet.");
    updateSteps();
  };

  const skeleton = () => {
    const cards = grid();
    for (let index = 0; index < 8; index += 1) {
      const piece = document.createElement("div");
      piece.className = "card skeleton";
      piece.innerHTML = '<span class="thumb"></span><span class="line"></span>';
      cards.append(piece);
    }
    $("groups").replaceChildren(cards);
    watcher.disconnect();
    cardsByKey.clear();
  };

  const nextWatcher = new IntersectionObserver((seen) => {
    if (seen.some(({ isIntersecting }) => isIntersecting) && cursor !== null) load(false);
  }, { rootMargin: "600px" });

  let paging = false;
  let pageCount = 0;
  let recheckTimer = null;
  let recheckDelay = null;
  const listPage = (pageCursor) => config.list({
    at, cursor: pageCursor, mode: modes.value,
    search: config.remoteSearch ? $("search").value.trim() : "",
  });
  const rememberPictures = (page) => {
    for (const picture of page.pictures || []) {
      keepPicture(picture.key, pictureState(picture));
    }
  };
  const scheduleRecheck = (delay = config.recheckAfter) => {
    clearTimeout(recheckTimer);
    recheckDelay = delay;
    if (delay > 0) recheckTimer = setTimeout(() => recheckListing(delay), delay);
  };
  const restartListing = () => {
    dismiss(true);
    items = [];
    shown = [];
    return load(true);
  };
  const verifyPreview = async (entries, mine) => {
    // A saved preview may be outside the loaded pages or the active filter.
    const item = selected;
    if (!item) return;
    const turn = locationTurn;
    let checked = entries.get(item.key);
    try {
      if (!checked && config.location) checked = await config.location.resolve(config.location.encode(item));
    } catch {
      // Without a fresh answer the preview is no longer established.
    }
    if (mine !== loads || turn !== locationTurn || item !== selected) return;
    if (checked?.key === item.key) return look(checked, { refresh: true });
    dismiss(true);
    locationNotice("This preview is unavailable.");
  };
  const refuseListing = (message) => {
    dismiss(true);
    revalidatePictures();
    nextWatcher.unobserve($("more"));
    $("more").hidden = true;
    cursor = null;
    pageCount = 0;
    items = [];
    trail = [];
    drawCrumbs();
    drawChips();
    draw();
    showNote("");
    showProblem(message, () => load(true));
    scheduleRecheck();
  };
  let continuations = new Set();
  const continuation = (page, seen) => {
    const token = page.nextCursor;
    if (token == null) return null;
    if (typeof token !== "string" || seen.has(token)) {
      throw new Error("The list returned an invalid or repeated cursor.");
    }
    seen.add(token);
    return token;
  };
  const recheckListing = async (delay) => {
    if (document.hidden || paging) return scheduleRecheck(delay);
    const mine = loads;
    const pages = [];
    const seen = new Set();
    let next = null;
    try {
      // After a failed read there are no trusted pages or cursors left.
      for (let number = 0; number < Math.max(1, pageCount); number += 1) {
        const page = await listPage(next);
        if (mine !== loads) return;
        if (page.restart && next !== null) return restartListing();
        if (page.restart) return refuseListing("The first page could not be read.");
        pages.push(page);
        next = continuation(page, seen);
        if (next === null) break;
      }
    } catch {
      if (mine === loads) refuseListing("The listing could not be verified.");
      return;
    }
    const entries = new Map(pages.flatMap((page) => page.items.map((item) => [item.key, item])));
    showProblem("");
    revalidatePictures();
    void verifyPreview(entries, mine);
    const before = [...cardsByKey].find(([key, node]) => entries.has(key) && node.getBoundingClientRect().bottom > 0);
    const top = before?.[1].getBoundingClientRect().top;
    const focused = document.activeElement?._item?.key;
    const focusAfterClose = returnFocus?._item?.key;
    pages.forEach(rememberPictures);
    items = [...entries.values()];
    pageCount = pages.length;
    continuations = seen;
    cursor = next;
    trail = pages[0].trail || [];
    emptyText = pages[0].empty || "";
    $("more").hidden = cursor === null;
    $("more").textContent = "More";
    drawCrumbs();
    drawChips();
    draw(true);
    const notice = pages.find((page) => page.notice)?.notice;
    if (notice) showNote(notice);
    if (before) {
      const anchor = cardsByKey.get(before[0]);
      if (anchor) window.scrollBy(0, anchor.getBoundingClientRect().top - top);
    }
    if (focused) cardsByKey.get(focused)?.focus({ preventScroll: true });
    if (focusAfterClose) returnFocus = cardsByKey.get(focusAfterClose);
    nextWatcher.unobserve($("more"));
    if (cursor !== null) nextWatcher.observe($("more"));
    scheduleRecheck(pages[0].recheckAfter);
  };
  const load = async (fresh) => {
    if (!fresh && (cursor === null || paging)) return;
    const previousSelection = selected;
    paging = !fresh;
    $("more").disabled = paging;
    nextWatcher.unobserve($("more"));
    clearTimeout(recheckTimer);
    if (fresh) {
      revalidatePictures();
      cursor = null;
      $("more").hidden = true;
      skeleton();
    }
    showProblem("");
    showNote("");
    const mine = ++loads;
    try {
      const page = await listPage(cursor);
      if (mine !== loads) return;
      if (page.restart && !fresh) return restartListing();
      if (page.restart) throw new Error("The first page cannot be continued.");
      const seen = fresh ? new Set() : continuations;
      const next = continuation(page, seen);
      rememberPictures(page);
      pageCount = fresh ? 1 : pageCount + 1;
      items = fresh ? page.items : [...items, ...page.items];
      trail = page.trail || [];
      emptyText = page.empty || "";
      continuations = seen;
      cursor = next;
      $("more").hidden = cursor === null;
      $("more").textContent = "More";
      if (fresh) {
        drawCrumbs();
        drawChips();
        draw();
        if (selected && selected === previousSelection) {
          void verifyPreview(new Map(items.map(item => [item.key, item])), mine);
        }
      } else {
        drawChips();
        drawMore(page.items);
      }
      if (page.notice) showNote(page.notice);
      // The next page, when the end of this one is already in sight.
      if (cursor !== null) nextWatcher.observe($("more"));
      scheduleRecheck(page.recheckAfter);
    } catch (error) {
      if (mine !== loads) return;
      if (fresh) {
        refuseListing(`This could not be read: ${error.message}`);
      } else {
        $("more").textContent = "Retry next page";
        showNote(`The next page could not be read: ${error.message}`);
        scheduleRecheck(recheckDelay);
      }
    } finally {
      if (mine === loads) {
        paging = false;
        $("more").disabled = false;
      }
    }
  };

  const leave = () => {
    ++loads;
    clearTimeout(typing);
    clearTimeout(recheckTimer);
    nextWatcher.unobserve($("more"));
    cursor = null;
    items = [];
    shown = [];
    cardsByKey.clear();
    dismiss(false);
    locationNotice("");
    revalidatePictures();
  };
  const go = (target) => {
    leave();
    at = target;
    filter = "all";
    $("search").value = "";
    $("chips").hidden = true;
    return load(true);
  };
  ui.go = go;
  ui.leave = leave;
  ui.showsPreview = (args) => {
    const key = config.location?.key(args);
    return Boolean(key && cardsByKey.has(key));
  };

  // A closer look.
  let selected = null;
  let returnFocus = null;
  let lookTurn = 0;
  let locationTurn = 0;
  let related = null;
  const previewReason = (reason) => {
    if (reason === "no_visible_geometry") return "This stage has no visible geometry.";
    if (reason === "missing_dependencies") return "This stage has missing dependencies.";
    return "No preview available.";
  };
  const stageNotice = (text, retry = false) => {
    $("stage-say").textContent = text;
    $("stage-say").hidden = !text;
    $("retry-picture").hidden = !retry;
  };
  const locationNotice = (text) => {
    $("location-problem").textContent = text;
    $("location-problem").hidden = !text;
  };
  const lookingIndex = () => shown.findIndex((item) => item.key === selected?.key);
  const updateSteps = () => {
    const index = lookingIndex();
    $("previous").disabled = index <= 0;
    $("next").disabled = index < 0 || index === shown.length - 1;
  };
  const showStagePicture = (url) => {
    $("stage-image").src = url;
    $("stage-image").hidden = false;
    $("stage-icon").replaceChildren();
  };
  const showDrawing = (active) => {
    $("stage").classList.toggle("drawing", active);
    $("stage").setAttribute("aria-busy", String(active));
  };
  const drawFields = (item) => {
    const holder = $("look-fields");
    const rows = veoveoFieldRows(item.fields);
    holder.replaceChildren();
    holder.hidden = !rows.length;
    for (const [name, value] of rows) {
      const term = document.createElement("dt");
      term.textContent = name;
      const said = document.createElement("dd");
      said.textContent = value;
      holder.append(term, said);
    }
  };
  const updateLocation = (action, item) => {
    if (!config.location || !veoveoApp.appLocation()) return;
    const turn = locationTurn;
    void veoveoApp.changeLocation(action, config.location.encode(item, action)).catch(() => {
      if (turn === locationTurn) locationNotice("The browser address could not be updated.");
    });
  };
  const look = async (item, { write = false, opener = null, refresh = false } = {}) => {
    if (!item) return;
    const opening = !$("look").open;
    if (opening) returnFocus = opener || cardsByKey.get(item.key);
    selected = item;
    const turn = ++lookTurn;
    locationNotice("");
    if (write) {
      locationTurn += 1;
      updateLocation(opening ? "push" : "replace", item);
    }
    $("look-title").textContent = item.name;
    drawFields(item);
    $("into").hidden = !item.into;
    related = config.related?.(item) || null;
    $("related").textContent = related?.label || "";
    $("related").hidden = !related;
    $("open").textContent = (typeof config.openLabel === "function" ? config.openLabel(item) : config.openLabel) || "Open";
    updateSteps();
    const clearPicture = () => {
      $("stage-image").hidden = true;
      $("stage-image").removeAttribute("src");
      $("stage-icon").innerHTML = icon(item.kind);
    };
    if (!refresh || item.preview === false) clearPicture();
    if (opening) $("look").showModal();
    if (item.preview === false) {
      showDrawing(false);
      stageNotice(item.previewNote || "No preview available.");
      return;
    }
    // The listing and the picture can have different readers and contributors.
    const loading = $("stage-image").hidden;
    showDrawing(loading);
    stageNotice(loading ? "Loading preview…" : "");
    const result = await inTurn(async () => pictureState(await config.thumbnail(item, "large")),
      () => turn === lookTurn, "selected").catch(() => ({ status: "error" }));
    if (turn !== lookTurn) return;
    showDrawing(false);
    if (result?.url) showStagePicture(result.url);
    else clearPicture();
    if (result?.status === "error") stageNotice("The preview could not be loaded.", true);
    else stageNotice($("stage-image").hidden ? previewReason(result?.reason) : "");
  };
  const dismiss = (write) => {
    const item = selected;
    locationTurn += 1;
    lookTurn += 1;
    selected = null;
    if ($("look").open) {
      $("stage-image").removeAttribute("src");
      $("look").close();
    }
    if (write && item) updateLocation("close", item);
    if (returnFocus?.isConnected) returnFocus.focus({ preventScroll: true });
    returnFocus = null;
  };
  const restoreLocation = async (args) => {
    const turn = ++locationTurn;
    locationNotice("");
    const key = config.location.key(args);
    if (!key) {
      if (selected) dismiss(false);
      return;
    }
    if (selected?.key === key) return;
    try {
      const item = await config.location.resolve(args);
      if (turn !== locationTurn || selected?.key === key) return;
      if (item?.key === key) await look(item);
      else {
        dismiss(false);
        locationNotice("This preview is unavailable.");
      }
    } catch {
      if (turn !== locationTurn) return;
      dismiss(false);
      locationNotice("This preview could not be opened.");
    }
  };
  const step = (direction) => {
    const index = lookingIndex();
    if (index >= 0) void look(shown[index + direction], { write: true });
  };
  const openLink = async (url) => {
    if (!url) return;
    const turn = lookTurn;
    try {
      await veoveoApp.openLink(url);
    } catch (error) {
      if (turn === lookTurn) stageNotice(`This could not be opened: ${error.message}`);
    }
  };

  // The controls.
  let typing;
  $("search").addEventListener("input", () => {
    if (config.remoteSearch) {
      clearTimeout(typing);
      typing = setTimeout(() => load(true), 250);
    } else {
      drawChips();
      draw();
    }
  });
  $("again").addEventListener("click", () => retryListing?.());
  modes.addEventListener("change", () => load(true));
  $("refresh").addEventListener("click", () => load(true));
  $("more").addEventListener("click", () => load(false));
  $("close").addEventListener("click", () => dismiss(true));
  $("into").addEventListener("click", () => {
    const item = selected;
    dismiss(true);
    if (item?.into) go(item.into);
  });
  $("open").addEventListener("click", () => { if (selected) void openLink(config.open(selected)); });
  $("related").addEventListener("click", () => openLink(related?.url));
  $("retry-picture").addEventListener("click", () => look(selected));
  $("previous").addEventListener("click", () => step(-1));
  $("next").addEventListener("click", () => step(1));
  $("look").addEventListener("keydown", (event) => {
    if (event.key === "ArrowLeft") step(-1);
    if (event.key === "ArrowRight") step(1);
  });
  $("look").addEventListener("cancel", (event) => { event.preventDefault(); dismiss(true); });
  $("look").addEventListener("click", (event) => { if (event.target === $("look")) dismiss(true); });
  const showAs = (asRows) => {
    rows = asRows;
    document.querySelectorAll("#groups .grid").forEach((cards) => cards.classList.toggle("rows", rows));
    $("as-rows").setAttribute("aria-pressed", String(rows));
    $("as-grid").setAttribute("aria-pressed", String(!rows));
  };
  $("as-grid").addEventListener("click", () => showAs(false));
  $("as-rows").addEventListener("click", () => showAs(true));

  let connected = false;
  let initialLocation = null;
  if (config.location) veoveoApp.onToolInput((args) => {
    if (connected) void restoreLocation(args);
    else initialLocation = args;
  });
  (async () => {
    drawCrumbs();
    try {
      await veoveoApp.connect(config.title);
    } catch (error) {
      showProblem(`This could not connect to its host: ${error.message}`);
      return;
    }
    connected = true;
    if (initialLocation) void restoreLocation(initialLocation);
    if (!loads) await load(true);
  })();
};
