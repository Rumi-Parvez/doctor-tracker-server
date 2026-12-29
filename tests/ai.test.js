import test from "node:test";
import assert from "node:assert/strict";
import { getFaqsForRole, generateAiReply } from "../src/services/ai.service.js";

test("ai: returns role-specific FAQs for all supported roles", () => {
  const roles = [
    "PUBLIC",
    "PATIENT",
    "DOCTOR",
    "RECEPTIONIST",
    "LAB_TECHNICIAN",
    "LAB_REVIEWER",
    "ACCOUNTANT",
    "BRANCH_MANAGER",
    "SUPER_ADMIN",
  ];
  for (const role of roles) {
    const data = getFaqsForRole(role);
    assert.equal(data.role, role);
    assert.ok(Array.isArray(data.faqs) && data.faqs.length >= 2, `Expected FAQs for ${role}`);
    assert.ok(Array.isArray(data.quickPrompts) && data.quickPrompts.length >= 2, `Expected quick prompts for ${role}`);
  }
});

test("ai: generates well-formatted role-aware FAQ reply without crashing when DB is offline", async () => {
  const res = await generateAiReply({
    message: "How do I book a doctor appointment?",
    auth: null,
  });
  assert.equal(res.role, "PUBLIC");
  assert.ok(res.reply.includes("Book Appointment"));
  assert.ok(Array.isArray(res.actions) && res.actions.length >= 1);
  assert.ok(Array.isArray(res.suggestions) && res.suggestions.length >= 1);

  const docRes = await generateAiReply({
    message: "How do I manage my schedule and request leave?",
    auth: { id: "u1", role: "DOCTOR", fullName: "Dr. Test", doctorId: "d1" },
  });
  assert.equal(docRes.role, "DOCTOR");
  assert.ok(docRes.reply.includes("/doctor/schedule"));

  const revRes = await generateAiReply({
    message: "How do I approve or reject reports?",
    auth: { id: "u2", role: "LAB_REVIEWER", fullName: "Reviewer Test" },
  });
  assert.equal(revRes.role, "LAB_REVIEWER");
  assert.ok(revRes.reply.includes("/lab-reviewer/review"));
});
