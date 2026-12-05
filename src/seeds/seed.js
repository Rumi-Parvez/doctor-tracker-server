import { connectDatabase, disconnectDatabase } from "../config/database.js";
import { connectAuthDatabase, disconnectAuthDatabase, auth, authDatabase } from "../auth/auth.js";
import { createAuthAccount, updateAuthRole } from "../auth/authService.js";
import { env } from "../config/env.js";
import { User } from "../models/user.model.js";
import { Category } from "../models/category.model.js";
import { Article } from "../models/article.model.js";
import { Follow } from "../models/follow.model.js";
import { Activity } from "../models/activity.model.js";
import { CareStatusHistory } from "../models/care-status-history.model.js";
import { slugify } from "../utils/slug.js";

const doctorsSeed = [
  {
    fullName: "Dr. Sarah Ahmed",
    email: "sarah.ahmed@doctortracker.com",
    phone: "+1 415 555 0101",
    avatar: "https://i.pravatar.cc/300?img=47",
    specialization: "Cardiology",
    hospital: "City Medical Center",
    qualification: "MBBS, MD (Cardiology)",
    experienceYears: 12,
    bio: "Cardiologist focused on preventive heart care, hypertension management, and helping patients build sustainable daily habits.",
  },
  {
    fullName: "Dr. James Wilson",
    email: "james.wilson@doctortracker.com",
    phone: "+1 415 555 0102",
    avatar: "https://i.pravatar.cc/300?img=12",
    specialization: "Neurology",
    hospital: "Riverside Neuro Institute",
    qualification: "MBBS, DM (Neurology)",
    experienceYears: 15,
    bio: "Neurologist with a special interest in migraine care, stroke prevention, and long-term neurological rehabilitation.",
  },
  {
    fullName: "Dr. Maria Khan",
    email: "maria.khan@doctortracker.com",
    phone: "+1 415 555 0103",
    avatar: "https://i.pravatar.cc/300?img=32",
    specialization: "Pediatrics",
    hospital: "Sunshine Children's Hospital",
    qualification: "MBBS, FCPS (Pediatrics)",
    experienceYears: 9,
    bio: "Pediatrician who loves working with families on childhood development, vaccination schedules, and everyday child wellness.",
  },
  {
    fullName: "Dr. David Chen",
    email: "david.chen@doctortracker.com",
    phone: "+1 415 555 0104",
    avatar: "https://i.pravatar.cc/300?img=11",
    specialization: "Orthopedics",
    hospital: "Summit Orthopedic Clinic",
    qualification: "MBBS, MS (Orthopedics)",
    experienceYears: 11,
    bio: "Orthopedic surgeon helping active people recover from joint and sports injuries with evidence-based rehabilitation plans.",
  },
  {
    fullName: "Dr. Emily Carter",
    email: "emily.carter@doctortracker.com",
    phone: "+1 415 555 0105",
    avatar: "https://i.pravatar.cc/300?img=44",
    specialization: "Dermatology",
    hospital: "Glow Skin Clinic",
    qualification: "MBBS, MD (Dermatology)",
    experienceYears: 7,
    bio: "Dermatologist focused on skin barrier health, acne care, and practical routines that fit real life.",
  },
  {
    fullName: "Dr. Michael Brown",
    email: "michael.brown@doctortracker.com",
    phone: "+1 415 555 0106",
    avatar: "https://i.pravatar.cc/300?img=13",
    specialization: "General Medicine",
    hospital: "Green Valley Family Clinic",
    qualification: "MBBS, Family Medicine",
    experienceYears: 18,
    bio: "Family physician with nearly two decades of experience in primary care, preventive screening, and chronic condition follow-up.",
  },
  {
    fullName: "Dr. Ayesha Rahman",
    email: "ayesha.rahman@doctortracker.com",
    phone: "+1 415 555 0107",
    avatar: "https://i.pravatar.cc/300?img=49",
    specialization: "Endocrinology",
    hospital: "Harmony Diabetes Center",
    qualification: "MBBS, MD (Endocrinology)",
    experienceYears: 10,
    bio: "Endocrinologist supporting patients with diabetes, thyroid conditions, and hormonal health through clear, gradual plans.",
  },
  {
    fullName: "Dr. Daniel Lee",
    email: "daniel.lee@doctortracker.com",
    phone: "+1 415 555 0108",
    avatar: "https://i.pravatar.cc/300?img=15",
    specialization: "Psychiatry",
    hospital: "MindWell Center",
    qualification: "MBBS, MD (Psychiatry)",
    experienceYears: 8,
    bio: "Psychiatrist working on anxiety, sleep, and burnout with a warm, non-judgmental and collaborative approach.",
  },
];

