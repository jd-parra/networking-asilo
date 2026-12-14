"use strict";

const byId = id => document.getElementById(id);
const control = Boolean(byId("reset"));
const feedback = byId("feedback");
let code = location.hash.slice(1);
let last = "";
let busy = false;
let revision = 0;
let currentProfile;
const tabs = [...document.querySelectorAll("#badge-tabs [role=tab]")];
let activeTab = "badge-tab";
let draftStarted = false;

function showTab(id) {
  activeTab = id;
  for (const tab of tabs) {
    const selected = tab.id === id;
    tab.setAttribute("aria-selected", String(selected));
    tab.tabIndex = selected ? 0 : -1;
    byId(tab.getAttribute("aria-controls")).hidden = !selected;
  }
  if (id === "edit" && !draftStarted) {
    byId("name").value = currentProfile.name;
    byId("profession").value = currentProfile.profesion || "";
    byId("interest").value = currentProfile.interes || "";
    byId("whatsapp").value = currentProfile.whatsapp ? "+" + currentProfile.whatsapp : "";
    draftStarted = true;
  }
}

function button(text, action, id) {
  const node = document.createElement("button");
  node.className = action === "aceptar" || action === "solicitar" ? "monitor-primary" : "monitor-secondary";
  node.textContent = text;
  node.onclick = () => submit({accion: action, id, codigo: code});
  return node;
}

function showBadgeDetails(container, badge) {
  if (!badge) return;
  for (const text of [badge.profesion, badge.interes && "Me interesa hablar de " + badge.interes]) {
    if (!text) continue;
    const detail = document.createElement("p");
    detail.textContent = text;
    container.append(detail);
  }
}

function addChat(container, item) {
  if (item.whatsapp) {
    const chat = document.createElement("a");
    chat.className = "whatsapp-link";
    chat.href = "https://wa.me/" + item.whatsapp;
    chat.target = "_blank";
    chat.rel = "noopener noreferrer";
    chat.textContent = "Escribir por WhatsApp";
    chat.setAttribute("aria-label", "Escribir por WhatsApp a " + item.nombre);
    container.append(chat);
  }
}

function renderProfile(state) {
  currentProfile = state;
  byId("badge-tabs").hidden = !state.id;
  byId("name").disabled = Boolean(state.id);
  byId("cancel-edit").hidden = !state.id;
  byId("save").textContent = state.id ? "Guardar cambios" : "Crear gafete";
  byId("register").querySelector("h1").textContent = state.id ? "Editar gafete" : "Tu gafete";
  if (!state.id) {
    activeTab = "badge-tab";
    draftStarted = false;
    byId("editor").hidden = false;
    byId("editor").removeAttribute("role");
    byId("editor").removeAttribute("aria-labelledby");
    byId("profile").hidden = byId("directory").hidden = true;
    return;
  }
  byId("editor").setAttribute("role", "tabpanel");
  byId("editor").setAttribute("aria-labelledby", "edit");
  showTab(activeTab);
  const requests = state.recibidas.length;
  byId("requests").hidden = !requests;
  byId("requests").textContent = requests || "";
  byId("contacts-tab").setAttribute("aria-label", requests
    ? "Contactos, " + requests + (requests === 1 ? " solicitud recibida" : " solicitudes recibidas")
    : "Contactos");
  byId("connection-help").hidden = Boolean(requests || state.count || state.enviadas.length);
  byId("who").textContent = state.name;
  byId("role").textContent = state.profesion || "";
  byId("topic").textContent = state.interes ? "Hablemos de " + state.interes : "";
  byId("stats").textContent = state.count + (state.count === 1 ? " conexión" : " conexiones") +
    (state.count ? " · Puesto " + state.puesto : "");
  if (!byId("personal").src) byId("personal").src = "personal.png";

  const invite = byId("invite");
  invite.textContent = state.aviso || "";
  if (state.destino) {
    invite.textContent = "¿Conectar con " + state.destino + "?";
    showBadgeDetails(invite, state.gafete);
    invite.append(button("Enviar solicitud", "solicitar"));
  }
  const matched = state.contactos.find(item => item.id === state.contacto);
  if (matched) {
    invite.textContent = matched.nombre + " ya está en tus contactos.";
    addChat(invite, matched);
  }
  const pending = byId("pending");
  pending.replaceChildren();
  for (const item of state.recibidas) {
    const div = document.createElement("div");
    div.textContent = item.nombre + " quiere intercambiar gafetes contigo.";
    showBadgeDetails(div, item);
    const detail = document.createElement("p");
    detail.textContent = "Al guardar, ambos suman un punto y reciben el gafete del otro.";
    div.append(detail, button("Guardar contacto", "aceptar", item.id), button("Rechazar", "rechazar", item.id));
    pending.append(div);
  }
  for (const item of state.enviadas) {
    const div = document.createElement("div");
    div.textContent = "Esperando a " + item.nombre;
    div.append(button("Cancelar solicitud", "cancelar", item.id));
    pending.append(div);
  }
  const list = byId("contacts");
  list.replaceChildren();
  for (const item of state.contactos) {
    const li = document.createElement("li");
    li.textContent = item.nombre;
    showBadgeDetails(li, item);
    addChat(li, item);
    list.append(li);
  }
  if (!state.count) list.textContent = "Aquí verás los gafetes que guardes durante esta ronda.";
}

