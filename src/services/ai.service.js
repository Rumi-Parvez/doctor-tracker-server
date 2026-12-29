import { GoogleGenAI } from "@google/genai";
import { prisma } from "../config/prisma.js";
import { env } from "../config/env.js";

function createGoogleAiClient() {
  if (!env.GEMINI_API_KEY) return null;
  return new GoogleGenAI({ apiKey: env.GEMINI_API_KEY });
}

const ROLE_LABELS = {
  PUBLIC: "Visitor",
  PATIENT: "Patient",
  DOCTOR: "Doctor",
  RECEPTIONIST: "Receptionist",
  LAB_TECHNICIAN: "Lab Technician",
  LAB_REVIEWER: "Lab Reviewer",
  ACCOUNTANT: "Accountant",
  BRANCH_MANAGER: "Branch Manager",
  SUPER_ADMIN: "Super Admin",
};

const ROLE_BASE_PATH = {
  PATIENT: "/patient",
  DOCTOR: "/doctor",
  RECEPTIONIST: "/reception",
  LAB_TECHNICIAN: "/lab-technician",
  LAB_REVIEWER: "/lab-reviewer",
  ACCOUNTANT: "/accountant",
  BRANCH_MANAGER: "/manager",
  SUPER_ADMIN: "/admin",
};

const COMMON_FAQS = [
  {
    id: "book-appointment",
    category: "Appointments",
    keywords: ["book", "appointment", "slot", "schedule", "visit", "reserve", "doctor", "chamber"],
    question: "How do I book a doctor appointment?",
    answer: [
      "Booking a consultation takes less than a minute:",
      "",
      "1. Go to **[Book Appointment](/book)** (or **Book appointment** inside your Patient Portal).",
      "2. Select your preferred **Branch** (Dhanmondi, Gulshan, or Chattogram).",
      "3. Choose a **Specialization** and **Doctor**.",
      "4. Pick an available **date and time slot** — booked, held, and past slots are disabled automatically.",
      "5. Confirm your booking. Your slot is temporarily held while you complete confirmation to prevent double booking.",
      "",
      "> Tip: Sign in as a **Patient** before confirming so the appointment, queue token, and invoice stay linked to your record.",
    ].join("\n"),
    actions: [
      { label: "Book appointment", href: "/book" },
      { label: "Browse doctors", href: "/doctors" },
    ],
  },
  {
    id: "branches-hours",
    category: "Branches & Hours",
    keywords: ["branch", "location", "address", "hour", "open", "close", "time", "dhanmondi", "gulshan", "chattogram", "dhaka", "phone", "contact"],
    question: "Where are CareGuid branches located and what are the opening hours?",
    answer: [
      "CareGuid operates connected branches with shared electronic health records:",
      "",
      "- **Dhanmondi (DHK-DHAN):** House 12, Road 5, Dhanmondi, Dhaka · 08:00 – 22:00",
      "- **Gulshan (DHK-GUL):** House 45, Road 11, Gulshan-1, Dhaka · 08:00 – 22:00",
      "- **Chattogram (CTG-AGR):** 210 CDA Avenue, Nasirabad, Chattogram · 09:00 – 21:00",
      "",
      "Check **[Our Branches](/branches)** or **[Contact](/contact)** for full details and direct booking links.",
    ].join("\n"),
    actions: [
      { label: "View branches", href: "/branches" },
      { label: "Contact support", href: "/contact" },
    ],
  },
  {
    id: "diagnostics-reports",
    category: "Diagnostics & Lab",
    keywords: ["test", "lab", "diagnostic", "report", "blood", "sample", "price", "fee", "catalog", "cbc", "result", "xray", "ultrasound"],
    question: "How do diagnostic tests and lab reports work?",
    answer: [
      "Every diagnostic order follows a verified clinical pipeline:",
      "",
      "1. **Ordered & Authorized:** Doctor or reception creates an order from the **[Diagnostics Catalog](/diagnostics)**.",
      "2. **Sample Collected:** Our lab technologist logs the sample barcode at your branch.",
      "3. **Result Entered:** Test measurements and reference ranges are entered on the bench.",
      "4. **Independent Review:** A Lab Reviewer verifies accuracy before approval.",
      "5. **Published Online:** Approved reports appear inside your **[Patient Portal](/patient/reports)**.",
    ].join("\n"),
    actions: [
      { label: "Diagnostics catalog", href: "/diagnostics" },
      { label: "Patient care guide", href: "/care-guide" },
    ],
  },
  {
    id: "demo-accounts",
    category: "Getting Started",
    keywords: ["demo", "login", "password", "account", "sign in", "register", "role", "admin", "credential", "test"],
    question: "How can I try the demo accounts for each role?",
    answer: [
      "Open the **[Sign In](/login)** page and use the **Try a demo account** dropdown to pre-fill credentials for any of the **8 role-based portals**:",
      "",
      "- **Super Admin:** `admin@careguid.com`",
      "- **Branch Manager:** `manager.dhanmondi@careguid.com`",
      "- **Doctor:** `dr.ayesha.rahman@careguid.com`",
      "- **Receptionist:** `reception.dhanmondi@careguid.com`",
      "- **Lab Technician:** `lab.tech@careguid.com`",
      "- **Lab Reviewer:** `lab.reviewer@careguid.com`",
      "- **Accountant:** `accountant@careguid.com`",
      "- **Patient:** `patient@careguid.com`",
      "",
      "All demo accounts use password: `Admin@12345`",
    ].join("\n"),
    actions: [{ label: "Go to Sign In", href: "/login" }],
  },
  {
    id: "payment-methods",
    category: "Billing & Payments",
    keywords: ["pay", "payment", "invoice", "bill", "refund", "bkash", "nagad", "card", "cash", "bank", "fee"],
    question: "What payment methods and refund policies are supported?",
    answer: [
      "CareGuid supports flexible, idempotent billing across all branches:",
      "",
      "- **Supported Methods:** Cash, Card, **bKash**, **Nagad**, and Bank Transfer.",
      "- **Duplicate Protection:** Payments use idempotency keys so accidental double clicks never double-charge.",
      "- **Refunds:** Refund requests are reviewed and approved by the **Accountant** or **Admin** with full audit history.",
      "- **Partial Payments:** Supported automatically with live balance tracking.",
    ].join("\n"),
    actions: [{ label: "Patient care guide", href: "/care-guide" }],
  },
  {
    id: "medical-disclaimer",
    category: "Safety",
    keywords: ["emergency", "chest pain", "urgent", "symptom", "fever", "headache", "medicine", "prescription", "dose", "sick", "bleeding"],
    question: "Can CareGuid AI diagnose symptoms or prescribe medication?",
    answer: [
      "**Important Medical Notice:** I am a platform navigation and healthcare FAQ assistant — I **cannot diagnose conditions** or prescribe medication.",
      "",
      "- If you have a **medical emergency** (chest pain, trouble breathing, severe bleeding, stroke signs), seek emergency hospital care immediately.",
      "- For non-emergency symptoms, browse our **[Doctors Directory](/doctors)** and **[book a consultation](/book)** with a qualified specialist.",
      "- For general wellness reading, explore our doctor-reviewed **[Health Articles](/articles)**.",
    ].join("\n"),
    actions: [
      { label: "Find a specialist", href: "/doctors" },
      { label: "Health articles", href: "/articles" },
    ],
  },
  {
    id: "supabase-prisma-stack",
    category: "System & Docs",
    keywords: ["supabase", "prisma", "postgres", "postgresql", "database", "api", "swagger", "docs", "architecture", "socket", "realtime", "stack"],
    question: "How does CareGuid connect to Supabase, Prisma, and PostgreSQL?",
    answer: [
      "CareGuid v2 runs a modular full-stack architecture:",
      "",
      "- **Frontend:** Next.js 16 (App Router), React 19, TypeScript, Tailwind CSS 4, TanStack Query v5, Recharts.",
      "- **Backend:** Express 5 REST API (`/api/v1/*`) with Zod validation, JWT httpOnly/Bearer auth, Helmet, CORS, and Socket.IO realtime events.",
      "- **Database:** **PostgreSQL (Supabase)** accessed via **Prisma ORM** with normalized relations, indexes, and transactional booking/billing.",
      "- **API Docs:** Interactive OpenAPI/Swagger documentation at `/api-docs` on the backend server.",
      "- **Note for IPv4 networks:** Use Supabase's **Connection Pooler URI** (`*.pooler.supabase.com`) in `DATABASE_URL` because direct `db.<ref>.supabase.co` hosts are IPv6-only.",
    ].join("\n"),
    actions: [{ label: "About CareGuid", href: "/about" }],
  },
];

