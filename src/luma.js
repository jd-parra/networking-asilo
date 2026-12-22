const API = "https://public-api.luma.com/v1/";
export const LUMA_EVENT = /^evt-[A-Za-z0-9]{6,40}$/;
export const LUMA_STATUS = ["approved", "pending_approval"];

// Thin client for the organizer's Luma calendar. The key never leaves the server.
export function createLuma(key, request = fetch) {
  async function call(path, body) {
    const response = await request(API + path, {
      method: body ? "POST" : "GET",
      headers: { "x-luma-api-key": key, ...(body ? { "Content-Type": "application/json" } : {}) },
      body: body && JSON.stringify(body),
      signal: AbortSignal.timeout(5000)
    });
    if (response.status === 404) return null;
    if (!response.ok) throw new Error("Luma respondió " + response.status);
    return response.json();
  }

  return {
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

// Sends saved badges to Luma. Failures stay "pendiente" so they can be retried.
export async function syncLuma(env, slug, session = null) {
  if (!env.luma) return;
  const rows = await env.query(q => q(
    `SELECT r.id, r.name, r.email, e.id AS event, e.luma_event, e.luma_status
     FROM registrations r JOIN events e ON e.id=r.event
     WHERE e.slug=$1 AND r.luma='pendiente' AND e.luma_event IS NOT NULL
       AND ($2::text IS NULL OR r.session=$2) ORDER BY r.id LIMIT 20`, slug, session));
  const done = [];
  await Promise.all(rows.map(async row => {
    try {
      const luma = await env.luma.register(row.luma_event,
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
