import { test } from "node:test";
import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import { createEvent, initialize } from "../src/database.js";
import { route } from "../src/router.js";
import { originalUrl } from "../api/app.js";

const origin = "https://networking.example.org";
const password = crypto.randomUUID();

async function setup(t) {
  const db = new PGlite();
  t.after(() => db.close());
  const transaction = (_,run) => db.transaction(tx =>
    run(async (text,...args) => (await tx.query(text,args)).rows));
  await transaction(true,initialize);
  const env = {
    ADMIN_PASSWORD:password, page:() => new Response("ok"),
    event:createEvent(transaction)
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
  async function join(nombre,whatsapp="",profesion="Diseño") {
    const response = await send("/participar.html");
    const cookie = response.headers.get("Set-Cookie").split(";")[0];
    assert.equal((await send("/api/participar",cookie,{accion:"registro",nombre,
      profesion,interes:"Viajes",whatsapp})).status,200);
    return cookie;
  }
  return { send,join, restart:()=>{ env.event = createEvent(transaction); } };
}

test("operator routes and cross-origin writes are restricted", async t=>{
  const {send} = await setup(t);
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

test("two independent profiles, privacy, scoring, recovery and reset",async t=>{
  const {send,join,restart} = await setup(t);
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
  const rescanned = await profile(jose,codigo);
  assert.equal(rescanned.contacto,pending.id);
  assert.equal(rescanned.destino,undefined);
  const state = await board();
  assert.equal(state.conexiones,1);
  assert.equal(state.participar,origin+"/registro");
  assert.equal(state.eventos.length,3);
  assert.deepEqual(state.ranking.map(p=>p.puesto),[1,2]);
  assert.doesNotMatch(JSON.stringify(state),/584121234567|session|codigo/);
  assert.equal(await post(ana,"gafete",{profesion:"Arte",interes:"Viajes",whatsapp:""}),200);
  assert.equal((await profile(jose)).contactos[0].whatsapp,undefined);
  await send("/api/control","",{accion:"reiniciar"},true);
  assert.equal((await board()).conexiones,0);
  assert.equal((await profile(ana)).codigo,codigo);
});

test("Vercel routes preserve QR codes and TV parameters",()=>{
  for (const [input,path] of [["/api/app?page=monitor","/monitor.html"],["/api/app?image=qr","/qr.png"],
    ["/api/app?action=perfil&c=123","/api/perfil"],["/api/estado?tv=1","/api/estado"]]) {
    assert.equal(originalUrl(origin+input).pathname,path);
  }
  assert.equal(originalUrl(origin+"/api/app?action=perfil&c=123").searchParams.get("c"),"123");
});

test("every configured rewrite maps to its original URL", async()=>{
  const { readFile } = await import("node:fs/promises");
  const config = JSON.parse(await readFile("vercel.json","utf8"));
  for (const {source,destination} of config.rewrites) {
    assert.equal(originalUrl(origin+destination).pathname,originalUrl(origin+source).pathname);
  }
});

test("missions count only new confirmations and stay under operator control", async t => {
  const { send, join, restart } = await setup(t);
  const details = { titulo:"Rompe el hielo", descripcion:"Conoce a alguien nuevo." };
  const activate = { accion:"activar-mision", meta:1, ...details };
  assert.equal((await send("/api/control", "", activate)).status, 401);
  const operate = action => send("/api/control", "", action, true);
  const profile = async cookie => (await send("/api/perfil", cookie)).json();
  const a = await join("Ana");
  assert.equal((await operate(activate)).status, 409);
  const b = await join("Bea");
  const c = await join("César");

  const connect = async (from, to) => {
    const target = await profile(to);
    assert.equal((await send("/api/participar", from, { accion:"solicitar", codigo:target.codigo })).status, 200);
    const [{id}] = (await profile(to)).recibidas;
    const confirm = { accion:"aceptar", id };
    assert.equal((await send("/api/participar", to, confirm)).status, 200);
    assert.equal((await send("/api/participar", to, confirm)).status, 409);
  };
  await connect(a, b);
  assert.equal((await operate({ ...activate, meta:0 })).status, 409);
  assert.equal((await operate({ ...activate, meta:2 })).status, 200);
  assert.deepEqual((await profile(a)).mision, { ...details, meta:2, avance:0 });
  await operate({ accion:"terminar-mision" });
  assert.equal((await operate(activate)).status, 200);
  assert.equal((await operate(activate)).status, 409);
  assert.deepEqual((await profile(a)).mision, { ...details, meta:1, avance:0 });
  restart();
  await connect(a, c);
  assert.deepEqual((await profile(a)).mision, { ...details, meta:1, avance:1 });
  assert.deepEqual((await profile(c)).mision, { ...details, meta:1, avance:1 });
  assert.deepEqual((await profile(b)).mision, { ...details, meta:1, avance:0 });
  const state = await (await send("/api/estado", "", undefined, true)).json();
  assert.deepEqual(state.mision, { ...details, meta:1, completaron:2 });
  await operate({ accion:"terminar-mision" });
  assert.equal((await profile(a)).mision, undefined);
  assert.equal((await profile(a)).count, 2);
  await operate(activate);
  assert.deepEqual((await profile(a)).mision, { ...details, meta:1, avance:0 });
  await operate({ accion:"reiniciar" });
  assert.equal((await profile(a)).mision, undefined);
});

test("profession missions require a matching confirmed contact at the time of connection", async t => {
  const { send, join } = await setup(t);
  const ana = await join("Ana");
  const bea = await join("Bea", "", "Asistente de abogado");
  const carla = await join("Carla", "", "ABÓGADA");
  const profile = async who => (await send("/api/perfil", who)).json();
  const post = (who, accion, details) => send("/api/participar", who, { accion, ...details });
  const activate = await send("/api/control", "", {
    accion:"activar-mision", meta:1, profesiones:"Abogado, Abogada"
  }, true);
  assert.equal(activate.status, 200);

  const connect = async who => {
    const { codigo } = await profile(ana);
    assert.equal((await post(who, "solicitar", { codigo })).status, 200);
    const [{id}] = (await profile(ana)).recibidas;
    assert.equal((await post(ana, "aceptar", { id })).status, 200);
  };
  await connect(bea);
  let mission = (await profile(ana)).mision;
  assert.equal(mission.avance, 1);
  assert.equal(mission.profesionCumplida, false);
  assert.equal(mission.cumplida, false);
  assert.equal((await post(bea, "gafete", { profesion:"Abogada", interes:"Viajes" })).status, 200);
  assert.equal((await profile(ana)).mision.cumplida, false);
  await connect(carla);
  assert.equal((await profile(ana)).mision.cumplida, true);
  assert.equal((await profile(carla)).mision.cumplida, false);
  assert.equal((await post(carla, "gafete", { profesion:"Ingeniería", interes:"Viajes" })).status, 200);
  const state = await (await send("/api/estado", "", undefined, true)).json();
  assert.equal(state.mision.completaron, 1);
});

test("only the operator can approve eligible participants in a manual mission", async t => {
  const { send, join, restart } = await setup(t);
  const attendee = await join("Ana");
  const lawyer = await join("Bea", "", "Abogada");
  const profile = async who => (await send("/api/perfil", who)).json();
  const operate = action => send("/api/control", "", action, true);
  const board = async () => (await send("/api/estado", "", undefined, true)).json();
  const activate = { accion:"activar-mision", meta:1, profesiones:"Abogada", manual:true };
  assert.equal((await operate(activate)).status, 200);
  const { inicio } = (await board()).mision;
  const approve = { accion:"aprobar-mision", inicio, participante:(await profile(attendee)).id };
  assert.equal((await operate(approve)).status, 409);

  const codigo = (await profile(lawyer)).codigo;
  assert.equal((await send("/api/participar", attendee, { accion:"solicitar", codigo })).status, 200);
  const [{id}] = (await profile(lawyer)).recibidas;
  assert.equal((await send("/api/participar", lawyer, { accion:"aceptar", id })).status, 200);
  const { mision } = await board();
  assert.equal(mision.completaron, 0);
  assert.deepEqual(mision.pendientes, [{ id:approve.participante, nombre:"Ana", coincidencias:["Bea"] }]);
  assert.equal((await profile(attendee)).mision.pendienteValidacion, true);
  assert.equal((await profile(attendee)).mision.cumplida, false);
  const tv = await (await send("/api/estado?tv=1", "", undefined, true)).json();
  assert.equal(tv.mision.pendientes, undefined);
  assert.equal((await send("/api/control", attendee, approve)).status, 401);
  assert.equal((await operate({ ...approve, inicio:inicio - 1 })).status, 409);

  assert.equal((await operate(approve)).status, 200);
  assert.equal((await operate(approve)).status, 409);
  restart();
  assert.equal((await profile(attendee)).mision.cumplida, true);
  assert.equal((await profile(attendee)).mision.pendienteValidacion, false);
  assert.equal((await board()).mision.completaron, 1);
  await operate({ accion:"terminar-mision" });
  await operate(activate);
  assert.equal((await board()).mision.completaron, 0);
  assert.deepEqual((await board()).mision.pendientes, []);
});

test("organizer sees new badge details before the first connection, including edits",async t=>{
  const {send,join}=await setup(t);
  const badges=async()=> (await send("/api/estado?registros=1","",undefined,true)).json();
  assert.equal((await send("/api/estado?registros=1")).status,401);
  assert.deepEqual((await badges()).ranking,[]);
  const cookie=await join("Ana","584121234567","Ingeniera");
  const [person]=(await badges()).ranking;
  assert.deepEqual(person,{id:1,name:"Ana",puesto:1,count:0,profesion:"Ingeniera",interes:"Viajes"});
  const change={accion:"gafete",profesion:"Diseñadora",interes:"Fotografía"};
  assert.equal((await send("/api/participar",cookie,change)).status,200);
  assert.equal((await badges()).ranking[0].profesion,change.profesion);
  for (const route of ["/api/estado","/api/estado?tv=1&registros=1"]) {
    assert.doesNotMatch(await (await send(route,"",undefined,true)).text(),/profesion|interes|whatsapp|session|codigo/);
  }
});