const ROLE_FAQS = {
  PUBLIC: COMMON_FAQS,
  PATIENT: [
    {
      id: "patient-queue",
      category: "My Care",
      keywords: ["queue", "token", "waiting", "turn", "live", "check in", "position"],
      question: "How do I track my live queue position?",
      answer: [
        "After reception checks you in at the branch:",
        "",
        "1. Open **[Queue Status](/patient/queue)** in your Patient Portal.",
        "2. You'll see your **token number**, current status (`WAITING`, `CALLED`, or `IN_CONSULTATION`), and live updates pushed via **Socket.IO**.",
        "3. You also receive instant alerts in **[Notifications](/patient/notifications)** when your turn is called.",
      ].join("\n"),
      actions: [
        { label: "Queue status", href: "/patient/queue" },
        { label: "My appointments", href: "/patient/appointments" },
      ],
    },
    {
      id: "patient-reports",
      category: "Health Record",
      keywords: ["report", "lab", "result", "published", "download", "test"],
      question: "Where can I view my published lab reports?",
      answer: [
        "All reviewer-approved laboratory reports are stored securely in **[Lab Reports](/patient/reports)**.",
        "",
        "- Only **PUBLISHED** reports are visible to patients.",
        "- Each report includes entered parameters, reference ranges, reviewer notes, and revision history.",
      ].join("\n"),
      actions: [{ label: "View lab reports", href: "/patient/reports" }],
    },
    {
      id: "patient-follow",
      category: "Doctors",
      keywords: ["follow", "doctor", "article", "favorite", "save"],
      question: "How do I follow doctors and read their health articles?",
      answer: [
        "Visit **[Find Doctors](/doctors)**, open any doctor's profile, and click **Follow**.",
        "",
        "Manage everyone you follow in **[Following Doctors](/patient/following)** and read their moderated articles in **[Health Articles](/articles)**.",
      ].join("\n"),
      actions: [
        { label: "Following doctors", href: "/patient/following" },
        { label: "Find doctors", href: "/doctors" },
      ],
    },
    {
      id: "patient-invoices",
      category: "Billing",
      keywords: ["invoice", "bill", "pay", "due", "receipt", "balance"],
      question: "How do I check my invoices and payment history?",
      answer: [
        "Open **[Invoices](/patient/invoices)** to view every consultation and diagnostic invoice, paid amount, remaining balance, and payment receipts.",
      ].join("\n"),
      actions: [{ label: "View invoices", href: "/patient/invoices" }],
    },
    ...COMMON_FAQS.filter((f) => f.id !== "demo-accounts"),
  ],
  DOCTOR: [
    {
      id: "doctor-queue",
      category: "Clinic",
      keywords: ["queue", "call", "next", "patient", "consultation", "start", "waiting"],
      question: "How do I call the next patient and record a consultation?",
      answer: [
        "1. Open **[Queue Console](/doctor/queue)** to see patients checked in for your session today.",
        "2. Click **Call Next** to alert the patient in real time on the waiting-room display and their portal.",
        "3. Move to **[Consultations](/doctor/consultations)** to record diagnosis, clinical notes, follow-up instructions, and order diagnostic tests.",
      ].join("\n"),
      actions: [
        { label: "Queue console", href: "/doctor/queue" },
        { label: "Consultations", href: "/doctor/consultations" },
      ],
    },
    {
      id: "doctor-schedule",
      category: "Practice",
      keywords: ["schedule", "leave", "slot", "availability", "day off", "time", "exception"],
      question: "How do I manage my weekly schedule and request leave?",
      answer: [
        "Go to **[Schedule & Leave](/doctor/schedule)** to:",
        "",
        "- Review your branch-wise weekly time windows and slot duration.",
        "- Submit a **leave request** for manager/admin approval.",
        "- Once leave is approved, affected slots automatically become unavailable for new bookings.",
      ].join("\n"),
      actions: [{ label: "Schedule & leave", href: "/doctor/schedule" }],
    },
    {
      id: "doctor-articles",
      category: "Publishing",
      keywords: ["article", "write", "draft", "submit", "publish", "blog", "post", "moderation"],
      question: "How do I write and submit a health article?",
      answer: [
        "1. Go to **[My Articles](/doctor/articles)** and create a new draft.",
        "2. Choose a category, write clear patient-friendly content, and save as `DRAFT`.",
        "3. Click **Submit for Review** — a Branch Manager or Super Admin will approve or return feedback before publishing.",
      ].join("\n"),
      actions: [{ label: "My articles", href: "/doctor/articles" }],
    },
    {
      id: "doctor-lab-orders",
      category: "Clinical",
      keywords: ["lab", "order", "test", "diagnostic", "report"],
      question: "How do I order diagnostic tests for a patient?",
      answer: [
        "From **[Consultations](/doctor/consultations)** or **[Lab Orders](/doctor/lab-orders)**, select tests from the CareGuid catalog and attach them to the patient's visit. Reception/billing can authorize the order for sample collection.",
      ].join("\n"),
      actions: [{ label: "Lab orders", href: "/doctor/lab-orders" }],
    },
    ...COMMON_FAQS.filter((f) => ["branches-hours", "supabase-prisma-stack"].includes(f.id)),
  ],
  RECEPTIONIST: [
    {
      id: "reception-checkin",
      category: "Front Desk",
      keywords: ["check in", "queue", "token", "arrive", "display", "waiting", "walk in"],
      question: "How do I check in an arriving patient and assign a queue token?",
      answer: [
        "1. Open **[Appointments](/reception/appointments)** for your branch.",
        "2. Find the confirmed appointment and click **Check In**.",
        "3. A queue token is generated automatically and appears live on the **[Queue Console](/reception/queue)** and **[Waiting-room Display](/reception/display)**.",
      ].join("\n"),
      actions: [
        { label: "Appointments", href: "/reception/appointments" },
        { label: "Waiting-room display", href: "/reception/display" },
      ],
    },
    {
      id: "reception-book",
      category: "Booking",
      keywords: ["book", "register", "new patient", "walk in", "slot"],
      question: "How do I book an appointment for a walk-in or phone patient?",
      answer: [
        "Use **[Book Appointment](/reception/book)** inside your Reception Desk — it is pre-scoped to your assigned branch. Search by name, phone, email, or patient code. New patients can be registered first in **[Patients](/reception/patients)**.",
      ].join("\n"),
      actions: [
        { label: "Book for patient", href: "/reception/book" },
        { label: "Patients", href: "/reception/patients" },
      ],
    },
    {
      id: "reception-billing",
      category: "Billing",
      keywords: ["invoice", "payment", "collect", "cash", "bkash", "lab", "authorize"],
      question: "How do I collect payments and authorize lab orders?",
      answer: [
        "Open **[Invoices & Payments](/reception/invoices)** to collect Cash, Card, bKash, Nagad, or Bank payments. Payment updates automatically sync with **[Lab Orders](/reception/lab-orders)** so authorized tests move to the technician worklist.",
      ].join("\n"),
      actions: [
        { label: "Invoices & payments", href: "/reception/invoices" },
        { label: "Lab orders", href: "/reception/lab-orders" },
      ],
    },
    ...COMMON_FAQS.filter((f) => ["branches-hours", "payment-methods"].includes(f.id)),
  ],
  LAB_TECHNICIAN: [
    {
      id: "lab-tech-workflow",
      category: "Bench Workflow",
      keywords: ["sample", "collect", "result", "enter", "worklist", "submit", "order", "barcode"],
      question: "What is the step-by-step sample and result workflow?",
      answer: [
        "In **[Sample & Result Worklist](/lab-technician/orders)**:",
        "",
        "1. Filter **AUTHORIZED** orders ready for sample collection.",
        "2. Click **Collect Sample** to log the sample ID and timestamp.",
        "3. Move the order to `PROCESSING`, then enter structured test values and units.",
        "4. Submit the report (`UNDER_REVIEW`) — it notifies the Lab Reviewer immediately.",
      ].join("\n"),
      actions: [
        { label: "Worklist", href: "/lab-technician/orders" },
        { label: "Reports", href: "/lab-technician/reports" },
      ],
    },
    {
      id: "lab-tech-rejected",
      category: "Revisions",
      keywords: ["reject", "revision", "resubmit", "fix", "correction", "note"],
      question: "What if a reviewer rejects a submitted report?",
      answer: [
        "Rejected reports appear in **[Reports](/lab-technician/reports)** with the reviewer's feedback note. Correct the result values and resubmit — CareGuid keeps a full revision audit trail automatically.",
      ].join("\n"),
      actions: [{ label: "View reports", href: "/lab-technician/reports" }],
    },
    ...COMMON_FAQS.filter((f) => ["diagnostics-reports", "branches-hours"].includes(f.id)),
  ],
  LAB_REVIEWER: [
    {
      id: "lab-rev-review",
      category: "Review Board",
      keywords: ["review", "approve", "reject", "publish", "report", "release", "verify"],
      question: "How do I approve, reject, or publish laboratory reports?",
      answer: [
        "Open **[Report Review](/lab-reviewer/review)** to see reports in `UNDER_REVIEW` status:",
        "",
        "- **Approve:** Confirms technical accuracy (`APPROVED`).",
        "- **Reject:** Sends back to the bench with a required correction reason (`REJECTED`).",
        "- **Publish:** Releases the approved report to the patient's portal and triggers a real-time notification.",
      ].join("\n"),
      actions: [
        { label: "Report review", href: "/lab-reviewer/review" },
        { label: "Lab orders", href: "/lab-reviewer/orders" },
      ],
    },
    ...COMMON_FAQS.filter((f) => ["diagnostics-reports", "branches-hours"].includes(f.id)),
  ],
  ACCOUNTANT: [
    {
      id: "acc-invoices",
      category: "Finance",
      keywords: ["invoice", "payment", "record", "partial", "unpaid", "receipt", "revenue", "idempotent"],
      question: "How do I record payments and reconcile unpaid invoices?",
      answer: [
        "Open **[Invoices & Payments](/accountant/invoices)** and filter by `UNPAID` or `PARTIAL`.",
        "",
        "- Record payments via Cash, Card, bKash, Nagad, or Bank.",
        "- Partial payments are supported — invoice status and balance update automatically.",
        "- View revenue breakdowns in **[Revenue Analytics](/accountant/analytics)**.",
      ].join("\n"),
      actions: [
        { label: "Invoices & payments", href: "/accountant/invoices" },
        { label: "Revenue analytics", href: "/accountant/analytics" },
      ],
    },
    {
      id: "acc-refunds",
      category: "Refunds",
      keywords: ["refund", "approve", "reject", "request", "reverse"],
      question: "How are refund requests approved and completed?",
      answer: [
        "Go to **[Refunds](/accountant/refunds)** to inspect pending requests, verify the linked invoice/payment, and **Approve**, **Reject**, or **Complete** each refund with audit logging.",
      ].join("\n"),
      actions: [{ label: "Refunds", href: "/accountant/refunds" }],
    },
    ...COMMON_FAQS.filter((f) => ["payment-methods", "branches-hours"].includes(f.id)),
  ],
  BRANCH_MANAGER: [
    {
      id: "mgr-isolation",
      category: "Branch Operations",
      keywords: ["branch", "scope", "isolate", "staff", "settings", "hours", "doctor"],
      question: "What can I manage as a Branch Manager?",
      answer: [
        "Your portal is securely scoped to your assigned branch (enforced server-side):",
        "",
        "- **Operations:** Appointments, live queue, patients, lab orders, invoices, and doctor leave approvals.",
        "- **Team:** Manage branch **[Doctors](/manager/doctors)** and **[Staff Accounts](/manager/staff)**.",
        "- **Governance:** Moderate **[Articles](/manager/articles)**, inspect **[Audit Logs](/manager/audit)**, and update **[Branch Settings](/manager/settings)**.",
      ].join("\n"),
      actions: [
        { label: "Analytics", href: "/manager/analytics" },
        { label: "Doctor leaves", href: "/manager/leaves" },
      ],
    },
    {
      id: "mgr-moderation",
      category: "Content",
      keywords: ["article", "moderate", "approve", "reject", "unpublish", "submit"],
      question: "How do I moderate doctor-submitted articles?",
      answer: [
        "Open **[Article Moderation](/manager/articles)**, review `SUBMITTED` articles, and either **Approve** to publish or **Reject** with feedback so the author can revise.",
      ].join("\n"),
      actions: [{ label: "Article moderation", href: "/manager/articles" }],
    },
    ...COMMON_FAQS.filter((f) => ["payment-methods", "diagnostics-reports"].includes(f.id)),
  ],
  SUPER_ADMIN: [
    {
      id: "admin-org",
      category: "Organization",
      keywords: ["branch", "organization", "doctor", "user", "staff", "role", "catalog", "specialization", "audit"],
      question: "What organization-wide controls are available for Super Admin?",
      answer: [
        "Super Admin has full cross-branch visibility and governance:",
        "",
        "- **Organization:** Manage **[Branches](/admin/branches)**, **[Doctors](/admin/doctors)**, and **[Staff & Users](/admin/users)** across all roles.",
        "- **Content & Catalog:** Curate **[Diagnostic Catalog](/admin/catalog)**, **[Specializations](/admin/specializations)**, and **[Articles & Categories](/admin/articles)**.",
        "- **Oversight:** Cross-branch **[Analytics](/admin/analytics)**, **[Refunds](/admin/refunds)**, **[Leaves](/admin/leaves)**, and immutable **[Audit Logs](/admin/audit)**.",
      ].join("\n"),
      actions: [
        { label: "Analytics", href: "/admin/analytics" },
        { label: "Branches", href: "/admin/branches" },
        { label: "Audit logs", href: "/admin/audit" },
      ],
    },
    ...COMMON_FAQS.filter((f) => ["supabase-prisma-stack", "payment-methods", "diagnostics-reports"].includes(f.id)),
  ],
};

