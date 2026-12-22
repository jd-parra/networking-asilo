import { readFile } from "node:fs/promises";
import { join } from "node:path";
import postgres from "postgres";
import { createEvent, initialize } from "../src/database.js";
import { createLuma } from "../src/luma.js";
import { route } from "../src/router.js";

let db, ready;
const queryFor = sql => (text,...values) => sql.unsafe(text,values);
async function connection() {
  db ??= postgres(process.env.DATABASE_URL, {
    max: 4, prepare: false, idle_timeout: 15, connect_timeout: 8
  });
  ready ??= db.begin(sql => initialize(queryFor(sql))).catch(error => {
    ready = null;
    throw error;
  });
  await ready;
  return db;
}

const transaction = async (write, run) => (await connection()).begin(
  write ? "read write" : "isolation level repeatable read read only",
  sql => run(queryFor(sql)));

const luma = process.env.LUMA_API_KEY ? createLuma(process.env.LUMA_API_KEY.trim()) : null;
const event = createEvent(transaction, { googleClientId:process.env.GOOGLE_CLIENT_ID, luma:Boolean(luma) });

export default {
  async fetch(request) {
    if (!process.env.DATABASE_URL) return new Response("Falta configurar la base de datos.", {status:503});
    return route(request, {
      ADMIN_PASSWORD:process.env.ADMIN_PASSWORD,
      GOOGLE_CLIENT_ID:process.env.GOOGLE_CLIENT_ID,
      event, luma,
      query:fn => transaction(false, fn),
      write:fn => transaction(true, fn),
      page:async path => new Response(await readFile(join(process.cwd(),"views",path)), {
        headers:{"Content-Type":"text/html; charset=utf-8"}
      })
    });
  }
};