function renderControl(state) {
  byId("total").textContent = state.conexiones;
  byId("people").textContent = state.ranking.length;
  byId("reset").disabled = !state.ranking.length;
  document.querySelector("[data-join]").href = state.participar;
  byId("waiting").hidden = Boolean(state.ranking.length);
  byId("waiting").textContent = "Cuando alguien cree su gafete, verás aquí su nombre y sus puntos.";
  byId("all").replaceChildren(...state.ranking.map(person => {
    const li = document.createElement("li");
    const position = document.createElement("span");
    position.textContent = person.count ? person.puesto + "º" : "–";
    const name = document.createElement("strong");
    name.textContent = person.name;
    const score = document.createElement("span");
    score.textContent = person.count + (person.count === 1 ? " punto" : " puntos");
    li.append(position, name, score);
    return li;
  }));
}

function setConnection(connected) {
  const label = document.querySelector("[data-connection]");
  label.textContent = connected ? "En línea" : "Sin conexión";
  label.classList.toggle("connected", connected);
  byId("reset").disabled = !connected || !Number(byId("people").textContent);
}

async function refresh() {
  const current = ++revision;
  try {
    const response = await fetch(control ? "api/estado" : "api/perfil?c=" + encodeURIComponent(code));
    if (!response.ok) throw new Error();
    const state = await response.json();
    if (current !== revision) return;
    if (control) setConnection(true);
    if (feedback.textContent === "Reconectando…" || feedback.textContent === "Conectando…") feedback.textContent = "";
    const snapshot = JSON.stringify(state);
    if (snapshot === last) return;
    if (control) renderControl(state);
    else renderProfile(state);
    last = snapshot;
  } catch {
    if (current !== revision) return;
    if (control) setConnection(false);
    feedback.textContent = "Reconectando…";
  }
}

async function submit(body) {
  if (busy) return;
  busy = true;
  revision++;
  try {
    const response = await fetch(control ? "api/control" : "api/participar", {
      method: "POST", headers: {"Content-Type":"application/json"}, body: JSON.stringify(body)
    });
    const result = await response.json();
    feedback.textContent = result.error || "";
    if (response.ok && body.accion === "solicitar") {
      code = "";
      history.replaceState(null, "", location.pathname);
      showTab("contacts-tab");
    }
    if (response.ok && body.accion === "gafete") {
      draftStarted = false;
      showTab("badge-tab");
      last = "";
    }
    await refresh();
    if (response.ok && body.accion === "aceptar") byId("contacts").scrollIntoView({block:"center"});
  } catch {
    feedback.textContent = "No se pudo verificar la acción. Revisa tu conexión.";
  } finally {
    busy = false;
  }
}

let copyTimer;
async function copyLink(link, message, confirmation) {
  clearTimeout(copyTimer);
  try {
    await navigator.clipboard.writeText(link);
    message.textContent = confirmation;
    copyTimer = setTimeout(() => { message.textContent = ""; }, 3000);
  } catch {
    message.textContent = "Copia este enlace: " + link;
  }
}

if (control) {
  byId("copy-link").onclick = () => copyLink(
    document.querySelector("[data-join]").href, byId("copy-result"), "Enlace de registro copiado."
  );
  byId("reset").onclick = () => {
    if (confirm("¿Borrar las conexiones y solicitudes? Se conservarán los perfiles.")) submit({accion:"reiniciar"});
  };
} else {
  tabs.forEach((tab, index) => {
    tab.onclick = () => showTab(tab.id);
    tab.onkeydown = event => {
      const next = {ArrowRight:index+1, ArrowLeft:index-1, Home:0, End:tabs.length-1}[event.key];
      if (next === undefined) return;
      event.preventDefault();
      const target = tabs[(next + tabs.length) % tabs.length];
      showTab(target.id);
      target.focus();
    };
  });
  byId("cancel-edit").onclick = () => {
    draftStarted = false;
    feedback.textContent = "";
    showTab("badge-tab");
    byId("badge-tab").focus();
  };
  byId("register").onsubmit = event => {
    event.preventDefault();
    submit({
      accion: currentProfile?.id ? "gafete" : "registro",
      nombre: byId("name").value,
      profesion: byId("profession").value,
      interes: byId("interest").value,
      whatsapp: byId("whatsapp").value
    });
  };
  byId("share").onclick = async () => {
    const url = location.origin + "/registro#" + currentProfile.codigo;
    const message = byId("share-result");
    message.textContent = "";
    if (navigator.share) {
      try {
        await navigator.share({ title: "Mi gafete de Asilo Digital", url });
        return;
      } catch (error) {
        if (error.name === "AbortError") return;
      }
    }
    await copyLink(url, message, "Enlace de tu gafete copiado.");
  };
  byId("scan").onclick = async () => {
    try {
      const { openScanner } = await import("./scanner.js");
      openScanner(async next => {
        code = next;
        history.replaceState(null, "", location.pathname + "#" + next);
        last = "";
        await refresh();
        byId("invite").scrollIntoView({block:"center"});
      });
    } catch {
      feedback.textContent = "No se pudo cargar el lector. Usa la cámara del teléfono.";
    }
  };
  window.addEventListener("hashchange", () => location.reload());
}
let timer;
async function poll() {
  clearTimeout(timer);
  if (document.hidden) return;
  if (!busy && (control || !currentProfile || currentProfile.id)) await refresh();
  clearTimeout(timer);
  timer = setTimeout(poll, control ? 5000 : 4000);
}
document.addEventListener("visibilitychange", poll);
poll();
