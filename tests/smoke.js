import app from "../src/app.js";
import { authDatabase, connectAuthDatabase, disconnectAuthDatabase } from "../src/auth/auth.js";
import { connectDatabase, disconnectDatabase } from "../src/config/database.js";
import { env } from "../src/config/env.js";
import { Activity } from "../src/models/activity.model.js";
import { Article } from "../src/models/article.model.js";
import { CareStatusHistory } from "../src/models/care-status-history.model.js";
import { Category } from "../src/models/category.model.js";
import { Follow } from "../src/models/follow.model.js";
import { User } from "../src/models/user.model.js";

const FRONTEND_ORIGIN = new URL(env.FRONTEND_URL).origin;
const stamp = Date.now();
const smokePass = `Smoke-${Math.random().toString(36).slice(2)}-Pass1!`;

let server;
let passed = 0;
const cleanupEmails = [];
const cleanupArticleIds = [];
const cleanupCategoryIds = [];
const cleanupUserIds = [];

function assert(condition, message) {
  if (!condition) throw new Error(message);
  passed += 1;
}

function cookieHeader(response) {
  const cookies = response.headers.getSetCookie?.() || [response.headers.get("set-cookie") || ""];
  return cookies.map((cookie) => cookie.split(";")[0]).filter(Boolean).join("; ");
}

async function request(url, options = {}) {
  const response = await fetch(url, options);
  let body = null;
  try {
    body = await response.json();
  } catch {
    body = null;
  }
  return { response, body };
}

async function signIn(authBase, email, password) {
  const res = await request(`${authBase}/sign-in/email`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: FRONTEND_ORIGIN },
    body: JSON.stringify({ email, password }),
  });
  return { res, cookie: cookieHeader(res.response) };
}