export function getAiProviderInfo() {
  if (env.GEMINI_API_KEY) return { mode: "live_gemini", label: "Gemini AI" };
  if (env.OPENAI_API_KEY) return { mode: "live_openai", label: "OpenAI" };
  return { mode: "demo_knowledge_base", label: "CareGuid Smart FAQ + Live DB" };
}

export function getFaqsForRole(role = "PUBLIC") {
  const key = ROLE_FAQS[role] ? role : "PUBLIC";
  return {
    role: key,
    roleLabel: ROLE_LABELS[key] || "Visitor",
    provider: getAiProviderInfo(),
    faqs: ROLE_FAQS[key].map(({ id, category, question, answer, actions }) => ({
      id,
      category,
      question,
      answer,
      actions: actions || [],
    })),
    quickPrompts: ROLE_FAQS[key].slice(0, 4).map((f) => f.question),
  };
}

async function fetchLiveContext(auth) {
  const role = auth?.role || "PUBLIC";
  try {
    const [branchCount, doctorCount, testCount, publishedArticles] = await Promise.all([
      prisma.branch.count({ where: { isActive: true } }),
      prisma.doctor.count({ where: { isActive: true } }),
      prisma.diagnosticTest.count({ where: { isActive: true } }),
      prisma.article.count({ where: { status: "PUBLISHED" } }),
    ]);

    const summary = {
      connected: true,
      branchCount,
      doctorCount,
      testCount,
      publishedArticles,
      roleStats: null,
    };

    if (role === "PATIENT" && auth.patientId) {
      const [appointments, reports, unpaidInvoices, unreadNotifications] = await Promise.all([
        prisma.appointment.count({ where: { patientId: auth.patientId, status: { in: ["PENDING", "CONFIRMED", "CHECKED_IN", "WAITING"] } } }),
        prisma.medicalReport.count({ where: { patientId: auth.patientId, status: "PUBLISHED" } }),
        prisma.invoice.count({ where: { patientId: auth.patientId, status: { in: ["UNPAID", "PARTIAL"] } } }),
        prisma.notification.count({ where: { userId: auth.id, readAt: null } }),
      ]);
      summary.roleStats = {
        label: "Your Patient Summary",
        lines: [
          `Active / upcoming appointments: **${appointments}**`,
          `Published lab reports: **${reports}**`,
          `Unpaid / partial invoices: **${unpaidInvoices}**`,
          `Unread notifications: **${unreadNotifications}**`,
        ],
      };
    } else if (role === "DOCTOR" && auth.doctorId) {
      const [appointments, waitingQueue, pendingOrders, draftArticles] = await Promise.all([
        prisma.appointment.count({ where: { doctorId: auth.doctorId, status: { in: ["CONFIRMED", "CHECKED_IN", "WAITING", "IN_CONSULTATION"] } } }),
        prisma.queueEntry.count({ where: { doctorId: auth.doctorId, status: { in: ["WAITING", "CALLED"] } } }),
        prisma.diagnosticOrder.count({ where: { doctorId: auth.doctorId, status: { not: "PUBLISHED" } } }),
        prisma.article.count({ where: { authorId: auth.id, status: "DRAFT" } }),
      ]);
      summary.roleStats = {
        label: "Your Doctor Summary",
        lines: [
          `Active appointments: **${appointments}**`,
          `Patients waiting in queue: **${waitingQueue}**`,
          `In-progress lab orders: **${pendingOrders}**`,
          `Draft articles: **${draftArticles}**`,
        ],
      };
    } else if (role === "RECEPTIONIST" && auth.branchId) {
      const [waitingQueue, unpaidInvoices, pendingAppointments] = await Promise.all([
        prisma.queueEntry.count({ where: { branchId: auth.branchId, status: { in: ["WAITING", "CALLED"] } } }),
        prisma.invoice.count({ where: { branchId: auth.branchId, status: { in: ["UNPAID", "PARTIAL"] } } }),
        prisma.appointment.count({ where: { branchId: auth.branchId, status: { in: ["PENDING", "CONFIRMED"] } } }),
      ]);
      summary.roleStats = {
        label: "Your Branch Desk Summary",
        lines: [
          `Upcoming / pending appointments: **${pendingAppointments}**`,
          `Patients in waiting queue: **${waitingQueue}**`,
          `Unpaid / partial invoices: **${unpaidInvoices}**`,
        ],
      };
    } else if (role === "LAB_TECHNICIAN") {
      const whereBranch = auth.branchId ? { branchId: auth.branchId } : {};
      const [authorized, processing] = await Promise.all([
        prisma.diagnosticOrder.count({ where: { ...whereBranch, status: "AUTHORIZED" } }),
        prisma.diagnosticOrder.count({ where: { ...whereBranch, status: { in: ["SAMPLE_COLLECTED", "PROCESSING"] } } }),
      ]);
      summary.roleStats = {
        label: "Laboratory Bench Summary",
        lines: [
          `Authorized orders awaiting collection: **${authorized}**`,
          `Samples collected / processing: **${processing}**`,
        ],
      };
    } else if (role === "LAB_REVIEWER") {
      const whereBranch = auth.branchId ? { branchId: auth.branchId } : {};
      const [underReview, approved] = await Promise.all([
        prisma.medicalReport.count({ where: { ...whereBranch, status: "UNDER_REVIEW" } }),
        prisma.medicalReport.count({ where: { ...whereBranch, status: "APPROVED" } }),
      ]);
      summary.roleStats = {
        label: "Lab Review Summary",
        lines: [
          `Reports awaiting review: **${underReview}**`,
          `Approved reports ready to publish: **${approved}**`,
        ],
      };
    } else if (role === "ACCOUNTANT") {
      const whereBranch = auth.branchId ? { branchId: auth.branchId } : {};
      const [unpaid, pendingRefunds] = await Promise.all([
        prisma.invoice.count({ where: { ...whereBranch, status: { in: ["UNPAID", "PARTIAL"] } } }),
        prisma.refund.count({ where: { status: "REQUESTED", ...(auth.branchId ? { invoice: { branchId: auth.branchId } } : {}) } }),
      ]);
      summary.roleStats = {
        label: "Finance Summary",
        lines: [
          `Unpaid / partial invoices: **${unpaid}**`,
          `Pending refund requests: **${pendingRefunds}**`,
        ],
      };
    } else if (role === "BRANCH_MANAGER" || role === "SUPER_ADMIN") {
      const branchFilter = role === "BRANCH_MANAGER" && auth.branchId ? { branchId: auth.branchId } : {};
      const [patients, pendingLeaves, submittedArticles, pendingRefunds] = await Promise.all([
        prisma.patient.count({ where: branchFilter }),
        prisma.doctorLeave.count({ where: { ...branchFilter, status: "PENDING" } }),
        prisma.article.count({ where: { status: "SUBMITTED" } }),
        prisma.refund.count({ where: { status: "REQUESTED" } }),
      ]);
      summary.roleStats = {
        label: role === "SUPER_ADMIN" ? "Organization Live Snapshot" : "Branch Live Snapshot",
        lines: [
          `Active branches: **${branchCount}** · Active doctors: **${doctorCount}**`,
          `Registered patients: **${patients}** · Diagnostic tests: **${testCount}**`,
          `Pending doctor leaves: **${pendingLeaves}**`,
          `Articles awaiting moderation: **${submittedArticles}**`,
          `Pending refund requests: **${pendingRefunds}**`,
        ],
      };
    }

    return summary;
  } catch {
    return { connected: false, roleStats: null };
  }
}

