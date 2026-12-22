"use strict";

// Polyfills mínimos para navegadores viejos (Chrome 63+, iOS < 15.4).
if (!Element.prototype.replaceChildren) {
  Element.prototype.replaceChildren = function () {
    while (this.firstChild) this.removeChild(this.firstChild);
    for (var i = 0; i < arguments.length; i++) this.append(arguments[i]);
  };
}
if (window.AbortSignal && !AbortSignal.timeout) {
  AbortSignal.timeout = function (ms) {
    var c = new AbortController();
    setTimeout(function () { c.abort(); }, ms);
    return c.signal;
  };
}
if (window.HTMLDialogElement && !HTMLDialogElement.prototype.showModal) {
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute("open", ""); };
  HTMLDialogElement.prototype.close = function () { this.removeAttribute("open"); };
}

// Aplica el branding del evento: nombre, color, lema y patrocinadores.
window.asiloMarca = (() => {
  function darker(hex) {
    const n = parseInt(hex.slice(1), 16);
    const mix = c => Math.round(c * .62);
    return "#" + [n >> 16, n >> 8 & 255, n & 255].map(mix)
      .map(c => c.toString(16).padStart(2, "0")).join("");
  }

  const STAR = '<svg aria-hidden="true" viewBox="0 0 24 24"><path fill="currentColor" d="m12 1 3.3 7.2 7.7 1-5.7 5.4 1.5 7.7-6.8-3.9-6.8 3.9 1.5-7.7L1 9.2l7.7-1z"/></svg>';

  // Uploaded logos come in any shape, so each one is fitted whole inside a white card.
  function sponsorLink(item) {
    const a = document.createElement("a");
    a.href = item.url;
    a.target = "_blank";
    a.rel = "noopener noreferrer";
    a.className = "uploaded";
    if (item.estrella === true) {
      a.classList.add("star");
      const label = document.createElement("span");
      label.innerHTML = STAR;
      label.append("Patrocinador estrella");
      a.append(label);
    }
    const card = document.createElement(item.imagen ? "img" : "strong");
    if (item.imagen) {
      card.src = "/api/assets/" + item.imagen;
      card.alt = item.nombre;
    } else {
      card.textContent = item.nombre;
    }
    card.className = "sponsor-card";
    a.append(card);
    return a;
  }

  function renderSponsors(container, patrocinadores, aliados) {
    // The badge page lists allies in its own "Powered by" block.
    const items = container.closest(".partners") ? patrocinadores : [...patrocinadores, ...aliados];
    const links = items.map(sponsorLink);
    // The TV shows one logo at a time; pantalla.js rotates them.
    if (container.classList.contains("rotation")) links.forEach((a, index) => { a.hidden = index > 0; });
    container.replaceChildren(...links);
    container.hidden = !links.length;
  }

  return function aplicar(evento) {
    if (!evento) return;
    const branding = evento.branding ?? {};
    document.title = (evento.nombre || "Asilo Digital") + " · " + document.title.split("·").pop().trim();
    for (const el of document.querySelectorAll("[data-evento]")) el.textContent = evento.nombre;
    for (const el of document.querySelectorAll("[data-fecha]")) {
      el.textContent = evento.fecha ? new Date(evento.fecha + "T12:00:00")
        .toLocaleDateString("es", { day:"numeric", month:"long", year:"numeric" }) : "";
    }
    for (const el of document.querySelectorAll("[data-lema]")) {
      el.textContent = branding.lema || "";
      el.hidden = !branding.lema;
    }
    if (/^#[0-9a-f]{6}$/i.test(branding.color)) {
      const root = document.documentElement.style;
      root.setProperty("--blue", branding.color);
      root.setProperty("--blue-dark", darker(branding.color));
    }
    for (const el of document.querySelectorAll("[data-powered]")) el.remove();
    if (Number.isSafeInteger(branding.logo)) {
      for (const el of document.querySelectorAll("[data-logo]")) {
        el.replaceChildren();
        const img = document.createElement("img");
        img.src = "/api/assets/" + branding.logo;
        img.alt = "";
        img.width = 42;
        img.height = 42;
        const name = document.createElement("b");
        name.textContent = evento.nombre;
        el.append(img, name);
        // The name now sits next to the logo, so the header drops its second copy.
        el.closest("[data-event-header]")?.classList.add("with-logo");
        const powered = document.createElement("small");
        powered.className = "powered-by";
        powered.setAttribute("data-powered", "");
        powered.textContent = "Powered by Asilo Digital";
        el.after(powered);
      }
    }
    if (branding.patrocinadores?.length || branding.aliados?.length) {
      for (const container of document.querySelectorAll(".event-sponsors")) {
        renderSponsors(container, branding.patrocinadores ?? [], branding.aliados ?? []);
      }
      for (const nav of document.querySelectorAll(".partners nav")) {
        const aliados = branding.aliados ?? [];
        nav.replaceChildren(...aliados.map(sponsorLink));
        nav.hidden = !aliados.length;
        if (nav.previousElementSibling) nav.previousElementSibling.hidden = nav.hidden;
      }
    }
    return branding;
  };
})();
