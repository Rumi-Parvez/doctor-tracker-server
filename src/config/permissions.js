export const ROLES = [
  "SUPER_ADMIN",
  "BRANCH_MANAGER",
  "DOCTOR",
  "RECEPTIONIST",
  "LAB_TECHNICIAN",
  "LAB_REVIEWER",
  "ACCOUNTANT",
  "PATIENT",
];

export const ROLE_LABELS = {
  SUPER_ADMIN: "Super Admin",
  BRANCH_MANAGER: "Branch Manager",
  DOCTOR: "Doctor",
  RECEPTIONIST: "Receptionist",
  LAB_TECHNICIAN: "Lab Technician",
  LAB_REVIEWER: "Lab Reviewer",
  ACCOUNTANT: "Accountant",
  PATIENT: "Patient",
};

export const BRANCH_BOUND_ROLES = [
  "BRANCH_MANAGER",
  "RECEPTIONIST",
  "LAB_TECHNICIAN",
  "LAB_REVIEWER",
  "ACCOUNTANT",
];

/**
 * Permission matrix (role -> permissions).
 * SUPER_ADMIN implicitly has every permission.
 */
export const ROLE_PERMISSIONS = {
  SUPER_ADMIN: ["*"],
  BRANCH_MANAGER: [
    "branches.read",
    "branches.update",
    "staff.read",
    "staff.manage",
    "doctors.read",
    "doctors.manage",
    "patients.read",
    "patients.manage",
    "schedules.manage",
    "appointments.read",
    "appointments.manage",
    "appointments.book",
    "queue.read",
    "queue.manage",
    "consultations.read",
    "lab.read",
    "lab.manage",
    "lab.order",
    "lab.review",
    "billing.read",
    "billing.manage",
    "analytics.read",
    "audit.read",
    "articles.moderate",
  ],
  DOCTOR: [
    "patients.read",
    "schedules.read",
    "schedules.request",
    "appointments.read",
    "appointments.manage",
    "queue.read",
    "queue.manage",
    "consultations.read",
    "consultations.manage",
    "lab.order",
    "lab.read",
    "analytics.read",
    "articles.author",
  ],
  RECEPTIONIST: [
    "doctors.read",
    "patients.read",
    "patients.manage",
    "appointments.read",
    "appointments.manage",
    "appointments.book",
    "queue.read",
    "queue.manage",
    "billing.read",
    "billing.manage",
    "lab.read",
    "lab.order",
  ],
  LAB_TECHNICIAN: ["lab.read", "lab.manage", "lab.publish"],
  LAB_REVIEWER: ["lab.read", "lab.review"],
  ACCOUNTANT: ["billing.read", "billing.manage", "appointments.read", "analytics.read"],
  PATIENT: ["appointments.book", "appointments.read", "lab.read", "billing.read"],
};

export function permissionsFor(role) {
  return ROLE_PERMISSIONS[role] || [];
}

export function can(role, permission) {
  const perms = permissionsFor(role);
  return perms.includes("*") || perms.includes(permission);
}

export const STAFF_ROLES = ["SUPER_ADMIN", "BRANCH_MANAGER", "DOCTOR", "RECEPTIONIST", "LAB_TECHNICIAN", "LAB_REVIEWER", "ACCOUNTANT"];
export const NON_DOCTOR_STAFF_ROLES = ["BRANCH_MANAGER", "RECEPTIONIST", "LAB_TECHNICIAN", "LAB_REVIEWER", "ACCOUNTANT"];
