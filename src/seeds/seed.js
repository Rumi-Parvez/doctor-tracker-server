import "dotenv/config";
import { pathToFileURL } from "node:url";
import { Prisma } from "@prisma/client";
import { prisma } from "../config/prisma.js";
import { hashPassword, makeReference } from "../utils/auth.js";
import { addDaysStr, dateStrToUtcDate, formatInTz, todayStrInTz, zonedDateTimeToUtc } from "../utils/time.js";

const TZ = "Asia/Dhaka";
export const DEMO_PASSWORD = "Admin@12345";

const dec = (value) => new Prisma.Decimal(Number(value).toFixed(2));

const SAT_TO_THU = [6, 0, 1, 2, 3, 4];
const ALL_DAYS = [0, 1, 2, 3, 4, 5, 6];

/** Delete every row in FK-safe order. Used by the seed and the test harness. */
export async function resetDatabase() {
  const deletions = [
    "auditLog", "notificationDelivery", "notification", "reportRevision", "medicalReport",
    "laboratoryResult", "sample", "diagnosticOrderItem", "payment", "refund", "invoiceItem", "invoice",
    "diagnosticOrder", "queueEntry", "consultation", "appointmentStatusHistory", "appointment",
    "slotReservation", "scheduleException", "doctorLeave", "doctorSchedule", "doctorBranchAssignment",
    "follow", "article", "category", "idempotencyKey", "diagnosticTest", "diagnosticCategory",
    "patient", "doctor", "user", "specialization", "branch", "organization",
  ];
  for (const model of deletions) {
    await prisma[model].deleteMany();
  }
}

function at(dateStr, timeStr) {
  return zonedDateTimeToUtc(dateStr, timeStr, TZ);
}

