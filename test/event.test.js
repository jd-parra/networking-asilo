import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { timingSafeEqual } from "node:crypto";
import { EventStore } from "../src/event.js";
import { route, handleEvent } from "../src/router.js";

crypto.subtle.timingSafeEqual ??= timingSafeEqual;
const origin = "https://networking.example.org";
const password = crypto.randomUUID();

function setup() {
  const db = new DatabaseSync(":memory:");
  const sql = { exec: (query,...values) => db.prepare(query).all(...values) };
  let store = new EventStore(sql);
  const ctx = { storage:{transactionSync(fn) {
    db.exec("BEGIN");
    try { const result = fn(); db.exec("COMMIT"); return result; }
    catch (error) { db.exec("ROLLBACK"); throw error; }
  }}, getWebSockets:()=>[] };
  const env = {
    ADMIN_PASSWORD:password, ASSETS:{fetch:() => new Response("ok")},
    EVENT:{getByName:()=>({fetch:req=>handleEvent(req,store,ctx)})}
  };
  function send(path, cookie="", data, admin=false, from=origin) {
    const headers = new Headers({cookie,origin:from});
    if (admin) headers.set("Authorization","Basic "+btoa("admin:"+password));
    const body = JSON.stringify(data);
    if (body) {
      headers.set("Content-Type","application/json");
      headers.set("Content-Length",String(Buffer.byteLength(body)));
    }
    return route(new Request(origin+path,{headers,body,method:body?"POST":"GET"}),env);
  }
  async function join(nombre,whatsapp="") {
    const response = await send("/participar.html");
    const cookie = response.headers.get("Set-Cookie").split(";")[0];
    assert.equal((await send("/api/participar",cookie,{accion:"registro",nombre,
      profesion:"Diseño",interes:"Viajes",whatsapp})).status,200);
    return cookie;
  }
  return { send,join, restart:()=>{ store = new EventStore(sql); } };
}

test("operator routes and cross-origin writes are restricted", async()=>{
  const {send} = setup();
  for (const url of ["/api/estado","/monitor.html","/pantalla.html"]) {
    assert.equal((await send(url)).status,401);
    assert.equal((await send(url,"",undefined,true)).status,200);
  }
  const reset = {accion:"reiniciar"};
  assert.equal((await send("/api/control","",reset)).status,401);
  assert.equal((await send("/api/control","",reset,true,"https://other.example")).status,403);
  assert.equal((await send("/api/participar","",reset)).status,403);
  assert.equal((await send("/qr.png")).headers.get("Content-Type"),"image/svg+xml");
});

test("two independent profiles, privacy, scoring, recovery and reset",async()=>{
  const {send,join,restart} = setup();
  const ana = await join("Ana","+58 412 1234567"), jose = await join("José");
  const profile = async (user,code="") => (await send("/api/perfil?c="+code,user)).json();
  const board = async () => (await send("/api/estado?tv=1&desde=0","",undefined,true)).json();
  const post = async (who,accion,fields={}) => (await send("/api/participar",who,{accion,...fields})).status;
  const codigo = (await profile(ana)).codigo;
  assert.equal((await send("/personal.png",ana)).status,200);
  assert.equal((await profile(jose,codigo)).gafete.whatsapp,undefined);
  assert.equal(await post(ana,"solicitar",{codigo}),409);
  assert.equal(await post(jose,"solicitar",{codigo}),200);
  assert.equal(await post(ana,"solicitar",{codigo:(await profile(jose)).codigo}),409);
  const [pending] = (await profile(ana)).recibidas;
  assert.equal((await profile(jose)).enviadas[0].whatsapp,undefined);
  assert.equal(await post(jose,"aceptar",pending),409);
  assert.equal(await post(ana,"aceptar",pending),200);
  assert.equal(await post(ana,"aceptar",pending),409);
  restart();
  assert.equal((await profile(jose)).contactos[0].whatsapp,"584121234567");
  const state = await board();
  assert.equal(state.conexiones,1);
  assert.equal(state.participar,origin+"/participar.html");
  assert.equal(state.eventos.length,3);
  assert.deepEqual(state.ranking.map(p=>p.puesto),[1,2]);
  assert.doesNotMatch(JSON.stringify(state),/584121234567|session|codigo/);
  assert.equal(await post(ana,"gafete",{profesion:"Arte",interes:"Viajes",whatsapp:""}),200);
  assert.equal((await profile(jose)).contactos[0].whatsapp,undefined);
  await send("/api/control","",{accion:"reiniciar"},true);
  assert.equal((await board()).conexiones,0);
  assert.equal((await profile(ana)).codigo,codigo);
});
