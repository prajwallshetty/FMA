import { NextResponse, type NextRequest } from "next/server";
import { audit } from "@/lib/audit";
import { parseList } from "@/lib/list";
import { authedRoute } from "@/lib/route";
import { listStudentOverview, studentsCsv } from "@/modules/students/overview";

// Same filters as the on-screen list, so what you export is what you see.
export async function GET(request: NextRequest) {
  const raw = Object.fromEntries(request.nextUrl.searchParams);
  return authedRoute(async (actor) => {
    const params = parseList(raw, { sortable: ["name", "createdAt", "institution"], defaultSort: "createdAt" });
    const { rows } = await listStudentOverview(actor, params, { all: true });
    await audit(actor, { action: "students.exported", entityType: "Student", metadata: { count: rows.length } });
    return new NextResponse(`﻿${studentsCsv(rows)}`, {
      headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="students-${new Date().toISOString().slice(0, 10)}.csv"` },
    });
  });
}
