/** One word for where an inspection stands: its result once there is one, or that its date has passed. */
export const inspectionState = (r: { status: string; result: string | null; scheduledFor: Date }) =>
  r.result ?? (r.status === "SCHEDULED" && r.scheduledFor < new Date() ? "OVERDUE" : r.status);