function scoreFaq(queryLower, tokens, faq) {
  let score = 0;
  const qText = faq.question.toLowerCase();
  const catText = faq.category.toLowerCase();
  if (qText === queryLower) return 100;
  if (qText.includes(queryLower) && queryLower.length > 4) score += 18;
  for (const kw of faq.keywords || []) {
    if (queryLower.includes(kw)) score += kw.includes(" ") ? 10 : 6;
  }
  for (const tok of tokens) {
    if (tok.length < 3) continue;
    if (qText.includes(tok)) score += 3;
    if (catText.includes(tok)) score += 2;
  }
  return score;
}

async function tryGemini({ message, history, roleLabel, liveContext, faqs }) {
  const ai = createGoogleAiClient();
  if (!ai) return null;

  const prompt = [
    `You are CarePoint AI, the helpful, concise, well-formatted healthcare platform assistant for CarePoint Healthcare & Diagnostic Center.`,
    `The user's current role is: ${roleLabel}.`,
    `Format responses cleanly in Markdown with short paragraphs, bullet points, bold highlights, and internal CarePoint links like [Book Appointment](/book).`,
    `Never diagnose medical conditions or prescribe medication; direct emergencies to emergency care and non-emergencies to CarePoint doctors.`,
    liveContext?.connected
      ? `Live database stats: ${liveContext.branchCount} branches, ${liveContext.doctorCount} doctors, ${liveContext.testCount} diagnostic tests, ${liveContext.publishedArticles} published articles.`
      : `Note: Live database is currently unreachable; answer using the verified CarePoint knowledge base.`,
    liveContext?.roleStats ? `${liveContext.roleStats.label}: ${liveContext.roleStats.lines.join("; ")}` : "",
    `Verified FAQs:\n${faqs.slice(0, 6).map((f) => `Q: ${f.question}\nA: ${f.answer}`).join("\n\n")}`,
    history.length
      ? `Recent conversation:\n${history.slice(-4).map((m) => `${m.role === "assistant" ? "Assistant" : "User"}: ${String(m.content || "").slice(0, 600)}`).join("\n")}`
      : "",
    `User question: ${message}`,
  ]
    .filter(Boolean)
    .join("\n\n");

  const model = env.GEMINI_MODEL || "gemini-helium";

  // Preferred @google/genai interactions API (gemini-helium)
  if (typeof ai.interactions?.create === "function") {
    try {
      const interaction = await ai.interactions.create({ model, input: prompt });
      const text = interaction?.output_text;
      if (text) return { reply: text, source: "live_gemini", sourceLabel: `Google AI (${model})` };
    } catch {
      // Fall back to generateContent if interactions endpoint is unavailable for this key/model
    }
  }

  // Fallback to standard generateContent API on @google/genai
  try {
    const response = await ai.models.generateContent({
      model: model === "gemini-helium" ? "gemini-2.0-flash" : model,
      contents: prompt,
    });
    const text = response?.text;
    if (text) return { reply: text, source: "live_gemini", sourceLabel: "Google AI (Gemini)" };
  } catch {
    return null;
  }

  return null;
}

