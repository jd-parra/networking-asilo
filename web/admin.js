"use strict";

const byId = id => document.getElementById(id);
const feedback = byId("feedback");
const list = byId("events");
const template = byId("event-card");
const MAX_IMAGE = 280000; // Same limit as saveAsset on the server.
const MAX_SOURCE = 15e6; // Heavier files can freeze a phone while scaling them.
const MAX_LIST = 8;
const MIMES = new Set(["image/png", "image/jpeg", "image/svg+xml", "image/webp"]);
const STATUS = { draft: "Borrador", live: "En vivo", closed: "Cerrado" };
const NEXT = { draft: ["live", "Publicar"], live: ["closed", "Cerrar"], closed: ["live", "Reabrir"] };
const DYNAMICS = ["ranking", "misiones", "whatsapp"];

const cards = new Map(); // slug -> { el, refresh, isDirty }
const anyDirty = () => [...cards.values()].some(card => card.isDirty());
let mutations = 0; // Bumped around every write so stale reads can be discarded.

function setConnection(connected) {
  const label = document.querySelector("[data-connection]");
  label.textContent = connected ? "En línea" : "Sin conexión";
  label.classList.toggle("connected", connected);
}

async function api(body) {
  mutations++;
  try {
    const response = await fetch("/api/control", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
      signal: AbortSignal.timeout(20000)
    }).catch(() => { throw new Error("No hay conexión con el servidor. Intenta de nuevo."); });
    if (response.status === 401) {
      throw new Error("Tu sesión expiró. Abre /control en otra pestaña, inicia sesión y vuelve a intentarlo aquí.");
    }
    const result = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw Object.assign(new Error(result.error || "El servidor falló (" + response.status + "). Intenta de nuevo."),
        { campo: result.campo });
    }
    return result;
  } finally {
    mutations++;
  }
}

const calm = matchMedia("(prefers-reduced-motion: reduce)");

function animate(el, frames, duration = 220) {
  if (calm.matches || !el.animate) return Promise.resolve();
  const run = el.animate(frames, { duration, easing: "ease-out" });
  return new Promise(resolve => { run.onfinish = run.oncancel = resolve; });
}

// Writes only when the value changed, with a soft fade so the change is noticed.
function setText(el, value) {
  const text = String(value ?? "");
  if (el.textContent === text) return;
  const first = el.dataset.filled !== "true";
  el.dataset.filled = "true";
  el.textContent = text;
  if (!first) animate(el, [{ opacity: .15 }, { opacity: 1 }], 320);
}

function setBusy(button, text) {
  if (text) {
    button.style.minWidth = button.offsetWidth + "px"; // Avoids a jump when the label changes.
    button.dataset.idle = button.textContent;
    button.textContent = text;
    button.setAttribute("aria-busy", "true");
  } else {
    button.textContent = button.dataset.idle;
    button.removeAttribute("aria-busy");
    button.style.minWidth = "";
  }
  button.disabled = Boolean(text);
}

// Shows the error right under its field; typing in the field clears it.
function fieldError(input, message) {
  const box = input.closest("[data-field]");
  let note = box.querySelector(".field-error");
  if (!note) {
    note = document.createElement("p");
    note.className = "field-error";
    note.setAttribute("role", "alert");
    box.append(note);
  }
  note.textContent = message;
  if (message) input.setAttribute("aria-invalid", "true");
  else input.removeAttribute("aria-invalid");
}

function clearOnInput(form) {
  form.addEventListener("input", e => {
    if (e.target.hasAttribute("aria-invalid")) fieldError(e.target, "");
  });
}

function slugify(text) {
  return text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase()
    .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);
}

