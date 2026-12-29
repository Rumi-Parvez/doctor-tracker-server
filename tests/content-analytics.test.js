import test from "node:test";
import assert from "node:assert/strict";
import request from "supertest";
import { setup, login, as, EMAILS, addDays } from "./helpers.js";

test("public discovery: organization, branches, specializations, doctors, categories, articles and follows", async () => {
  const { app, data } = await setup();
  const admin = await login(app, EMAILS.admin);
  const manager = await login(app, EMAILS.manager);
  const doctorAyesha = await login(app, EMAILS.doctor);
  const doctorNusrat = await login(app, EMAILS.doctorNusrat);
  const doctorSadia = await login(app, "dr.sadia.islam@careguid.com");
  const rahim = await login(app, EMAILS.patient);

  // Organization + branches.
  const org = await request(app).get("/api/v1/public/organization");
  assert.equal(org.status, 200);
  assert.equal(org.body.data.name, "CareGuid Healthcare & Diagnostic Center");
  assert.equal(org.body.data.currency, "BDT");
  assert.equal(org.body.data.timezone, "Asia/Dhaka");
  assert.equal(org.body.data.branches.length, 3);
  assert.ok(org.body.data.branches.every((b) => b.isActive && b.organizationId === org.body.data.id));

  const branches = await request(app).get("/api/v1/branches");
  assert.equal(branches.status, 200);
  assert.deepEqual(branches.body.data.map((b) => b.name), ["Chattogram", "Dhanmondi", "Gulshan"]);
  assert.equal(branches.body.data[0].organization.name, "CareGuid Healthcare & Diagnostic Center");

  // Specializations with live doctor counts.
  const specs = await request(app).get("/api/v1/public/specializations");
  assert.equal(specs.status, 200);
  assert.equal(specs.body.data.length, 8);
  assert.equal(specs.body.data.reduce((sum, s) => sum + s.doctorCount, 0), 8);
  const cardiology = specs.body.data.find((s) => s.slug === "cardiology");
  assert.equal(cardiology.doctorCount, 1);
  assert.equal(cardiology._count, undefined);

  // Public doctor directory.
  const all = await request(app).get("/api/v1/doctors");
  assert.equal(all.status, 200);
  assert.equal(all.body.data.length, 8);
  assert.equal(all.body.meta.total, 8);
  assert.equal(all.body.data[0].user.fullName, "Rahman Kabir", "most experienced doctor first");
  assert.equal(all.body.data[0].assignments.length, 2);
  assert.ok(all.body.data.every((d) => typeof d.consultationFee === "number" && d.user.passwordHash === undefined));
  assert.ok(all.body.data.every((d) => d.assignments.every((a) => a.branch?.name)));

  const cardio = await request(app).get("/api/v1/doctors").query({ specialization: "cardiology" });
  assert.equal(cardio.body.data.length, 1);
  assert.equal(cardio.body.data[0].user.fullName, "Rahman Kabir");
  const gul = await request(app).get("/api/v1/doctors").query({ branchId: data.branches.gul.id });
  assert.equal(gul.body.data.length, 5);
  assert.ok(gul.body.data.every((d) => d.assignments.some((a) => a.branchId === data.branches.gul.id)));
  const derm = await request(app).get("/api/v1/doctors").query({ search: "dermatology" });
  assert.deepEqual(derm.body.data.map((d) => d.user.fullName), ["Nusrat Jahan"]);
  const paged = await request(app).get("/api/v1/doctors").query({ page: 2, limit: 3 });
  assert.equal(paged.body.data.length, 3);
  assert.equal(paged.body.meta.totalPages, 3);
  assert.equal(paged.body.meta.hasNextPage, true);
  assert.equal(paged.body.meta.hasPreviousPage, true);

  // Doctor detail includes assignments and active schedules.
  const detail = await request(app).get(`/api/v1/doctors/${data.doctors.ayesha.doctor.id}`);
  assert.equal(detail.status, 200);
  assert.equal(detail.body.data.assignments.length, 2);
  const dhkAssignment = detail.body.data.assignments.find((a) => a.branchId === data.branches.dhk.id);
  assert.equal(dhkAssignment.consultationFee, 800);
  assert.equal(detail.body.data.schedules.length, 17);
  assert.ok(detail.body.data.schedules.every((s) => s.branch?.name));
  assert.equal((await request(app).get("/api/v1/doctors/00000000-0000-4000-8000-000000000000")).status, 404);

  // Categories (active only, with published-article counts).
  const categories = await request(app).get("/api/v1/categories");
  assert.equal(categories.status, 200);
  assert.equal(categories.body.data.length, 6);
  const bySlug = Object.fromEntries(categories.body.data.map((c) => [c.slug, c]));
  assert.equal(bySlug["heart-health"].articleCount, 1);
  assert.equal(bySlug["general-wellness"].articleCount, 0);

  // Public articles: only published, newest first, filterable and searchable.
  const articles = await request(app).get("/api/v1/articles");
  assert.equal(articles.status, 200);
  assert.equal(articles.body.data.length, 4);
  assert.equal(articles.body.meta.total, 4);
  assert.deepEqual(articles.body.data.map((a) => a.slug), [
    "a-parents-guide-to-childhood-fever",
    "when-should-you-see-a-dermatologist-about-a-rash",
    "understanding-your-blood-sugar-report",
    "7-everyday-habits-for-a-healthier-heart",
  ]);
  assert.ok(articles.body.data.every((a) => a.status === "PUBLISHED" && a.author.fullName && a.category.name));
  const byCat = await request(app).get("/api/v1/articles").query({ category: "diabetes-care" });
  assert.deepEqual(byCat.body.data.map((a) => a.slug), ["understanding-your-blood-sugar-report"]);
  const byCatId = await request(app).get("/api/v1/articles").query({ categoryId: data.categories["skin-care"].id });
  assert.deepEqual(byCatId.body.data.map((a) => a.slug), ["when-should-you-see-a-dermatologist-about-a-rash"]);
  const search = await request(app).get("/api/v1/articles").query({ search: "fever" });
  assert.deepEqual(search.body.data.map((a) => a.slug), [
    "a-parents-guide-to-childhood-fever",
    "when-should-you-see-a-dermatologist-about-a-rash",
  ], "matches title and body content, newest first");
  const titleSearch = await request(app).get("/api/v1/articles").query({ search: "Childhood Fever" });
  assert.deepEqual(titleSearch.body.data.map((a) => a.slug), ["a-parents-guide-to-childhood-fever"]);
  const artPaged = await request(app).get("/api/v1/articles").query({ limit: 2, page: 2 });
  assert.equal(artPaged.body.data.length, 2);
  assert.equal(artPaged.body.meta.totalPages, 2);

  const published = await request(app).get("/api/v1/articles/understanding-your-blood-sugar-report");
  assert.equal(published.status, 200);
  assert.equal(published.body.data.author.fullName, "Ayesha Rahman");
  assert.equal(published.body.data.category.slug, "diabetes-care");
  assert.equal((await request(app).get("/api/v1/articles/no-such-article")).status, 404);

  // Unpublished articles are hidden from the public and patients, but previewable by their author and moderators.
  const draftSlug = "winter-skin-care-simple-daily-routine";
  const submittedSlug = "pcos-and-irregular-periods";
  for (const slug of [draftSlug, submittedSlug]) {
    assert.equal((await request(app).get(`/api/v1/articles/${slug}`)).status, 404);
    assert.equal((await as(app, rahim).get(`/api/v1/articles/${slug}`)).status, 404);
  }
  assert.equal((await as(app, doctorNusrat).get(`/api/v1/articles/${draftSlug}`)).status, 200);
  assert.equal((await as(app, doctorAyesha).get(`/api/v1/articles/${draftSlug}`)).status, 404);
  assert.equal((await as(app, doctorSadia).get(`/api/v1/articles/${submittedSlug}`)).status, 200);
  assert.equal((await as(app, doctorAyesha).get(`/api/v1/articles/${submittedSlug}`)).status, 404);
  assert.equal((await as(app, admin).get(`/api/v1/articles/${submittedSlug}`)).status, 200);
  assert.equal((await as(app, manager).get(`/api/v1/articles/${draftSlug}`)).status, 200);
  // Previewing by UUID works too.
  assert.equal((await as(app, doctorSadia).get(`/api/v1/articles/${data.articles.pcos.id}`)).status, 200);
  assert.equal((await request(app).get(`/api/v1/articles/${data.articles.pcos.id}`)).status, 404);

  // Follow / unfollow doctors (patients only, idempotent).
  const ayeshaId = data.doctors.ayesha.doctor.id;
  const kabirId = data.doctors.kabir.doctor.id;
  assert.equal((await request(app).post(`/api/v1/doctors/${ayeshaId}/follow`)).status, 401);
  assert.equal((await as(app, doctorAyesha).post(`/api/v1/doctors/${kabirId}/follow`)).status, 403);
  assert.equal((await as(app, rahim).get(`/api/v1/doctors/${ayeshaId}/follow-status`)).body.data.following, true, "seeded follow");
  assert.equal((await as(app, rahim).get(`/api/v1/doctors/${kabirId}/follow-status`)).body.data.following, false);
  const followed = await as(app, rahim).post(`/api/v1/doctors/${kabirId}/follow`);
  assert.equal(followed.status, 200);
  assert.equal(followed.body.data.following, true);
  const followedAgain = await as(app, rahim).post(`/api/v1/doctors/${kabirId}/follow`);
  assert.equal(followedAgain.status, 200);
  assert.equal((await as(app, rahim).get(`/api/v1/doctors/${kabirId}/follow-status`)).body.data.following, true);
  const unfollowed = await as(app, rahim).delete(`/api/v1/doctors/${kabirId}/follow`);
  assert.equal(unfollowed.status, 200);
  assert.equal(unfollowed.body.data.following, false);
  assert.equal((await as(app, rahim).delete(`/api/v1/doctors/${kabirId}/follow`)).status, 200, "unfollow is idempotent");
  assert.equal((await as(app, rahim).get(`/api/v1/doctors/${kabirId}/follow-status`)).body.data.following, false);
  assert.equal((await as(app, rahim).post("/api/v1/doctors/00000000-0000-4000-8000-000000000000/follow")).status, 404);
  assert.equal((await request(app).get("/api/v1/does-not-exist")).status, 404);
});