export async function seed(options = {}) {
  const {
    silent = false,
    password = DEMO_PASSWORD,
    adminName = process.env.ADMIN_NAME || "Platform Admin",
    adminEmail = process.env.ADMIN_EMAIL || "admin@careguid.com",
    adminPassword = process.env.ADMIN_PASSWORD || DEMO_PASSWORD,
  } = options;

  const started = Date.now();
  await resetDatabase();

  const demoHash = await hashPassword(password);
  const adminHash = adminPassword === password ? demoHash : await hashPassword(adminPassword);

  const today = todayStrInTz(TZ);
  const yesterday = addDaysStr(today, -1);
  const twoDaysAgo = addDaysStr(today, -2);
  const tomorrow = addDaysStr(today, 1);
  const inDays = (n) => addDaysStr(today, n);

  /* ----------------------------- Organization ---------------------------- */
  const org = await prisma.organization.create({
    data: {
      name: "CareGuid Healthcare & Diagnostic Center",
      timezone: TZ,
      currency: "BDT",
      address: "House 12, Road 5, Dhanmondi, Dhaka 1205, Bangladesh",
      phone: "+880 1711-000000",
      email: "hello@careguid.com",
    },
  });

  const [dhk, gul, ctg] = await Promise.all([
    prisma.branch.create({
      data: {
        organizationId: org.id, name: "Dhanmondi", code: "DHK-DHAN", address: "House 12, Road 5, Dhanmondi", city: "Dhaka",
        phone: "+880 1711-000101", email: "dhanmondi@careguid.com", openTime: "08:00", closeTime: "22:00", timezone: TZ,
      },
    }),
    prisma.branch.create({
      data: {
        organizationId: org.id, name: "Gulshan", code: "DHK-GUL", address: "House 45, Road 11, Gulshan-1", city: "Dhaka",
        phone: "+880 1711-000102", email: "gulshan@careguid.com", openTime: "08:00", closeTime: "22:00", timezone: TZ,
      },
    }),
    prisma.branch.create({
      data: {
        organizationId: org.id, name: "Chattogram", code: "CTG-AGR", address: "210 CDA Avenue, Nasirabad", city: "Chattogram",
        phone: "+880 1711-000103", email: "chattogram@careguid.com", openTime: "09:00", closeTime: "21:00", timezone: TZ,
      },
    }),
  ]);
  const branches = { dhk, gul, ctg };

  /* ---------------------------- Specializations -------------------------- */
  const specializationSeed = [
    ["General Medicine", "general-medicine", "Primary care, fever, infections and long-term disease management.", "Stethoscope"],
    ["Cardiology", "cardiology", "Heart health, blood pressure, chest pain and cardiac diagnostics.", "HeartPulse"],
    ["Dermatology", "dermatology", "Skin, hair and nail conditions for all age groups.", "Sparkles"],
    ["Pediatrics", "pediatrics", "Child health, growth monitoring, vaccination and childhood illnesses.", "Baby"],
    ["Gynecology & Obstetrics", "gynecology-obstetrics", "Women's reproductive health, pregnancy care and PCOS management.", "Flower2"],
    ["Orthopedics", "orthopedics", "Bone, joint, spine and sports injury care.", "Bone"],
    ["Neurology", "neurology", "Headache, epilepsy, stroke, nerve and memory disorders.", "Brain"],
    ["ENT", "ent", "Ear, nose, throat, sinus and voice-related problems.", "Ear"],
  ];
  const specs = {};
  for (const [name, slug, description, icon] of specializationSeed) {
    specs[slug] = await prisma.specialization.create({ data: { name, slug, description, icon } });
  }

  /* -------------------------------- Users -------------------------------- */
  const userData = (u) => ({
    email: u.email,
    fullName: u.fullName,
    phone: u.phone || "",
    avatar: u.avatar || "",
    role: u.role,
    branchId: u.branchId ?? null,
    passwordHash: u.passwordHash || demoHash,
  });

  const admin = await prisma.user.create({
    data: userData({ email: adminEmail, fullName: adminName, role: "SUPER_ADMIN", phone: "+880 1711-000000", passwordHash: adminHash }),
  });

  const staff = {};
  const staffSeed = [
    ["managerDhk", "Farzana Karim", "manager.dhanmondi@careguid.com", "BRANCH_MANAGER", "dhk", "+880 1711-000201"],
    ["managerGul", "Imran Chowdhury", "manager.gulshan@careguid.com", "BRANCH_MANAGER", "gul", "+880 1711-000202"],
    ["managerCtg", "Shahidul Alam", "manager.chattogram@careguid.com", "BRANCH_MANAGER", "ctg", "+880 1711-000203"],
    ["receptionDhk", "Jannatul Ferdous", "reception.dhanmondi@careguid.com", "RECEPTIONIST", "dhk", "+880 1711-000301"],
    ["receptionGul", "Rubel Mia", "reception.gulshan@careguid.com", "RECEPTIONIST", "gul", "+880 1711-000302"],
    ["receptionCtg", "Mitu Das", "reception.chattogram@careguid.com", "RECEPTIONIST", "ctg", "+880 1711-000303"],
    ["labTech", "Sujan Chandra Das", "lab.tech@careguid.com", "LAB_TECHNICIAN", "dhk", "+880 1711-000401"],
    ["labReviewer", "Salma Khatun", "lab.reviewer@careguid.com", "LAB_REVIEWER", "dhk", "+880 1711-000402"],
    ["accountant", "Nazmul Islam", "accountant@careguid.com", "ACCOUNTANT", "dhk", "+880 1711-000501"],
  ];
  for (const [key, fullName, email, role, branchKey, phone] of staffSeed) {
    staff[key] = await prisma.user.create({ data: userData({ email, fullName, role, branchId: branches[branchKey].id, phone }) });
  }

  /* ------------------------------- Doctors ------------------------------- */
  const addSchedules = async (doctorId, branchKey, days, windows) => {
    const rows = [];
    for (const dayOfWeek of days) {
      for (const w of windows) {
        rows.push({
          doctorId,
          branchId: branches[branchKey].id,
          dayOfWeek,
          startTime: w.start,
          endTime: w.end,
          slotDuration: w.duration || 30,
          breakStart: w.breakStart || null,
          breakEnd: w.breakEnd || null,
          isActive: true,
        });
      }
    }
    await prisma.doctorSchedule.createMany({ data: rows });
  };

  const makeDoctor = async ({ email, fullName, phone, specializationSlug, qualifications, experienceYears, consultationFee, bio, languages = "English, Bangla", branchFees }) => {
    const user = await prisma.user.create({
      data: userData({ email, fullName, role: "DOCTOR", phone, branchId: branches[branchFees[0].branch].id }),
    });
    const doctor = await prisma.doctor.create({
      data: {
        doctorCode: makeReference("DOC"),
        userId: user.id,
        specializationId: specs[specializationSlug].id,
        qualifications,
        experienceYears,
        consultationFee: dec(consultationFee),
        bio,
        languages,
        assignments: {
          create: branchFees.map((bf) => ({
            branchId: branches[bf.branch].id,
            consultationFee: dec(bf.fee ?? consultationFee),
          })),
        },
      },
    });
    return { user, doctor };
  };

  const doctors = {};
  doctors.ayesha = await makeDoctor({
    email: "dr.ayesha.rahman@careguid.com", fullName: "Ayesha Rahman", phone: "+880 1711-000601",
    specializationSlug: "general-medicine", qualifications: "MBBS, FCPS (Medicine)", experienceYears: 12, consultationFee: 800,
    bio: "Dr. Ayesha Rahman is an internal medicine consultant with 12 years of experience in managing fever, infections, diabetes and hypertension. She leads the general medicine outpatient service at CareGuid.",
    branchFees: [{ branch: "dhk", fee: 800 }, { branch: "gul", fee: 1000 }],
  });
  await addSchedules(doctors.ayesha.doctor.id, "dhk", ALL_DAYS, [{ start: "09:00", end: "13:00" }, { start: "17:00", end: "21:00" }]);
  await addSchedules(doctors.ayesha.doctor.id, "gul", [6, 1, 3], [{ start: "18:00", end: "22:00" }]);

  doctors.kabir = await makeDoctor({
    email: "dr.rahman.kabir@careguid.com", fullName: "Rahman Kabir", phone: "+880 1711-000602",
    specializationSlug: "cardiology", qualifications: "MBBS, MD (Cardiology), FCPS", experienceYears: 18, consultationFee: 1500,
    bio: "Dr. Rahman Kabir is a senior interventional cardiologist. He treats coronary artery disease, heart failure, arrhythmia and hypertension, and supervises the cardiac diagnostic service.",
    branchFees: [{ branch: "dhk", fee: 1500 }, { branch: "gul", fee: 1800 }],
  });
  await addSchedules(doctors.kabir.doctor.id, "dhk", SAT_TO_THU, [{ start: "10:00", end: "14:00" }, { start: "18:00", end: "22:00" }]);
  await addSchedules(doctors.kabir.doctor.id, "gul", [0, 2, 4], [{ start: "17:00", end: "21:00" }]);

  doctors.nusrat = await makeDoctor({
    email: "dr.nusrat.jahan@careguid.com", fullName: "Nusrat Jahan", phone: "+880 1711-000603",
    specializationSlug: "dermatology", qualifications: "MBBS, DDV", experienceYears: 9, consultationFee: 1000,
    bio: "Dr. Nusrat Jahan specialises in acne, eczema, allergic rashes, pigmentation and hair fall. She runs the evening dermatology clinic at Dhanmondi.",
    branchFees: [{ branch: "dhk", fee: 1000 }],
  });
  await addSchedules(doctors.nusrat.doctor.id, "dhk", ALL_DAYS, [{ start: "16:00", end: "21:00" }]);
  await prisma.scheduleException.create({
    data: { doctorId: doctors.nusrat.doctor.id, branchId: dhk.id, date: dateStrToUtcDate(inDays(10)), isClosed: true, note: "Academic conference — clinic closed" },
  });

  doctors.tanvir = await makeDoctor({
    email: "dr.tanvir.ahmed@careguid.com", fullName: "Tanvir Ahmed", phone: "+880 1711-000604",
    specializationSlug: "pediatrics", qualifications: "MBBS, FCPS (Paediatrics)", experienceYears: 11, consultationFee: 900,
    bio: "Dr. Tanvir Ahmed provides comprehensive paediatric care including newborn follow-up, vaccination, nutrition counselling and management of childhood infections.",
    branchFees: [{ branch: "dhk", fee: 900 }, { branch: "ctg", fee: 900 }],
  });
  await addSchedules(doctors.tanvir.doctor.id, "dhk", ALL_DAYS, [{ start: "09:00", end: "13:00" }, { start: "17:00", end: "21:00" }]);
  await addSchedules(doctors.tanvir.doctor.id, "ctg", SAT_TO_THU, [{ start: "17:00", end: "21:00" }]);

  doctors.sadia = await makeDoctor({
    email: "dr.sadia.islam@careguid.com", fullName: "Sadia Islam", phone: "+880 1711-000605",
    specializationSlug: "gynecology-obstetrics", qualifications: "MBBS, FCPS (Obs & Gynae)", experienceYears: 14, consultationFee: 1200,
    bio: "Dr. Sadia Islam has 14 years of experience in antenatal care, high-risk pregnancy, infertility and PCOS management. She is committed to respectful, evidence-based women's healthcare.",
    branchFees: [{ branch: "dhk", fee: 1200 }, { branch: "gul", fee: 1400 }],
  });
  await addSchedules(doctors.sadia.doctor.id, "dhk", SAT_TO_THU, [{ start: "10:00", end: "14:00", breakStart: "12:00", breakEnd: "12:30" }, { start: "18:00", end: "22:00" }]);
  await addSchedules(doctors.sadia.doctor.id, "gul", [0, 3], [{ start: "18:00", end: "22:00" }]);

  doctors.mahmud = await makeDoctor({
    email: "dr.mahmud.hasan@careguid.com", fullName: "Mahmud Hasan", phone: "+880 1711-000606",
    specializationSlug: "orthopedics", qualifications: "MBBS, MS (Orthopaedics)", experienceYears: 10, consultationFee: 1100,
    bio: "Dr. Mahmud Hasan treats fractures, knee and shoulder pain, back pain and sports injuries, with a special interest in joint-preserving care.",
    branchFees: [{ branch: "gul", fee: 1100 }, { branch: "ctg", fee: 1000 }],
  });
  await addSchedules(doctors.mahmud.doctor.id, "gul", SAT_TO_THU, [{ start: "17:00", end: "22:00" }]);
  await addSchedules(doctors.mahmud.doctor.id, "ctg", [6, 1, 3], [{ start: "10:00", end: "14:00" }, { start: "17:00", end: "21:00" }]);

  doctors.farhana = await makeDoctor({
    email: "dr.farhana.akter@careguid.com", fullName: "Farhana Akter", phone: "+880 1711-000607",
    specializationSlug: "neurology", qualifications: "MBBS, MD (Neurology)", experienceYears: 13, consultationFee: 1400,
    bio: "Dr. Farhana Akter is a neurologist experienced in migraine, epilepsy, stroke rehabilitation, peripheral neuropathy and movement disorders.",
    branchFees: [{ branch: "gul", fee: 1400 }],
  });
  await addSchedules(doctors.farhana.doctor.id, "gul", SAT_TO_THU, [{ start: "17:00", end: "21:00" }]);
  await addSchedules(doctors.farhana.doctor.id, "gul", [5], [{ start: "10:00", end: "13:00" }]);

  doctors.arshad = await makeDoctor({
    email: "dr.arshad.hossain@careguid.com", fullName: "Arshad Hossain", phone: "+880 1711-000608",
    specializationSlug: "ent", qualifications: "MBBS, MS (ENT)", experienceYears: 8, consultationFee: 900,
    bio: "Dr. Arshad Hossain manages chronic sinusitis, tonsillitis, hearing loss, vertigo and voice disorders at the Chattogram branch.",
    branchFees: [{ branch: "ctg", fee: 900 }],
  });
  await addSchedules(doctors.arshad.doctor.id, "ctg", SAT_TO_THU, [{ start: "17:00", end: "21:00" }]);
  await addSchedules(doctors.arshad.doctor.id, "ctg", [5], [{ start: "15:00", end: "21:00" }]);

  /* ------------------------------- Leaves -------------------------------- */
  await prisma.doctorLeave.create({
    data: { doctorId: doctors.tanvir.doctor.id, branchId: dhk.id, startDate: dateStrToUtcDate(inDays(8)), endDate: dateStrToUtcDate(inDays(8)), reason: "Family medical emergency", status: "PENDING", requestedById: doctors.tanvir.user.id },
  });
  await prisma.doctorLeave.create({
    data: {
      doctorId: doctors.arshad.doctor.id, branchId: ctg.id, startDate: dateStrToUtcDate(inDays(4)), endDate: dateStrToUtcDate(inDays(6)),
      reason: "Annual leave", status: "APPROVED", requestedById: doctors.arshad.user.id, reviewedById: admin.id, reviewedAt: new Date(),
    },
  });

  /* ------------------------------- Patients ------------------------------ */
  const makePatient = async ({ email, fullName, gender, dob, bloodGroup, phone, address, branchKey, emergencyContactName, emergencyContactPhone }) => {
    const user = await prisma.user.create({
      data: userData({ email, fullName, role: "PATIENT", phone, branchId: branches[branchKey].id }),
    });
    return prisma.patient.create({
      data: {
        patientCode: makeReference("PAT"), userId: user.id, dateOfBirth: dateStrToUtcDate(dob), gender, bloodGroup, address,
        emergencyContactName, emergencyContactPhone, branchId: branches[branchKey].id,
      },
    });
  };

  const patients = {};
  patients.rahim = await makePatient({
    email: "patient@careguid.com", fullName: "Rahim Uddin", gender: "male", dob: "1992-04-18", bloodGroup: "O+", phone: "+880 1712-100001",
    address: "House 27, Road 3, Dhanmondi, Dhaka", branchKey: "dhk", emergencyContactName: "Rahima Begum", emergencyContactPhone: "+880 1712-100011",
  });
  patients.fatema = await makePatient({
    email: "fatema.begum@careguid.com", fullName: "Fatema Begum", gender: "female", dob: "1988-09-02", bloodGroup: "A+", phone: "+880 1712-100002",
    address: "Flat 4B, Road 9/A, Dhanmondi, Dhaka", branchKey: "dhk", emergencyContactName: "Abdul Malek", emergencyContactPhone: "+880 1712-100012",
  });
  patients.nusratA = await makePatient({
    email: "nusrat.akter@careguid.com", fullName: "Nusrat Akter", gender: "female", dob: "1996-07-11", bloodGroup: "AB+", phone: "+880 1712-100003",
    address: "House 5, Road 2, Jigatola, Dhaka", branchKey: "dhk", emergencyContactName: "Kamal Hossain", emergencyContactPhone: "+880 1712-100013",
  });
  patients.karim = await makePatient({
    email: "karim.hossain@careguid.com", fullName: "Karim Hossain", gender: "male", dob: "1979-01-25", bloodGroup: "B+", phone: "+880 1712-100004",
    address: "House 45, Road 11, Gulshan-1, Dhaka", branchKey: "gul", emergencyContactName: "Rokeya Hossain", emergencyContactPhone: "+880 1712-100014",
  });
  patients.sharmin = await makePatient({
    email: "sharmin.sultana@careguid.com", fullName: "Sharmin Sultana", gender: "female", dob: "1990-12-05", bloodGroup: "O-", phone: "+880 1712-100005",
    address: "House 19, Zakir Hossain Road, Khulshi, Chattogram", branchKey: "ctg", emergencyContactName: "Anwar Sultana", emergencyContactPhone: "+880 1712-100015",
  });

  /* --------------------------- Follows ----------------------------------- */
  await prisma.follow.createMany({
    data: [
      { patientId: patients.rahim.id, doctorId: doctors.ayesha.doctor.id },
      { patientId: patients.nusratA.id, doctorId: doctors.nusrat.doctor.id },
      { patientId: patients.fatema.id, doctorId: doctors.ayesha.doctor.id },
    ],
  });

  /* --------------------------- Diagnostics ------------------------------- */
  const diagSeed = [
    ["Hematology", "Blood cell counts and coagulation studies", [
      ["CBC", "Complete Blood Count (CBC)", 500, 6, "Hb, WBC and platelet counts used to screen anaemia, infection and dengue."],
      ["HB", "Hemoglobin (Hb)", 200, 4, "Screening test for anaemia."],
      ["ESR", "Erythrocyte Sedimentation Rate (ESR)", 250, 4, "Non-specific marker of inflammation and infection."],
    ]],
    ["Biochemistry", "Blood sugar, lipids, kidney and liver function", [
      ["FBS", "Fasting Blood Sugar (FBS)", 300, 4, "Blood glucose after at least 8 hours of fasting."],
      ["RBS", "Random Blood Sugar (RBS)", 300, 4, "Blood glucose at any time of day."],
      ["HBA1C", "HbA1c (Glycated Hemoglobin)", 1200, 24, "Average blood glucose over the last 3 months."],
      ["SCREAT", "Serum Creatinine", 500, 8, "Kidney function assessment."],
      ["LIPID", "Lipid Profile", 1400, 12, "Total cholesterol, LDL, HDL and triglycerides."],
      ["SGPT", "SGPT (ALT)", 450, 8, "Liver enzyme marker."],
    ]],
    ["Microbiology & Serology", "Infection screening and cultures", [
      ["DENGUE", "Dengue NS1 Antigen", 800, 12, "Early marker of dengue infection."],
      ["WIDAL", "Widal Test", 600, 24, "Screening for enteric fever."],
      ["URINEC", "Urine Culture & Sensitivity", 1200, 72, "Identifies urinary tract infection and antibiotic sensitivity."],
      ["CRP", "C-Reactive Protein (CRP)", 700, 8, "Marker of acute inflammation."],
    ]],
    ["Hormone & Thyroid", "Endocrine and fertility related tests", [
      ["TSH", "Thyroid Stimulating Hormone (TSH)", 900, 24, "First-line test for thyroid disorders."],
      ["FT4", "Free Thyroxine (FT4)", 900, 24, "Confirms thyroid function when TSH is abnormal."],
    ]],
    ["Urine & Stool", "Routine examination", [
      ["URINE", "Urine R/M/E", 300, 4, "Screens for urinary tract infection, protein and sugar."],
      ["STOOL", "Stool R/M/E", 300, 6, "Screens for parasites, infection and occult blood."],
    ]],
    ["Imaging & Cardiology", "Bedside diagnostic procedures", [
      ["ECG", "ECG (12 Lead)", 500, 2, "Records heart rhythm and detects ischaemic changes."],
      ["ECHO", "Echo Color Doppler", 3500, 24, "Ultrasound assessment of heart structure and function."],
      ["USG", "USG Whole Abdomen", 1500, 24, "Ultrasound of abdominal organs."],
    ]],
  ];
  const tests = {};
  for (const [catName, catDesc, testList] of diagSeed) {
    const category = await prisma.diagnosticCategory.create({
      data: { name: catName, slug: catName.toLowerCase().replaceAll(" & ", "-").replaceAll(" ", "-"), description: catDesc },
    });
    for (const [code, name, price, tat, description] of testList) {
      tests[code] = await prisma.diagnosticTest.create({
        data: { categoryId: category.id, code, name, price: dec(price), turnaroundHours: tat, description },
      });
    }
  }

  /* ----------------------- Appointments & clinical ----------------------- */
  const bookingHistory = (bookedById, extra = []) => ({
    create: [
      { toStatus: "CONFIRMED", changedById: bookedById, note: "Appointment confirmed", createdAt: new Date() },
      ...extra,
    ],
  });

  const appt1 = await prisma.appointment.create({
    data: {
      appointmentCode: makeReference("APT"), bookingReference: makeReference("BKG"), patientId: patients.rahim.id, doctorId: doctors.ayesha.doctor.id,
      branchId: dhk.id, startsAt: at(today, "10:00"), endsAt: at(today, "10:30"), status: "COMPLETED", consultationFee: dec(800),
      bookedById: staff.receptionDhk.id, checkedInAt: at(today, "09:50"), startedAt: at(today, "10:02"), completedAt: at(today, "10:20"),
      history: bookingHistory(staff.receptionDhk.id),
    },
  });
  const appt2 = await prisma.appointment.create({
    data: {
      appointmentCode: makeReference("APT"), bookingReference: makeReference("BKG"), patientId: patients.fatema.id, doctorId: doctors.ayesha.doctor.id,
      branchId: dhk.id, startsAt: at(today, "11:30"), endsAt: at(today, "12:00"), status: "CHECKED_IN", consultationFee: dec(800),
      bookedById: staff.receptionDhk.id, checkedInAt: at(today, "11:20"),
      history: bookingHistory(staff.receptionDhk.id, [{ fromStatus: "CONFIRMED", toStatus: "CHECKED_IN", changedById: staff.receptionDhk.id, note: "Patient checked in" }]),
    },
  });
  const appt3 = await prisma.appointment.create({
    data: {
      appointmentCode: makeReference("APT"), bookingReference: makeReference("BKG"), patientId: patients.nusratA.id, doctorId: doctors.nusrat.doctor.id,
      branchId: dhk.id, startsAt: at(today, "18:30"), endsAt: at(today, "19:00"), status: "CONFIRMED", consultationFee: dec(1000),
      bookedById: staff.receptionDhk.id, history: bookingHistory(staff.receptionDhk.id),
    },
  });
  const appt4 = await prisma.appointment.create({
    data: {
      appointmentCode: makeReference("APT"), bookingReference: makeReference("BKG"), patientId: patients.karim.id, doctorId: doctors.sadia.doctor.id,
      branchId: gul.id, startsAt: at(today, "18:00"), endsAt: at(today, "18:30"), status: "CONFIRMED", consultationFee: dec(1400),
      bookedById: staff.receptionGul.id, history: bookingHistory(staff.receptionGul.id),
    },
  });
  const appt5 = await prisma.appointment.create({
    data: {
      appointmentCode: makeReference("APT"), bookingReference: makeReference("BKG"), patientId: patients.fatema.id, doctorId: doctors.nusrat.doctor.id,
      branchId: dhk.id, startsAt: at(yesterday, "17:00"), endsAt: at(yesterday, "17:30"), status: "COMPLETED", consultationFee: dec(1000),
      bookedById: staff.receptionDhk.id, checkedInAt: at(yesterday, "16:50"), startedAt: at(yesterday, "17:02"), completedAt: at(yesterday, "17:20"),
      history: bookingHistory(staff.receptionDhk.id),
    },
  });
  const appt6 = await prisma.appointment.create({
    data: {
      appointmentCode: makeReference("APT"), bookingReference: makeReference("BKG"), patientId: patients.karim.id, doctorId: doctors.mahmud.doctor.id,
      branchId: gul.id, startsAt: at(twoDaysAgo, "17:30"), endsAt: at(twoDaysAgo, "18:00"), status: "COMPLETED", consultationFee: dec(1100),
      bookedById: staff.receptionGul.id, checkedInAt: at(twoDaysAgo, "17:20"), startedAt: at(twoDaysAgo, "17:32"), completedAt: at(twoDaysAgo, "17:50"),
      history: bookingHistory(staff.receptionGul.id),
    },
  });
  const appt7 = await prisma.appointment.create({
    data: {
      appointmentCode: makeReference("APT"), bookingReference: makeReference("BKG"), patientId: patients.rahim.id, doctorId: doctors.ayesha.doctor.id,
      branchId: dhk.id, startsAt: at(tomorrow, "10:00"), endsAt: at(tomorrow, "10:30"), status: "CONFIRMED", consultationFee: dec(800),
      notes: "Follow-up after fever", bookedById: patients.rahim.userId, history: bookingHistory(patients.rahim.userId),
    },
  });
  const appt8 = await prisma.appointment.create({
    data: {
      appointmentCode: makeReference("APT"), bookingReference: makeReference("BKG"), patientId: patients.nusratA.id, doctorId: doctors.ayesha.doctor.id,
      branchId: dhk.id, startsAt: at(tomorrow, "17:00"), endsAt: at(tomorrow, "17:30"), status: "CONFIRMED", consultationFee: dec(800),
      bookedById: patients.nusratA.userId, history: bookingHistory(patients.nusratA.userId),
    },
  });
  const appt9 = await prisma.appointment.create({
    data: {
      appointmentCode: makeReference("APT"), bookingReference: makeReference("BKG"), patientId: patients.rahim.id, doctorId: doctors.kabir.doctor.id,
      branchId: dhk.id, startsAt: at(inDays(3), "10:00"), endsAt: at(inDays(3), "10:30"), status: "CONFIRMED", consultationFee: dec(1500),
      notes: "Cardiac check-up", bookedById: patients.rahim.userId, history: bookingHistory(patients.rahim.userId),
    },
  });
  const appt10 = await prisma.appointment.create({
    data: {
      appointmentCode: makeReference("APT"), bookingReference: makeReference("BKG"), patientId: patients.sharmin.id, doctorId: doctors.arshad.doctor.id,
      branchId: ctg.id, startsAt: at(tomorrow, "18:00"), endsAt: at(tomorrow, "18:30"), status: "CONFIRMED", consultationFee: dec(900),
      bookedById: staff.receptionCtg.id, history: bookingHistory(staff.receptionCtg.id),
    },
  });

  /* -------------------------------- Queue -------------------------------- */
  await prisma.queueEntry.createMany({
    data: [
      { branchId: dhk.id, doctorId: doctors.ayesha.doctor.id, appointmentId: appt1.id, patientId: patients.rahim.id, queueDate: dateStrToUtcDate(today), queueNumber: 1, status: "COMPLETED", checkedInAt: at(today, "09:50"), calledAt: at(today, "10:00"), completedAt: at(today, "10:20") },
      { branchId: dhk.id, doctorId: doctors.ayesha.doctor.id, appointmentId: appt2.id, patientId: patients.fatema.id, queueDate: dateStrToUtcDate(today), queueNumber: 2, status: "WAITING", checkedInAt: at(today, "11:20") },
    ],
  });

  /* ----------------------------- Consultations --------------------------- */
  const consult1 = await prisma.consultation.create({
    data: {
      appointmentId: appt1.id, patientId: patients.rahim.id, doctorId: doctors.ayesha.doctor.id,
      symptoms: "Fever with body ache and headache for 3 days.", diagnosis: "Acute viral fever with suspected dengue — advised CBC and Dengue NS1.",
      notes: "Vitals stable. No warning signs. Encourage oral fluids and paracetamol as needed.",
      followUpInstructions: "Return immediately if fever persists beyond 5 days or warning signs appear.", followUpDate: dateStrToUtcDate(inDays(3)), completedAt: at(today, "10:20"),
    },
  });
  const consult5 = await prisma.consultation.create({
    data: {
      appointmentId: appt5.id, patientId: patients.fatema.id, doctorId: doctors.nusrat.doctor.id,
      symptoms: "Itchy rash on both forearms for 1 week.", diagnosis: "Allergic contact dermatitis",
      notes: "Avoid suspected allergen (new detergent). Topical emollients and short course of antihistamine advised.",
      followUpInstructions: "Review after 2 weeks if no improvement.", followUpDate: dateStrToUtcDate(inDays(14)), completedAt: at(yesterday, "17:20"),
    },
  });
  const consult6 = await prisma.consultation.create({
    data: {
      appointmentId: appt6.id, patientId: patients.karim.id, doctorId: doctors.mahmud.doctor.id,
      symptoms: "Right knee pain and stiffness for 2 months, worse on stairs.", diagnosis: "Early osteoarthritis of right knee",
      notes: "Weight reduction and quadriceps strengthening advised. X-ray shows mild joint space narrowing.",
      followUpInstructions: "Physiotherapy 3 sessions per week for 4 weeks.", followUpDate: dateStrToUtcDate(inDays(14)), completedAt: at(twoDaysAgo, "17:50"),
    },
  });

  /* -------------------------- Diagnostic orders -------------------------- */
  const order1 = await prisma.diagnosticOrder.create({
    data: {
      orderCode: makeReference("ORD"), patientId: patients.rahim.id, doctorId: doctors.ayesha.doctor.id, branchId: dhk.id,
      consultationId: consult1.id, appointmentId: appt1.id, status: "PUBLISHED", notes: "Dengue screening", totalAmount: dec(1300),
      items: {
        create: [
          { testId: tests.CBC.id, price: dec(500), status: "PUBLISHED", result: { create: { value: "Hb 13.2 g/dL; WBC 5.6 x10^3/uL; Platelets 210 x10^3/uL", unit: "—", referenceRange: "Hb 13–17, WBC 4–11, Platelets 150–400", flag: "NORMAL", enteredById: staff.labTech.id } } },
          { testId: tests.DENGUE.id, price: dec(800), status: "PUBLISHED", result: { create: { value: "Negative", unit: "", referenceRange: "Negative", flag: "NORMAL", enteredById: staff.labTech.id } } },
        ],
      },
      samples: { create: [{ sampleCode: makeReference("SMP"), sampleType: "Blood", status: "COLLECTED", collectedById: staff.labTech.id, collectedAt: at(today, "10:35") }] },
    },
    include: { items: { include: { test: true, result: true } } },
  });
  const order1Snapshot = {
    summary: "Complete Blood Count and Dengue NS1 Antigen are within normal limits.",
    findings: "CBC shows normal haemoglobin, total leucocyte count and platelet count. Dengue NS1 antigen is negative.",
    results: order1.items.map((i) => ({ testCode: i.test.code, testName: i.test.name, value: i.result.value, unit: i.result.unit, referenceRange: i.result.referenceRange, flag: i.result.flag })),
  };
  const report1 = await prisma.medicalReport.create({
    data: {
      reportCode: makeReference("RPT"), orderId: order1.id, patientId: patients.rahim.id, branchId: dhk.id, doctorId: doctors.ayesha.doctor.id,
      status: "PUBLISHED", summary: "Complete Blood Count and Dengue NS1 Antigen are within normal limits. No laboratory evidence of acute dengue infection.",
      findings: "CBC shows normal haemoglobin, leucocyte and platelet counts. Dengue NS1 antigen is negative. Advised hydration and symptomatic care.",
      reviewedById: staff.labReviewer.id, reviewedAt: at(today, "11:15"), reviewNote: "Verified and approved for release.", publishedAt: at(today, "11:20"),
      revisions: {
        create: [
          { revisionNo: 1, content: { summary: "Initial draft for review", results: order1Snapshot.results }, note: "Initial report submitted for review", changedById: staff.labTech.id },
          { revisionNo: 2, content: order1Snapshot, note: "Final approved content", changedById: staff.labReviewer.id },
        ],
      },
    },
  });

  const order2 = await prisma.diagnosticOrder.create({
    data: {
      orderCode: makeReference("ORD"), patientId: patients.fatema.id, branchId: dhk.id, status: "SAMPLE_COLLECTED", notes: "Walk-in fever profile", totalAmount: dec(750),
      items: {
        create: [
          { testId: tests.CBC.id, price: dec(500), status: "SAMPLE_COLLECTED" },
          { testId: tests.ESR.id, price: dec(250), status: "SAMPLE_COLLECTED" },
        ],
      },
      samples: { create: [{ sampleCode: makeReference("SMP"), sampleType: "Blood", status: "COLLECTED", collectedById: staff.labTech.id, collectedAt: at(today, "09:40") }] },
    },
  });

  const order3 = await prisma.diagnosticOrder.create({
    data: {
      orderCode: makeReference("ORD"), patientId: patients.nusratA.id, doctorId: doctors.ayesha.doctor.id, branchId: dhk.id, status: "UNDER_REVIEW",
      notes: "Routine health screening", totalAmount: dec(2600),
      items: {
        create: [
          { testId: tests.LIPID.id, price: dec(1400), status: "RESULT_ENTERED", result: { create: { value: "Total Cholesterol 178 mg/dL; LDL 104 mg/dL; HDL 48 mg/dL; Triglycerides 130 mg/dL", unit: "mg/dL", referenceRange: "TC <200, LDL <130, HDL >40, TG <150", flag: "NORMAL", enteredById: staff.labTech.id } } },
          { testId: tests.FBS.id, price: dec(300), status: "RESULT_ENTERED", result: { create: { value: "5.4", unit: "mmol/L", referenceRange: "3.9–5.6", flag: "NORMAL", enteredById: staff.labTech.id } } },
          { testId: tests.TSH.id, price: dec(900), status: "RESULT_ENTERED", result: { create: { value: "2.8", unit: "uIU/mL", referenceRange: "0.4–4.0", flag: "NORMAL", enteredById: staff.labTech.id } } },
        ],
      },
      samples: { create: [{ sampleCode: makeReference("SMP"), sampleType: "Blood", status: "COLLECTED", collectedById: staff.labTech.id, collectedAt: at(today, "08:55") }] },
    },
    include: { items: { include: { test: true, result: true } } },
  });
  const order3Snapshot = {
    summary: "Routine screening panel within normal limits",
    findings: "Lipid profile, fasting blood sugar and TSH are all within reference ranges.",
    results: order3.items.map((i) => ({ testCode: i.test.code, testName: i.test.name, value: i.result.value, unit: i.result.unit, referenceRange: i.result.referenceRange, flag: i.result.flag })),
  };
  const report3 = await prisma.medicalReport.create({
    data: {
      reportCode: makeReference("RPT"), orderId: order3.id, patientId: patients.nusratA.id, branchId: dhk.id, doctorId: doctors.ayesha.doctor.id,
      status: "UNDER_REVIEW", summary: "Lipid profile, fasting blood sugar and TSH are within normal limits.",
      findings: "No dyslipidaemia, diabetes or thyroid dysfunction detected in this screening panel.",
      revisions: { create: [{ revisionNo: 1, content: order3Snapshot, note: "Initial report submitted for review", changedById: staff.labTech.id }] },
    },
  });

  /* -------------------------------- Invoices ----------------------------- */
  const invoice1 = await prisma.invoice.create({
    data: {
      invoiceNumber: makeReference("INV"), patientId: patients.rahim.id, branchId: dhk.id, appointmentId: appt1.id, subtotal: dec(800), total: dec(800),
      paidAmount: dec(800), balance: dec(0), status: "PAID", createdById: doctors.ayesha.user.id, createdAt: at(today, "10:22"),
      items: { create: [{ description: "Consultation - General Medicine with Dr. Ayesha Rahman", quantity: 1, unitPrice: dec(800), total: dec(800) }] },
    },
  });
  const invoice2 = await prisma.invoice.create({
    data: {
      invoiceNumber: makeReference("INV"), patientId: patients.rahim.id, branchId: dhk.id, orderId: order1.id, subtotal: dec(1300), total: dec(1300),
      paidAmount: dec(1300), balance: dec(0), status: "PAID", createdById: doctors.ayesha.user.id, createdAt: at(today, "10:26"),
      items: {
        create: [
          { description: "Diagnostic: Complete Blood Count (CBC)", quantity: 1, unitPrice: dec(500), total: dec(500) },
          { description: "Diagnostic: Dengue NS1 Antigen", quantity: 1, unitPrice: dec(800), total: dec(800) },
        ],
      },
    },
  });
  const invoice3 = await prisma.invoice.create({
    data: {
      invoiceNumber: makeReference("INV"), patientId: patients.fatema.id, branchId: dhk.id, appointmentId: appt5.id, subtotal: dec(1000), total: dec(1000),
      paidAmount: dec(0), balance: dec(1000), status: "UNPAID", createdById: doctors.nusrat.user.id, createdAt: at(yesterday, "17:22"),
      items: { create: [{ description: "Consultation - Dermatology with Dr. Nusrat Jahan", quantity: 1, unitPrice: dec(1000), total: dec(1000) }] },
    },
  });
  const invoice4 = await prisma.invoice.create({
    data: {
      invoiceNumber: makeReference("INV"), patientId: patients.fatema.id, branchId: dhk.id, orderId: order2.id, subtotal: dec(750), total: dec(750),
      paidAmount: dec(0), balance: dec(750), status: "UNPAID", createdById: staff.receptionDhk.id, createdAt: at(today, "09:31"),
      items: {
        create: [
          { description: "Diagnostic: Complete Blood Count (CBC)", quantity: 1, unitPrice: dec(500), total: dec(500) },
          { description: "Diagnostic: Erythrocyte Sedimentation Rate (ESR)", quantity: 1, unitPrice: dec(250), total: dec(250) },
        ],
      },
    },
  });
  const invoice5 = await prisma.invoice.create({
    data: {
      invoiceNumber: makeReference("INV"), patientId: patients.karim.id, branchId: gul.id, appointmentId: appt6.id, subtotal: dec(1100), total: dec(1100),
      paidAmount: dec(500), balance: dec(600), status: "PARTIAL", createdById: doctors.mahmud.user.id, createdAt: at(twoDaysAgo, "17:52"),
      items: { create: [{ description: "Consultation - Orthopedics with Dr. Mahmud Hasan", quantity: 1, unitPrice: dec(1100), total: dec(1100) }] },
    },
  });
  const invoice6 = await prisma.invoice.create({
    data: {
      invoiceNumber: makeReference("INV"), patientId: patients.nusratA.id, branchId: dhk.id, orderId: order3.id, subtotal: dec(2600), total: dec(2600),
      paidAmount: dec(0), balance: dec(2600), status: "UNPAID", createdById: staff.receptionDhk.id, createdAt: at(today, "08:46"),
      items: {
        create: [
          { description: "Diagnostic: Lipid Profile", quantity: 1, unitPrice: dec(1400), total: dec(1400) },
          { description: "Diagnostic: Fasting Blood Sugar (FBS)", quantity: 1, unitPrice: dec(300), total: dec(300) },
          { description: "Diagnostic: Thyroid Stimulating Hormone (TSH)", quantity: 1, unitPrice: dec(900), total: dec(900) },
        ],
      },
    },
  });

  const payment1 = await prisma.payment.create({
    data: { paymentNumber: makeReference("PAY"), invoiceId: invoice1.id, amount: dec(800), method: "CASH", receivedById: staff.receptionDhk.id, note: "Consultation fee", paidAt: at(today, "10:30") },
  });
  await prisma.payment.create({
    data: { paymentNumber: makeReference("PAY"), invoiceId: invoice2.id, amount: dec(1300), method: "CARD", receivedById: staff.receptionDhk.id, note: "Diagnostics package", paidAt: at(today, "10:40") },
  });
  await prisma.payment.create({
    data: { paymentNumber: makeReference("PAY"), invoiceId: invoice5.id, amount: dec(500), method: "BKASH", receivedById: staff.receptionGul.id, note: "Part payment", paidAt: at(twoDaysAgo, "18:05") },
  });

  const refund1 = await prisma.refund.create({
    data: {
      refundNumber: makeReference("RFD"), invoiceId: invoice1.id, paymentId: payment1.id, amount: dec(100), reason: "Duplicate registration charge — patient requested partial refund",
      status: "REQUESTED", requestedById: staff.receptionDhk.id, createdAt: at(today, "10:50"),
    },
  });

  /* ----------------------------- Notifications --------------------------- */
  const notifySeed = async (userId, title, message, type, read = false, createdAt = new Date(), resourceType = null, resourceId = null) => {
    await prisma.notification.create({
      data: {
        userId, title, message, type, resourceType, resourceId, readAt: read ? createdAt : null, createdAt,
        deliveries: { create: [{ channel: "IN_APP", status: "SENT", sentAt: createdAt }, { channel: "EMAIL", status: "QUEUED" }] },
      },
    });
  };
  await notifySeed(patients.rahim.userId, "Welcome to CareGuid", "Your patient account is ready. Book appointments and view reports from your portal.", "WELCOME", true, at(yesterday, "09:00"));
  await notifySeed(patients.rahim.userId, "Appointment confirmed", `Your appointment ${appt7.appointmentCode} with Dr. Ayesha Rahman is confirmed for ${formatInTz(appt7.startsAt, TZ)}.`, "APPOINTMENT", false, new Date(), "appointment", appt7.id);
  await notifySeed(patients.rahim.userId, "Medical report published", `Your diagnostic report ${report1.reportCode} is now available in your portal.`, "LAB", false, at(today, "11:20"), "medical_report", report1.id);
  await notifySeed(patients.fatema.userId, "Welcome to CareGuid", "Your patient account is ready. Book appointments and view reports from your portal.", "WELCOME", true, at(yesterday, "16:00"));
  await notifySeed(patients.fatema.userId, "Invoice issued", `Invoice ${invoice3.invoiceNumber} for 1000.00 has been issued at Dhanmondi.`, "BILLING", false, at(yesterday, "17:22"), "invoice", invoice3.id);
  await notifySeed(patients.nusratA.userId, "Welcome to CareGuid", "Your patient account is ready. Book appointments and view reports from your portal.", "WELCOME", true, at(yesterday, "10:00"));
  await notifySeed(patients.nusratA.userId, "Diagnostic order created", `Diagnostic order ${order3.orderCode} has been created at Dhanmondi.`, "LAB", true, at(today, "08:46"), "diagnostic_order", order3.id);
  await notifySeed(patients.karim.userId, "Welcome to CareGuid", "Your patient account is ready. Book appointments and view reports from your portal.", "WELCOME", true, at(twoDaysAgo, "12:00"));
  await notifySeed(patients.karim.userId, "Appointment confirmed", `Your appointment ${appt4.appointmentCode} with Dr. Sadia Islam is confirmed for ${formatInTz(appt4.startsAt, TZ)}.`, "APPOINTMENT", false, new Date(), "appointment", appt4.id);
  await notifySeed(staff.receptionDhk.id, "Welcome to CareGuid", "Your receptionist account has been created for Dhanmondi branch.", "WELCOME", true, at(yesterday, "08:30"));
  await notifySeed(doctors.ayesha.user.id, "New appointment", `Rahim Uddin booked ${appt7.appointmentCode} for ${formatInTz(appt7.startsAt, TZ)}.`, "APPOINTMENT", false, new Date(), "appointment", appt7.id);

  /* -------------------------------- Content ------------------------------ */
  const categorySeed = [
    ["Heart Health", "heart-health", "Prevention, warning signs and living well with heart disease."],
    ["Diabetes Care", "diabetes-care", "Blood sugar monitoring, nutrition and medication tips."],
    ["Skin Care", "skin-care", "Evidence-based advice for common skin, hair and nail concerns."],
    ["Child Health", "child-health", "Growth, vaccination and common childhood illnesses."],
    ["Women's Health", "womens-health", "Reproductive health, pregnancy and menopause."],
    ["General Wellness", "general-wellness", "Everyday habits for a healthier life."],
  ];
  const categories = {};
  for (const [name, slug, description] of categorySeed) {
    categories[slug] = await prisma.category.create({ data: { name, slug, description } });
  }

  const articleSeed = [
    {
      key: "heart", title: "7 Everyday Habits for a Healthier Heart", slug: "7-everyday-habits-for-a-healthier-heart",
      category: "heart-health", authorId: doctors.kabir.user.id, status: "PUBLISHED", publishedAt: at(addDaysStr(today, -5), "10:00"),
      excerpt: "Small, consistent choices around food, movement, sleep and stress do more for your heart than any single supplement.",
      content: `Heart disease is the leading cause of death worldwide, yet a large share of risk is modifiable. The habits below are simple, affordable and backed by decades of evidence.\n\n## 1. Move for 30 minutes most days\nBrisk walking, cycling or swimming for 30 minutes five days a week strengthens the heart muscle, lowers blood pressure and improves cholesterol. You can split it into three 10-minute sessions.\n\n## 2. Cut back on salt and ultra-processed food\nAim for less than 5 g of salt per day. Most excess salt hides in packaged snacks, pickles, sauces and restaurant food. Cook at home more often and flavour with herbs, lemon and spices.\n\n## 3. Know your numbers\nGet your blood pressure, fasting blood sugar and lipid profile checked at least once a year after age 30 — earlier if you have a family history. Our Cardiology service at CareGuid can help you interpret them.\n\n## 4. Do not ignore sleep\nLess than six hours of sleep raises blood pressure and appetite-driving hormones. Aim for seven to eight hours and treat snoring with daytime sleepiness as a warning sign.\n\n## 5. Quit tobacco completely\nEven occasional smoking or smokeless tobacco damages blood vessels. Quitting lowers heart attack risk within one year.\n\n## 6. Manage stress deliberately\nTen minutes of slow breathing, prayer, meditation or a screen-free walk each day lowers stress hormones. Chronic stress is linked to higher blood pressure and unhealthy eating.\n\n## 7. Take medicines as prescribed\nIf you have hypertension, diabetes or high cholesterol, do not stop medicines because you feel fine. Ask your doctor before changing any dose.\n\n## When to seek urgent care\nChest pressure lasting more than a few minutes, sweating, breathlessness or pain spreading to the arm or jaw needs emergency assessment. Do not wait.`,
    },
    {
      key: "sugar", title: "Understanding Your Blood Sugar Report: FBS, RBS and HbA1c", slug: "understanding-your-blood-sugar-report",
      category: "diabetes-care", authorId: doctors.ayesha.user.id, status: "PUBLISHED", publishedAt: at(addDaysStr(today, -3), "09:30"),
      excerpt: "Fasting sugar, random sugar and HbA1c measure different things. Here is how to read them without panic.",
      content: `A blood sugar report can look confusing when three different numbers appear on the page. Each answers a slightly different question.\n\n## Fasting Blood Sugar (FBS)\nMeasured after at least 8 hours without food. A normal FBS is generally below 5.6 mmol/L (100 mg/dL). Values between 5.6 and 6.9 mmol/L suggest prediabetes, and 7.0 mmol/L or higher on two occasions suggests diabetes.\n\n## Random Blood Sugar (RBS)\nTaken at any time of day regardless of meals. A value of 11.1 mmol/L or higher with classic symptoms such as excessive thirst and urination is suggestive of diabetes.\n\n## HbA1c\nThis reflects average glucose over the previous 2–3 months. It does not require fasting. Below 5.7% is normal, 5.7–6.4% is prediabetes and 6.5% or above is diabetes. If you already take diabetes medicine, your doctor will set an individual target, often below 7%.\n\n## Common pitfalls\n- A single abnormal reading is not a diagnosis. Confirm with a repeat test.\n- Anaemia, recent blood loss and some haemoglobin variants can make HbA1c misleading.\n- Pregnancy changes sugar targets, so tell your doctor if you are pregnant.\n\n## What to do next\nIf your report shows prediabetes, structured lifestyle change — 5–7% weight loss, 150 minutes of weekly activity and reduced refined sugar — can delay or prevent progression. Book a consultation with our General Medicine or Endocrinology team to build a plan that fits your routine.`,
    },
    {
      key: "rash", title: "When Should You See a Dermatologist About a Rash?", slug: "when-should-you-see-a-dermatologist-about-a-rash",
      category: "skin-care", authorId: doctors.nusrat.user.id, status: "PUBLISHED", publishedAt: at(addDaysStr(today, -2), "17:00"),
      excerpt: "Most rashes settle on their own. These warning signs mean it is time for a proper skin examination.",
      content: `Rashes are one of the most common reasons for a dermatology visit, and most are harmless and short-lived. However, some need timely assessment.\n\n## Common causes\n- Eczema (atopic dermatitis): dry, itchy patches, often in the elbow and knee folds.\n- Contact dermatitis: rash where a new soap, detergent, metal or cosmetic touches the skin.\n- Fungal infections: ring-shaped scaly patches, common in humid weather.\n- Urticaria (hives): raised itchy welts that move around and last less than 24 hours each.\n\n## See a dermatologist if\n- The rash spreads rapidly or covers a large part of the body.\n- There is blistering, peeling, pus, fever or severe pain.\n- It involves the eyes, lips or genitals, or makes swallowing difficult — seek emergency care.\n- A mole changes colour, shape or size, or bleeds.\n- Itching disturbs sleep or the rash persists beyond two weeks despite basic care.\n\n## What to expect at your visit\nA dermatologist will take a focused history, examine the whole skin surface and may recommend a skin scraping, patch test or dermoscopy. Photographs of the rash from its first day are very helpful — bring them along.\n\n## Practical care until your appointment\nUse a gentle fragrance-free moisturiser, avoid scrubbing, keep nails short and do not apply unknown steroid creams from a pharmacy. Steroids can worsen fungal infections and mask important clues.`,
    },
    {
      key: "fever", title: "A Parent's Guide to Childhood Fever", slug: "a-parents-guide-to-childhood-fever",
      category: "child-health", authorId: doctors.tanvir.user.id, status: "PUBLISHED", publishedAt: at(yesterday, "11:00"),
      excerpt: "Fever is a symptom, not a disease. Learn how to comfort your child and when to rush to the clinic.",
      content: `Fever is one of the most common reasons parents bring a child to the doctor. It is a normal immune response to infection, most often viral.\n\n## How to measure and record\nUse a digital thermometer. For children under five, rectal or axillary (armpit) readings are more reliable than forehead strips. Note the temperature, time and any medicines given in a simple diary.\n\n## Comfort measures\n- Dress the child in light cotton clothes and keep the room airy.\n- Offer frequent small drinks: water, breast milk, oral saline or diluted juice.\n- Paracetamol at the correct weight-based dose can ease discomfort. Do not give aspirin to children.\n- Sponge with normal tap water if the child is very hot and uncomfortable; never use ice or rubbing alcohol.\n\n## Danger signs — seek care immediately\n- Fever in a baby younger than 3 months.\n- Fever above 38°C lasting more than 3 days.\n- Drowsiness, inconsolable crying, stiff neck, rash that does not fade on pressure, fast breathing or chest indrawing.\n- Very little urine, dry mouth or no tears when crying (signs of dehydration).\n- A seizure at any age.\n\n## What about febrile seizures?\nSimple febrile seizures can occur with rapid temperature rise in children aged 6 months to 5 years. Place the child on their side, do not force anything into the mouth and seek medical review the same day.\n\nOur Paediatrics clinic at CareGuid provides same-day assessment, weight-based prescriptions and clear follow-up plans.`,
    },
    {
      key: "pcos", title: "PCOS and Irregular Periods: What Every Woman Should Know", slug: "pcos-and-irregular-periods",
      category: "womens-health", authorId: doctors.sadia.user.id, status: "SUBMITTED", submittedAt: at(today, "08:00"),
      excerpt: "Polycystic ovary syndrome is common and manageable. Understand the signs and the first steps to take.",
      content: `Polycystic ovary syndrome (PCOS) affects roughly one in ten women of reproductive age. It is a hormonal condition, not a disease of the ovaries alone.\n\n## Common signs\n- Irregular or missed periods, often starting soon after puberty.\n- Excess facial or body hair, acne and hair thinning.\n- Weight gain around the abdomen and difficulty losing weight.\n- Infertility or trouble conceiving.\n\n## How is it diagnosed?\nThere is no single test. Your gynaecologist uses the Rotterdam criteria: irregular ovulation, signs of excess androgens on examination or blood tests, and polycystic-looking ovaries on ultrasound. Other conditions such as thyroid disease and high prolactin are excluded first.\n\n## What helps\nEven a 5–10% reduction in body weight can restore regular periods in many women. Regular physical activity, a high-fibre diet and adequate sleep are first-line. Depending on your goals, your doctor may prescribe hormonal treatment to regulate cycles, or ovulation induction if you are trying to conceive.\n\n## Do not ignore long gaps between periods\nGoing more than three months without a period thickens the uterine lining and should be evaluated. Book an appointment if your cycles are consistently longer than 35 days or have become unpredictable.`,
    },
    {
      key: "winter", title: "Winter Skin Care: A Simple Daily Routine", slug: "winter-skin-care-simple-daily-routine",
      category: "skin-care", authorId: doctors.nusrat.user.id, status: "DRAFT",
      excerpt: "Dry, tight winter skin responds quickly to a short routine built around gentle cleansing and barrier repair.",
      content: `Lower humidity and hot showers strip the skin's protective barrier, leaving many people with dryness and itching. A simple routine can help.\n\n## Cleanse gently\nSwitch from foaming washes to a mild, soap-free cleanser and use lukewarm — not hot — water. Keep showers short.\n\n## Moisturise immediately\nApply a fragrance-free cream or ointment within three minutes of patting the skin dry. Ceramide-containing products help rebuild the barrier.\n\n## Protect and hydrate\nUse a broad-spectrum sunscreen daily and drink enough water. Add a humidifier to bedrooms if heating dries the air.\n\n## See a doctor if\nDryness turns into painful cracks, red scaly patches or persistently itchy eczema. Prescription creams may be needed, and a dermatologist can tailor the routine to your skin type.`,
    },
  ];
  const articles = {};
  for (const a of articleSeed) {
    articles[a.key] = await prisma.article.create({
      data: {
        title: a.title, slug: a.slug, excerpt: a.excerpt, content: a.content, categoryId: categories[a.category].id, authorId: a.authorId,
        status: a.status, publishedAt: a.publishedAt || null, submittedAt: a.submittedAt || null,
      },
    });
  }

  /* ------------------------------ Audit trail ---------------------------- */
  const audit = (actor, action, resourceType, resourceId, branchId, description, createdAt, metadata = undefined) =>
    prisma.auditLog.create({
      data: { actorId: actor.id, actorRole: actor.role, action, resourceType, resourceId, branchId, description, metadata, createdAt: createdAt || new Date() },
    });
  await audit(admin, "BRANCH_CREATED", "Branch", dhk.id, dhk.id, "Created branch Dhanmondi (DHK-DHAN)", at(addDaysStr(today, -20), "09:00"));
  await audit(admin, "BRANCH_CREATED", "Branch", gul.id, gul.id, "Created branch Gulshan (DHK-GUL)", at(addDaysStr(today, -20), "09:05"));
  await audit(admin, "BRANCH_CREATED", "Branch", ctg.id, ctg.id, "Created branch Chattogram (CTG-AGR)", at(addDaysStr(today, -20), "09:10"));
  await audit(admin, "STAFF_CREATED", "User", staff.managerDhk.id, dhk.id, "Created BRANCH_MANAGER account for manager.dhanmondi@careguid.com", at(addDaysStr(today, -19), "10:00"));
  await audit(admin, "STAFF_CREATED", "User", staff.receptionDhk.id, dhk.id, "Created RECEPTIONIST account for reception.dhanmondi@careguid.com", at(addDaysStr(today, -19), "10:10"));
  await audit(admin, "DOCTOR_CREATED", "Doctor", doctors.ayesha.doctor.id, dhk.id, "Created doctor Ayesha Rahman (dr.ayesha.rahman@careguid.com)", at(addDaysStr(today, -18), "11:00"));
  await audit(staff.receptionDhk, "APPOINTMENT_BOOKED", "Appointment", appt2.id, dhk.id, `Appointment ${appt2.appointmentCode} booked for Fatema Begum`, at(today, "09:05"));
  await audit(staff.receptionDhk, "APPOINTMENT_CHECKED_IN", "Appointment", appt2.id, dhk.id, `Appointment ${appt2.appointmentCode} checked in (queue #2)`, at(today, "11:20"));
  await audit(doctors.ayesha.user, "CONSULTATION_COMPLETED", "Consultation", consult1.id, dhk.id, `Consultation completed for ${appt1.appointmentCode} (diagnosis: viral fever)`, at(today, "10:20"));
  await audit(doctors.ayesha.user, "INVOICE_CREATED", "Invoice", invoice1.id, dhk.id, `Invoice ${invoice1.invoiceNumber} created`, at(today, "10:22"));
  await audit(staff.receptionDhk, "PAYMENT_RECORDED", "Payment", payment1.id, dhk.id, `Payment ${payment1.paymentNumber} of 800.00 recorded for invoice ${invoice1.invoiceNumber}`, at(today, "10:30"));
  await audit(staff.receptionDhk, "REFUND_REQUESTED", "Refund", refund1.id, dhk.id, `Refund ${refund1.refundNumber} requested for 100.00 on invoice ${invoice1.invoiceNumber}`, at(today, "10:50"));
  await audit(staff.labTech, "SAMPLE_COLLECTED", "DiagnosticOrder", order1.id, dhk.id, `Sample collected for order ${order1.orderCode}`, at(today, "10:35"));
  await audit(staff.labTech, "REPORT_SUBMITTED", "MedicalReport", report1.id, dhk.id, `Report ${report1.reportCode} submitted for review`, at(today, "11:00"));
  await audit(staff.labReviewer, "REPORT_APPROVED", "MedicalReport", report1.id, dhk.id, `Report ${report1.reportCode} approved`, at(today, "11:15"));
  await audit(staff.labReviewer, "REPORT_PUBLISHED", "MedicalReport", report1.id, dhk.id, `Report ${report1.reportCode} published`, at(today, "11:20"));
  await audit(staff.receptionGul, "PAYMENT_RECORDED", "Payment", invoice5.id, gul.id, `Payment recorded for invoice ${invoice5.invoiceNumber} (partial)`, at(twoDaysAgo, "18:05"));
  await audit(doctors.sadia.user, "ARTICLE_SUBMITTED", "Article", articles.pcos.id, null, "Article \"PCOS and Irregular Periods: What Every Woman Should Know\" submitted for moderation", at(today, "08:00"));
  await audit(admin, "LEAVE_APPROVED", "DoctorLeave", doctors.arshad.doctor.id, ctg.id, "Leave approved for Dr. Arshad Hossain", at(addDaysStr(today, -1), "12:00"));

  /* -------------------------------- Done --------------------------------- */
  const accounts = {
    superAdmin: { email: adminEmail, password: adminPassword, role: "SUPER_ADMIN" },
    branchManager: { email: "manager.dhanmondi@careguid.com", password, role: "BRANCH_MANAGER", branch: "Dhanmondi" },
    branchManagerGulshan: { email: "manager.gulshan@careguid.com", password, role: "BRANCH_MANAGER", branch: "Gulshan" },
    doctor: { email: "dr.ayesha.rahman@careguid.com", password, role: "DOCTOR" },
    receptionist: { email: "reception.dhanmondi@careguid.com", password, role: "RECEPTIONIST", branch: "Dhanmondi" },
    labTechnician: { email: "lab.tech@careguid.com", password, role: "LAB_TECHNICIAN", branch: "Dhanmondi" },
    labReviewer: { email: "lab.reviewer@careguid.com", password, role: "LAB_REVIEWER", branch: "Dhanmondi" },
    accountant: { email: "accountant@careguid.com", password, role: "ACCOUNTANT", branch: "Dhanmondi" },
    patient: { email: "patient@careguid.com", password, role: "PATIENT" },
  };

  if (!silent) {
    console.log(`\nSeed completed in ${Date.now() - started} ms`);
    console.log("Demo accounts (password shown per account):");
    for (const [key, acc] of Object.entries(accounts)) {
      console.log(`  ${key.padEnd(20)} ${acc.email}  /  ${acc.password}  (${acc.role})`);
    }
    console.log(`  other patients: fatema.begum@, nusrat.akter@, karim.hossain@, sharmin.sultana@careguid.com (same password)`);
    console.log("");
  }

  return {
    today, tomorrow, yesterday, twoDaysAgo, org, branches: { dhk, gul, ctg }, admin, staff, doctors, patients, tests, categories, articles,
    appointments: { appt1, appt2, appt3, appt4, appt5, appt6, appt7, appt8, appt9, appt10 },
    orders: { order1, order2, order3 }, reports: { report1, report3 },
    invoices: { invoice1, invoice2, invoice3, invoice4, invoice5, invoice6 },
    refunds: { refund1 }, accounts,
  };
}

const isDirectRun = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isDirectRun) {
  seed()
    .then(async () => {
      await prisma.$disconnect();
      process.exit(0);
    })
    .catch(async (error) => {
      console.error("Seed failed:", error);
      await prisma.$disconnect();
      process.exit(1);
    });
}