async function main() {
  await connectDatabase();
  await connectAuthDatabase();

  let baseOrigin = process.env.API_URL ? process.env.API_URL.replace(/\/api\/v1\/?$/, "") : "";
  if (!baseOrigin) {
    await new Promise((resolve) => {
      server = app.listen(0, "127.0.0.1", () => resolve());
    });
    const addr = server.address();
    baseOrigin = `http://127.0.0.1:${addr.port}`;
  }

  const API_BASE = `${baseOrigin}/api/v1`;
  const AUTH_BASE = `${baseOrigin}/api/auth`;

  try {
    // 1. Health & auth config
    const health = await request(`${baseOrigin}/health`);
    assert(health.response.ok && health.body?.success === true, "Health endpoint failed");

    const authConfig = await request(`${API_BASE}/auth/config`);
    assert(authConfig.response.ok && typeof authConfig.body?.data?.googleEnabled === "boolean", "Auth config failed");

    // 2. Public endpoints
    const publicDoctors = await request(`${API_BASE}/doctors`);
    assert(publicDoctors.response.ok && Array.isArray(publicDoctors.body?.data), "Public doctors list failed");

    const publicArticles = await request(`${API_BASE}/articles`);
    assert(publicArticles.response.ok && Array.isArray(publicArticles.body?.data), "Public articles list failed");

    const publicCategories = await request(`${API_BASE}/categories`);
    assert(publicCategories.response.ok && Array.isArray(publicCategories.body?.data) && publicCategories.body.data.length > 0, "Public categories failed");

    // 3. Reject admin role in public sign-up
    const invalidSignupEmail = `smoke-invalid-${stamp}@doctortracker.invalid`;
    cleanupEmails.push(invalidSignupEmail);
    const invalidRole = await request(`${AUTH_BASE}/sign-up/email`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: FRONTEND_ORIGIN },
      body: JSON.stringify({ name: "Invalid Role", email: invalidSignupEmail, password: smokePass, role: "admin" }),
    });
    assert(!invalidRole.response.ok, "Public sign-up accepted admin role");

    // 4. Sign up as patient & verify role guard
    const signupPatientEmail = `smoke-patient-reg-${stamp}@doctortracker.invalid`;
    cleanupEmails.push(signupPatientEmail);
    const patientReg = await request(`${AUTH_BASE}/sign-up/email`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: FRONTEND_ORIGIN },
      body: JSON.stringify({ name: "Smoke Patient Reg", email: signupPatientEmail, password: smokePass, role: "patient" }),
    });
    assert(patientReg.response.ok, `Patient sign-up failed: ${patientReg.body?.message || patientReg.response.status}`);
    const regCookie = cookieHeader(patientReg.response);
    assert(Boolean(regCookie), "Patient sign-up did not set session cookie");

    const regMe = await request(`${API_BASE}/auth/me`, { headers: { Cookie: regCookie } });
    assert(regMe.response.ok && regMe.body?.data?.role === "patient", "Registered patient /auth/me failed");
    cleanupUserIds.push(regMe.body.data._id);

    const forbiddenAdmin = await request(`${API_BASE}/users`, { headers: { Cookie: regCookie } });
    assert(forbiddenAdmin.response.status === 403, "Patient accessed admin /users endpoint");

    // 5. Admin sign-in (seeded admin)
    const adminSignIn = await signIn(AUTH_BASE, env.ADMIN_EMAIL, env.ADMIN_PASSWORD);
    assert(adminSignIn.res.response.ok && Boolean(adminSignIn.cookie), "Seeded admin sign-in failed");
    const adminCookie = adminSignIn.cookie;

    const adminOverview = await request(`${API_BASE}/analytics/admin/overview?range=30d`, {
      headers: { Cookie: adminCookie },
    });
    assert(adminOverview.response.ok && adminOverview.body?.data?.totalDoctors >= 8, "Admin overview analytics failed");

    // 6. Seeded doctor & seeded patient sign-in
    const seededDocSignIn = await signIn(AUTH_BASE, "sarah.ahmed@doctortracker.com", process.env.SEED_DOCTOR_PASSWORD || "Doctor@123");
    assert(seededDocSignIn.res.response.ok && Boolean(seededDocSignIn.cookie), "Seeded doctor sign-in failed");

    const seededPatSignIn = await signIn(AUTH_BASE, "patient1@doctortracker.com", process.env.SEED_PATIENT_PASSWORD || "Patient@123");
    assert(seededPatSignIn.res.response.ok && Boolean(seededPatSignIn.cookie), "Seeded patient sign-in failed");

    // 7. Admin creates doctor & unassigned doctor
    const docEmail = `smoke-doc-${stamp}@doctortracker.invalid`;
    const otherDocEmail = `smoke-doc2-${stamp}@doctortracker.invalid`;
    cleanupEmails.push(docEmail, otherDocEmail);

    const createdDoc = await request(`${API_BASE}/doctors`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: adminCookie },
      body: JSON.stringify({
        fullName: "Dr. Smoke Primary",
        email: docEmail,
        password: smokePass,
        specialization: "Cardiology",
        hospital: "Smoke Clinic",
        experienceYears: 6,
      }),
    });
    assert(createdDoc.response.status === 201, `Admin create doctor failed: ${createdDoc.body?.message}`);
    const docId = createdDoc.body.data._id;
    cleanupUserIds.push(docId);

    const createdOtherDoc = await request(`${API_BASE}/doctors`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: adminCookie },
      body: JSON.stringify({
        fullName: "Dr. Smoke Secondary",
        email: otherDocEmail,
        password: smokePass,
        specialization: "Neurology",
      }),
    });
    assert(createdOtherDoc.response.status === 201, "Admin create secondary doctor failed");
    const otherDocId = createdOtherDoc.body.data._id;
    cleanupUserIds.push(otherDocId);

    // 8. Admin creates patient assigned to primary doctor
    const patEmail = `smoke-pat-${stamp}@doctortracker.invalid`;
    cleanupEmails.push(patEmail);
    const createdPat = await request(`${API_BASE}/patients`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: adminCookie },
      body: JSON.stringify({
        fullName: "Smoke Patient Assigned",
        email: patEmail,
        password: smokePass,
        gender: "female",
        condition: "Hypertension",
        assignedDoctorIds: [docId],
        careStatus: "active",
      }),
    });
    assert(createdPat.response.status === 201, `Admin create patient failed: ${createdPat.body?.message}`);
    const patId = createdPat.body.data._id;
    cleanupUserIds.push(patId);

    // 8b. Date-wise & condition filters + add/remove patient under specific doctor
    const docDateFiltered = await request(`${API_BASE}/doctors?dateRange=30d&search=${encodeURIComponent("Dr. Smoke Primary")}`, {
      headers: { Cookie: adminCookie },
    });
    assert(docDateFiltered.response.ok && docDateFiltered.body?.data?.length === 1, "Doctor date-wise filter failed");

    const patConditionFiltered = await request(`${API_BASE}/patients?condition=Hypertension&dateRange=30d&gender=female`, {
      headers: { Cookie: adminCookie },
    });
    assert(
      patConditionFiltered.response.ok && patConditionFiltered.body?.data?.some((p) => p._id === patId),
      "Patient condition/date/gender filter failed"
    );

    const directAssignPat = await request(`${API_BASE}/doctors/${otherDocId}/patients`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: adminCookie },
      body: JSON.stringify({ patientId: patId }),
    });
    assert(directAssignPat.response.ok, "Admin assign existing patient to doctor failed");

    const directRemovePat = await request(`${API_BASE}/doctors/${otherDocId}/patients/${patId}`, {
      method: "DELETE",
      headers: { Cookie: adminCookie },
    });
    assert(directRemovePat.response.ok, "Admin remove patient from doctor list failed");

    // 9. Doctor ownership enforcement
    const docSignIn = await signIn(AUTH_BASE, docEmail, smokePass);
    const otherDocSignIn = await signIn(AUTH_BASE, otherDocEmail, smokePass);
    assert(docSignIn.res.response.ok && otherDocSignIn.res.response.ok, "Created doctors could not sign in");

    const assignedGet = await request(`${API_BASE}/patients/${patId}`, { headers: { Cookie: docSignIn.cookie } });
    assert(assignedGet.response.ok && assignedGet.body?.data?._id === patId, "Assigned doctor could not read assigned patient");

    const unassignedGet = await request(`${API_BASE}/patients/${patId}`, { headers: { Cookie: otherDocSignIn.cookie } });
    assert(unassignedGet.response.status === 403, "Unassigned doctor was able to access patient");

    // 10. Care status update & history trail
    const careUpdate = await request(`${API_BASE}/patients/${patId}/care-status`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: docSignIn.cookie },
      body: JSON.stringify({ careStatus: "follow_up_required", note: "Smoke follow-up check" }),
    });
    assert(careUpdate.response.ok && careUpdate.body?.data?.changed === true, "Doctor care-status update failed");

    const careHistory = await request(`${API_BASE}/patients/${patId}/history`, { headers: { Cookie: docSignIn.cookie } });
    assert(careHistory.response.ok && careHistory.body?.data?.length >= 1, "Care status history not recorded");

    // 11. Article workflow: draft -> submit -> reject -> resubmit -> approve -> unpublish
    const categoryId = publicCategories.body.data[0]._id;
    const createdArticle = await request(`${API_BASE}/articles`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: docSignIn.cookie },
      body: JSON.stringify({
        title: `Smoke Test Health Article ${stamp}`,
        description: "A test summary describing preventive care steps.",
        content: "Paragraph one of the smoke test article with enough characters to pass validation cleanly.",
        categoryId,
        status: "draft",
      }),
    });
    assert(createdArticle.response.status === 201, "Doctor create draft article failed");
    const articleId = createdArticle.body.data._id;
    const articleSlug = createdArticle.body.data.slug;
    cleanupArticleIds.push(articleId);

    const hiddenDraft = await request(`${API_BASE}/articles/${articleSlug}`);
    assert(hiddenDraft.response.status === 404, "Draft article was visible publicly");

    const submitted = await request(`${API_BASE}/articles/${articleId}/submit`, {
      method: "PATCH",
      headers: { Cookie: docSignIn.cookie },
    });
    assert(submitted.response.ok && submitted.body?.data?.status === "pending", "Article submit failed");

    const rejected = await request(`${API_BASE}/articles/${articleId}/reject`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: adminCookie },
      body: JSON.stringify({ reviewNote: "Needs more clarity" }),
    });
    assert(rejected.response.ok && rejected.body?.data?.status === "rejected", "Admin reject article failed");

    const resubmitted = await request(`${API_BASE}/articles/${articleId}/submit`, {
      method: "PATCH",
      headers: { Cookie: docSignIn.cookie },
    });
    assert(resubmitted.response.ok && resubmitted.body?.data?.status === "pending", "Article resubmit failed");

    const approved = await request(`${API_BASE}/articles/${articleId}/approve`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: adminCookie },
      body: JSON.stringify({ reviewNote: "Looks good" }),
    });
    assert(approved.response.ok && approved.body?.data?.status === "published", "Admin approve article failed");

    // 12. Patient follow/unfollow & isFollowing in doctor list + following feed
    const patSignIn = await signIn(AUTH_BASE, patEmail, smokePass);
    assert(patSignIn.res.response.ok, "Created patient sign-in failed");

    const followRes = await request(`${API_BASE}/doctors/${docId}/follow`, {
      method: "POST",
      headers: { Cookie: patSignIn.cookie },
    });
    assert(followRes.response.ok && followRes.body?.data?.isFollowing === true, "Follow doctor failed");

    const listWithFollow = await request(`${API_BASE}/doctors?search=${encodeURIComponent("Dr. Smoke Primary")}`, {
      headers: { Cookie: patSignIn.cookie },
    });
    assert(listWithFollow.response.ok && listWithFollow.body?.data?.[0]?.isFollowing === true, "Doctor list did not return isFollowing=true");

    const feedRes = await request(`${API_BASE}/patients/me/following/articles`, {
      headers: { Cookie: patSignIn.cookie },
    });
    assert(feedRes.response.ok && feedRes.body?.data?.some((a) => a._id === articleId), "Following feed missing published article");

    const unfollowRes = await request(`${API_BASE}/doctors/${docId}/follow`, {
      method: "DELETE",
      headers: { Cookie: patSignIn.cookie },
    });
    assert(unfollowRes.response.ok && unfollowRes.body?.data?.isFollowing === false, "Unfollow doctor failed");

    // 13. Unpublish & role-scoped overviews
    const unpublished = await request(`${API_BASE}/articles/${articleId}/unpublish`, {
      method: "PATCH",
      headers: { Cookie: adminCookie },
    });
    assert(unpublished.response.ok && unpublished.body?.data?.status === "unpublished", "Admin unpublish failed");

    const docOverview = await request(`${API_BASE}/analytics/doctor/overview`, { headers: { Cookie: docSignIn.cookie } });
    assert(docOverview.response.ok && docOverview.body?.data?.totalAssignedPatients === 1, "Doctor overview failed");

    const patOverview = await request(`${API_BASE}/analytics/patient/overview`, { headers: { Cookie: patSignIn.cookie } });
    assert(patOverview.response.ok && patOverview.body?.data?.assignedDoctors?.length === 1, "Patient overview failed");

    // 14. Suspended account blocked on login
    const suspendRes = await request(`${API_BASE}/users/${patId}/status`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: adminCookie },
      body: JSON.stringify({ status: "suspended" }),
    });
    assert(suspendRes.response.ok, "Admin suspend user failed");

    const blockedSignIn = await signIn(AUTH_BASE, patEmail, smokePass);
    assert(blockedSignIn.res.response.status === 403, `Expected 403 for suspended user, got ${blockedSignIn.res.response.status}`);

    // 15. Clean up admin session
    const signout = await request(`${AUTH_BASE}/sign-out`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: adminCookie, Origin: FRONTEND_ORIGIN },
      body: JSON.stringify({}),
    });
    assert(signout.response.ok, "Admin sign-out failed");

    console.log(`PASS ${passed}/${passed} API smoke checks`);
  } finally {
    const authUsers = await authDatabase.collection("user").find({ email: { $in: cleanupEmails } }).toArray();
    const authUserIds = authUsers.map((u) => u.id || String(u._id));
    await Promise.all([
      User.deleteMany({ email: { $in: cleanupEmails } }),
      Article.deleteMany({ _id: { $in: cleanupArticleIds } }),
      Category.deleteMany({ _id: { $in: cleanupCategoryIds } }),
      Follow.deleteMany({ $or: [{ patientId: { $in: cleanupUserIds } }, { doctorId: { $in: cleanupUserIds } }] }),
      CareStatusHistory.deleteMany({ patientId: { $in: cleanupUserIds } }),
      Activity.deleteMany({ $or: [{ actorId: { $in: cleanupUserIds } }, { targetId: { $in: [...cleanupUserIds, ...cleanupArticleIds] } }] }),
      authDatabase.collection("user").deleteMany({ email: { $in: cleanupEmails } }),
      ...(authUserIds.length
        ? [
            authDatabase.collection("account").deleteMany({ userId: { $in: authUserIds } }),
            authDatabase.collection("session").deleteMany({ userId: { $in: authUserIds } }),
          ]
        : []),
    ]);
    if (server) {
      await new Promise((resolve) => server.close(resolve));
    }
    await disconnectAuthDatabase();
    await disconnectDatabase();
  }
}

main().catch((error) => {
  console.error("[smoke] failed:", error);
  process.exitCode = 1;
});