// Accepts "acme.com" and "http://acme.com"; returns null when it is not a link.
function normalizeUrl(text) {
  const value = text.trim().replace(/^http:\/\//i, "https://");
  try {
    const url = new URL(/^[a-z][a-z0-9+.-]*:/i.test(value) ? value : "https://" + value);
    return url.protocol === "https:" && url.hostname.includes(".") && url.href.length <= 200 ? url.href : null;
  } catch { return null; }
}

/* ---------- Images ---------- */

function weight(bytes) {
  return bytes < 1e6 ? Math.max(1, Math.round(bytes / 1000)) + " KB"
    : (bytes / 1e6).toFixed(1).replace(".", ",") + " MB";
}

function imageProblem(file) {
  if (!file.size) return "El archivo está vacío.";
  if (!MIMES.has(file.type)) return "Formato no admitido. Usa PNG, JPEG, SVG o WebP.";
  if (file.size > MAX_SOURCE) return "Pesa " + weight(file.size) + " y el máximo es " + weight(MAX_SOURCE) + ".";
  return "";
}

// Large images are scaled down in the browser instead of being rejected.
async function fitImage(file) {
  if (file.type === "image/svg+xml" && file.size <= MAX_IMAGE) return file;
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("La imagen está dañada o no se puede leer."));
      el.src = url;
    });
    if (file.size <= MAX_IMAGE) return file;
    const width = img.naturalWidth || 800, height = img.naturalHeight || 800;
    for (const side of [1200, 900, 600, 400, 250]) {
      const scale = Math.min(1, side / Math.max(width, height));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(width * scale));
      canvas.height = Math.max(1, Math.round(height * scale));
      canvas.getContext("2d").drawImage(img, 0, 0, canvas.width, canvas.height);
      // Browsers without a WebP encoder fall back to PNG, which keeps transparency too.
      const blob = await new Promise(resolve => canvas.toBlob(resolve, "image/webp", .88));
      if (blob && blob.size <= MAX_IMAGE) return blob;
    }
    throw new Error("No se pudo reducir a menos de " + weight(MAX_IMAGE) + ". Prueba con otra imagen.");
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function upload(slug, kind, image) {
  const data = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1]);
    reader.onerror = () => reject(new Error("No se pudo leer la imagen."));
    reader.readAsDataURL(image);
  });
  return (await api({ accion: "subir-asset", slug, kind, mime: image.type, data })).id;
}

// One picker for logo, sponsors and allies: preview, upload, replace, remove.
function imagePicker(root, slug, onChange) {
  const input = root.querySelector('input[type="file"]');
  const preview = root.querySelector("[data-preview]");
  const pick = root.querySelector("[data-pick]");
  const clear = root.querySelector("[data-clear]");
  const note = root.querySelector("[data-note]");
  let id = null, turn = 0, pending = Promise.resolve();

  function show(state, text = "") {
    root.dataset.state = state;
    note.textContent = text;
    const src = id ? "/api/assets/" + id : "";
    if (state !== "uploading") {
      if (!src) preview.removeAttribute("src");
      else if (preview.getAttribute("src") !== src) preview.src = src;
      preview.hidden = !id;
      clear.hidden = !id && state !== "error";
      clear.textContent = state === "error" ? "Descartar" : "Quitar";
    }
    root.dataset.preview = String(!preview.hidden);
    pick.textContent = state === "uploading" ? "Subiendo…" : id ? "Cambiar" : "Elegir imagen";
    pick.disabled = state === "uploading";
    if (state === "uploading") pick.setAttribute("aria-busy", "true");
    else pick.removeAttribute("aria-busy");
  }

  async function start(file) {
    const mine = ++turn;
    const local = URL.createObjectURL(file);
    const problem = imageProblem(file);
    if (problem) {
      URL.revokeObjectURL(local);
      return show("error", file.name + ": " + problem);
    }
    preview.src = local;
    preview.hidden = clear.hidden = false;
    show("uploading", file.name + " · " + weight(file.size));
    animate(preview, [{ opacity: 0, transform: "scale(.94)" }, { opacity: .5, transform: "none" }]);
    try {
      const image = await fitImage(file);
      const uploaded = await upload(slug, root.dataset.picker, image);
      if (mine !== turn) return;
      id = uploaded;
      show("ready", image === file ? "Lista · " + weight(file.size)
        : "Lista · reducida de " + weight(file.size) + " a " + weight(image.size));
      onChange();
    } catch (error) {
      if (mine === turn) show("error", error.message);
    } finally {
      URL.revokeObjectURL(local);
    }
  }

  pick.onclick = () => input.click();
  clear.onclick = () => {
    turn++;
    // Discarding a failed upload keeps the image that was there before.
    if (root.dataset.state !== "error") { id = null; onChange(); }
    show(id ? "saved" : "empty");
  };
  input.onchange = () => {
    const file = input.files[0];
    input.value = "";
    if (file) pending = start(file);
  };
  const hover = on => root.classList.toggle("dropping", on);
  root.addEventListener("dragover", e => { e.preventDefault(); hover(true); });
  root.addEventListener("dragleave", e => { if (!root.contains(e.relatedTarget)) hover(false); });
  root.addEventListener("drop", e => {
    e.preventDefault();
    hover(false);
    const file = e.dataTransfer.files[0];
    if (file && !pick.disabled) pending = start(file);
  });
  show("empty");
  return {
    get id() { return id; },
    get state() { return root.dataset.state; },
    settled: () => pending,
    set(value) { turn++; id = Number.isSafeInteger(value) ? value : null; show(id ? "saved" : "empty"); }
  };
}

