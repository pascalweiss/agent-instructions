/*
 * A model endpoint that records every request and refuses it. What a CLI sends is stronger
 * evidence than what it reports having (`docs/PROVIDERS.md`, "Eighth round, 2026-10-12:
 * every path against current versions"), and a refusal ends the run without a model.
 */

import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

import { textIn } from "./processes.ts";

export interface Endpoint {
  readonly url: string;
  /** The text of every request recorded so far, each as one string. */
  readonly requests: () => string[];
  readonly close: () => Promise<void>;
}

/** Listens on the loopback interface only; `models` answers a request for the catalog. */
export async function recordingEndpoint(models: unknown = {}): Promise<Endpoint> {
  const recorded: string[] = [];
  const server = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => {
      response.setHeader("content-type", "application/json");
      if (request.method === "GET") {
        response.end(JSON.stringify(models));
        return;
      }
      const body = Buffer.concat(chunks).toString("utf8");
      try {
        recorded.push(textIn(JSON.parse(body)));
      } catch {
        recorded.push(body);
      }
      response.statusCode = 400;
      response.end(JSON.stringify({ error: { code: 400, message: "recorded by the probe", status: "INVALID_ARGUMENT" } }));
    });
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    requests: () => [...recorded],
    close: () =>
      new Promise((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}
