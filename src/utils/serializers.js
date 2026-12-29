import { decToNumber } from "./money.js";

export function toNumberLike(value) {
  return value === null || value === undefined ? value : decToNumber(value);
}

export function publicUser(user) {
  if (!user) return null;
  return {
    id: user.id,
    email: user.email,
    fullName: user.fullName,
    phone: user.phone,
    avatar: user.avatar,
    role: user.role,
    status: user.status,
    branchId: user.branchId ?? null,
    branch: user.branch ? { id: user.branch.id, name: user.branch.name, code: user.branch.code } : undefined,
    patientId: user.patient?.id ?? undefined,
    patientCode: user.patient?.patientCode ?? undefined,
    doctorId: user.doctor?.id ?? undefined,
    doctorCode: user.doctor?.doctorCode ?? undefined,
    createdAt: user.createdAt,
    updatedAt: user.updatedAt,
  };
}

export function serializeAppointment(appt) {
  if (!appt) return null;
  return {
    ...appt,
    consultationFee: toNumberLike(appt.consultationFee),
    invoice: appt.invoice ? serializeInvoice(appt.invoice) : appt.invoice,
    invoices: appt.invoices?.map(serializeInvoice),
  };
}

export function serializeInvoice(inv) {
  if (!inv) return null;
  return {
    ...inv,
    subtotal: toNumberLike(inv.subtotal),
    discount: toNumberLike(inv.discount),
    total: toNumberLike(inv.total),
    paidAmount: toNumberLike(inv.paidAmount),
    balance: toNumberLike(inv.balance),
    items: inv.items?.map((i) => ({ ...i, unitPrice: toNumberLike(i.unitPrice), total: toNumberLike(i.total) })),
    payments: inv.payments?.map((p) => ({ ...p, amount: toNumberLike(p.amount) })),
    refunds: inv.refunds?.map((r) => ({ ...r, amount: toNumberLike(r.amount) })),
  };
}

export function serializeOrder(order) {
  if (!order) return null;
  return {
    ...order,
    totalAmount: toNumberLike(order.totalAmount),
    items: order.items?.map((i) => ({ ...i, price: toNumberLike(i.price) })),
    invoice: order.invoice ? serializeInvoice(order.invoice) : order.invoice,
  };
}

export function serializeDoctor(doctor) {
  if (!doctor) return null;
  return {
    ...doctor,
    consultationFee: toNumberLike(doctor.consultationFee),
    assignments: doctor.assignments?.map((a) =>
      a.consultationFee === null || a.consultationFee === undefined
        ? a
        : { ...a, consultationFee: toNumberLike(a.consultationFee) }
    ),
  };
}
