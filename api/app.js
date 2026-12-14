import { readFile } from "node:fs/promises";
import { join } from "node:path";
import postgres from "postgres";
import { createEvent, initialize } from "../src/database.js";
import { route } from "../src/router.js";

let db, ready;
const queryFor = sql => (text,...values) => sql.unsafe(text,values);
const event = createEvent(async (write, run) => {
  db ??= postgres(process.env.DATABASE_URL, {
    max: 4, prepare: false, idle_timeout: 15, connect_timeout: 8
  });
  ready ??= db.begin(sql => initialize(queryFor(sql))).catch(error => {
    ready = null;
    throw error;
  });
  await ready;
  return db.begin(write ? "read write" : "isolation level repeatable read read only",
    sql => run(queryFor(sql)));
});

const aliases = new Map([
  ["/registro", "/participar.html"], ["/control", "/monitor.html"],
  ...["/tv", "/qr", "/ranking", "/ranking-vertical"].map(path => [path, "/pantalla.html"])
]);

export function originalUrl(input) {
  const url = new URL(input);
  if (aliases.has(url.pathname)) url.pathname = aliases.get(url.pathname);
  if (url.pathname === "/api/app") {
    const q = url.searchParams;
    if (q.has("page")) url.pathname = "/" + q.get("page") + ".html";
    else if (q.has("image")) url.pathname = "/" + q.get("image") + ".png";
    else if (q.has("action")) url.pathname = "/api/" + q.get("action");
  }
  return url;
}

export default {
  async fetch(request) {
    if (!process.env.DATABASE_URL) return new Response("Falta configurar Neon.", {status:503});
    const url = originalUrl(request.url);
    const normalized = url.href === request.url ? request : new Request(url,request);
    return route(normalized, {
      ADMIN_PASSWORD:process.env.ADMIN_PASSWORD,
      event,
      page:async path => new Response(await readFile(join(process.cwd(),"views",path)), {
        headers:{"Content-Type":"text/html; charset=utf-8"}
      })
    });
  }
};
