import mongoose from "mongoose";
import { env } from "./env.js";

let connectionPromise = globalThis.__dtMongoosePromise || null;

export async function connectDatabase() {
  if (mongoose.connection.readyState === 1) {
    return mongoose.connection;
  }

  if (!connectionPromise) {
    mongoose.set("strictQuery", true);
    connectionPromise = mongoose
      .connect(env.MONGODB_URI, {
        dbName: env.MONGODB_DB,
        serverSelectionTimeoutMS: 15000,
        maxPoolSize: 10,
      })
      .then((instance) => {
        console.log(`[db] connected to ${instance.connection.name}`);
        return instance.connection;
      })
      .catch((error) => {
        connectionPromise = null;
        globalThis.__dtMongoosePromise = null;
        throw error;
      });
    globalThis.__dtMongoosePromise = connectionPromise;
  }

  return connectionPromise;
}

export async function disconnectDatabase() {
  connectionPromise = null;
  globalThis.__dtMongoosePromise = null;
  if (mongoose.connection.readyState !== 0) {
    await mongoose.disconnect();
  }
}