const patientNames = [
  "Alex Morgan", "Priya Sharma", "Daniel Roberts", "Sofia Martinez", "Liam O'Connor",
  "Nadia Hossain", "Ethan Walker", "Chloe Bennett", "Omar Farouk", "Grace Kim",
  "Noah Thompson", "Isabella Rossi", "Arjun Mehta", "Mia Anderson", "Lucas Silva",
  "Hannah Wright", "Yusuf Ali", "Emma Johansson", "Ryan Patel", "Layla Hassan",
  "Oliver Brooks", "Ava Nguyen", "Samuel Okafor", "Elena Petrova", "Jack Turner",
  "Zara Iqbal", "Benjamin Clark", "Maya Singh", "Leo Fischer", "Fatima Noor",
];

const categoriesSeed = [
  { name: "Heart Health", description: "Practical, evidence-based education about cardiovascular wellness." },
  { name: "General Wellness", description: "Everyday habits for energy, sleep, and long-term wellbeing." },
  { name: "Nutrition", description: "Balanced eating guidance for real, busy lives." },
  { name: "Fitness", description: "Safe movement, mobility, and exercise awareness." },
  { name: "Mental Health", description: "Compassionate education about stress, mood, and rest." },
  { name: "Child Care", description: "Supportive guidance for parents and growing children." },
];

const articleSeeds = [
  { title: "Understanding Heart Health", category: "Heart Health", author: 0, status: "published", cover: "photo-1505751172876-fa1923c5c528", desc: "A clear introduction to how the heart works and the daily habits that support it." },
  { title: "Healthy Sleep Habits for Busy Adults", category: "General Wellness", author: 7, status: "published", cover: "photo-1541781774459-bb2af2f05b55", desc: "Simple ways to build a more consistent and restorative sleep routine." },
  { title: "Understanding Balanced Nutrition", category: "Nutrition", author: 5, status: "published", cover: "photo-1490645935967-10de6ba17061", desc: "A practical overview of balanced meals without rigid or confusing rules." },
  { title: "Daily Movement for Better Energy", category: "Fitness", author: 3, status: "published", cover: "photo-1517836357463-d25dfeac3438", desc: "Why small amounts of daily movement matter and how to start safely." },
  { title: "Recognising Burnout Early", category: "Mental Health", author: 7, status: "published", cover: "photo-1559757148-5c350d0d3c56", desc: "Common early signs of burnout and gentle steps toward recovery." },
  { title: "Childhood Fever: When to Ask for Help", category: "Child Care", author: 2, status: "published", cover: "photo-1512678080530-7760d81faba6", desc: "A parent-friendly guide to fever awareness and the signs that need medical review." },
  { title: "Managing Blood Pressure at Home", category: "Heart Health", author: 0, status: "published", cover: "photo-1576091160399-112ba8d25d1d", desc: "How home monitoring works and what the numbers can tell you." },
  { title: "Skin Barrier Basics", category: "General Wellness", author: 4, status: "published", cover: "photo-1506126613408-eca07ce68773", desc: "A simple explanation of the skin barrier and how to protect it." },
  { title: "Preventing Sports Injuries", category: "Fitness", author: 3, status: "published", cover: "photo-1571019613454-1cb2f99b2d8b", desc: "Warm-ups, recovery, and load management for people who enjoy staying active." },
  { title: "Understanding Thyroid Tests", category: "General Wellness", author: 6, status: "published", cover: "photo-1579154204601-01588f351e67", desc: "What common thyroid tests measure and why context matters." },
  { title: "Migraine Awareness and Daily Triggers", category: "Mental Health", author: 1, status: "published", cover: "photo-1559757175-0eb30cd8c063", desc: "How to notice patterns and support better migraine conversations with your clinician." },
  { title: "Building a Family Health Routine", category: "Child Care", author: 2, status: "published", cover: "photo-1476703993599-0035a21b17a9", desc: "Small family habits that make preventive care easier to keep up with." },
  { title: "Sugar and Energy: What to Know", category: "Nutrition", author: 6, status: "pending", cover: "photo-1494390248081-4e521a5940db", desc: "A balanced look at sugar, energy levels, and sustainable eating patterns." },
  { title: "Desk Stretches for Neck and Back", category: "Fitness", author: 3, status: "pending", cover: "photo-1544367567-0f2fcb009e0b", desc: "A short, practical set of stretches for long working days." },
  { title: "Talking About Anxiety", category: "Mental Health", author: 7, status: "pending", cover: "photo-1493836512294-502baa1986e2", desc: "Ways to start a supportive conversation about anxiety with a professional." },
  { title: "A Beginner's Guide to Strength Training", category: "Fitness", author: 3, status: "draft", cover: "photo-1534438327276-14e5300c3a48", desc: "Planning a safe first month of strength training at your own pace." },
  { title: "Seasonal Allergies in Children", category: "Child Care", author: 2, status: "draft", cover: "photo-1503454537195-1dcabb73ffb9", desc: "Understanding common seasonal allergy patterns in children." },
  { title: "Quick Fad Diets and Long-Term Health", category: "Nutrition", author: 5, status: "rejected", cover: "photo-1512621776951-a57141f2eefd", desc: "Why quick fixes rarely last and what to look for in sustainable nutrition advice." },
  { title: "Unverified Heart Supplements", category: "Heart Health", author: 0, status: "rejected", cover: "photo-1584308666744-24d5c474f2ae", desc: "A cautionary look at supplement claims that are not supported by evidence." },
  { title: "Recovering After a Long Illness", category: "General Wellness", author: 5, status: "unpublished", cover: "photo-1506126613408-eca07ce68773", desc: "A gentle framework for rebuilding energy after a prolonged illness." },
];

