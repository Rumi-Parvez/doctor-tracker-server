import http from "node:http";
import app from "./app.js";
import { env } from "./config/env.js";
import { prisma } from "./config/prisma.js";
import { initSocket, getIO } from "./realtime/socket.js";
import { startExpirySweeper, stopExpirySweeper } from "./jobs/expiry.js";

const server = http.createServer(app);
initSocket(server);
startExpirySweeper(30_000);

server.listen(env.PORT, () => {
  console.log(`CareGuid API listening on http://localhost:${env.PORT}`);
  console.log(`Swagger UI: http://localhost:${env.PORT}/api-docs`);
  console.log(`Environment: ${env.NODE_ENV}`);
});

let shuttingDown = false;
async function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`\n[${signal}] shutting down...`);
  stopExpirySweeper();
  const io = getIO();
  if (io) io.close();
  server.close(async () => {
    try {
      await prisma.$disconnect();
    } finally {
      process.exit(0);
    }
  });
  setTimeout(() => process.exit(1), 10_000).unref();
}

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("unhandledRejection", (reason) => console.error("[unhandledRejection]", reason));
