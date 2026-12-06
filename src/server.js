import app from "./app.js";
import { env } from "./config/env.js";
import { connectDatabase, disconnectDatabase } from "./config/database.js";
import { connectAuthDatabase, disconnectAuthDatabase } from "./auth/auth.js";

async function bootstrap() {
  try {
    await connectDatabase();
    await connectAuthDatabase();
    const server = app.listen(env.PORT, () => {
      console.log(`[api] Doctor Tracker API running on http://localhost:${env.PORT}`);
      console.log(`[api] Health check: http://localhost:${env.PORT}/health`);
    });

    const shutdown = async (signal) => {
      console.log(`[api] ${signal} received, shutting down...`);
      server.close(async () => {
        await disconnectAuthDatabase();
        await disconnectDatabase();
        process.exit(0);
      });
    };

    process.on("SIGINT", () => shutdown("SIGINT"));
    process.on("SIGTERM", () => shutdown("SIGTERM"));
  } catch (error) {
    console.error("[api] failed to start:", error);
    process.exit(1);
  }
}

if (!process.env.VERCEL) {
  bootstrap();
}

export default app;