async function tryOpenAI({ message, history, roleLabel, liveContext, faqs }) {
  if (!env.OPENAI_API_KEY) return null;
  const systemMessage = [
    `You are CareGuid AI, the helpful, concise, well-formatted healthcare platform assistant for CareGuid Healthcare & Diagnostic Center.`,
    `User role: ${roleLabel}.`,
    `Format cleanly in Markdown (headings, bullets, bold, internal links like [Book Appointment](/book)). Never diagnose or prescribe medication.`,
    liveContext?.connected
      ? `Live DB stats: ${liveContext.branchCount} branches, ${liveContext.doctorCount} doctors, ${liveContext.testCount} tests, ${liveContext.publishedArticles} published articles.`
      : "",
    liveContext?.roleStats ? `${liveContext.roleStats.label}: ${liveContext.roleStats.lines.join("; ")}` : "",
    `Verified FAQs:\n${faqs.slice(0, 5).map((f) => `Q: ${f.question}\nA: ${f.answer}`).join("\n\n")}`,
  ]
    .filter(Boolean)
    .join("\n\n");

  const res = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${env.OPENAI_API_KEY}`,
    },
    body: JSON.stringify({
      model: env.OPENAI_MODEL,
      temperature: 0.35,
      max_tokens: 600,
      messages: [
        { role: "system", content: systemMessage },
        ...history.slice(-6).map((m) => ({
          role: m.role === "assistant" ? "assistant" : "user",
          content: String(m.content || "").slice(0, 1200),
        })),
        { role: "user", content: message },
      ],
    }),
    signal: AbortSignal.timeout(12_000),
  });
  if (!res.ok) return null;
  const data = await res.json();
  const text = data?.choices?.[0]?.message?.content;
  return text ? { reply: text, source: "live_openai", sourceLabel: "OpenAI" } : null;
}

export async function generateAiReply({ message, history = [], auth = null }) {
  const role = auth?.role && ROLE_FAQS[auth.role] ? auth.role : "PUBLIC";
  const roleLabel = ROLE_LABELS[role] || "Visitor";
  const faqs = ROLE_FAQS[role] || COMMON_FAQS;
  const liveContext = await fetchLiveContext(auth);

  // Try configured external AI provider first (gracefully falls back on any failure)
  try {
    const llmResult =
      (await tryGemini({ message, history, roleLabel, liveContext, faqs })) ||
      (await tryOpenAI({ message, history, roleLabel, liveContext, faqs }));
    if (llmResult) {
      return {
        ...llmResult,
        role,
        roleLabel,
        dbConnected: liveContext.connected,
        actions: ROLE_BASE_PATH[role] ? [{ label: `Open ${roleLabel} Dashboard`, href: `${ROLE_BASE_PATH[role]}/dashboard` }] : [{ label: "Book appointment", href: "/book" }],
        suggestions: faqs.slice(0, 3).map((f) => f.question),
      };
    }
  } catch {
    // Fall through to deterministic role-based knowledge base
  }

  const queryLower = String(message || "").trim().toLowerCase();
  const tokens = queryLower.split(/[^a-z0-9]+/).filter(Boolean);

  // Greeting
  if (/^(hi|hello|hey|assalamu|salam|good morning|good afternoon|good evening)\b/.test(queryLower) && tokens.length <= 5) {
    const lines = [
      `Hello${auth?.fullName ? `, **${auth.fullName.split(" ")[0]}**` : ""}! I'm **CareGuid AI**, tailored for your **${roleLabel}** view.`,
      "",
      "I can help you with:",
      ...faqs.slice(0, 4).map((f) => `- **${f.question}**`),
    ];
    if (liveContext.roleStats) {
      lines.push("", `### ${liveContext.roleStats.label}`, ...liveContext.roleStats.lines.map((l) => `- ${l}`));
    }
    return {
      reply: lines.join("\n"),
      source: liveContext.connected ? "demo_live_db" : "demo_knowledge_base",
      sourceLabel: liveContext.connected ? "Smart FAQ · Live DB" : "CareGuid Smart FAQ",
      role,
      roleLabel,
      dbConnected: liveContext.connected,
      actions: ROLE_BASE_PATH[role]
        ? [{ label: "Open dashboard", href: `${ROLE_BASE_PATH[role]}/dashboard` }]
        : [
            { label: "Book appointment", href: "/book" },
            { label: "Find doctors", href: "/doctors" },
          ],
      suggestions: faqs.slice(0, 3).map((f) => f.question),
    };
  }

  // Live summary / status / count / overview request
  if (/(summary|status|overview|stats|statistics|how many|count|today|dashboard|my data|pending)/.test(queryLower) && liveContext.connected) {
    const lines = [];
    if (liveContext.roleStats) {
      lines.push(`### ${liveContext.roleStats.label}`, ...liveContext.roleStats.lines.map((l) => `- ${l}`), "");
    }
    lines.push(
      "### Platform Overview (Live PostgreSQL)",
      `- Active branches: **${liveContext.branchCount}**`,
      `- Active specialist doctors: **${liveContext.doctorCount}**`,
      `- Diagnostic catalog tests: **${liveContext.testCount}**`,
      `- Published health articles: **${liveContext.publishedArticles}**`
    );
    return {
      reply: lines.join("\n"),
      source: "demo_live_db",
      sourceLabel: "Smart FAQ · Live DB",
      role,
      roleLabel,
      dbConnected: true,
      actions: ROLE_BASE_PATH[role]
        ? [{ label: `Open ${roleLabel} Dashboard`, href: `${ROLE_BASE_PATH[role]}/dashboard` }]
        : [{ label: "Explore doctors", href: "/doctors" }],
      suggestions: faqs.slice(0, 3).map((f) => f.question),
    };
  }

  // Ranked FAQ matching
  const ranked = faqs
    .map((faq) => ({ faq, score: scoreFaq(queryLower, tokens, faq) }))
    .sort((a, b) => b.score - a.score);

  const best = ranked[0];
  if (best && best.score >= 5) {
    const secondary = ranked.slice(1, 3).filter((r) => r.score >= 4).map((r) => r.faq.question);
    const extraSuggestions = faqs
      .filter((f) => f.id !== best.faq.id && !secondary.includes(f.question))
      .slice(0, 3 - secondary.length)
      .map((f) => f.question);

    const liveNote =
      best.faq.id === "branches-hours" && liveContext.connected
        ? `\n\n> Live DB: **${liveContext.branchCount}** active branches and **${liveContext.doctorCount}** doctors currently available.`
        : best.faq.id === "diagnostics-reports" && liveContext.connected
          ? `\n\n> Live DB: **${liveContext.testCount}** active diagnostic tests available in the catalog.`
          : "";

    return {
      reply: `### ${best.faq.question}\n\n${best.faq.answer}${liveNote}`,
      source: liveContext.connected ? "demo_live_db" : "demo_knowledge_base",
      sourceLabel: liveContext.connected ? "Smart FAQ · Live DB" : "CareGuid Smart FAQ",
      role,
      roleLabel,
      dbConnected: liveContext.connected,
      actions: best.faq.actions || [],
      suggestions: [...secondary, ...extraSuggestions].slice(0, 3),
    };
  }

  // Helpful fallback with top role-specific questions
  const fallbackLines = [
    `I'm **CareGuid AI** (${roleLabel} mode). I didn't find an exact match for that question, so here are the most helpful topics for you:`,
    "",
    ...faqs.slice(0, 5).map((f) => `- **${f.question}**`),
  ];
  if (liveContext.roleStats) {
    fallbackLines.push("", `### ${liveContext.roleStats.label}`, ...liveContext.roleStats.lines.map((l) => `- ${l}`));
  }

  return {
    reply: fallbackLines.join("\n"),
    source: liveContext.connected ? "demo_live_db" : "demo_knowledge_base",
    sourceLabel: liveContext.connected ? "Smart FAQ · Live DB" : "CareGuid Smart FAQ",
    role,
    roleLabel,
    dbConnected: liveContext.connected,
    actions: ROLE_BASE_PATH[role]
      ? [{ label: "Go to dashboard", href: `${ROLE_BASE_PATH[role]}/dashboard` }]
      : [
          { label: "Book appointment", href: "/book" },
          { label: "Diagnostics", href: "/diagnostics" },
        ],
    suggestions: faqs.slice(0, 3).map((f) => f.question),
  };
}

