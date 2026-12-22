import { Invalid } from "./event.js";
import { LUMA_EVENT, LUMA_STATUS } from "./luma.js";

const SLUG = /^[a-z0-9][a-z0-9-]{1,39}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const URL = /^https:\/\/[^\s]{1,200}$/;
const MIMES = new Set(["image/png", "image/jpeg", "image/svg+xml", "image/webp"]);

function text(data, key, max, required = false) {
  const value = data[key] ?? "";
  if (typeof value !== "string" || value.length > max || (required && !value.trim())) {
    throw new Invalid("Revisa este campo.", key);
  }
  return value.trim().replace(/\s+/g, " ");
}

export function validateBranding(data) {
  if (data == null || typeof data !== "object" || Array.isArray(data)) {
    throw new Invalid("Branding inválido.", "branding");
  }
  const branding = {};
  if ("color" in data) {
    if (data.color === null) branding.color = null;
    else if (!/^#[0-9a-fA-F]{6}$/.test(data.color)) throw new Invalid("Usa un color hexadecimal #rrggbb.", "color");
    else branding.color = data.color.toLowerCase();
  }
  if ("lema" in data) branding.lema = data.lema === null ? null : text(data, "lema", 120);
  if ("logo" in data) {
    if (data.logo !== null && !Number.isSafeInteger(data.logo)) throw new Invalid("Logo inválido.", "logo");
    branding.logo = data.logo;
  }
  for (const key of ["patrocinadores", "aliados"]) {
    if (!(key in data)) continue;
    if (!Array.isArray(data[key]) || data[key].length > 8) {
      throw new Invalid("Máximo 8 elementos por lista.", key);
    }
    branding[key] = data[key].map(item => {
      if (item == null || typeof item !== "object") throw new Invalid("Elemento inválido.", key);
      const nombre = text(item, "nombre", 60, true);
      const url = text(item, "url", 200, true);
      if (!URL.test(url)) throw new Invalid("Los enlaces deben empezar por https://", key);
      const out = { nombre, url };
      if (item.imagen != null) {
        if (!Number.isSafeInteger(item.imagen)) throw new Invalid("Imagen inválida.", key);
        out.imagen = item.imagen;
      }
      if (key === "patrocinadores") out.estrella = item.estrella === true;
      return out;
    });
  }
  if (data.dinamicas != null) {
    if (typeof data.dinamicas !== "object" || Array.isArray(data.dinamicas)) {
      throw new Invalid("Dinámicas inválidas.", "dinamicas");
    }
    const flags = {};
    for (const key of ["ranking", "misiones", "whatsapp"]) {
      if (data.dinamicas[key] != null) {
        if (typeof data.dinamicas[key] !== "boolean") throw new Invalid("Dinámicas inválidas.", "dinamicas");
        flags[key] = data.dinamicas[key];
      }
    }
    branding.dinamicas = flags;
  }
  return branding;
}

export async function listEvents(query) {
  return await query(`SELECT e.id, e.slug, e.name, e.date, e.status, e.branding,
    e.luma_event AS luma, e.luma_status AS luma_estado, e.luma_calendar AS luma_calendario,
    (SELECT count(*) FROM registrations r WHERE r.event=e.id)::int AS registrados,
    (SELECT count(*) FROM links l WHERE l.event=e.id AND l.confirmed IS NOT NULL)::int AS conexiones,
    (SELECT count(*) FROM links l WHERE l.event=e.id AND l.confirmed IS NULL)::int AS pendientes,
    e.mission_goal IS NOT NULL AS mision_activa
    FROM events e ORDER BY e.date DESC NULLS LAST, e.id DESC`);
}

export async function createEventRow(query, data) {
  const name = text(data, "nombre", 80, true);
  const slug = text(data, "slug", 40, true).toLowerCase();
  if (!SLUG.test(slug)) {
    throw new Invalid("El slug solo admite minúsculas, números y guiones (2-40).", "slug");
  }
  const date = data.fecha ? text(data, "fecha", 10, true) : null;
  if (date && !DATE.test(date)) throw new Invalid("Usa la fecha en formato AAAA-MM-DD.", "fecha");
  const [dupe] = await query("SELECT 1 FROM events WHERE slug=$1", slug);
  if (dupe) throw new Invalid("Ya existe un evento con ese slug.", "slug");
  const branding = validateBranding(data.branding ?? {});
  const [row] = await query(
    "INSERT INTO events(slug,name,date,branding) VALUES($1,$2,$3,$4) RETURNING slug",
    slug, name, date, branding);
  return row.slug;
}

export async function updateEventRow(query, slug, data) {
  const [event] = await query("SELECT id, branding, luma_key FROM events WHERE slug=$1", slug);
  if (!event) throw new Invalid("Este evento no existe.");
  if (data.nombre != null) {
    await query("UPDATE events SET name=$1 WHERE id=$2", text(data, "nombre", 80, true), event.id);
  }
  if (data.fecha !== undefined) {
    const date = data.fecha ? text(data, "fecha", 10, true) : null;
    if (date && !DATE.test(date)) throw new Invalid("Usa la fecha en formato AAAA-MM-DD.", "fecha");
    await query("UPDATE events SET date=$1 WHERE id=$2", date, event.id);
  }
  if (data.estado != null) {
    if (!["draft", "live", "closed"].includes(data.estado)) {
      throw new Invalid("El estado debe ser draft, live o closed.", "estado");
    }
    await query("UPDATE events SET status=$1 WHERE id=$2", data.estado, event.id);
  }
  if (data.luma !== undefined) {
    if (data.luma !== null && (typeof data.luma !== "string" || !LUMA_EVENT.test(data.luma))) {
      throw new Invalid("Elige un evento de Luma de la lista.", "luma");
    }
    if (data.luma && !event.luma_key) throw new Invalid("Conecta primero la llave de Luma.", "luma");
    await query("UPDATE events SET luma_event=$1 WHERE id=$2", data.luma, event.id);
  }
  if (data.lumaEstado != null) {
    if (!LUMA_STATUS.includes(data.lumaEstado)) throw new Invalid("Estado de Luma inválido.", "lumaEstado");
    await query("UPDATE events SET luma_status=$1 WHERE id=$2", data.lumaEstado, event.id);
  }
  if (data.branding != null) {
    const patch = validateBranding(data.branding);
    const merged = { ...(event.branding ?? {}), ...patch };
    for (const key of Object.keys(merged)) if (merged[key] === null) delete merged[key];
    await query("UPDATE events SET branding=$1 WHERE id=$2", merged, event.id);
  }
}

export async function saveAsset(query, slug, data) {
  const [event] = await query("SELECT id FROM events WHERE slug=$1", slug);
  if (!event) throw new Invalid("Este evento no existe.");
  const kind = text(data, "kind", 20, true);
  if (!["logo", "sponsor", "aliado"].includes(kind)) throw new Invalid("Tipo de imagen inválido.", "kind");
  const mime = text(data, "mime", 40, true);
  if (!MIMES.has(mime)) throw new Invalid("Usa una imagen PNG, JPEG, SVG o WebP.", "mime");
  const raw = text(data, "data", 400_000, true);
  let bytes;
  try {
    bytes = Buffer.from(raw, "base64");
  } catch {
    throw new Invalid("Imagen inválida.", "data");
  }
  if (!bytes.length || bytes.length > 280_000) {
    throw new Invalid("La imagen debe pesar menos de 280 KB.", "data");
  }
  const [row] = await query(
    "INSERT INTO assets(event,kind,mime,data) VALUES($1,$2,$3,$4) RETURNING id",
    event.id, kind, mime, bytes);
  return { id:row.id, url:"/api/assets/" + row.id };
}
