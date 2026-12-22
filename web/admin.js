"use strict";

const byId = id => document.getElementById(id);
const feedback = byId("feedback");
const list = byId("events");
const template = byId("event-card");
const MAX_IMAGE = 280 * 1024;
const MIMES = new Set(["image/png", "image/jpeg", "image/svg+xml", "image/webp"]);
let online = false;

function setConnection(connected) {
  online = connected;
  const label = document.querySelector("[data-connection]");
  label.textContent = connected ? "En línea" : "Sin conexión";
  label.classList.toggle("connected", connected);
}

async function api(body) {
  const response = await fetch("/api/control", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
    signal: AbortSignal.timeout(15000)
  });
  if (response.status === 401) { location.reload(); return new Promise(() => {}); }
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(new Error(result.error || "Error " + response.status), { campo: result.campo });
  return result;
}

async function upload(slug, kind, file) {
  if (!file) return null;
  if (!MIMES.has(file.type)) throw new Error("Usa una imagen PNG, JPEG, SVG o WebP.");
  if (file.size > MAX_IMAGE) throw new Error("La imagen debe pesar menos de 280 KB.");
  const data = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1]);
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
  return (await api({ accion: "subir-asset", slug, kind, mime: file.type, data })).id;
}

function slugify(text) {
  return text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase()
    .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);
}

const STATUS = { draft: "Borrador", live: "En vivo", closed: "Cerrado" };
const NEXT = { draft: ["live", "Publicar"], live: ["closed", "Cerrar"], closed: ["live", "Reabrir"] };

function sponsorRows(ul, items) {
  ul.replaceChildren(...items.map((item, index) => {
    const li = document.createElement("li");
    const label = document.createElement("span");
    label.textContent = item.nombre + (item.estrella ? " · estrella" : "");
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "monitor-secondary";
    remove.textContent = "Quitar";
    remove.onclick = () => { items.splice(index, 1); sponsorRows(ul, items); };
    li.append(label, remove);
    return li;
  }));
}