/* ---------- Color ---------- */

const HEX = /^#[0-9a-f]{6}$/i;

function luminance(hex) {
  const [red, green, blue] = [1, 3, 5].map(at => {
    const value = parseInt(hex.slice(at, at + 2), 16) / 255;
    return value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4;
  });
  return .2126 * red + .7152 * green + .0722 * blue;
}

// Swatch, hex code and presets stay in sync; the hex input holds the value.
function colorPicker(root, onChange) {
  const swatch = root.querySelector('input[type="color"]');
  const hex = root.querySelector('[data-f="color"]');
  const sample = root.querySelector("[data-sample]");
  const warning = root.querySelector("[data-contrast]");
  const presets = [...root.querySelectorAll("[data-color]")];

  function paint() {
    let value = hex.value.trim();
    if (/^[0-9a-f]{6}$/i.test(value)) value = "#" + value;
    if (!HEX.test(value)) return false;
    value = value.toLowerCase();
    swatch.value = value;
    sample.style.background = value;
    warning.hidden = 1.05 / (luminance(value) + .05) >= 3;
    for (const preset of presets) preset.setAttribute("aria-pressed", String(preset.dataset.color === value));
    return value;
  }
  function choose(value) {
    hex.value = value;
    fieldError(hex, "");
    paint();
  }
  swatch.addEventListener("input", () => choose(swatch.value));
  hex.addEventListener("input", paint);
  hex.addEventListener("change", () => {
    const value = paint();
    if (value) hex.value = value;
    else fieldError(hex, "Usa un código como #075ff5.");
  });
  for (const preset of presets) {
    preset.style.background = preset.dataset.color;
    preset.onclick = () => { choose(preset.dataset.color); onChange(); };
  }
  return { set: choose, read: paint, input: hex };
}

/* ---------- Event cards ---------- */

function sponsorRow(item, onRemove) {
  const li = document.createElement("li");
  if (item.imagen) {
    const img = document.createElement("img");
    img.src = "/api/assets/" + item.imagen;
    img.alt = "";
    li.append(img);
  }
  const info = document.createElement("span");
  info.className = "sponsor-info";
  const name = document.createElement("strong");
  name.textContent = item.nombre + (item.estrella ? " ★" : "");
  const url = document.createElement("small");
  url.textContent = item.url.replace(/^https:\/\/|\/$/g, "");
  info.append(name, url);
  const remove = document.createElement("button");
  remove.type = "button";
  remove.className = "monitor-secondary";
  remove.textContent = "Quitar";
  remove.setAttribute("aria-label", "Quitar " + item.nombre);
  remove.onclick = onRemove;
  li.append(info, remove);
  return li;
}

