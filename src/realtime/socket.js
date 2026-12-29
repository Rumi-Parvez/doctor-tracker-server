import { Server } from "socket.io";
import { isAllowedOrigin } from "../config/cors.js";
import { loadUserFromToken } from "../middlewares/auth.js";
import { canAccessBranch } from "../middlewares/auth.js";

let io = null;

export function initSocket(httpServer) {
  io = new Server(httpServer, {
    cors: {
      origin(origin, callback) {
        if (isAllowedOrigin(origin)) return callback(null, true);
        return callback(new Error("Origin not allowed"));
      },
      credentials: true,
    },
  });

  io.use(async (socket, next) => {
    try {
      const token = socket.handshake.auth?.token || "";
      const user = await loadUserFromToken(token, { allowSocket: true });
      if (!user || user.status !== "ACTIVE") return next(new Error("Unauthorized"));
      socket.data.auth = {
        id: user.id,
        role: user.role,
        branchId: user.branchId ?? null,
        patientId: user.patient?.id ?? null,
        doctorId: user.doctor?.id ?? null,
        doctorBranchIds: user.doctor?.assignments?.map((a) => a.branchId) ?? [],
      };
      next();
    } catch {
      next(new Error("Unauthorized"));
    }
  });

  io.on("connection", (socket) => {
    const auth = socket.data.auth;
    socket.join(`user:${auth.id}`);
    if (auth.branchId) socket.join(`branch:${auth.branchId}`);
    if (auth.doctorId) socket.join(`doctor:${auth.doctorId}`);
    if (auth.patientId) socket.join(`patient:${auth.patientId}`);

    socket.on("queue:subscribe", ({ branchId, doctorId } = {}) => {
      if (branchId && (auth.role === "SUPER_ADMIN" || canAccessBranch(auth, branchId))) {
        socket.join(`queue:${branchId}${doctorId ? `:${doctorId}` : ""}`);
      } else if (branchId && auth.role === "PATIENT") {
        socket.join(`queue:${branchId}${doctorId ? `:${doctorId}` : ""}`);
      }
    });

    socket.on("queue:unsubscribe", ({ branchId, doctorId } = {}) => {
      socket.leave(`queue:${branchId}${doctorId ? `:${doctorId}` : ""}`);
    });
  });

  return io;
}

export function getIO() {
  return io;
}

export function emitToRoom(room, event, payload) {
  if (!io) return;
  io.to(room).emit(event, { ...payload, emittedAt: new Date().toISOString() });
}

export function emitQueueUpdate({ branchId, doctorId, patientUserId, queueDate, payload }) {
  const data = { branchId, doctorId, queueDate, ...payload };
  if (branchId) {
    emitToRoom(`branch:${branchId}`, "queue:updated", data);
    emitToRoom(`queue:${branchId}${doctorId ? `:${doctorId}` : ""}`, "queue:updated", data);
  }
  if (doctorId) emitToRoom(`doctor:${doctorId}`, "queue:updated", data);
  if (patientUserId) emitToRoom(`user:${patientUserId}`, "queue:updated", data);
}
