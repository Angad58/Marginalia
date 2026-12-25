import type { IncomingMessage, ServerResponse } from "node:http";
import type { Plugin } from "vite";

type SseClient = ServerResponse;

function readJsonBody(req: IncomingMessage, maxBytes = 40 * 1024 * 1024): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    req.on("data", (chunk: Buffer) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new Error("Payload too large"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

function setCorsHeaders(res: ServerResponse) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");
}

/**
 * Dev-mode localhost clipper bridge on Vite's port (127.0.0.1:1420) so the Chrome Extension
 * can clip live tabs directly into the running Marginalia desk even before compiling Tauri.
 */
export function marginaliaClipBridgePlugin(): Plugin {
  const clients = new Set<SseClient>();

  const broadcast = (event: string, dataJson: string) => {
    const msg = `event: ${event}\ndata: ${dataJson}\n\n`;
    for (const client of clients) {
      try {
        client.write(msg);
      } catch {
        clients.delete(client);
      }
    }
  };

  return {
    name: "marginalia-clip-bridge",
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const url = req.url ?? "";
        if (!url.startsWith("/api/")) {
          next();
          return;
        }

        setCorsHeaders(res);

        if (req.method === "OPTIONS") {
          res.statusCode = 204;
          res.end();
          return;
        }

        if (req.method === "GET" && url === "/api/health") {
          res.setHeader("Content-Type", "application/json");
          res.end(JSON.stringify({ ok: true, app: "Marginalia", mode: "dev-bridge" }));
          return;
        }

        if (req.method === "GET" && url === "/api/clip/events") {
          res.writeHead(200, {
            "Content-Type": "text/event-stream",
            "Cache-Control": "no-cache",
            Connection: "keep-alive",
            "Access-Control-Allow-Origin": "*",
          });
          res.write(`event: ready\ndata: {"ok":true}\n\n`);
          clients.add(res);
          req.on("close", () => {
            clients.delete(res);
          });
          return;
        }

        if (req.method === "POST" && url === "/api/clip/status") {
          try {
            const raw = await readJsonBody(req, 64 * 1024);
            const compact = JSON.stringify(JSON.parse(raw));
            broadcast("clip-status", compact);
            res.setHeader("Content-Type", "application/json");
            res.end(JSON.stringify({ ok: true, deliveredToClients: clients.size }));
          } catch {
            res.statusCode = 400;
            res.setHeader("Content-Type", "application/json");
            res.end(JSON.stringify({ ok: false }));
          }
          return;
        }

        if (
          req.method === "POST" &&
          (url === "/api/clip/html" || url === "/api/clip/pdf" || url === "/api/clip/blocks")
        ) {
          try {
            const raw = await readJsonBody(req);
            // Compact to guaranteed single-line JSON so SSE frames never split on newlines
            const compact = JSON.stringify(JSON.parse(raw));
            const eventName =
              url === "/api/clip/pdf"
                ? "clip-pdf"
                : url === "/api/clip/blocks"
                  ? "clip-blocks"
                  : "clip-html";
            broadcast(eventName, compact);
            res.setHeader("Content-Type", "application/json");
            res.end(JSON.stringify({ ok: true, deliveredToClients: clients.size }));
          } catch (err) {
            res.statusCode = 400;
            res.setHeader("Content-Type", "application/json");
            res.end(
              JSON.stringify({
                ok: false,
                error: err instanceof Error ? err.message : "Invalid clip payload",
              }),
            );
          }
          return;
        }

        next();
      });
    },
  };
}