test("articles: doctor authoring, moderation workflow, preview rules, categories and notifications", async () => {
  const { app, prisma, data } = await setup();
  const doctorNusrat = await login(app, EMAILS.doctorNusrat);
  const doctorAyesha = await login(app, EMAILS.doctor);
  const doctorSadia = await login(app, "dr.sadia.islam@careguid.com");
  const admin = await login(app, EMAILS.admin);
  const manager = await login(app, EMAILS.manager);
  const reception = await login(app, EMAILS.reception);
  const patient = await login(app, EMAILS.patient);
  const generalCat = data.categories["general-wellness"].id;
  const skinCat = data.categories["skin-care"].id;

  // Authoring guard: only roles with articles.author can create (admin, manager, doctor).
  const draftBody = {
    title: "Managing Seasonal Allergies in Dhaka",
    content: "Seasonal allergies flare when pollen counts rise. Here is how to recognise triggers and manage symptoms safely at home.",
    categoryId: generalCat,
  };
  assert.equal((await request(app).post("/api/v1/articles").send(draftBody)).status, 401);
  assert.equal((await as(app, reception).post("/api/v1/articles").send(draftBody)).status, 403);
  assert.equal((await as(app, patient).post("/api/v1/articles").send(draftBody)).status, 403);
  assert.equal((await as(app, manager).post("/api/v1/articles").send(draftBody)).status, 403, "branch managers moderate content but cannot author articles");

  // Validation.
  const badBodies = [
    { ...draftBody, title: "Hi" },
    { ...draftBody, content: "Too short" },
    { ...draftBody, categoryId: undefined },
    { ...draftBody, categoryId: "00000000-0000-4000-8000-000000000000" },
    { ...draftBody, categoryId: "not-a-uuid" },
  ];
  for (const body of badBodies) {
    assert.equal((await as(app, doctorAyesha).post("/api/v1/articles").send(body)).status, 422, JSON.stringify(body).slice(0, 80));
  }

  // Doctor creates a draft.
  const created = await as(app, doctorAyesha).post("/api/v1/articles").send(draftBody);
  assert.equal(created.status, 201);
  const article = created.body.data;
  assert.equal(article.status, "DRAFT");
  assert.equal(article.slug, "managing-seasonal-allergies-in-dhaka");
  assert.equal(article.author.fullName, "Ayesha Rahman");
  assert.equal(article.author.id, data.doctors.ayesha.user.id);
  assert.equal(article.excerpt.startsWith("Seasonal allergies flare"), true, "excerpt falls back to content");
  assert.equal(article.publishedAt, null);
  assert.ok(await prisma.auditLog.findFirst({ where: { action: "ARTICLE_CREATED", resourceId: article.id } }));
  assert.equal((await request(app).get("/api/v1/articles").query({ search: "Seasonal Allergies" })).body.meta.total, 0, "drafts are not public");
  assert.equal((await request(app).get(`/api/v1/articles/${article.slug}`)).status, 404);

  // The same title by another doctor gets a unique slug.
  const dupTitle = await as(app, doctorNusrat).post("/api/v1/articles").send({ ...draftBody, title: "Managing Seasonal Allergies in Dhaka" });
  assert.equal(dupTitle.status, 201);
  assert.equal(dupTitle.body.data.slug, "managing-seasonal-allergies-in-dhaka-2");
  assert.equal(dupTitle.body.data.author.id, data.doctors.nusrat.user.id);
  // Branch managers can moderate any article but cannot edit articles they do not own.
  assert.equal((await as(app, manager).patch(`/api/v1/articles/${dupTitle.body.data.id}`).send({ title: "Manager rewrite" })).status, 403);
  assert.equal((await as(app, manager).delete(`/api/v1/articles/${dupTitle.body.data.id}`)).status, 403);

  // Edit own draft: title regenerates slug, category can change; other doctors and non-authors are refused.
  const edited = await as(app, doctorAyesha).patch(`/api/v1/articles/${article.id}`).send({ title: "Seasonal Allergies: A Practical Guide", categoryId: skinCat, excerpt: "Practical steps for seasonal allergies." });
  assert.equal(edited.status, 200);
  assert.equal(edited.body.data.slug, "seasonal-allergies-a-practical-guide");
  assert.equal(edited.body.data.categoryId, skinCat);
  assert.equal(edited.body.data.excerpt, "Practical steps for seasonal allergies.");
  assert.equal(edited.body.data.status, "DRAFT", "status cannot be smuggled through PATCH");
  assert.equal((await as(app, doctorNusrat).patch(`/api/v1/articles/${article.id}`).send({ title: "Hijacked title" })).status, 403);
  assert.equal((await as(app, doctorNusrat).delete(`/api/v1/articles/${article.id}`)).status, 403);
  assert.equal((await as(app, reception).patch(`/api/v1/articles/${article.id}`).send({ title: "Hijacked title" })).status, 403);
  assert.equal((await as(app, manager).patch(`/api/v1/articles/${article.id}`).send({ title: "Manager edit" })).status, 403, "managers moderate but do not edit others' articles");
  assert.equal((await as(app, doctorAyesha).patch(`/api/v1/articles/${article.id}`).send({ categoryId: "00000000-0000-4000-8000-000000000000" })).status, 422);
  assert.equal((await as(app, doctorAyesha).patch("/api/v1/articles/00000000-0000-4000-8000-000000000000").send({ title: "Missing article" })).status, 404);
  // The doctor management listing only shows the doctor's own articles.
  const ayeshaManage = await as(app, doctorAyesha).get("/api/v1/articles/manage/all");
  assert.ok(ayeshaManage.body.data.every((a) => a.authorId === data.doctors.ayesha.user.id));
  assert.ok(ayeshaManage.body.data.some((a) => a.id === article.id));
  const adminManage = await as(app, admin).get("/api/v1/articles/manage/all").query({ status: "SUBMITTED" });
  assert.deepEqual(adminManage.body.data.map((a) => a.slug), ["pcos-and-irregular-periods"]);
  assert.equal((await as(app, reception).get("/api/v1/articles/manage/all")).status, 403);
  assert.equal((await as(app, patient).get("/api/v1/articles/manage/all")).status, 403);

  // Submit → SUBMITTED; only the author can submit, and only from DRAFT/REJECTED.
  assert.equal((await as(app, doctorNusrat).post(`/api/v1/articles/${article.id}/submit`).send({})).status, 403);
  const submitted = await as(app, doctorAyesha).post(`/api/v1/articles/${article.id}/submit`).send({});
  assert.equal(submitted.status, 200);
  assert.equal(submitted.body.data.status, "SUBMITTED");
  assert.ok(submitted.body.data.submittedAt);
  assert.equal((await as(app, doctorAyesha).post(`/api/v1/articles/${article.id}/submit`).send({})).status, 409);
  assert.equal((await as(app, doctorAyesha).patch(`/api/v1/articles/${article.id}`).send({ title: "Edit while in review" })).status, 403);
  assert.equal((await as(app, doctorAyesha).delete(`/api/v1/articles/${article.id}`)).status, 403);
  assert.equal((await request(app).get(`/api/v1/articles/${article.slug}`)).status, 404);

  // Only moderators (admin / branch manager) approve or reject.
  assert.equal((await as(app, doctorAyesha).post(`/api/v1/articles/${article.id}/approve`).send({})).status, 403);
  assert.equal((await as(app, doctorNusrat).post(`/api/v1/articles/${article.id}/approve`).send({})).status, 403);
  assert.equal((await as(app, reception).post(`/api/v1/articles/${article.id}/approve`).send({})).status, 403);
  assert.equal((await as(app, patient).post(`/api/v1/articles/${article.id}/approve`).send({})).status, 403);
  assert.equal((await as(app, manager).post(`/api/v1/articles/${article.id}/approve`).send({})).status, 200);
  const approved = await as(app, manager).post(`/api/v1/articles/${article.id}/approve`).send({});
  assert.equal(approved.status, 409, "cannot approve twice");
  const publishedRow = await prisma.article.findUnique({ where: { id: article.id } });
  assert.equal(publishedRow.status, "PUBLISHED");
  assert.ok(publishedRow.publishedAt);
  assert.ok(await prisma.notification.findFirst({ where: { userId: data.doctors.ayesha.user.id, title: "Article approved", resourceId: article.id } }));
  assert.ok(await prisma.auditLog.findFirst({ where: { action: "ARTICLE_APPROVED", resourceId: article.id } }));
  const publicNow = await request(app).get("/api/v1/articles").query({ search: "Seasonal Allergies" });
  assert.equal(publicNow.body.meta.total, 1);
  assert.equal(publicNow.body.data[0].id, article.id);
  assert.equal((await request(app).get(`/api/v1/articles/${edited.body.data.slug}`)).status, 200);
  assert.equal((await request(app).get(`/api/v1/articles/${article.slug}`)).status, 404, "old slug is released after the title change");

  // Published articles cannot be edited by their doctor author; a super admin can still edit.
  assert.equal((await as(app, doctorAyesha).patch(`/api/v1/articles/${article.id}`).send({ title: "Sneaky edit" })).status, 403);
  const adminEdit = await as(app, admin).patch(`/api/v1/articles/${article.id}`).send({ excerpt: "Updated by admin." });
  assert.equal(adminEdit.status, 200);
  assert.equal(adminEdit.body.data.excerpt, "Updated by admin.");
  assert.equal((await as(app, admin).post(`/api/v1/articles/${article.id}/approve`).send({})).status, 409);
  assert.equal((await as(app, manager).post(`/api/v1/articles/${data.articles.heart.id}/reject`).send({ reason: "Not under review" })).status, 409);

  // Reject the seeded submitted article (PCOS, authored by Dr. Sadia): reason required, author notified.
  const pcos = data.articles.pcos;
  assert.equal((await as(app, doctorSadia).post(`/api/v1/articles/${pcos.id}/reject`).send({ reason: "Nope" })).status, 403);
  assert.equal((await as(app, admin).post(`/api/v1/articles/${pcos.id}/reject`).send({})).status, 422);
  assert.equal((await as(app, admin).post(`/api/v1/articles/${pcos.id}/reject`).send({ reason: "x" })).status, 422);
  const rejected = await as(app, admin).post(`/api/v1/articles/${pcos.id}/reject`).send({ reason: "Please add references and a diagnosis section." });
  assert.equal(rejected.status, 200);
  assert.equal(rejected.body.data.status, "REJECTED");
  assert.equal(rejected.body.data.rejectionReason, "Please add references and a diagnosis section.");
  assert.ok(await prisma.notification.findFirst({ where: { userId: data.doctors.sadia.user.id, title: "Article needs changes", resourceId: pcos.id } }));
  assert.ok(await prisma.auditLog.findFirst({ where: { action: "ARTICLE_REJECTED", resourceId: pcos.id } }));
  assert.equal((await as(app, admin).post(`/api/v1/articles/${pcos.id}/approve`).send({})).status, 409);

  // Author revises a rejected article, resubmits, and it gets approved.
  const revised = await as(app, doctorSadia).patch(`/api/v1/articles/${pcos.id}`).send({ content: `${pcos.content}\n\n## References\nSee your gynaecologist for individualised assessment.` });
  assert.equal(revised.status, 200);
  assert.equal(revised.body.data.status, "REJECTED", "rejected articles stay rejected until resubmitted");
  const resubmitted = await as(app, doctorSadia).post(`/api/v1/articles/${pcos.id}/submit`).send({});
  assert.equal(resubmitted.status, 200);
  assert.equal(resubmitted.body.data.status, "SUBMITTED");
  assert.equal(resubmitted.body.data.rejectionReason, "");
  assert.equal((await as(app, admin).post(`/api/v1/articles/${pcos.id}/approve`).send({})).status, 200);
  assert.equal((await request(app).get("/api/v1/articles").query({ category: "womens-health" })).body.meta.total, 1);

  // Unpublish → back to DRAFT and hidden; only moderators can unpublish; draft edits by author allowed again.
  assert.equal((await as(app, doctorSadia).post(`/api/v1/articles/${pcos.id}/unpublish`).send({})).status, 403);
  const unpublished = await as(app, manager).post(`/api/v1/articles/${pcos.id}/unpublish`).send({});
  assert.equal(unpublished.status, 200);
  assert.equal(unpublished.body.data.status, "DRAFT");
  assert.equal(unpublished.body.data.publishedAt, null);
  assert.equal((await request(app).get(`/api/v1/articles/${pcos.slug}`)).status, 404);
  assert.equal((await as(app, manager).post(`/api/v1/articles/${pcos.id}/unpublish`).send({})).status, 409);
  assert.ok(await prisma.auditLog.findFirst({ where: { action: "ARTICLE_UNPUBLISHED", resourceId: pcos.id } }));
  assert.equal((await as(app, doctorSadia).patch(`/api/v1/articles/${pcos.id}`).send({ excerpt: "Revised excerpt for PCOS guide." })).status, 200);
  // The author can delete their own draft.
  assert.equal((await as(app, doctorSadia).delete(`/api/v1/articles/${pcos.id}`)).status, 200);
  assert.equal((await as(app, doctorSadia).delete(`/api/v1/articles/${pcos.id}`)).status, 404);
  assert.equal((await request(app).get("/api/v1/articles").query({ category: "womens-health" })).body.meta.total, 0);

  // Super admin can unpublish and delete any article (published or not).
  assert.equal((await as(app, admin).post(`/api/v1/articles/${article.id}/unpublish`).send({})).status, 200);
  assert.equal((await as(app, admin).delete(`/api/v1/articles/${article.id}`)).status, 200);
  assert.equal((await as(app, admin).delete(`/api/v1/articles/${article.id}`)).status, 404);
  assert.ok(await prisma.auditLog.findFirst({ where: { action: "ARTICLE_DELETED", resourceId: article.id } }));

  // Categories: managers/admins manage them; slugs are unique; inactive categories drop out of public lists.
  assert.equal((await as(app, reception).post("/api/v1/categories").send({ name: "Nutrition" })).status, 403);
  assert.equal((await as(app, doctorAyesha).post("/api/v1/categories").send({ name: "Nutrition" })).status, 403);
  assert.equal((await as(app, manager).post("/api/v1/categories").send({ name: "N" })).status, 422);
  const newCat = await as(app, manager).post("/api/v1/categories").send({ name: "Nutrition & Diet", description: "Food and health" });
  assert.equal(newCat.status, 201);
  const nutrition = newCat.body.data;
  assert.equal(nutrition.slug, "nutrition-diet");
  assert.ok(await prisma.auditLog.findFirst({ where: { action: "CATEGORY_CREATED", resourceId: nutrition.id } }));
  const dupCat = await as(app, manager).post("/api/v1/categories").send({ name: "Nutrition & Diet" });
  assert.equal(dupCat.status, 409, "category names are unique");
  assert.equal((await request(app).get("/api/v1/categories")).body.data.length, 7, "6 seeded + 1 new active category");
  const patchedCat = await as(app, admin).patch(`/api/v1/categories/${nutrition.id}`).send({ name: "Nutrition Hub", isActive: false });
  assert.equal(patchedCat.status, 200);
  assert.equal(patchedCat.body.data.slug, "nutrition-hub");
  assert.equal(patchedCat.body.data.isActive, false);
  const publicCats = await request(app).get("/api/v1/categories");
  assert.ok(!publicCats.body.data.some((c) => c.id === nutrition.id));
  assert.equal(publicCats.body.data.length, 6, "only active categories remain public");
  const managerCats = await as(app, manager).get("/api/v1/categories").query({ all: "true" });
  assert.ok(managerCats.body.data.some((c) => c.id === nutrition.id && c.isActive === false));
  const patientCats = await as(app, patient).get("/api/v1/categories").query({ all: "true" });
  assert.ok(!patientCats.body.data.some((c) => c.id === nutrition.id), "patients cannot list inactive categories even with all=true");
  // Inactive categories cannot be used for new articles.
  const inactiveUse = await as(app, doctorAyesha).post("/api/v1/articles").send({ title: "Cooking Light at Home", content: "A long enough body of content for the new article about healthy cooking at home.", categoryId: nutrition.id });
  assert.equal(inactiveUse.status, 422);
  assert.equal((await as(app, admin).patch("/api/v1/categories/00000000-0000-4000-8000-000000000000").send({ name: "Missing" })).status, 404);
  assert.equal((await as(app, reception).patch(`/api/v1/categories/${nutrition.id}`).send({ name: "Nope" })).status, 403);
});

