#!/usr/bin/env node
import { createMcpServer, invalidRequest, MAX_LINE_BYTES, SERVER_INFO } from "./server.mjs";

process.stdout.on("error", error => {
  if (error.code === "EPIPE") process.exit(0);
  throw error;
});

function write(response) {
  const { stdout } = process;
  if (stdout.destroyed || stdout.write(JSON.stringify(response) + "\n")) return;
  return new Promise(resolve => {
    function done() {
      stdout.off("drain", done).off("close", done).off("error", done);
      resolve();
    }
    stdout.once("drain", done).once("close", done).once("error", done);
  });
}

const args = process.argv.slice(2);
if (args.includes("--version") || args.includes("-v")) {
  console.log(SERVER_INFO.version);
} else if (args.includes("--help") || args.includes("-h")) {
  console.log(`Usage: flyoon-mcp [--help | --version]

Start the read-only Flyoon MCP server over stdin/stdout.
  -h, --help     Show this help
  -v, --version  Print the version`);
} else {
  let server;
  try {
    server = createMcpServer();
  } catch (error) {
    console.error(error.message);
    process.exit(2);
  }
  const active = new Set();
  let writes = Promise.resolve();
  const line = Buffer.allocUnsafe(MAX_LINE_BYTES + 1); // Allow a CR before LF.
  let length = 0;

  async function dispatch() {
    if (length > 0 && line[length - 1] === 0x0d) length--;
    const reply = length < 0 ? invalidRequest() : server.handleLine(line.toString("utf8", 0, length));
    length = 0;
    const task = Promise.resolve(reply).then(response => {
      if (response === null) return;
      writes = writes.then(() => write(response));
      return writes;
    }).finally(() => active.delete(task));
    active.add(task);
    if (active.size >= 16) await Promise.race(active);
  }

  for await (const chunk of process.stdin) {
    let start = 0;
    while (start < chunk.length) {
      const lf = chunk.indexOf(0x0a, start);
      const end = lf < 0 ? chunk.length : lf;
      if (length >= 0 && end > start) {
        const size = length + (end - start);
        if (size <= MAX_LINE_BYTES || (size === line.length && chunk[end - 1] === 0x0d)) {
          chunk.copy(line, length, start, end);
          length = size;
        } else {
          length = -1; // Discard through the next LF or EOF.
        }
      }
      if (lf < 0) break;
      await dispatch();
      start = lf + 1;
    }
  }
  if (length !== 0) await dispatch();
  await Promise.all(active);
}
