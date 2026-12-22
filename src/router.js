import { createHmac, timingSafeEqual } from "node:crypto";
import QRCode from "qrcode/lib/core/qrcode.js";
import { Invalid } from "./event.js";
import { verifyGoogle, linkGoogle } from "./auth.js";
import { connectLuma, syncLuma } from "./luma.js";
import { listEvents, createEventRow, updateEventRow, saveAsset } from "./admin.js";

const headers = { "Cache-Control":"private, no-store", "Referrer-Policy":"no-referrer",
  "X-Content-Type-Options":"nosniff", "X-Frame-Options":"SAMEORIGIN" };
const cookie = "__Host-asilo";
const json = (body, status = 200) => Response.json(body, { status, headers });
const fail = (status, error) => json({error}, status);

function qr(text) {
  const { modules } = QRCode.create(text);
  const size = modules.size + 8;
  let path = "";
  for (let i=0; i<modules.data.length; i++) {
    if (modules.data[i]) path += "M" + (i%modules.size+4) + " " + (Math.floor(i/modules.size)+4) + "h1v1h-1z";
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" width="450" height="450" shape-rendering="crispEdges"><rect width="100%" height="100%" fill="white"/><path d="${path}"/></svg>`;
  return new Response(svg, {headers:{...headers,"Content-Type":"image/svg+xml"}});
}

function session(request) {
  return request.headers.get("Cookie")?.match(/(?:^|; )__Host-asilo=([a-f0-9-]{36})(?:;|$)/)?.[1];
}

const EVENT_PAGES = { registro:"participar.html", control:"monitor.html",
  tv:"pantalla.html", qr:"pantalla.html", ranking:"pantalla.html",
  "ranking-vertical":"pantalla.html", "en-vivo":"en-vivo.html" };
const ADMIN_PAGES = new Set(["control","tv","qr","ranking","ranking-vertical","en-vivo"]);
const ADMIN_EVENT_API = new Set(["estado","control","export.csv"]);
const EVENT_API = new Set([...ADMIN_EVENT_API, "perfil","participar","personal.png"]);
const SLUG = /^[a-z0-9][a-z0-9-]{0,39}$/;
const LEGACY = { "/registro":"registro", "/participar.html":"registro", "/tv":"tv", "/qr":"qr",
  "/ranking":"ranking", "/ranking-vertical":"ranking-vertical", "/en-vivo.html":"en-vivo",
  "/monitor.html":"control", "/pantalla.html":"tv" };

function adminToken(env) {
  return createHmac("sha256", env.ADMIN_PASSWORD).update("asilo-admin").digest("hex");
}

function isAdmin(request, env) {
  const bytes = new TextEncoder();
  const expected = "Basic " + btoa("admin:" + env.ADMIN_PASSWORD);
  const actual = request.headers.get("Authorization") ?? "";
  if (/^[ -~]+$/.test(actual) && actual.length === expected.length &&
    timingSafeEqual(bytes.encode(expected), bytes.encode(actual))) return true;
  const token = request.headers.get("Cookie")
    ?.match(/(?:^|; )__Host-admin=([0-9a-f]{64})(?:;|$)/)?.[1] ?? "";
  const wanted = adminToken(env);
  return token.length === wanted.length &&
    timingSafeEqual(bytes.encode(wanted), bytes.encode(token));
}

// Pages get the styled login form; API calls get a JSON 401 (no WWW-Authenticate,
// so the browser's native Basic-auth prompt never appears).
function adminGate(env) {
  return servePage(env, "login.html", false);
}

function adminApiGate() {
  return fail(401, "Inicia sesión en /control.");
}

async function currentEvent(env) {
  const [live] = await env.query(q =>
    q(`SELECT slug FROM events WHERE status='live'
       ORDER BY date DESC NULLS LAST, id DESC LIMIT 1`));
  if (live) return live.slug;
  const [any] = await env.query(q => q("SELECT slug FROM events ORDER BY id DESC LIMIT 1"));
  return any?.slug;
}

async function servePage(env, path, setCookie) {
  const page = await env.page(path);
  const response = new Response(page.body, page);
  for (const [name,value] of Object.entries(headers)) response.headers.set(name,value);
  if (setCookie) {
    response.headers.append("Set-Cookie", cookie + "=" + crypto.randomUUID() +
      "; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=31536000");
  }
  return response;
}

export async function route(request, env) {
  const url = new URL(request.url);
  const path = url.pathname;
  if (!env.ADMIN_PASSWORD || env.ADMIN_PASSWORD.length < 16) return fail(503, "Evento sin configurar.");

  if (path === "/") return servePage(env, "inicio.html");
  if (path === "/privacidad") return servePage(env, "privacidad.html");

  if (LEGACY[path]) {
    const slug = await currentEvent(env);
    const target = LEGACY[path] === "control" ? "/control" : slug ? "/e/" + slug + "/" + LEGACY[path] : "/";
    return Response.redirect(url.origin + target, 302);
  }

  // Admin login: posts the organizer password, gets an admin cookie back.
  if (path === "/api/admin/login") {
    if (request.method !== "POST") return fail(405, "Método no permitido.");
    if (request.headers.get("Origin") !== url.origin) return fail(403, "Origen inválido.");
    if (!request.headers.get("Content-Type")?.startsWith("application/json") ||
      !/^[1-9]\d{0,4}$/.test(request.headers.get("Content-Length")) ||
      Number(request.headers.get("Content-Length")) > 1024) return fail(400, "Solicitud inválida.");
    const body = await request.json().catch(() => null);
    const clave = typeof body?.clave === "string" ? body.clave : "";
    const bytes = new TextEncoder();
    const ok = clave.length === env.ADMIN_PASSWORD.length &&
      timingSafeEqual(bytes.encode(env.ADMIN_PASSWORD), bytes.encode(clave));
    if (!ok) return fail(403, "Contraseña incorrecta.");
    const res = json({ ok: true });
    res.headers.append("Set-Cookie", "__Host-admin=" + adminToken(env) +
      "; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=2592000");
    return res;
  }

  // Global admin dashboard and API.
  if (path === "/control" || path === "/admin.html") {
    if (!isAdmin(request, env)) return adminGate(env);
    return servePage(env, "admin.html");
  }
  if (path === "/api/control") {
    if (!isAdmin(request, env)) return adminApiGate();
    if (request.method === "GET") {
      return env.query(async query => json({ eventos: await listEvents(query) }));
    }
    if (request.method !== "POST") return fail(405, "Método no permitido.");
    if (request.headers.get("Origin") !== url.origin) return fail(403, "Origen inválido.");
    if (!request.headers.get("Content-Type")?.startsWith("application/json") ||
      !/^[1-9]\d{0,6}$/.test(request.headers.get("Content-Length")) ||
      Number(request.headers.get("Content-Length")) > 420_000) return fail(400, "Solicitud inválida.");
    const body = await request.json().catch(() => null);
    if (!body || typeof body !== "object") return fail(400, "Solicitud inválida.");
    try {
      if (body.accion === "conectar-luma") {
        await connectLuma(env, body.slug, body.llave ?? null);
        return json({ ok:true });
      }
      return await env.write(async query => {
        switch (body.accion) {
          case "crear-evento": return json({ ok:true, slug:await createEventRow(query, body) });
          case "actualizar-evento": {
            await updateEventRow(query, body.slug, body);
            return json({ ok:true });
          }
          case "subir-asset": return json({ ok:true, ...(await saveAsset(query, body.slug, body)) });
          default: throw new Invalid("Acción inválida.");
        }
      });
    } catch (error) {
      if (error instanceof Invalid) return json({ error:error.message, campo:error.field }, 409);
      throw error;
    }
  }

  // Events of the Luma calendar connected to one event, to link them from the panel.
  if (path === "/api/luma/eventos") {
    if (!isAdmin(request, env)) return adminApiGate();
    if (request.method !== "GET") return fail(405, "Método no permitido.");
    const [event] = await env.query(q =>
      q("SELECT luma_key FROM events WHERE slug=$1", url.searchParams.get("evento") ?? ""));
    if (!env.luma || !event?.luma_key) return fail(409, "Este evento no tiene una llave de Luma.");
    try {
      return json({ eventos:await env.luma.open(event.luma_key).events() });
    } catch (error) {
      console.error("Luma:", error.message);
      return fail(502, "Luma no respondió. Intenta de nuevo.");
    }
  }

  // Public event list for the landing page: live events plus closed ones with their stats.
  if (path === "/api/eventos") {
    if (request.method !== "GET") return fail(405, "Método no permitido.");
    return env.query(async query => {
      const rows = await query(
        `SELECT e.slug, e.name, e.date, e.branding, e.status,
          (SELECT count(*)::int FROM registrations r WHERE r.event=e.id) AS registrados,
          (SELECT count(*)::int FROM links l WHERE l.event=e.id AND l.confirmed IS NOT NULL) AS conexiones
         FROM events e WHERE e.status IN ('live','closed')
         ORDER BY e.date DESC NULLS LAST, e.id DESC`);
      return json({
        enVivo: rows.filter(r => r.status === "live"),
        pasados: rows.filter(r => r.status === "closed")
      });
    });
  }

  if (path === "/api/auth/google") {
    if (request.method !== "POST") return fail(405, "Método no permitido.");
    if (request.headers.get("Origin") !== url.origin) return fail(403, "Origen inválido.");
    const id = session(request);
    if (!id) return fail(403, "Recarga la página.");
    if (!request.headers.get("Content-Type")?.startsWith("application/json") ||
      !/^[1-9]\d{0,4}$/.test(request.headers.get("Content-Length")) ||
      Number(request.headers.get("Content-Length")) > 12288) return fail(400, "Solicitud inválida.");
    const body = await request.json().catch(() => null);
    try {
      const cuenta = await verifyGoogle(body?.credential, env.GOOGLE_CLIENT_ID);
      const profile = await env.write(query => linkGoogle(query, id, cuenta));
      return json({ ok:true, cuenta:profile });
    } catch (error) {
      if (error instanceof Invalid) return json({ error:error.message }, 409);
      throw error;
    }
  }

  const asset = path.match(/^\/api\/assets\/(\d{1,9})$/);
  if (asset) {
    const [row] = await env.query(q => q("SELECT mime, data FROM assets WHERE id=$1", Number(asset[1])));
    if (!row) return fail(404, "Imagen no encontrada.");
    return new Response(row.data, { headers: { ...headers, "Content-Type":row.mime,
      "Cache-Control":"public, max-age=86400, immutable" } });
  }

  // Event-scoped API: /api/e/{slug}/{accion}
  const apiMatch = path.match(/^\/api\/e\/([a-z0-9][a-z0-9-]{0,39})\/([a-z.]+)$/);
  // Event pages and images: /e/{slug}/{recurso}
  const pageMatch = path.match(/^\/e\/([a-z0-9][a-z0-9-]{0,39})\/([a-z.-]+)$/);

  const dispatch = async (slug, action) => {
    const normalized = new Request(new URL("/api/" + action + url.search, url), request);
    try {
      return await env.event(normalized, slug);
    } catch (error) {
      if (error.missing) return fail(404, error.message);
      if (error instanceof Invalid) return json({ error:error.message, campo:error.field }, 409);
      throw error;
    }
  };

  if (apiMatch) {
    const [, slug, action] = apiMatch;
    if (!EVENT_API.has(action)) return fail(404, "Página no encontrada.");
    const adminPath = ADMIN_EVENT_API.has(action);
    if (adminPath && !isAdmin(request, env)) return adminApiGate();
    const post = action === "control" || action === "participar";
    if (request.method !== (post ? "POST" : "GET")) return fail(405, "Método no permitido.");
    if (post && request.headers.get("Origin") !== url.origin) return fail(403, "Origen inválido.");
    if (post && (!request.headers.get("Content-Type")?.startsWith("application/json") ||
      !/^[1-9]\d{0,3}$/.test(request.headers.get("Content-Length")) ||
      Number(request.headers.get("Content-Length")) > 2048)) return fail(400, "Solicitud inválida.");
    if (!adminPath && !session(request)) return fail(403, "Recarga el gafete.");
    if (!adminPath) {
      const [event] = await env.query(q => q("SELECT status FROM events WHERE slug=$1", slug));
      if (!event || event.status === "draft") return fail(404, "Este evento no existe.");
    }
    if (!post) return dispatch(slug, action);
    const accion = (await request.clone().json().catch(() => null))?.accion;
    if (action === "control" && accion === "sincronizar-luma") {
      await syncLuma(env, slug);
      return json({ ok:true });
    }
    const response = await dispatch(slug, action);
    // The badge is already saved: a Luma outage must not reach the attendee.
    if (response.ok && accion === "registro") {
      await syncLuma(env, slug, session(request)).catch(error => console.error("Luma:", error.message));
    }
    return response;
  }

  if (pageMatch) {
    const [, slug, resource] = pageMatch;
    if (!SLUG.test(slug)) return fail(404, "Página no encontrada.");
    if (resource === "qr.png") {
      const [event] = await env.query(q => q("SELECT status FROM events WHERE slug=$1", slug));
      if (!event || event.status === "draft") return fail(404, "Este evento no existe.");
      return qr(url.origin + "/e/" + slug + "/registro");
    }
    if (resource === "personal.png") {
      if (!session(request)) return fail(403, "Recarga el gafete.");
      return dispatch(slug, "personal.png");
    }
    const view = EVENT_PAGES[resource];
    if (!view) return fail(404, "Página no encontrada.");
    const adminPage = ADMIN_PAGES.has(resource);
    if (adminPage && !isAdmin(request, env)) return adminGate(env);
    if (!adminPage) {
      const [event] = await env.query(q => q("SELECT status FROM events WHERE slug=$1", slug));
      if (!event || event.status === "draft") return fail(404, "Este evento no existe.");
    }
    return servePage(env, view, resource === "registro" && !session(request));
  }

  return fail(404, "Página no encontrada.");
}

export async function handleEvent(request, store) {
  const url = new URL(request.url);
  const id = session(request);
  const code = url.searchParams.get("c");
  switch (url.pathname) {
    case "/api/estado": return json(await store.state(url));
    case "/api/perfil": return json(await store.profile(id, code));
    case "/api/export.csv": {
      const csv = await store.csv();
      return new Response(csv, { headers:{ ...headers, "Content-Type":"text/csv; charset=utf-8",
        "Content-Disposition":'attachment; filename="' + store.event.slug + '-asistentes.csv"' } });
    }
    case "/api/personal.png": {
      const account = await store.accountOf(id);
      const { sessions, accounts } = await store.snapshot();
      const person = sessions.get(id) ?? accounts.get(account);
      return person ? qr(new URL(request.url).origin + "/e/" + store.event.slug + "/registro#" + person.code)
        : fail(403, "Crea tu gafete.");
    }
  }
  const body = await request.json().catch(() => null);
  if (!body || typeof body !== "object") return fail(400, "Solicitud inválida.");
  if (url.pathname === "/api/control") {
    switch (body.accion) {
      case "reiniciar": await store.reset(); break;
      case "activar-mision": await store.startMission(body); break;
      case "aprobar-mision": await store.approveMission(body); break;
      case "terminar-mision": await store.endMission(); break;
      default: throw new Invalid("Acción inválida.");
    }
  } else if (url.pathname === "/api/participar") {
    await store.change(id, body);
  } else {
    throw new Invalid("Acción inválida.");
  }
  return json({ok:true});
}