function fillCard(card, evento) {
  const q = sel => card.querySelector(sel);
  const branding = evento.branding ?? {};
  const draft = structuredClone(branding);
  q("[data-name]").textContent = evento.name;
  q("[data-slug]").textContent = "/e/" + evento.slug;
  q("[data-date]").textContent = evento.date ? new Date(evento.date + "T12:00:00")
    .toLocaleDateString("es", { day: "numeric", month: "long", year: "numeric" }) + " · " : "";
  q("[data-status]").textContent = STATUS[evento.status] ?? evento.status;
  q("[data-status]").dataset.status = evento.status;
  q("[data-registered]").textContent = evento.registrados;
  q("[data-links]").textContent = evento.conexiones;
  q("[data-pending]").textContent = evento.pendientes;
  q("[data-monitor]").href = "/e/" + evento.slug + "/control";
  q("[data-tv]").href = "/e/" + evento.slug + "/tv";
  q("[data-join]").href = "/e/" + evento.slug + "/registro";
  const editor = q("[data-editor]");
  const [next, label] = NEXT[evento.status] ?? ["live", "Publicar"];
  const statusBtn = q("[data-status-btn]");
  statusBtn.textContent = label;
  const editBtn = q("[data-toggle-edit]");
  const body = q("[data-body]");
  statusBtn.onclick = async () => {
    statusBtn.disabled = true;
    statusBtn.setAttribute("aria-busy", "true");
    try {
      await api({ accion: "actualizar-evento", slug: evento.slug, estado: next });
      load(true);
    } catch (error) {
      statusBtn.disabled = false;
      statusBtn.removeAttribute("aria-busy");
      q("[data-error]").textContent = error.message;
    }
  };
  editBtn.onclick = () => {
    body.hidden = !body.hidden;
    editBtn.setAttribute("aria-expanded", String(!body.hidden));
    if (!body.hidden) editBtn.scrollIntoView({
      block: "start",
      behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth"
    });
    else if (pendingRefresh) load();
  };

  editor.querySelector('[data-f="nombre"]').value = evento.name;
  editor.querySelector('[data-f="fecha"]').value = evento.date ?? "";
  editor.querySelector('[data-f="estado"]').value = evento.status;
  editor.querySelector('[data-f="color"]').value = /^#[0-9a-f]{6}$/i.test(branding.color) ? branding.color : "#075ff5";
  editor.querySelector('[data-f="lema"]').value = branding.lema ?? "";
  const logoPreview = editor.querySelector("[data-logo-preview]");
  const logoRemove = editor.querySelector("[data-logo-remove]");
  const showLogo = () => {
    logoPreview.hidden = logoRemove.hidden = !Number.isSafeInteger(draft.logo);
    logoPreview.src = Number.isSafeInteger(draft.logo) ? "/api/assets/" + draft.logo : "";
  };
  showLogo();
  logoRemove.onclick = () => { draft.logo = null; showLogo(); };
  const logoInput = editor.querySelector('[data-f="logo"]');
  const logoBtn = editor.querySelector("[data-logo-btn]");
  logoBtn.onclick = () => logoInput.click();
  logoInput.onchange = async e => {
    logoBtn.disabled = true;
    logoBtn.setAttribute("aria-busy", "true");
    logoBtn.textContent = "Subiendo…";
    try {
      const id = await upload(evento.slug, "logo", e.target.files[0]);
      if (id) { draft.logo = id; showLogo(); }
    } catch (error) { q("[data-error]").textContent = error.message; }
    logoBtn.disabled = false;
    logoBtn.removeAttribute("aria-busy");
    logoBtn.textContent = "Elegir imagen";
    e.target.value = "";
  };
  for (const input of editor.querySelectorAll('input[type="file"]:not([data-f="logo"])')) {
    const picker = input.closest(".logo-picker");
    const btn = picker.querySelector(".file-pick");
    const name = picker.querySelector(".file-name");
    btn.onclick = () => input.click();
    input.onchange = () => { name.textContent = input.files[0]?.name ?? ""; };
  }

  draft.patrocinadores ??= [];
  draft.aliados ??= [];
  const sponsors = q("[data-sponsors]"), allies = q("[data-allies]");
  sponsorRows(sponsors, draft.patrocinadores);
  sponsorRows(allies, draft.aliados);

  editor.querySelector('[data-add="patrocinadores"]').onclick = () => addSponsor(editor, "s");
  editor.querySelector('[data-add="aliados"]').onclick = () => addSponsor(editor, "a");

  async function addSponsor(form, prefix) {
    const nombre = form.querySelector(`[data-${prefix}="nombre"]`).value.trim();
    const url = form.querySelector(`[data-${prefix}="url"]`).value.trim();
    const imagen = form.querySelector(`[data-${prefix}="imagen"]`).files[0];
    const error = form.querySelector("[data-error]");
    if (!nombre || !/^https:\/\//.test(url)) {
      error.textContent = "El patrocinador necesita nombre y enlace https://.";
      return;
    }
    try {
      error.textContent = "";
      const item = { nombre, url };
      const id = await upload(evento.slug, prefix === "s" ? "sponsor" : "aliado", imagen);
      if (id) item.imagen = id;
      if (prefix === "s") item.estrella = form.querySelector('[data-s="estrella"]').checked;
      (prefix === "s" ? draft.patrocinadores : draft.aliados).push(item);
      sponsorRows(prefix === "s" ? sponsors : allies, prefix === "s" ? draft.patrocinadores : draft.aliados);
      for (const el of form.querySelectorAll(`[data-${prefix}]`)) {
        if (el.type === "checkbox") el.checked = false; else el.value = "";
      }
      const picked = form.querySelector(`[data-${prefix}="imagen"]`).closest(".logo-picker");
      picked.querySelector(".file-name").textContent = "";
    } catch (e2) { error.textContent = e2.message; }
  }

  const dinamicas = { ranking: true, misiones: true, whatsapp: true, ...(branding.dinamicas ?? {}) };
  for (const key of ["ranking", "misiones", "whatsapp"]) {
    editor.querySelector(`[data-d="${key}"]`).checked = dinamicas[key];
  }

  editor.onsubmit = async e => {
    e.preventDefault();
    const error = editor.querySelector("[data-error]");
    const saved = editor.querySelector("[data-saved]");
    error.textContent = saved.textContent = "";
    const submit = editor.querySelector('[type="submit"]');
    submit.disabled = true;
    submit.setAttribute("aria-busy", "true");
    try {
      const brandingPatch = {
        color: editor.querySelector('[data-f="color"]').value,
        lema: editor.querySelector('[data-f="lema"]').value || null,
        logo: "logo" in draft ? draft.logo : null,
        patrocinadores: draft.patrocinadores,
        aliados: draft.aliados,
        dinamicas: {
          ranking: editor.querySelector('[data-d="ranking"]').checked,
          misiones: editor.querySelector('[data-d="misiones"]').checked,
          whatsapp: editor.querySelector('[data-d="whatsapp"]').checked
        }
      };
      await api({
        accion: "actualizar-evento", slug: evento.slug,
        nombre: editor.querySelector('[data-f="nombre"]').value,
        fecha: editor.querySelector('[data-f="fecha"]').value || null,
        estado: editor.querySelector('[data-f="estado"]').value,
        branding: brandingPatch
      });
      saved.textContent = "Cambios guardados.";
      load(true);
    } catch (e2) {
      error.textContent = e2.message;
    } finally {
      submit.disabled = false;
      submit.removeAttribute("aria-busy");
    }
  };
}