function createCard(initial) {
  const el = template.content.firstElementChild.cloneNode(true);
  const q = sel => el.querySelector(sel);
  const slug = initial.slug;
  const editor = q("[data-editor]"), body = q("[data-body]"), toggle = q("[data-toggle-edit]");
  const statusBtn = q("[data-status-btn]"), submit = q('[type="submit"]'), message = q("[data-message]");
  const field = name => editor.querySelector(`[data-f="${name}"]`);
  let opened = false;
  let evento = null, source = "", dirty = false, edits = 0;

  function say(kind, text) {
    message.dataset.kind = kind;
    message.textContent = text;
  }
  function touch() {
    edits++;
    dirty = true;
    q("[data-unsaved]").hidden = false;
    say("dirty", "Tienes cambios sin guardar.");
  }
  function clean() {
    dirty = false;
    q("[data-unsaved]").hidden = true;
  }

  const color = colorPicker(q("[data-color-picker]"), touch);
  const logo = imagePicker(q('[data-picker="logo"]'), slug, touch);
  const lists = [
    sponsorList("patrocinadores", q('[data-list="patrocinadores"]')),
    sponsorList("aliados", q('[data-list="aliados"]'))
  ];

  function sponsorList(key, root) {
    const rows = root.querySelector("[data-rows]");
    const name = root.querySelector('[data-new="nombre"]');
    const url = root.querySelector('[data-new="url"]');
    const star = root.querySelector('[data-new="estrella"]');
    const add = root.querySelector("[data-add]");
    const picker = imagePicker(root.querySelector("[data-picker]"), slug, touch);
    let items = [];

    function row(item) {
      const li = sponsorRow(item, async () => {
        if (!items.includes(item)) return;
        items = items.filter(other => other !== item);
        touch();
        await animate(li, [{ opacity: 1 }, { opacity: 0, transform: "translateX(12px)" }], 160);
        li.remove();
      });
      return li;
    }

    // Moves the half-written entry into the list. Returns the field to fix, if any.
    async function commit() {
      await picker.settled();
      const link = normalizeUrl(url.value);
      fieldError(name, name.value.trim() ? "" : "Escribe el nombre.");
      fieldError(url, link ? "" : "Escribe un enlace válido, como https://empresa.com.");
      if (items.length >= MAX_LIST) fieldError(name, "Máximo " + MAX_LIST + ". Quita uno para agregar otro.");
      const invalid = root.querySelector('[aria-invalid="true"]');
      if (invalid) return invalid;
      if (picker.state === "error") return root.querySelector("[data-pick]");
      const item = { nombre: name.value.trim(), url: link };
      if (picker.id) item.imagen = picker.id;
      if (star) item.estrella = star.checked;
      items = [...items, item];
      name.value = url.value = "";
      if (star) star.checked = false;
      picker.set(null);
      const li = row(item);
      rows.append(li);
      animate(li, [{ opacity: 0, transform: "translateY(-6px)" }, { opacity: 1, transform: "none" }]);
      touch();
      return null;
    }

    add.onclick = async () => {
      setBusy(add, "Agregando…");
      const invalid = await commit();
      setBusy(add);
      (invalid ?? name).focus();
    };
    for (const input of [name, url]) input.addEventListener("keydown", e => {
      if (e.key === "Enter") { e.preventDefault(); if (!add.disabled) add.click(); }
    });
    return {
      key, commit,
      get items() { return items; },
      set(value) {
        const next = value ?? [];
        if (JSON.stringify(next) === JSON.stringify(items)) return;
        items = [...next];
        rows.replaceChildren(...items.map(row));
      },
      hasDraft: () => Boolean(name.value.trim() || url.value.trim() || picker.id ||
        ["uploading", "error"].includes(picker.state))
    };
  }

  function selectLuma(id) {
    const select = field("luma");
    if (id && ![...select.options].some(option => option.value === id)) {
      select.add(new Option("Evento vinculado", id));
    }
    select.value = id;
    field("lumaEstado").disabled = !id;
  }

  const LUMA_HELP = "El gafete pide el correo y registra a la persona en ese evento de Luma. " +
    "Luma no le envía correo, y quien ya estaba inscrito no se modifica.";
  const lumaKey = field("lumaLlave"), lumaSave = q("[data-luma-save]");
  let calendar = null, changingKey = false, lumaTurn = 0;

  function renderLuma() {
    const next = evento.luma_calendario ?? null;
    if (next !== calendar) {
      calendar = next;
      delete field("luma").dataset.ready;
      if (opened) fillLuma();
    }
    q("[data-luma-calendar]").textContent = calendar ?? "";
    q("[data-luma-linked]").hidden = !calendar;
    q("[data-luma-connect]").hidden = Boolean(calendar) && !changingKey;
  }

  async function fillLuma() {
    const select = field("luma"), note = q("[data-luma-note]");
    if (!calendar || select.dataset.ready) return;
    const turn = ++lumaTurn;
    note.textContent = "Cargando los eventos de Luma…";
    note.setAttribute("aria-busy", "true");
    try {
      const response = await fetch("/api/luma/eventos?evento=" + slug, { signal: AbortSignal.timeout(20000) });
      if (!response.ok) throw new Error();
      const { eventos } = await response.json();
      if (turn !== lumaTurn) return;
      const chosen = select.value;
      const format = date => new Date(date + "T12:00:00").toLocaleDateString("es", { day: "numeric", month: "short" });
      // Same-day events first: they are almost always the match.
      const near = eventos.filter(item => item.fecha === evento.date);
      const rest = eventos.filter(item => item.fecha !== evento.date).sort((a, b) => b.fecha.localeCompare(a.fecha));
      select.replaceChildren(new Option("Sin vincular", ""),
        ...[...near, ...rest].map(item => new Option(item.nombre + " · " + format(item.fecha), item.id)));
      select.dataset.ready = "true";
      selectLuma(chosen);
      note.textContent = LUMA_HELP;
    } catch {
      if (turn === lumaTurn) note.textContent = "No se pudo cargar la lista de Luma. Cierra y abre el evento para reintentar.";
    }
    if (turn === lumaTurn) note.removeAttribute("aria-busy");
  }

  // Takes effect at once: the key is checked with Luma before it is stored.
  async function connectLuma(button, llave, busy) {
    setBusy(button, busy);
    try {
      await api({ accion: "conectar-luma", slug, llave });
      changingKey = false;
      lumaKey.value = "";
      fieldError(lumaKey, "");
      if (!llave) selectLuma("");
      delete field("luma").dataset.ready;
      await load();
      fillLuma();
      return true;
    } catch (error) {
      if (llave) { fieldError(lumaKey, error.message); lumaKey.focus(); }
      else say("error", error.message);
      return false;
    } finally {
      setBusy(button);
    }
  }
  function submitKey() {
    if (lumaKey.value.trim()) return connectLuma(lumaSave, lumaKey.value.trim(), "Conectando…");
    fieldError(lumaKey, "Pega la llave de Luma.");
    lumaKey.focus();
  }
  lumaSave.onclick = submitKey;
  lumaKey.addEventListener("keydown", e => {
    if (e.key === "Enter") { e.preventDefault(); if (!lumaSave.disabled) submitKey(); }
  });
  q("[data-luma-change]").onclick = () => {
    changingKey = !changingKey;
    renderLuma();
    if (changingKey) lumaKey.focus();
  };
  q("[data-luma-remove]").onclick = e => {
    if (confirm("¿Desconectar Luma de este evento? Los gafetes nuevos dejarán de registrarse allí.")) {
      connectLuma(e.currentTarget, null, "Desconectando…");
    }
  };
  field("luma").addEventListener("change", () => { field("lumaEstado").disabled = !field("luma").value; });

  function fillEditor() {
    const branding = evento.branding ?? {};
    field("nombre").value = evento.name;
    field("fecha").value = evento.date ?? "";
    field("estado").value = evento.status;
    color.set(HEX.test(branding.color) ? branding.color.toLowerCase() : "#075ff5");
    field("lema").value = branding.lema ?? "";
    selectLuma(evento.luma ?? "");
    field("lumaEstado").value = evento.luma_estado ?? "approved";
    logo.set(branding.logo);
    for (const entry of lists) entry.set(branding[entry.key]);
    for (const key of DYNAMICS) {
      editor.querySelector(`[data-d="${key}"]`).checked = branding.dinamicas?.[key] ?? true;
    }
  }

  // Updates the card in place, never touching a form that has unsaved changes.
  function refresh(next) {
    const previous = evento;
    evento = next;
    setText(q("[data-name]"), evento.name);
    setText(q("[data-slug]"), "/e/" + slug);
    setText(q("[data-date]"), evento.date ? new Date(evento.date + "T12:00:00")
      .toLocaleDateString("es", { day: "numeric", month: "long", year: "numeric" }) + " · " : "");
    setText(q("[data-status]"), STATUS[evento.status] ?? evento.status);
    q("[data-status]").dataset.status = evento.status;
    setText(q("[data-registered]"), evento.registrados);
    setText(q("[data-links]"), evento.conexiones);
    setText(q("[data-pending]"), evento.pendientes);
    if (!statusBtn.disabled) setText(statusBtn, (NEXT[evento.status] ?? NEXT.draft)[1]);
    renderLuma();
    if (dirty) {
      if (field("estado").value === previous.status) field("estado").value = evento.status;
      return;
    }
    const current = JSON.stringify([evento.name, evento.date, evento.status, evento.branding, evento.luma, evento.luma_estado, evento.luma_calendario]);
    if (current !== source) fillEditor();
    source = current;
  }

  q("[data-monitor]").href = "/e/" + slug + "/control";
  q("[data-tv]").href = "/e/" + slug + "/tv";
  q("[data-join]").href = "/e/" + slug + "/registro";

  function open(show) {
    if (opened === show) return;
    opened = show;
    toggle.setAttribute("aria-expanded", String(show));
    body.hidden = false;
    if (show) fillLuma();
    const height = body.offsetHeight + "px";
    const folded = { height: "0px", opacity: 0, overflow: "hidden" };
    const full = { height, opacity: 1, overflow: "hidden" };
    animate(body, show ? [folded, full] : [full, folded]).then(() => { body.hidden = !opened; });
    if (show) toggle.scrollIntoView({
      block: "start",
      behavior: calm.matches ? "auto" : "smooth"
    });
  }
  toggle.onclick = () => open(!opened);

  statusBtn.onclick = async () => {
    const [estado] = NEXT[evento.status] ?? NEXT.draft;
    const error = q("[data-status-error]");
    error.textContent = "";
    setBusy(statusBtn, "Cambiando…");
    try {
      await api({ accion: "actualizar-evento", slug, estado });
      setBusy(statusBtn);
      refresh({ ...evento, status: estado });
      load();
    } catch (e) {
      setBusy(statusBtn);
      error.textContent = e.message;
    }
  };

  clearOnInput(editor);
  editor.addEventListener("input", e => { if (e.target.type !== "file" && e.target !== lumaKey) touch(); });

  function stop(target, text) {
    say("error", text);
    target?.focus({ preventScroll: true });
    target?.scrollIntoView({ block: "center" });
  }

  editor.onsubmit = async e => {
    e.preventDefault();
    if (submit.disabled) return;
    setBusy(submit, "Guardando…");
    say("", "");
    try {
      if (!field("nombre").value.trim()) {
        fieldError(field("nombre"), "El evento necesita un nombre.");
        return stop(field("nombre"), "Falta el nombre del evento.");
      }
      if (!color.read()) {
        fieldError(color.input, "Usa un código como #075ff5.");
        return stop(color.input, "Revisa el color principal.");
      }
      await logo.settled();
      if (logo.state === "error") {
        return stop(q('[data-picker="logo"] [data-pick]'), "El logo no se subió. Elige otra imagen o descártala.");
      }
      for (const entry of lists) {
        if (!entry.hasDraft()) continue;
        const invalid = await entry.commit();
        if (invalid) return stop(invalid, "Completa o vacía el formulario de " + entry.key + " para guardar.");
      }
      if (lumaKey.value.trim() && !(await submitKey())) {
        return stop(lumaKey, "Revisa la llave de Luma o bórrala para guardar.");
      }
      const sent = edits;
      const branding = {
        color: color.read(),
        lema: field("lema").value.trim() || null,
        logo: logo.id,
        dinamicas: Object.fromEntries(DYNAMICS.map(key =>
          [key, editor.querySelector(`[data-d="${key}"]`).checked]))
      };
      for (const entry of lists) branding[entry.key] = entry.items;
      await api({
        accion: "actualizar-evento", slug, nombre: field("nombre").value,
        fecha: field("fecha").value || null, estado: field("estado").value, branding,
        luma: field("luma").value || null, lumaEstado: field("lumaEstado").value
      });
      if (sent === edits) {
        clean();
        say("saved", "Cambios guardados.");
      }
      load();
    } catch (error) {
      const target = error.campo && field(error.campo);
      if (target?.closest("[data-field]")) fieldError(target, error.message);
      stop(target, error.message);
    } finally {
      setBusy(submit);
    }
  };

  refresh(initial);
  return { el, refresh, open, isDirty: () => dirty };
}

