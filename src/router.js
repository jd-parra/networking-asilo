import QRCode from "qrcode/lib/core/qrcode.js";
import { Invalid } from "./event.js";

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

const admin = new Set(["/monitor.html","/pantalla.html","/en-vivo.html","/api/control","/api/estado"]);
const api = new Set(["/api/estado","/api/perfil","/api/participar","/api/control","/api/live","/personal.png"]);

export async function route(request, env) {
  const url = new URL(request.url);
  const path = url.pathname;
  if (!env.ADMIN_PASSWORD || env.ADMIN_PASSWORD.length < 16) return fail(503, "Evento sin configurar.");
  if (path === "/") return Response.redirect(url.origin + "/participar.html", 302);
  if (admin.has(path)) {
    const expected = "Basic " + btoa("admin:" + env.ADMIN_PASSWORD);
    const actual = request.headers.get("Authorization") ?? "";
    const bytes = new TextEncoder();
    if (!/^[ -~]+$/.test(actual) || actual.length !== expected.length ||
        !crypto.subtle.timingSafeEqual(bytes.encode(expected), bytes.encode(actual))) {
      return new Response("Acceso del organizador", {status:401, headers:{
        ...headers, "WWW-Authenticate":'Basic realm="Asilo Digital", charset="UTF-8"'
      }});
    }
  }
  const post = path === "/api/control" || path === "/api/participar";
  if (request.method !== (post ? "POST" : "GET")) return fail(405,"Método no permitido.");
  if ((post || path === "/api/live") && request.headers.get("Origin") !== url.origin) {
    return fail(403,"Origen inválido.");
  }
  if (post && (!request.headers.get("Content-Type")?.startsWith("application/json") ||
    !/^[1-9]\d{0,3}$/.test(request.headers.get("Content-Length")) ||
    Number(request.headers.get("Content-Length")) > 2048)) return fail(400,"Solicitud inválida.");
  if (path === "/qr.png") return qr(url.origin + "/participar.html");
  if (api.has(path)) {
    if (!admin.has(path) && !session(request)) return fail(403,"Recarga el gafete.");
    return env.EVENT.getByName("asilo").fetch(request);
  }
  if (!admin.has(path) && path !== "/participar.html") return fail(404,"Página no encontrada.");
  const page = await env.ASSETS.fetch(request);
  const response = new Response(page.body, page);
  for (const [name,value] of Object.entries(headers)) response.headers.set(name,value);
  if (path === "/participar.html" && !session(request)) {
    response.headers.append("Set-Cookie", cookie + "=" + crypto.randomUUID() +
      "; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=604800");
  }
  return response;
}

export async function handleEvent(request, store, ctx) {
  const url = new URL(request.url);
  const id = session(request);
  const code = url.searchParams.get("c");
  switch (url.pathname) {
    case "/api/estado": return json(store.state(url));
    case "/api/perfil": return json(store.profile(id, code));
    case "/personal.png": {
      const person = store.snapshot().sessions.get(id);
      return person ? qr(url.origin + "/participar.html#" + person.code) : fail(403,"Crea tu gafete.");
    }
    case "/api/live": {
      const person = store.snapshot().sessions.get(id);
      if (!person || request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
        return fail(400,"Conexión no disponible.");
      }
      const [client,server] = Object.values(new WebSocketPair());
      ctx.acceptWebSocket(server, [String(person.id)]);
      return new Response(null, {status:101, webSocket:client});
    }
  }
  const body = await request.json().catch(() => null);
  if (!body || typeof body !== "object") return fail(400,"Solicitud inválida.");
  try {
    const recipients = ctx.storage.transactionSync(() => {
      if (url.pathname === "/api/control" && body.accion === "reiniciar") {
        store.reset();
        return null;
      }
      if (url.pathname !== "/api/participar") throw new Invalid("Acción inválida.");
      return store.change(id, body);
    });
    const sockets = recipients === null ? ctx.getWebSockets() :
      recipients.flatMap(person => ctx.getWebSockets(String(person)));
    for (const socket of sockets) {
      try { socket.send("refresh"); } catch { /* Closed clients refresh on reconnect. */ }
    }
    return json({ok:true});
  } catch (error) {
    if (error instanceof Invalid) return fail(409,error.message);
    throw error;
  }
}