let lastData = null;
let pendingRefresh = false;

async function load(force = false) {
  try {
    const response = await fetch("/api/control", {
      cache: "no-store", signal: AbortSignal.timeout(12000)
    });
    if (response.status === 401) { location.reload(); return; }
    if (!response.ok) throw new Error();
    const { eventos } = await response.json();
    setConnection(true);
    feedback.removeAttribute("aria-busy");
    feedback.textContent = eventos.length ? "" : "Crea tu primer evento arriba.";
    const snapshot = JSON.stringify(eventos);
    if (!force) {
      if (snapshot === lastData) return;
      if (list.querySelector("[data-body]:not([hidden])")) { pendingRefresh = true; return; }
    }
    const open = new Set([...list.querySelectorAll(".event-card")]
      .filter(card => {
        const body = card.querySelector("[data-body]");
        return body && !body.hidden;
      })
      .map(card => card.querySelector("[data-slug]").textContent));
    lastData = snapshot;
    pendingRefresh = false;
    list.replaceChildren(...eventos.map(evento => {
      const card = template.content.firstElementChild.cloneNode(true);
      fillCard(card, evento);
      return card;
    }));
    for (const card of list.querySelectorAll(".event-card")) {
      if (open.has(card.querySelector("[data-slug]").textContent)) {
        card.querySelector("[data-body]").hidden = false;
        card.querySelector("[data-toggle-edit]").setAttribute("aria-expanded", "true");
      }
    }
  } catch {
    setConnection(false);
    feedback.setAttribute("aria-busy", "true");
    feedback.textContent = "Reconectando… ";
    if (!feedback.querySelector("button")) {
      const retry = document.createElement("button");
      retry.type = "button";
      retry.className = "monitor-secondary";
      retry.style.cssText = "min-height:30px;padding:2px 12px;font-size:13px;margin-left:6px";
      retry.textContent = "Reintentar ahora";
      retry.onclick = () => load(true);
      feedback.append(retry);
    }
  }
}

const nameInput = byId("event-name"), slugInput = byId("event-slug");
let slugTouched = false;
slugInput.addEventListener("input", () => {
  slugTouched = true;
  const clean = slugInput.value.toLowerCase().replace(/[^a-z0-9-]+/g, "-");
  if (clean !== slugInput.value) slugInput.value = clean;
});
nameInput.addEventListener("input", () => {
  if (!slugTouched) slugInput.value = slugify(nameInput.value);
});
byId("event-form").onsubmit = async e => {
  e.preventDefault();
  const error = byId("event-error");
  error.textContent = "";
  try {
    const { slug } = await api({
      accion: "crear-evento", nombre: nameInput.value,
      slug: slugInput.value || slugify(nameInput.value),
      fecha: byId("event-date").value || undefined
    });
    nameInput.value = slugInput.value = byId("event-date").value = "";
    slugTouched = false;
    await load(true);
    const created = [...list.querySelectorAll(".event-card")]
      .find(card => card.querySelector("[data-slug]").textContent === "/e/" + slug);
    created?.querySelector("[data-toggle-edit]").click();
    created?.scrollIntoView({ block: "center" });
  } catch (e2) {
    error.textContent = e2.message;
  }
};

load();
setInterval(() => { if (!document.hidden) load(); }, 15000);
