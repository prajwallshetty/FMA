import "server-only";
import { connect } from "node:net";
import { env } from "@/lib/env";

// Optional virus scanner: a ClamAV (clamd) service reached over its own protocol.
export const scannerConfigured = () => Boolean(env("CLAMAV_HOST"));

function ask(parts: Uint8Array[], timeoutMs = 20_000): Promise<string> {
  return new Promise((resolve, reject) => {
    const socket = connect({ host: env("CLAMAV_HOST")!, port: Number(env("CLAMAV_PORT") ?? 3310) });
    let reply = "";
    const fail = (error: Error) => {
      socket.destroy();
      reject(error);
    };
    socket.setTimeout(timeoutMs, () => fail(new Error("The virus scanner did not answer in time.")));
    socket.on("error", fail);
    socket.on("data", (chunk) => (reply += chunk.toString("utf8")));
    socket.on("end", () => resolve(reply.replaceAll("\0", "").trim()));
    socket.on("connect", () => parts.forEach((part) => socket.write(part)));
  });
}

const length = (n: number) => {
  const b = Buffer.alloc(4);
  b.writeUInt32BE(n);
  return b;
};

/** "clean" or the name of what was found. Throws when the scanner cannot give an answer. */
export async function scanBytes(bytes: Uint8Array): Promise<"clean" | string> {
  const reply = await ask([Buffer.from("zINSTREAM\0"), length(bytes.length), bytes, length(0)]);
  if (reply === "stream: OK") return "clean";
  const found = /^stream: (.+) FOUND$/.exec(reply);
  if (found) return found[1];
  throw new Error(`The virus scanner answered: ${reply || "nothing"}`);
}

export const pingScanner = async () => (await ask([Buffer.from("zPING\0")], 5_000)) === "PONG";
