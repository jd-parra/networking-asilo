import { DurableObject } from "cloudflare:workers";
import { EventStore } from "./event.js";
import { handleEvent, route } from "./router.js";

export class NetworkingEvent extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.store = new EventStore(ctx.storage.sql);
  }

  fetch(request) {
    return handleEvent(request, this.store, this.ctx);
  }

  webSocketMessage(socket) {
    socket.close(1008, "Solo se reciben avisos.");
  }
  webSocketClose(socket, code, reason) {
    socket.close(code, reason);
  }
}

export default { fetch: route };
