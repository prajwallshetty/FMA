import type { ReactNode } from "react";
import { Mail, MessageCircle, Phone } from "lucide-react";
import { ProfileTabs } from "@/components/students/profile-tabs";
import { Avatar, LinkButton } from "@/components/layout/page";
import { StatusBadge } from "@/components/ui/status-badge";
import { backOffice } from "@/lib/backoffice";
import { can } from "@/lib/permissions/actor";
import { load } from "@/lib/load";
import { studentCore } from "@/modules/students/profile";

export default async function StudentLayout({ children, params }: { children: ReactNode; params: Promise<{ area: string; id: string }> }) {
  const { actor, base } = await backOffice(params);
  const { id } = await params;
  const s = await load(studentCore(actor, id));
  const stay = s.allocations[0];
  const root = `${base}/students/${id}`;
  const tabs = [
    { href: root, label: "Overview" },
    { href: `${root}/accommodation`, label: "Accommodation" },
    { href: `${root}/financials`, label: "Financials" },
    { href: `${root}/documents`, label: "Documents" },
    { href: `${root}/cleaning`, label: "Cleaning" },
    { href: `${root}/maintenance`, label: "Maintenance" },
    { href: `${root}/communication`, label: "Communication" },
    { href: `${root}/activity`, label: "Activity" },
    ...(can(actor, "students.write") ? [{ href: `${root}/edit`, label: "Edit" }] : []),
  ];
  return (
    <>
      <nav aria-label="Breadcrumb" className="mb-3 text-xs text-muted-foreground">
        <a href={`${base}/students`} className="transition-colors hover:text-brand-ink">Students</a>
        <span aria-hidden> / </span>
        <span className="text-foreground">{s.user.name}</span>
      </nav>
      <header className="mb-5 flex flex-col gap-4 rounded-2xl border border-border bg-card p-4 shadow-card sm:flex-row sm:items-center sm:justify-between sm:p-5">
        <div className="flex min-w-0 items-center gap-4">
          <Avatar name={s.user.name} studentId={s.user.photoKey ? s.id : undefined} className="size-16 text-lg sm:size-[4.5rem]" />
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="font-heading text-xl leading-tight font-extrabold tracking-tight text-primary sm:text-2xl">{s.user.name}</h1>
              <StatusBadge status={s.status} />
              {!s.user.isActive && <StatusBadge status="SUSPENDED" />}
            </div>
            <p className="mt-1 truncate text-sm text-muted-foreground">
              {stay ? `${stay.bed.room.property.name} · Room ${stay.bed.room.roomNumber}, ${stay.bed.label}` : "Not allocated to a room"}
              {s.institution ? ` · ${s.institution}` : ""}
            </p>
            <p className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
              <span className="inline-flex items-center gap-1"><Mail className="size-3.5" aria-hidden />{s.user.email}</span>
              {s.user.phone && <span className="inline-flex items-center gap-1"><Phone className="size-3.5" aria-hidden />{s.user.phone}</span>}
              {s.user.whatsappOptIn && <span className="inline-flex items-center gap-1 text-success"><MessageCircle className="size-3.5" aria-hidden />WhatsApp consent</span>}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          {can(actor, "applications.review") && <LinkButton variant="outline" href={`${base}/applications?newFor=${s.id}`}>New application</LinkButton>}
          {can(actor, "allocations.write") && <LinkButton href={`${base}/allocations/new?student=${s.id}`}>Allocate room</LinkButton>}
        </div>
      </header>
      <ProfileTabs tabs={tabs} />
      {children}
    </>
  );
}