export async function streamAiReply({ message, history = [], auth = null, onChunk, onMeta }) {
  const ai = createGoogleAiClient();
  const role = auth?.role && ROLE_FAQS[auth.role] ? auth.role : "PUBLIC";
  const roleLabel = ROLE_LABELS[role] || "Visitor";
  const faqs = ROLE_FAQS[role] || COMMON_FAQS;
  const liveContext = await fetchLiveContext(auth);

  if (ai && typeof ai.interactions?.create === "function") {
    try {
      const model = env.GEMINI_MODEL || "gemini-helium";
      const prompt = [
        `You are CarePoint AI (${roleLabel} role). Format cleanly in Markdown.`,
        liveContext?.roleStats ? `${liveContext.roleStats.label}: ${liveContext.roleStats.lines.join("; ")}` : "",
        `User question: ${message}`,
      ]
        .filter(Boolean)
        .join("\n\n");

      const stream = await ai.interactions.create({ model, input: prompt, stream: true });
      let emitted = false;
      for await (const event of stream) {
        const chunk =
          event?.delta?.text ||
          event?.output_text_delta ||
          event?.text ||
          (typeof event?.delta === "string" ? event.delta : "");
        if (chunk) {
          emitted = true;
          onChunk(chunk);
        }
      }
      if (emitted) {
        onMeta({
          source: "live_gemini_stream",
          sourceLabel: `Google AI (${model})`,
          role,
          roleLabel,
          dbConnected: liveContext.connected,
          actions: ROLE_BASE_PATH[role]
            ? [{ label: `Open ${roleLabel} Dashboard`, href: `${ROLE_BASE_PATH[role]}/dashboard` }]
            : [{ label: "Book appointment", href: "/book" }],
          suggestions: faqs.slice(0, 3).map((f) => f.question),
        });
        return;
      }
    } catch {
      // Fall through to structured chunked fallback
    }
  }

  const result = await generateAiReply({ message, history, auth });
  const words = result.reply.split(/(\s+)/);
  for (let i = 0; i < words.length; i += 6) {
    onChunk(words.slice(i, i + 6).join(""));
  }
  onMeta({
    source: result.source,
    sourceLabel: result.sourceLabel,
    role: result.role,
    roleLabel: result.roleLabel,
    dbConnected: result.dbConnected,
    actions: result.actions,
    suggestions: result.suggestions,
  });
}