function articleContent(title, description) {
  return `${description}

Good health information should feel clear, practical, and calm. This article is general education, not a personal diagnosis or a replacement for an appointment with a qualified clinician. Every person has a different history, so the best next step is always a conversation about your own situation.

Start with one small change you can repeat. Consistency matters more than intensity, especially in the first few weeks. Notice how your body responds, keep a simple record if that helps, and give yourself room to adjust. If something feels painful, unusual, or worrying, stop and seek professional advice.

Bring questions to your next appointment. Write down what you have noticed, what you have tried, and what you would like to understand better. Clear notes help your care team give you more useful guidance.

This content is part of the Doctor Tracker educational library. It is reviewed for general accuracy, but it does not replace individualized medical care. If you have an urgent concern, contact local emergency services or your healthcare provider directly.`;
}

function daysAgo(days) {
  return new Date(Date.now() - days * 24 * 60 * 60 * 1000);
}

function pick(arr, index) {
  return arr[index % arr.length];
}

async function seed() {
  console.log("[seed] connecting...");
  await connectDatabase();
  await connectAuthDatabase();

  console.log("[seed] clearing application and authentication data...");
  await Promise.all([
    User.deleteMany({}),
    Category.deleteMany({}),
    Article.deleteMany({}),
    Follow.deleteMany({}),
    Activity.deleteMany({}),
    CareStatusHistory.deleteMany({}),
    authDatabase.collection("user").deleteMany({}),
    authDatabase.collection("account").deleteMany({}),
    authDatabase.collection("session").deleteMany({}),
    authDatabase.collection("verification").deleteMany({}),
  ]);

  const adminAccount = await auth.api.signUpEmail({
    body: {
      name: env.ADMIN_NAME,
      email: env.ADMIN_EMAIL,
      password: env.ADMIN_PASSWORD,
      role: "patient",
      phone: "+1 415 555 0100",
      image: "https://i.pravatar.cc/300?img=68",
    },
    headers: new Headers({ origin: env.BETTER_AUTH_URL }),
    asResponse: false,
  });
  await updateAuthRole(env.ADMIN_EMAIL, "admin");
  const admin = await User.findOne({ authId: adminAccount.user.id });
  admin.role = "admin";
  admin.patientProfile = undefined;
  await admin.save();
  await authDatabase.collection("session").deleteMany({ userId: adminAccount.user.id });
  await User.collection.updateOne({ _id: admin._id }, { $set: { createdAt: daysAgo(210) } });

  console.log("[seed] creating doctors...");
  const doctorPassword = process.env.SEED_DOCTOR_PASSWORD || "Doctor@123";
  const doctors = [];
  for (let i = 0; i < doctorsSeed.length; i += 1) {
    const d = doctorsSeed[i];
    const doctor = await createAuthAccount({
      fullName: d.fullName,
      email: d.email,
      password: doctorPassword,
      phone: d.phone,
      avatar: d.avatar,
      role: "doctor",
    });
    doctor.status = "active";
    doctor.doctorProfile = {
      specialization: d.specialization,
      hospital: d.hospital,
      qualification: d.qualification,
      experienceYears: d.experienceYears,
      bio: d.bio,
    };
    await doctor.save();
    await User.collection.updateOne(
      { _id: doctor._id },
      { $set: { createdAt: daysAgo(190 - i * 17), updatedAt: daysAgo(190 - i * 17) } }
    );
    doctors.push(doctor);
  }

  console.log("[seed] creating patients...");
  const patientPassword = process.env.SEED_PATIENT_PASSWORD || "Patient@123";
  const patients = [];
  const careCycle = ["active", "active", "active", "follow_up_required", "completed", "active", "follow_up_required", "archived"];
  for (let i = 0; i < patientNames.length; i += 1) {
    const assigned = [doctors[i % doctors.length]._id];
    if (i % 3 === 0) assigned.push(doctors[(i + 3) % doctors.length]._id);
    const dobYear = 1955 + ((i * 7) % 50);
    const dobMonth = (i % 12) + 1;
    const dobDay = (i % 27) + 1;
    const patient = await createAuthAccount({
      fullName: patientNames[i],
      email: `patient${i + 1}@doctortracker.com`,
      password: patientPassword,
      phone: `+1 415 555 ${String(2000 + i).slice(-4)}`,
      avatar: `https://i.pravatar.cc/300?img=${(i * 3 + 5) % 70 + 1}`,
      role: "patient",
    });
    patient.status = i === 27 ? "suspended" : i === 28 ? "pending" : "active";
    patient.patientProfile = {
      dateOfBirth: new Date(Date.UTC(dobYear, dobMonth - 1, dobDay)),
      gender: i % 2 === 0 ? "female" : "male",
      assignedDoctorIds: assigned,
      careStatus: careCycle[i % careCycle.length],
    };
    await patient.save();
    await User.collection.updateOne(
      { _id: patient._id },
      { $set: { createdAt: daysAgo(160 - i * 4), updatedAt: daysAgo(Math.max(1, 30 - i)) } }
    );
    patients.push(patient);
  }

  console.log("[seed] creating categories...");
  const categories = [];
  for (const category of categoriesSeed) {
    categories.push(
      await Category.create({
        name: category.name,
        slug: slugify(category.name),
        description: category.description,
        status: "active",
      })
    );
  }
  const categoryBySlug = new Map(categories.map((c) => [c.slug, c]));

  console.log("[seed] creating articles...");
  const articles = [];
  for (let i = 0; i < articleSeeds.length; i += 1) {
    const seedArticle = articleSeeds[i];
    const category = categoryBySlug.get(slugify(seedArticle.category));
    const created = daysAgo(75 - i * 3);
    const article = await Article.create({
      authorId: doctors[seedArticle.author]._id,
      title: seedArticle.title,
      slug: slugify(seedArticle.title),
      description: seedArticle.desc,
      coverImage: `https://images.unsplash.com/${seedArticle.cover}?auto=format&fit=crop&w=1200&q=80`,
      content: articleContent(seedArticle.title, seedArticle.desc),
      categoryId: category._id,
      status: seedArticle.status,
      submittedAt: ["pending", "published", "rejected", "unpublished"].includes(seedArticle.status) ? created : undefined,
      publishedAt: seedArticle.status === "published" ? daysAgo(70 - i * 3) : undefined,
      reviewedBy: ["published", "rejected", "unpublished"].includes(seedArticle.status) ? admin._id : undefined,
      reviewedAt: ["published", "rejected", "unpublished"].includes(seedArticle.status) ? daysAgo(69 - i * 3) : undefined,
      reviewNote: seedArticle.status === "rejected" ? "Please add stronger evidence and a clearer medical disclaimer before resubmitting." : "",
      views: seedArticle.status === "published" ? 40 + ((i * 37) % 400) : 0,
    });
    await Article.collection.updateOne(
      { _id: article._id },
      { $set: { createdAt: created, updatedAt: daysAgo(Math.max(1, 60 - i * 2)) } }
    );
    articles.push(article);
  }

  console.log("[seed] creating follow relationships...");
  const followSet = new Set();
  const followDocs = [];
  for (let i = 0; i < 35; i += 1) {
    const patient = patients[i % patients.length];
    const doctor = doctors[(i * 3 + 1) % doctors.length];
    const key = `${patient._id}-${doctor._id}`;
    if (followSet.has(key)) continue;
    followSet.add(key);
    followDocs.push({
      patientId: patient._id,
      doctorId: doctor._id,
      createdAt: daysAgo((i % 45) + 1),
    });
  }
  await Follow.collection.insertMany(followDocs);

  console.log("[seed] creating care status history...");
  const historyDocs = [];
  for (let i = 0; i < patients.length && historyDocs.length < 15; i += 1) {
    const patient = patients[i];
    const status = patient.patientProfile.careStatus;
    if (status === "active") continue;
    historyDocs.push({
      patientId: patient._id,
      changedBy: patient.patientProfile.assignedDoctorIds[0] || admin._id,
      oldStatus: "active",
      newStatus: status,
      note:
        status === "follow_up_required"
          ? "Follow-up review recommended at the next clinic visit."
          : status === "completed"
            ? "Care plan completed; routine monitoring continues."
            : "Record archived after care review.",
      createdAt: daysAgo((i % 20) + 1),
    });
  }
  while (historyDocs.length < 15) {
    const patient = patients[historyDocs.length % patients.length];
    historyDocs.push({
      patientId: patient._id,
      changedBy: admin._id,
      oldStatus: "active",
      newStatus: "follow_up_required",
      note: "Follow-up required after routine review.",
      createdAt: daysAgo((historyDocs.length % 25) + 2),
    });
  }
  await CareStatusHistory.collection.insertMany(historyDocs);

  console.log("[seed] creating activity log...");
  const activityTemplates = [
    { action: "DOCTOR_CREATED", targetType: "user", role: "admin", text: "Created a new doctor account" },
    { action: "PATIENT_CREATED", targetType: "user", role: "admin", text: "Added a new patient record" },
    { action: "PATIENT_ASSIGNED", targetType: "user", role: "admin", text: "Assigned a patient to a doctor" },
    { action: "PATIENT_STATUS_UPDATED", targetType: "user", role: "doctor", text: "Updated a patient's care status" },
    { action: "ARTICLE_SUBMITTED", targetType: "article", role: "doctor", text: "Submitted an article for review" },
    { action: "ARTICLE_APPROVED", targetType: "article", role: "admin", text: "Approved and published an article" },
    { action: "ARTICLE_REJECTED", targetType: "article", role: "admin", text: "Rejected an article with review notes" },
    { action: "DOCTOR_FOLLOWED", targetType: "user", role: "patient", text: "Followed a doctor" },
    { action: "ACCOUNT_SUSPENDED", targetType: "user", role: "admin", text: "Suspended an account" },
  ];
  const activityDocs = [];
  for (let i = 0; i < 40; i += 1) {
    const template = activityTemplates[i % activityTemplates.length];
    const actor =
      template.role === "admin" ? admin : template.role === "doctor" ? doctors[i % doctors.length] : patients[i % patients.length];
    const target =
      template.targetType === "article" ? articles[i % articles.length] : i % 2 === 0 ? patients[i % patients.length] : doctors[i % doctors.length];
    activityDocs.push({
      actorId: actor._id,
      actorRole: template.role,
      action: template.action,
      targetType: template.targetType,
      targetId: target._id,
      description: `${actor.fullName} — ${template.text}`,
      createdAt: daysAgo((i % 35) + 1),
    });
  }
  await Activity.collection.insertMany(activityDocs);

  console.log("[seed] syncing indexes...");
  await Promise.all([
    User.syncIndexes(),
    Category.syncIndexes(),
    Article.syncIndexes(),
    Follow.syncIndexes(),
    Activity.syncIndexes(),
    CareStatusHistory.syncIndexes(),
  ]);

  console.log(
    `[seed] done: ${doctors.length} doctors, ${patients.length} patients, ${categories.length} categories, ${articles.length} articles, ${followDocs.length} follows, ${activityDocs.length} activities, ${historyDocs.length} histories.`
  );

  await disconnectAuthDatabase();
  await disconnectDatabase();
}

seed().catch(async (error) => {
  console.error("[seed] failed:", error);
  await disconnectAuthDatabase().catch(() => {});
  await disconnectDatabase().catch(() => {});
  process.exit(1);
});
