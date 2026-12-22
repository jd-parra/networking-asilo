import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { Invalid } from "./event.js";

const API = "https://public-api.luma.com/v1/";
export const LUMA_EVENT = /^evt-[A-Za-z0-9]{6,40}$/;
export const LUMA_STATUS = ["approved", "pending_approval"];

// Thin client for one Luma calendar: every key belongs to a single calendar.
function createClient(key, request = fetch) {
  async function call(path, body) {
    const response = await request(API + path, {
      method: body ? "POST" : "GET",
      headers: { "x-luma-api-key": key, ...(body ? { "Content-Type": "application/json" } : {}) },
      body: body && JSON.stringify(body),
      signal: AbortSignal.timeout(5000)
    });
    if (response.status === 404) return null;
    if (!response.ok) {
      throw Object.assign(new Error("Luma respondió " + response.status), { status:response.status });
    }
    return response.json();
  }

  return {
    async calendar() {
      const self = await call("api-keys/get-self");
      if (!self?.calendar?.name) throw Object.assign(new Error("Llave sin calendario"), { status:403 });
      return self.calendar.name;
    },

    async events() {
      const events = [];
      let cursor = "";
      for (let page = 0; page < 5; page++) {
        const result = await call("calendars/events/list?pagination_limit=50" +
          (cursor && "&pagination_cursor=" + encodeURIComponent(cursor)));
        if (!result) throw new Error("Luma no devolvió eventos");
        for (const { id, name, start_at, timezone, access } of result.entries) {
          if (access !== "manage") continue;
          const fecha = new Intl.DateTimeFormat("en-CA", { timeZone:timezone || "America/Caracas" })
            .format(new Date(start_at));
          events.push({ id, nombre:name, fecha });
        }
        if (!result.has_more) break;
        cursor = result.next_cursor;
      }
      return events;
    },

    // Never changes a guest Luma already knows: the host's decision there wins.
    async register(event, { email, name, status }) {
      const guest = await call("events/guests/get?event_id=" + event + "&id=" + encodeURIComponent(email));
      if (guest?.approval_status === "approved") return "ya";
      if (guest && ["pending_approval", "waitlist", "declined"].includes(guest.approval_status)) return "espera";
      const result = await call("events/guests/add", { event_id:event, guests:[{ email, name }],
        approval_status:status, notify_guests:false });
      if (!result) throw new Error("El evento no existe en Luma");
      return result.skipped?.length ? "omitido" : "nuevo";
    }
  };
}

// Each event keeps its own key, encrypted with SECRETS_KEY before it reaches the database.
export function createLuma(secret, request = fetch) {
  const master = createHash("sha256").update(secret).digest();
  return {
    seal(key) {
      const iv = randomBytes(12);
      const cipher = createCipheriv("aes-256-gcm", master, iv);
      const data = Buffer.concat([cipher.update(key, "utf8"), cipher.final()]);
      return Buffer.concat([iv, cipher.getAuthTag(), data]).toString("base64");
    },
    open(sealed) {
      const bytes = Buffer.from(sealed, "base64");
      const decipher = createDecipheriv("aes-256-gcm", master, bytes.subarray(0, 12), { authTagLength:16 });
      decipher.setAuthTag(bytes.subarray(12, 28));
      const key = Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString("utf8");
      return createClient(key, request);
    },
    client: key => createClient(key, request)
  };
}

// Checks a key with Luma and stores it for one event; null disconnects the event.
export async function connectLuma(env, slug, key) {
  if (!env.luma) throw new Invalid("Falta configurar SECRETS_KEY en el servidor.", "lumaLlave");
  let sealed = null, calendar = null, events = [];
  if (key !== null) {
    if (typeof key !== "string" || !/^[\w-]{10,200}$/.test(key.trim())) {
      throw new Invalid("Pega la llave completa de Luma.", "lumaLlave");
    }
    const client = env.luma.client(key.trim());
    try {
      [calendar, events] = await Promise.all([client.calendar(), client.events()]);
    } catch (error) {
      console.error("Luma:", error.message);
      throw new Invalid([400, 401, 403].includes(error.status) ? "Luma no reconoce esta llave."
        : "Luma no respondió. Intenta de nuevo.", "lumaLlave");
    }
    sealed = env.luma.seal(key.trim());
  }
  await env.write(async query => {
    const [event] = await query("SELECT id, luma_event FROM events WHERE slug=$1", slug);
    if (!event) throw new Invalid("Este evento no existe.");
    // Replacing a key of the same calendar keeps the link.
    const linked = events.some(item => item.id === event.luma_event) ? event.luma_event : null;
    await query("UPDATE events SET luma_key=$1, luma_calendar=$2, luma_event=$3 WHERE id=$4",
      sealed, calendar, linked, event.id);
  });
}

// Sends saved badges to Luma. Failures stay "pendiente" so they can be retried.
export async function syncLuma(env, slug, session = null) {
  if (!env.luma) return;
  const rows = await env.query(q => q(
    `SELECT r.id, r.name, r.email, e.id AS event, e.luma_event, e.luma_status, e.luma_key
     FROM registrations r JOIN events e ON e.id=r.event
     WHERE e.slug=$1 AND r.luma='pendiente' AND e.luma_event IS NOT NULL AND e.luma_key IS NOT NULL
       AND ($2::text IS NULL OR r.session=$2) ORDER BY r.id LIMIT 20`, slug, session));
  const done = [];
  await Promise.all(rows.map(async row => {
    try {
      const luma = await env.luma.open(row.luma_key).register(row.luma_event,
        { email:row.email, name:row.name, status:row.luma_status });
      done.push({ id:row.id, luma });
    } catch (error) {
      console.error("Luma:", error.message);
    }
  }));
  if (!done.length) return;
  await env.write(async q => {
    // The revision bump refreshes the snapshot cached by every instance.
    await q("UPDATE events SET revision=revision+1 WHERE id=$1", rows[0].event);
    for (const { id, luma } of done) await q("UPDATE registrations SET luma=$1 WHERE id=$2", luma, id);
  });
}
