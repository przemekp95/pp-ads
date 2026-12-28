// One framed append per private Unix socket. Region is bound to the receiver.
// This local drill's fault injector is controlled by the harness, not the wire.
import { createConnection, createServer } from "node:net";
import { once } from "node:events";

export async function link(path, witness) {
  const sockets = new Set();
  let fault;
  const server = createServer((socket) => {
    sockets.add(socket);
    socket.once("close", () => sockets.delete(socket));
    const injection = fault;
    fault = undefined;
    let frame = "";
    socket.setEncoding("utf8");
    socket.on("data", (chunk) => {
      frame += chunk;
      if (!frame.endsWith("\n")) return;
      socket.pause();
      const append = () => {
        try {
          const { epoch, row } = JSON.parse(frame);
          const inserted = witness.append(epoch, row);
          if (injection?.mode === "loseReply") socket.destroy();
          else socket.end(inserted ? "written" : "duplicate");
        } catch (error) {
          if (error.message === "fenced or inconsistent") socket.end("fenced");
          else socket.destroy();
        }
      };
      if (injection?.mode === "delay") injection.received(append);
      else append();
    });
  });
  server.listen(path);
  await once(server, "listening");
  async function request(epoch, row, injection) {
    if (fault) throw Error("Pending connection");
    fault = injection;
    const socket = createConnection(path);
    try {
      await once(socket, "connect");
      const payload = JSON.stringify({ epoch, row });
      if (injection.mode === "partial") socket.end(payload.slice(0, -1));
      else socket.write(`${payload}\n`);
      let reply = "";
      for await (const chunk of socket) reply += chunk.toString();
      if (reply === "fenced") throw Error("fenced");
      if (reply !== "written" && reply !== "duplicate")
        throw Error("unknown outcome");
      return reply === "written";
    } finally {
      socket.destroy();
    }
  }
  return {
    send: (epoch, row, mode) => request(epoch, row, { mode }),
    delay(epoch, row) {
      const gate = Promise.withResolvers();
      const response = request(epoch, row, {
        mode: "delay",
        received: gate.resolve,
      });
      return {
        received: Promise.race([gate.promise, response]),
        async resume() {
          const append = await gate.promise;
          append();
          return response;
        },
      };
    },
    async close() {
      for (const socket of sockets) socket.destroy();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}