test("notifications: inbox scoping, unread counts, read/read-all and ownership", async () => {
  const { app, prisma, data } = await setup();
  const rahim = await login(app, EMAILS.patient);
  const fatema = await login(app, EMAILS.patientFatema);

  assert.equal((await request(app).get("/api/v1/notifications")).status, 401);
  assert.equal((await request(app).post("/api/v1/notifications/read-all")).status, 401);

  const rahimInbox = await as(app, rahim).get("/api/v1/notifications");
  assert.equal(rahimInbox.status, 200);
  assert.equal(rahimInbox.body.meta.total, 3);
  assert.equal(rahimInbox.body.meta.unreadCount, 2);
  assert.equal(rahimInbox.body.data.length, 3);
  assert.deepEqual(
    rahimInbox.body.data.map((n) => n.title).sort(),
    ["Appointment confirmed", "Medical report published", "Welcome to CareGuid"]
  );
  const inboxTimes = rahimInbox.body.data.map((n) => new Date(n.createdAt).getTime());
  assert.deepEqual(inboxTimes, [...inboxTimes].sort((a, b) => b - a), "newest first");
  assert.ok(rahimInbox.body.data.every((n) => n.userId === data.patients.rahim.userId));
  assert.ok(rahimInbox.body.data.every((n) => Array.isArray(n.deliveries) && n.deliveries.some((d) => d.channel === "IN_APP")));
  const welcome = rahimInbox.body.data.find((n) => n.title === "Welcome to CareGuid");
  assert.ok(welcome.readAt, "seeded welcome notification is already read");
  const unreadOnly = await as(app, rahim).get("/api/v1/notifications").query({ unread: "true" });
  assert.equal(unreadOnly.body.data.length, 2);
  assert.ok(unreadOnly.body.data.every((n) => n.readAt === null));
  assert.equal(unreadOnly.body.meta.unreadCount, 2);
  const paged = await as(app, rahim).get("/api/v1/notifications").query({ page: 2, limit: 2 });
  assert.equal(paged.body.data.length, 1);
  assert.equal(paged.body.meta.totalPages, 2);
  assert.equal(paged.body.meta.unreadCount, 2);

  // Ownership: another user can neither read nor mark someone else's notification.
  const reportNote = rahimInbox.body.data.find((n) => n.title === "Medical report published");
  const appointmentNote = rahimInbox.body.data.find((n) => n.title === "Appointment confirmed");
  assert.equal((await request(app).patch(`/api/v1/notifications/${reportNote.id}/read`)).status, 401);
  assert.equal((await as(app, fatema).patch(`/api/v1/notifications/${reportNote.id}/read`)).status, 403);
  assert.equal((await as(app, rahim).patch("/api/v1/notifications/00000000-0000-4000-8000-000000000000/read")).status, 404);

  // Mark one as read; repeating is idempotent and keeps the original read timestamp.
  const read1 = await as(app, rahim).patch(`/api/v1/notifications/${appointmentNote.id}/read`);
  assert.equal(read1.status, 200);
  assert.ok(read1.body.data.readAt);
  assert.equal(read1.body.data.id, appointmentNote.id);
  const readAgain = await as(app, rahim).patch(`/api/v1/notifications/${appointmentNote.id}/read`);
  assert.equal(readAgain.status, 200);
  assert.equal(readAgain.body.data.readAt, read1.body.data.readAt);
  const afterOne = await as(app, rahim).get("/api/v1/notifications");
  assert.equal(afterOne.body.meta.unreadCount, 1);
  assert.deepEqual(afterOne.body.data.filter((n) => !n.readAt).map((n) => n.title), ["Medical report published"]);

  // Fatema's inbox is completely separate and untouched.
  const fatemaBefore = await as(app, fatema).get("/api/v1/notifications");
  assert.equal(fatemaBefore.body.meta.total, 2);
  assert.equal(fatemaBefore.body.meta.unreadCount, 1);
  assert.ok(fatemaBefore.body.data.every((n) => n.userId === data.patients.fatema.userId));

  // Read-all only affects the caller.
  const readAll = await as(app, rahim).post("/api/v1/notifications/read-all");
  assert.equal(readAll.status, 200);
  assert.equal(readAll.body.data.updated, 1);
  const rahimAfter = await as(app, rahim).get("/api/v1/notifications");
  assert.equal(rahimAfter.body.meta.unreadCount, 0);
  assert.ok(rahimAfter.body.data.every((n) => n.readAt));
  assert.equal((await as(app, rahim).post("/api/v1/notifications/read-all")).body.data.updated, 0);
  const fatemaAfter = await as(app, fatema).get("/api/v1/notifications");
  assert.equal(fatemaAfter.body.meta.unreadCount, 1, "other users' notifications stay unread");
  assert.equal(await prisma.notification.count({ where: { userId: data.patients.fatema.userId, readAt: null } }), 1);
});

