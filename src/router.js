import { timingSafeEqual } from "node:crypto";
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
const api = new Set(["/api/estado","/api/perfil","/api/participar","/api/control","/personal.png"]);

export async function route(request, env) {
  const url = new URL(request.url);
  const path = url.pathname;
  if (!env.ADMIN_PASSWORD || env.ADMIN_PASSWORD.length < 16) return fail(503, "Evento sin configurar.");
  if (path === "/") return Response.redirect(url.origin + "/registro", 302);
  if (admin.has(path)) {
    const expected = "Basic " + btoa("admin:" + env.ADMIN_PASSWORD);
    const actual = request.headers.get("Authorization") ?? "";
    const bytes = new TextEncoder();
    if (!/^[ -~]+$/.test(actual) || actual.length !== expected.length ||
        !timingSafeEqual(bytes.encode(expected), bytes.encode(actual))) {
      return new Response("Acceso del organizador", {status:401, headers:{
        ...headers, "WWW-Authenticate":'Basic realm="Asilo Digital", charset="UTF-8"'
      }});
    }
  }
  const post = path === "/api/control" || path === "/api/participar";
  if (request.method !== (post ? "POST" : "GET")) return fail(405,"Método no permitido.");
  if (post && request.headers.get("Origin") !== url.origin) {
    return fail(403,"Origen inválido.");
  }
  if (post && (!request.headers.get("Content-Type")?.startsWith("application/json") ||
    !/^[1-9]\d{0,3}$/.test(request.headers.get("Content-Length")) ||
    Number(request.headers.get("Content-Length")) > 2048)) return fail(400,"Solicitud inválida.");
  if (path === "/qr.png") return qr(url.origin + "/registro");
  if (api.has(path)) {
    if (!admin.has(path) && !session(request)) return fail(403,"Recarga el gafete.");
    try {
      return await env.event(request);
    } catch (error) {
      if (error instanceof Invalid) return json({error:error.message, campo:error.field}, 409);
      throw error;
    }
  }
  if (!admin.has(path) && path !== "/participar.html") return fail(404,"Página no encontrada.");
  const page = await env.page(path);
  const response = new Response(page.body, page);
  for (const [name,value] of Object.entries(headers)) response.headers.set(name,value);
  if (path === "/participar.html" && !session(request)) {
    response.headers.append("Set-Cookie", cookie + "=" + crypto.randomUUID() +
      "; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=604800");
  }
  return response;
}

export async function handleEvent(request, store) {
  const url = new URL(request.url);
  const id = session(request);
  const code = url.searchParams.get("c");
  switch (url.pathname) {
    case "/api/estado": return json(await store.state(url));
    case "/api/perfil": return json(await store.profile(id, code));
    case "/personal.png": {
      const person = (await store.snapshot()).sessions.get(id);
      return person ? qr(url.origin + "/registro#" + person.code) : fail(403,"Crea tu gafete.");
    }
  }
  const body = await request.json().catch(() => null);
  if (!body || typeof body !== "object") return fail(400,"Solicitud inválida.");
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
