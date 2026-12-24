import { cn } from "cn";
import { titleCase } from "@/lib/format";

type Tone = "success" | "warning" | "danger" | "info" | "brand" | "neutral";

const TONES: Record<Tone, string> = {
  success: "bg-success-soft text-success",
  warning: "bg-warning-soft text-warning",
  danger: "bg-danger-soft text-destructive",
  info: "bg-info-soft text-primary",
  brand: "bg-brand-soft text-brand-ink",
  neutral: "bg-neutral-soft text-muted-foreground",
};

const DOTS: Record<Tone, string> = {
  success: "bg-success-solid",
  warning: "bg-warning-solid",
  danger: "bg-destructive",
  info: "bg-primary/60",
  brand: "bg-brand",
  neutral: "bg-muted-foreground/50",
};

const STATUS_TONE: Record<string, Tone> = {
  VERIFIED: "success", AVAILABLE: "success", HELD: "success", PASS: "success", SCHEDULED: "info", REVIEWED: "info", ROOM_ALLOCATED: "info", AGREEMENT_SENT: "info", MOVE_IN_READY: "info", OCCUPIED: "info", PARTIALLY_REFUNDED: "warning", REPORTED: "warning", MAINTENANCE: "warning", BLOCKED: "warning", WARNING: "warning", DECLINED: "danger", MISSED: "danger", FORFEITED: "danger", FAIL: "danger", UNAVAILABLE: "neutral", REFUNDED: "neutral", NOT_TESTED: "neutral",
  ACTIVE: "success", PAID: "success", APPROVED: "success", SIGNED: "success", COMPLETED: "success", RESOLVED: "success", SUCCEEDED: "success", IN_SERVICE: "success", PROCESSED: "success", LIVE: "success", ACCEPTED: "success",
  DELIVERED: "success", READ: "success", PASSED: "success", QUEUED: "info", SIMULATED: "warning", SENT: "info", SUBMITTED: "brand", REGISTERED: "brand", NEW: "brand", ASSIGNED: "info", UNDER_REVIEW: "info", VIEWED: "info", PARTIALLY_SIGNED: "info", IN_PROGRESS: "info", RESERVED: "info", ALLOCATED: "info", APPLICANT: "info", MEDIUM: "info",
  PENDING: "warning", PARTIALLY_PAID: "warning", ADDITIONAL_INFO_REQUIRED: "warning", REQUIRES_ATTENTION: "warning", WAITING_FOR_PARTS: "warning", HIGH: "warning", SANDBOX: "warning", EXPIRED: "warning",
  ACTION_NEEDED: "danger", OVERDUE: "danger", REJECTED: "danger", FAILED: "danger", URGENT: "danger", OUT_OF_SERVICE: "danger", SUSPENDED: "danger",
  CANCELLED: "neutral", REVOKED: "neutral", CLOSED: "neutral", ENDED: "neutral", FORMER: "neutral", DRAFT: "neutral", SKIPPED: "neutral", IGNORED: "neutral", LOW: "neutral",
};

// A few enum values read better in the interface than their database spelling.
const LABELS: Record<string, string> = {
  REGISTERED: "New",
  FORMER: "Checked out",
  ADDITIONAL_INFO_REQUIRED: "Info required",
  WAITING_FOR_PARTS: "Awaiting parts",
  PARTIALLY_SIGNED: "Partly signed",
  PARTIALLY_PAID: "Part paid",
  REQUIRES_ATTENTION: "Needs attention",
  SIMULATED: "Not sent (test mode)",
  SKIPPED: "Not sent",
};

export function StatusBadge({ status, label, tone, dot = true }: { status: string; label?: string; tone?: Tone; dot?: boolean }) {
  const resolved = tone ?? STATUS_TONE[status] ?? "neutral";
  return (
    <span className={cn("inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold whitespace-nowrap", TONES[resolved])}>
      {dot && <span className={cn("size-1.5 shrink-0 rounded-full", DOTS[resolved])} aria-hidden />}
      {label ?? LABELS[status] ?? titleCase(status)}
    </span>
  );
}