/* ---------- Loading ---------- */

function render(eventos) {
  eventos.forEach((evento, index) => {
    let card = cards.get(evento.slug);
    if (card) card.refresh(evento);
    else cards.set(evento.slug, card = createCard(evento));
    if (list.children[index] !== card.el) list.insertBefore(card.el, list.children[index] ?? null);
  });
  while (list.children.length > eventos.length) list.lastElementChild.remove();
}

function showOffline() {
  setConnection(false);
  feedback.setAttribute("aria-busy", "true");
  feedback.textContent = "Reconectando… ";
  const retry = document.createElement("button");
  retry.type = "button";
  retry.className = "monitor-secondary retry";
  retry.textContent = "Reintentar ahora";
  retry.onclick = load;
  feedback.append(retry);
}

async function load() {
  const started = mutations;
  let eventos;
  try {
    const response = await fetch("/api/control", { cache: "no-store", signal: AbortSignal.timeout(12000) });
    if (response.status === 401 && !anyDirty()) { location.reload(); return; }
    if (!response.ok) throw new Error();
    ({ eventos } = await response.json());
  } catch {
    showOffline();
    return;
  }
  setConnection(true);
  feedback.removeAttribute("aria-busy");
  feedback.textContent = eventos.length ? "" : "Crea tu primer evento arriba.";
  // A write started or finished meanwhile: this snapshot may be old, the next one will not.
  if (started === mutations) render(eventos);
}