test("analytics: role-aware KPIs, trends and branch/doctor scoping", async () => {
  const { app, prisma, data } = await setup();
  const admin = await login(app, EMAILS.admin);
  const manager = await login(app, EMAILS.manager);
  const doctor = await login(app, EMAILS.doctor);
  const accountant = await login(app, EMAILS.accountant);
  const reception = await login(app, EMAILS.reception);
  const patient = await login(app, EMAILS.patient);

  const today = data.today;
  const monthStart = new Date(`${today.slice(0, 7)}-01T00:00:00+06:00`);
  const tomorrowStart = new Date(`${addDays(today, 1)}T00:00:00+06:00`);
  const payments = await prisma.payment.findMany({
    where: { status: "COMPLETED", paidAt: { gte: monthStart, lt: tomorrowStart } },
    select: { amount: true, invoice: { select: { branchId: true, appointment: { select: { doctorId: true } }, order: { select: { doctorId: true } } } } },
  });
  const monthRevenue = (predicate = () => true) =>
    payments.filter(predicate).reduce((sum, p) => sum + Number(p.amount), 0);
  const byBranch = (branchId) => monthRevenue((p) => p.invoice.branchId === branchId);
  const byDoctor = (doctorId) => monthRevenue((p) => p.invoice.appointment?.doctorId === doctorId || p.invoice.order?.doctorId === doctorId);

  // Access control.
  assert.equal((await request(app).get("/api/v1/analytics/summary")).status, 401);
  assert.equal((await as(app, patient).get("/api/v1/analytics/summary")).status, 403);
  assert.equal((await as(app, reception).get("/api/v1/analytics/summary")).status, 403);
  assert.equal((await as(app, await login(app, EMAILS.labReviewer)).get("/api/v1/analytics/summary")).status, 403);

  // Super admin: organisation-wide.
  const org = await as(app, admin).get("/api/v1/analytics/summary");
  assert.equal(org.status, 200);
  const d = org.body.data;
  assert.equal(d.scope.role, "SUPER_ADMIN");
  assert.equal(d.scope.branchId, null);
  assert.equal(d.scope.branchName, null);
  assert.equal(d.scope.today, today);
  assert.equal(d.scope.days, 14);
  assert.equal(d.scope.timezone, "Asia/Dhaka");
  assert.equal(d.kpis.totalPatients, 5);
  assert.equal(d.kpis.totalAppointments, 10);
  assert.equal(d.kpis.todayAppointments, 4);
  assert.equal(d.kpis.completedToday, 1);
  assert.ok(d.kpis.upcomingAppointments >= 4);
  assert.equal(d.kpis.waitingQueue, 1);
  assert.equal(d.kpis.activeDoctors, 8);
  assert.equal(d.kpis.completionRate, 30);
  assert.equal(d.kpis.consultationRevenueTotal, 2900);
  assert.equal(d.kpis.revenueToday, 2100);
  assert.equal(d.kpis.paymentsToday, 2);
  assert.equal(d.kpis.revenueThisMonth, monthRevenue());
  assert.ok(d.kpis.revenueThisMonth >= 2100);
  assert.equal(d.kpis.outstandingBalance, 4950);
  assert.equal(d.kpis.outstandingInvoices, 4);
  assert.equal(d.kpis.pendingLabOrders, 2);
  assert.equal(d.kpis.pendingReports, 1);
  const statusMap = Object.fromEntries(d.appointmentStatus.map((s) => [s.status, s.count]));
  assert.deepEqual(statusMap, { COMPLETED: 3, CONFIRMED: 6, CHECKED_IN: 1 });

  // Trends: 14 daily buckets ending today.
  assert.equal(d.trends.length, 14);
  assert.equal(d.trends[13].date, today);
  assert.equal(d.trends[0].date, addDays(today, -13));
  // The trend window runs from (today - 13 days) up to (but not including) tomorrow 00:00, so it holds appt1..appt6.
  assert.equal(d.trends.reduce((s, b) => s + b.appointments, 0), 6);
  assert.equal(d.trends.reduce((s, b) => s + b.completed, 0), 3);
  assert.equal(d.trends.reduce((s, b) => s + b.revenue, 0), 2600);
  assert.equal(d.trends.reduce((s, b) => s + b.payments, 0), 3);
  assert.equal(d.trends[13].appointments, 4);
  assert.equal(d.trends[13].completed, 1);
  assert.equal(d.trends[13].revenue, 2100);

  // Top doctors / tests.
  assert.equal(d.topDoctors.length, 3);
  assert.equal(d.topDoctors.reduce((s, x) => s + x.completedAppointments, 0), 3);
  assert.equal(d.topDoctors.reduce((s, x) => s + x.consultationRevenue, 0), 2900);
  const ayeshaTop = d.topDoctors.find((x) => x.doctorId === data.doctors.ayesha.doctor.id);
  assert.equal(ayeshaTop.fullName, "Ayesha Rahman");
  assert.equal(ayeshaTop.specialization, "General Medicine");
  assert.equal(ayeshaTop.completedAppointments, 1);
  assert.equal(ayeshaTop.consultationRevenue, 800);
  // Six distinct tests were ordered across the seeded orders; the top-5 view drops one single-order test.
  assert.equal(d.topTests.length, 5);
  assert.equal(d.topTests.reduce((s, x) => s + x.timesOrdered, 0), 6);
  assert.ok(d.topTests.every((x) => x.revenue > 0 && x.name && x.code));
  const cbcTop = d.topTests.find((x) => x.code === "CBC");
  assert.equal(cbcTop.timesOrdered, 2);
  assert.equal(cbcTop.revenue, 1000);

  // Branch performance comparison (org-wide admin view only).
  assert.equal(d.branchPerformance.length, 3);
  const perf = Object.fromEntries(d.branchPerformance.map((b) => [b.code, b]));
  assert.equal(perf["DHK-DHAN"].appointments, 7);
  assert.equal(perf["DHK-DHAN"].completed, 2);
  assert.equal(perf["DHK-DHAN"].outstanding, 4350);
  assert.equal(perf["DHK-DHAN"].pendingLabOrders, 2);
  assert.equal(perf["DHK-DHAN"].revenueThisMonth, byBranch(data.branches.dhk.id));
  assert.equal(perf["DHK-GUL"].appointments, 2);
  assert.equal(perf["DHK-GUL"].completed, 1);
  assert.equal(perf["DHK-GUL"].outstanding, 600);
  assert.equal(perf["DHK-GUL"].pendingLabOrders, 0);
  assert.equal(perf["DHK-GUL"].revenueThisMonth, byBranch(data.branches.gul.id));
  assert.equal(perf["CTG-AGR"].appointments, 1);
  assert.equal(perf["CTG-AGR"].completed, 0);
  assert.equal(perf["CTG-AGR"].outstanding, 0);
  assert.equal(perf["CTG-AGR"].pendingLabOrders, 0);
  assert.equal(perf["CTG-AGR"].revenueThisMonth, byBranch(data.branches.ctg.id));

  // Recent lists.
  assert.equal(d.recentAppointments.length, 6);
  assert.ok(d.recentAppointments.every((a) => a.id && a.appointmentCode && a.patientName && a.doctorName && a.branchName && a.status));
  assert.equal(d.recentActivity.length, 8);
  assert.ok(d.recentActivity.every((l) => l.id && l.action && l.actorName && l.createdAt));

  // Window size is clamped between 7 and 90 days.
  assert.equal((await as(app, admin).get("/api/v1/analytics/summary").query({ days: 7 })).body.data.trends.length, 7);
  assert.equal((await as(app, admin).get("/api/v1/analytics/summary").query({ days: 1 })).body.data.trends.length, 7);
  assert.equal((await as(app, admin).get("/api/v1/analytics/summary").query({ days: 500 })).body.data.trends.length, 90);

  // Super admin filtering by branch.
  const gul = await as(app, admin).get("/api/v1/analytics/summary").query({ branchId: data.branches.gul.id });
  assert.equal(gul.status, 200);
  const g = gul.body.data;
  assert.equal(g.scope.branchId, data.branches.gul.id);
  assert.equal(g.scope.branchName, "Gulshan");
  assert.equal(g.kpis.totalPatients, 1);
  assert.equal(g.kpis.totalAppointments, 2);
  assert.equal(g.kpis.todayAppointments, 1);
  assert.equal(g.kpis.completedToday, 0);
  assert.equal(g.kpis.waitingQueue, 0);
  assert.equal(g.kpis.activeDoctors, 5);
  assert.equal(g.kpis.completionRate, 50);
  assert.equal(g.kpis.consultationRevenueTotal, 1100);
  assert.equal(g.kpis.revenueToday, 0);
  assert.equal(g.kpis.paymentsToday, 0);
  assert.equal(g.kpis.revenueThisMonth, byBranch(data.branches.gul.id));
  assert.equal(g.kpis.outstandingBalance, 600);
  assert.equal(g.kpis.outstandingInvoices, 1);
  assert.equal(g.kpis.pendingLabOrders, 0);
  assert.equal(g.kpis.pendingReports, 0);
  assert.equal(g.trends.reduce((s, b) => s + b.appointments, 0), 2);
  assert.equal(g.trends.reduce((s, b) => s + b.completed, 0), 1);
  assert.equal(g.trends.reduce((s, b) => s + b.revenue, 0), byBranch(data.branches.gul.id));
  assert.equal(g.topDoctors.length, 1);
  assert.equal(g.topDoctors[0].doctorId, data.doctors.mahmud.doctor.id);
  assert.deepEqual(g.topTests, []);
  assert.deepEqual(g.branchPerformance, []);
  assert.equal(g.recentActivity.length, 2);
  assert.ok(g.recentActivity.every((l) => ["BRANCH_CREATED", "PAYMENT_RECORDED"].includes(l.action)));
  assert.equal(g.recentAppointments.length, 2);
  assert.ok(g.recentAppointments.every((a) => a.branchName === "Gulshan"));
  assert.equal((await as(app, admin).get("/api/v1/analytics/summary").query({ branchId: "00000000-0000-4000-8000-000000000000" })).status, 404);

  // Branch manager: forced to own branch, cannot peek at other branches.
  const mgr = await as(app, manager).get("/api/v1/analytics/summary");
  assert.equal(mgr.status, 200);
  const m = mgr.body.data;
  assert.equal(m.scope.role, "BRANCH_MANAGER");
  assert.equal(m.scope.branchId, data.branches.dhk.id);
  assert.equal(m.scope.branchName, "Dhanmondi");
  assert.equal(m.kpis.totalPatients, 3);
  assert.equal(m.kpis.totalAppointments, 7);
  assert.equal(m.kpis.todayAppointments, 3);
  assert.equal(m.kpis.completedToday, 1);
  assert.equal(m.kpis.waitingQueue, 1);
  assert.equal(m.kpis.activeDoctors, 5);
  assert.equal(m.kpis.completionRate, 28.6);
  assert.equal(m.kpis.consultationRevenueTotal, 1800);
  assert.equal(m.kpis.revenueToday, 2100);
  assert.equal(m.kpis.paymentsToday, 2);
  assert.equal(m.kpis.revenueThisMonth, byBranch(data.branches.dhk.id));
  assert.equal(m.kpis.outstandingBalance, 4350);
  assert.equal(m.kpis.outstandingInvoices, 3);
  assert.equal(m.kpis.pendingLabOrders, 2);
  assert.equal(m.kpis.pendingReports, 1);
  assert.equal(m.trends.reduce((s, b) => s + b.appointments, 0), 4, "Dhanmondi appointments from today and yesterday");
  assert.equal(m.trends.reduce((s, b) => s + b.revenue, 0), 2100);
  assert.equal(m.topDoctors.length, 2);
  assert.equal(m.topDoctors.reduce((s, x) => s + x.consultationRevenue, 0), 1800);
  assert.equal(m.topTests.length, 5);
  assert.deepEqual(m.branchPerformance, []);
  assert.equal(m.recentActivity.length, 8);
  assert.ok(m.recentAppointments.every((a) => a.branchName === "Dhanmondi"));
  assert.equal((await as(app, manager).get("/api/v1/analytics/summary").query({ branchId: data.branches.gul.id })).status, 403);
  assert.equal((await as(app, manager).get("/api/v1/analytics/summary").query({ branchId: data.branches.dhk.id })).status, 200);

  // Accountant: same branch scoping, billing-oriented extras, no activity feed.
  const acc = await as(app, accountant).get("/api/v1/analytics/summary");
  assert.equal(acc.status, 200);
  const a = acc.body.data;
  assert.equal(a.scope.role, "ACCOUNTANT");
  assert.equal(a.scope.branchId, data.branches.dhk.id);
  assert.equal(a.kpis.revenueToday, 2100);
  assert.equal(a.kpis.outstandingBalance, 4350);
  assert.equal(a.topTests.length, 5);
  assert.deepEqual(a.recentActivity, []);
  assert.equal((await as(app, accountant).get("/api/v1/analytics/summary").query({ branchId: data.branches.gul.id })).status, 403);

  // Doctor: only their own appointments, consultations, attributed invoices, lab orders and reports.
  const doc = await as(app, doctor).get("/api/v1/analytics/summary");
  assert.equal(doc.status, 200);
  const docData = doc.body.data;
  assert.equal(docData.scope.role, "DOCTOR");
  assert.equal(docData.scope.branchId, null);
  assert.equal(docData.kpis.totalPatients, 3);
  assert.equal(docData.kpis.totalAppointments, 4);
  assert.equal(docData.kpis.todayAppointments, 2);
  assert.equal(docData.kpis.completedToday, 1);
  assert.equal(docData.kpis.waitingQueue, 1);
  assert.equal(docData.kpis.activeDoctors, 1);
  assert.equal(docData.kpis.completionRate, 25);
  assert.equal(docData.kpis.consultationRevenueTotal, 800);
  assert.equal(docData.kpis.revenueToday, 2100);
  assert.equal(docData.kpis.paymentsToday, 2);
  assert.equal(docData.kpis.revenueThisMonth, byDoctor(data.doctors.ayesha.doctor.id));
  assert.equal(docData.kpis.outstandingBalance, 2600);
  assert.equal(docData.kpis.outstandingInvoices, 1);
  assert.equal(docData.kpis.pendingLabOrders, 1);
  assert.equal(docData.kpis.pendingReports, 1);
  assert.equal(docData.trends.reduce((s, b) => s + b.appointments, 0), 2, "Dr. Ayesha's two appointments today (tomorrow's are outside the window)");
  assert.equal(docData.trends.reduce((s, b) => s + b.completed, 0), 1);
  assert.equal(docData.trends.reduce((s, b) => s + b.revenue, 0), 2100);
  assert.equal(docData.topDoctors.length, 1);
  assert.equal(docData.topDoctors[0].doctorId, data.doctors.ayesha.doctor.id);
  assert.equal(docData.topDoctors[0].completedAppointments, 1);
  assert.deepEqual(docData.topTests, []);
  assert.deepEqual(docData.branchPerformance, []);
  assert.deepEqual(docData.recentActivity, []);
  assert.equal(docData.recentAppointments.length, 4);
  assert.ok(docData.recentAppointments.every((x) => x.doctorName === "Ayesha Rahman"));
  // Doctors cannot broaden scope with a branchId query param; it is ignored and scope stays doctor-level.
  const docBranch = await as(app, doctor).get("/api/v1/analytics/summary").query({ branchId: data.branches.gul.id });
  assert.equal(docBranch.status, 200);
  assert.equal(docBranch.body.data.scope.branchId, null);
  assert.equal(docBranch.body.data.kpis.totalAppointments, 4);
});

