import { expireReservations } from "../services/appointment.service.js";

let timer = null;
let running = false;

/**
 * Periodically releases expired slot holds so slots become bookable again
 * even when nobody is polling availability.
 */
export function startExpirySweeper(intervalMs = 30_000) {
  if (timer) return timer;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      const result = await expireReservations();
      if (result?.count > 0) {
        console.log(`[expiry] released ${result.count} expired slot reservation(s)`);
      }
    } catch (error) {
      console.error("[expiry] sweeper error:", error.message);
    } finally {
      running = false;
    }
  };
  timer = setInterval(tick, intervalMs);
  if (typeof timer.unref === "function") timer.unref();
  return timer;
}

export function stopExpirySweeper() {
  if (timer) {
    clearInterval(timer);
    timer = null;
  }
}
