import { Router } from "express";
import { z } from "zod";
import { optionalAuth } from "../middlewares/auth.js";
import { validate } from "../middlewares/validate.js";
import { asyncHandler, sendSuccess } from "../utils/api-response.js";
import { generateAiReply, getFaqsForRole, streamAiReply } from "../services/ai.service.js";

const router = Router();

const chatSchema = z.object({
  message: z.string().trim().min(1, "Please enter a message").max(1500),
  history: z
    .array(
      z.object({
        role: z.enum(["user", "assistant"]),
        content: z.string().max(2000),
      })
    )
    .max(12)
    .optional()
    .default([]),
});

router.get(
  "/faqs",
  optionalAuth,
  asyncHandler(async (req, res) => {
    const role = req.auth?.role || "PUBLIC";
    return sendSuccess(res, {
      message: "AI FAQs loaded",
      data: getFaqsForRole(role),
    });
  })
);

router.post(
  "/chat",
  optionalAuth,
  validate({ body: chatSchema }),
  asyncHandler(async (req, res) => {
    const result = await generateAiReply({
      message: req.body.message,
      history: req.body.history,
      auth: req.auth || null,
    });
    return sendSuccess(res, {
      message: "AI response generated",
      data: result,
    });
  })
);

router.post(
  "/chat/stream",
  optionalAuth,
  validate({ body: chatSchema }),
  asyncHandler(async (req, res) => {
    res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
    res.setHeader("Cache-Control", "no-cache, no-transform");
    res.setHeader("Connection", "keep-alive");
    res.flushHeaders?.();

    const sendEvent = (event, payload) => {
      res.write(`event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`);
    };

    try {
      await streamAiReply({
        message: req.body.message,
        history: req.body.history,
        auth: req.auth || null,
        onChunk: (chunk) => sendEvent("delta", { text: chunk }),
        onMeta: (meta) => sendEvent("meta", meta),
      });
      sendEvent("done", { ok: true });
    } catch {
      sendEvent("error", { message: "Unable to stream AI response" });
    } finally {
      res.end();
    }
  })
);

export default router;