test("audit logs: role and branch scoping, filters, search, date range and pagination", async () => {
  const { app, data } = await setup();
  const admin = await login(app, EMAILS.admin);
  const manager = await login(app, EMAILS.manager);
  const accountant = await login(app, EMAILS.accountant);
  const doctor = await login(app, EMAILS.doctor);
  const reception = await login(app, EMAILS.reception);
  const patient = await login(app, EMAILS.patient);
  const today = data.today;

  // Who can read the audit trail at all.
  assert.equal((await request(app).get("/api/v1/audit-logs")).status, 401);
  for (const [who, token] of [["accountant", accountant], ["doctor", doctor], ["receptionist", reception], ["patient", patient]]) {
    assert.equal((await as(app, token).get("/api/v1/audit-logs")).status, 403, `${who} cannot read audit logs`);
  }

  // Every login above wrote a USER_LOGIN audit entry (5 in the Dhanmondi branch, 1 for the branch-less super admin),
  // on top of the 19 seeded records (14 Dhanmondi, 2 Gulshan, 2 Chattogram, 1 organisation-wide).
  const seeded = 19;
  const loginAudits = 6;
  const allTotal = seeded + loginAudits; // 25
  const dhkSeed = 14;
  const dhkLogins = 5;

  // Super admin sees all records (newest first).
  const all = await as(app, admin).get("/api/v1/audit-logs").query({ limit: 50 });
  assert.equal(all.status, 200);
  assert.equal(all.body.meta.total, allTotal);
  assert.equal(all.body.data.length, allTotal);
  const times = all.body.data.map((l) => new Date(l.createdAt).getTime());
  assert.deepEqual(times, [...times].sort((a, b) => b - a), "newest first");
  assert.equal(all.body.data.filter((l) => l.action === "USER_LOGIN").length, loginAudits);
  const oldest = all.body.data[all.body.data.length - 1];
  assert.equal(oldest.action, "BRANCH_CREATED");
  assert.equal(oldest.actor.email, EMAILS.admin);
  assert.equal(oldest.actor.passwordHash, undefined);
  assert.ok(all.body.data.every((l) => l.actor && typeof l.action === "string" && typeof l.description === "string"));
  assert.equal(all.body.data.filter((l) => l.branchId === data.branches.dhk.id).length, dhkSeed + dhkLogins);
  assert.equal(all.body.data.filter((l) => l.branchId === data.branches.gul.id).length, 2);
  assert.equal(all.body.data.filter((l) => l.branchId === data.branches.ctg.id).length, 2);
  assert.equal(all.body.data.filter((l) => l.branchId === null).length, 2, "seeded article submission + admin login");

  // Branch manager only sees their own branch; other branches are forbidden.
  const mgr = await as(app, manager).get("/api/v1/audit-logs").query({ limit: 50 });
  assert.equal(mgr.status, 200);
  assert.equal(mgr.body.meta.total, dhkSeed + dhkLogins);
  assert.ok(mgr.body.data.every((l) => l.branchId === data.branches.dhk.id));
  assert.equal((await as(app, manager).get("/api/v1/audit-logs").query({ branchId: data.branches.dhk.id })).status, 200);
  assert.equal((await as(app, manager).get("/api/v1/audit-logs").query({ branchId: data.branches.gul.id })).status, 403);

  // Super admin can filter by branch, actor, resource type, action substring, search and request id.
  const gulLogs = await as(app, admin).get("/api/v1/audit-logs").query({ branchId: data.branches.gul.id });
  assert.equal(gulLogs.body.meta.total, 2);
  assert.ok(gulLogs.body.data.every((l) => l.branchId === data.branches.gul.id && l.branch.name === "Gulshan"));
  const reportLogs = await as(app, admin).get("/api/v1/audit-logs").query({ action: "report", limit: 50 });
  assert.equal(reportLogs.body.meta.total, 3);
  assert.deepEqual(reportLogs.body.data.map((l) => l.action).sort(), ["REPORT_APPROVED", "REPORT_PUBLISHED", "REPORT_SUBMITTED"]);
  const paymentLogs = await as(app, admin).get("/api/v1/audit-logs").query({ resourceType: "Payment" });
  assert.equal(paymentLogs.body.meta.total, 2);
  assert.ok(paymentLogs.body.data.every((l) => l.action === "PAYMENT_RECORDED"));
  const adminLogs = await as(app, admin).get("/api/v1/audit-logs").query({ actorId: data.admin.id, limit: 50 });
  assert.equal(adminLogs.body.meta.total, 8, "7 seeded admin actions + admin's own login");
  assert.ok(adminLogs.body.data.every((l) => l.actor.id === data.admin.id));
  const bySearch = await as(app, admin).get("/api/v1/audit-logs").query({ search: "refund" });
  assert.equal(bySearch.body.meta.total, 1);
  assert.equal(bySearch.body.data[0].action, "REFUND_REQUESTED");
  const byBranchSearch = await as(app, admin).get("/api/v1/audit-logs").query({ search: "Gulshan" });
  assert.equal(byBranchSearch.body.meta.total, 1);
  assert.equal(byBranchSearch.body.data[0].action, "BRANCH_CREATED");
  // Unknown requestId simply yields no rows; a request carrying x-request-id is traceable in later audits.
  assert.equal((await as(app, admin).get("/api/v1/audit-logs").query({ requestId: "does-not-exist" })).body.meta.total, 0);
  const cat = await as(app, manager).post("/api/v1/categories").set("x-request-id", "trace-audit-test-123").send({ name: "Audit Trace Category" });
  assert.equal(cat.status, 201);
  const tracedLogs = await as(app, admin).get("/api/v1/audit-logs").query({ requestId: "trace-audit-test-123" });
  assert.equal(tracedLogs.body.meta.total, 1);
  assert.equal(tracedLogs.body.data[0].action, "CATEGORY_CREATED");
  assert.equal((await as(app, admin).get("/api/v1/audit-logs").query({ limit: 50 })).body.meta.total, allTotal + 1);

  // Date range: only today's seeded entries fall on today's UTC date range.
  const todayLogs = await as(app, admin).get("/api/v1/audit-logs").query({ startDate: today, endDate: today, limit: 50 });
  assert.equal(todayLogs.status, 200);
  assert.ok(todayLogs.body.meta.total >= 11);
  for (const l of todayLogs.body.data) {
    const t = new Date(l.createdAt).getTime();
    assert.ok(t >= new Date(today).getTime() && t <= new Date(`${today}T23:59:59.999Z`).getTime(), `log ${l.action} is inside the requested day`);
  }
  assert.ok(todayLogs.body.data.some((l) => l.action === "CONSULTATION_COMPLETED"));
  const futureLogs = await as(app, admin).get("/api/v1/audit-logs").query({ startDate: addDays(today, 3), endDate: addDays(today, 4) });
  assert.equal(futureLogs.body.meta.total, 0);

  // Pagination over the full trail (26 records total, 5 per page → 6 pages).
  const fullAfter = (await as(app, admin).get("/api/v1/audit-logs").query({ limit: 50 })).body.data;
  const total = allTotal + 1;
  assert.equal(fullAfter.length, total);
  assert.ok(fullAfter.some((l) => l.action === "CATEGORY_CREATED" && l.requestId === "trace-audit-test-123"));
  const fullTimes = fullAfter.map((l) => new Date(l.createdAt).getTime());
  assert.deepEqual(fullTimes, [...fullTimes].sort((a, b) => b - a), "still newest first after appending");
  const page2 = await as(app, admin).get("/api/v1/audit-logs").query({ page: 2, limit: 5 });
  assert.equal(page2.body.data.length, 5);
  assert.equal(page2.body.meta.total, total);
  assert.equal(page2.body.meta.totalPages, 6);
  assert.equal(page2.body.meta.hasNextPage, true);
  assert.equal(page2.body.meta.hasPreviousPage, true);
  assert.equal(page2.body.data[0].id, fullAfter[5].id, "page 2 continues after the first five records");
  const lastPage = await as(app, admin).get("/api/v1/audit-logs").query({ page: 6, limit: 5 });
  assert.equal(lastPage.body.data.length, 1);
  assert.equal(lastPage.body.meta.hasNextPage, false);
  assert.equal(lastPage.body.data[0].id, fullAfter[total - 1].id);
});
