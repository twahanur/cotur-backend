import { Server } from "http";
import app from "./app";
import { env } from "./config/env";
import { prisma } from "./config/prisma";

let server: Server | undefined;

async function bootstrap() {
  const port = Number(process.env.PORT || 3000);
  try {
    // Verify database connection on startup
    await prisma.$connect();
    console.log("🚀 Database connected successfully");
    server = app.listen(port, "0.0.0.0", async () => {
      console.log(`🚀 Application listening ${port} (env: ${env.NODE_ENV})`);
    });
  } catch (error) {
    console.error("❌ Failed to bootstrap application server:", error);
    process.exit(1);
  }
}

// Global process exception handlers
process.on("uncaughtException", (error) => {
  console.error("❌ Uncaught Exception:", error);
  process.exit(1);
});

process.on("unhandledRejection", (reason) => {
  console.error("❌ Unhandled Promise Rejection:", reason);
  if (server) {
    server.close(() => {
      process.exit(1);
    });
  } else {
    process.exit(1);
  }
});

bootstrap();
export default server;