/* ---------- New event ---------- */

const form = byId("event-form"), createBtn = form.querySelector('[type="submit"]');
const nameInput = byId("event-name"), slugInput = byId("event-slug"), dateInput = byId("event-date");
let slugTouched = false;
clearOnInput(form);
slugInput.addEventListener("input", () => {
  slugTouched = slugInput.value !== "";
  const valid = slugInput.value.toLowerCase().replace(/[^a-z0-9-]+/g, "-");
  if (valid !== slugInput.value) slugInput.value = valid;
});
nameInput.addEventListener("input", () => {
  if (slugTouched) return;
  slugInput.value = slugify(nameInput.value);
  fieldError(slugInput, "");
});
form.onsubmit = async e => {
  e.preventDefault();
  const error = byId("event-error");
  error.textContent = "";
  const slug = slugInput.value || slugify(nameInput.value);
  fieldError(nameInput, nameInput.value.trim() ? "" : "Escribe el nombre del evento.");
  fieldError(slugInput, !nameInput.value.trim() || /^[a-z0-9][a-z0-9-]{1,39}$/.test(slug) ? ""
    : "Usa de 2 a 40 letras, números o guiones, sin empezar por guion.");
  const invalid = form.querySelector('[aria-invalid="true"]');
  if (invalid) { invalid.focus(); return; }
  setBusy(createBtn, "Creando…");
  try {
    await api({ accion: "crear-evento", nombre: nameInput.value, slug, fecha: dateInput.value || undefined });
    nameInput.value = slugInput.value = dateInput.value = "";
    slugTouched = false;
    await load();
    cards.get(slug)?.open(true);
  } catch (e2) {
    const target = { nombre: nameInput, slug: slugInput, fecha: dateInput }[e2.campo];
    if (target) { fieldError(target, e2.message); target.focus(); }
    else error.textContent = e2.message;
  } finally {
    setBusy(createBtn);
  }
};

window.addEventListener("beforeunload", e => {
  if (anyDirty()) { e.preventDefault(); e.returnValue = ""; }
});

load();
setInterval(() => { if (!document.hidden) load(); }, 15000);
