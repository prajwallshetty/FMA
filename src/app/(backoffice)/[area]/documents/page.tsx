import type { Metadata } from "next";
import Link from "next/link";
import { ActionButton, ActionForm, Field } from "@/components/forms/form";
import { EmptyState, PageHeader, Panel } from "@/components/layout/page";
import { DocumentsPanel } from "@/components/layout/shared-lists";
import { enumOptions } from "@/components/tables/data-table";
import { StatusBadge } from "@/components/ui/status-badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { backOffice, type AreaProps } from "@/lib/backoffice";
import { formatDate, titleCase } from "@/lib/format";
import { parseList } from "@/lib/list";
import { createContract } from "@/modules/contracts/actions";
import { listContracts } from "@/modules/contracts/service";
import { createTemplate, toggleTemplate } from "@/modules/documents/actions";
import { listTemplates } from "@/modules/documents/service";
import { landlordOptions } from "@/modules/landlords/service";
import { propertyOptions } from "@/modules/properties/service";
import { studentOptions } from "@/modules/students/service";
import { ContractType, DocumentCategory } from "@/generated/prisma/enums";

export const metadata: Metadata = { title: "Documents & E-Sign" };

export default async function DocumentsPage({ params, searchParams }: AreaProps) {
  const { actor, base } = await backOffice(params);
  const list = parseList(await searchParams, { sortable: [], defaultSort: "" });
  const [students, properties, landlords, contracts, templates] = await Promise.all([
    studentOptions(actor),
    propertyOptions(actor),
    landlordOptions(actor),
    listContracts(actor, parseList({}, { sortable: [], defaultSort: "" })),
    listTemplates(actor),
  ]);

  return (
    <>
      <PageHeader
        title="Documents & E-Sign"
        description="Reusable PDF templates, populated agreements, verified electronic signatures and versioned documents."
      />
      <Tabs defaultValue="agreements" className="space-y-4">
        <TabsList>
          <TabsTrigger value="agreements">Agreements & E-Sign ({contracts.total})</TabsTrigger>
          <TabsTrigger value="templates">PDF Templates ({templates.length})</TabsTrigger>
          <TabsTrigger value="files">All Documents</TabsTrigger>
        </TabsList>

        <TabsContent value="agreements" className="grid gap-4">
          <Panel title="Generate & Send New Agreement / Form" description="Populate from a reusable template using student, landlord and property data.">
            <ActionForm action={createContract} submit="Generate Agreement PDF" className="sm:grid-cols-2">
              <Field name="type" label="Agreement / Document Type" options={enumOptions(ContractType, titleCase)} required />
              <Field name="title" label="Title" placeholder="e.g. Landlord Management Agreement 2026" required />
              <Field name="templateId" label="Reusable Template (optional)" emptyOption="Use default system terms" options={templates.filter((t) => t.isActive).map((t) => ({ value: t.id, label: `${t.name} (${titleCase(t.category)})` }))} />
              <Field name="propertyId" label="Property (optional)" emptyOption="None" options={properties.map((p) => ({ value: p.id, label: p.name }))} />
              <Field name="studentId" label="Student (for student docs)" emptyOption="None" options={students.map((s) => ({ value: s.id, label: s.name }))} />
              <Field name="landlordId" label="Landlord (for landlord docs)" emptyOption="None" options={landlords.map((l) => ({ value: l.id, label: l.companyName ?? l.contactName }))} />
              <Field name="terms" label="Custom terms / placeholders (supports {{student_name}}, {{landlord_name}}, {{property_name}})" rows={4} className="sm:col-span-2" />
            </ActionForm>
          </Panel>

          <Panel title="Agreements & Signature Tracking" flush>
            {contracts.rows.length === 0 ? (
              <EmptyState title="No agreements yet" />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-border bg-muted/40 text-left text-xs text-muted-foreground">
                      <th className="px-4 py-2.5">Reference</th>
                      <th className="px-4 py-2.5">Title & Type</th>
                      <th className="px-4 py-2.5">Recipient</th>
                      <th className="px-4 py-2.5">Sent</th>
                      <th className="px-4 py-2.5">Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {contracts.rows.map((c) => (
                      <tr key={c.id} className="border-b border-border last:border-0">
                        <td className="px-4 py-2.5">
                          <Link href={`${base}/contracts/${c.id}`} className="font-medium text-primary hover:text-brand-ink hover:underline">
                            {c.reference ?? c.agreement?.reference ?? c.id.slice(-8).toUpperCase()}
                          </Link>
                        </td>
                        <td className="px-4 py-2.5">
                          <span className="font-medium">{c.title}</span>
                          <span className="block text-xs text-muted-foreground">{titleCase(c.type)}</span>
                        </td>
                        <td className="px-4 py-2.5">{c.student?.name ?? c.landlord?.contactName ?? "—"}</td>
                        <td className="px-4 py-2.5">{formatDate(c.sentAt)}</td>
                        <td className="px-4 py-2.5"><StatusBadge status={c.status} /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Panel>
        </TabsContent>

        <TabsContent value="templates" className="grid gap-4">
          <Panel title="Upload / Create Reusable Document Template" description="Upload an existing PDF template and/or define reusable text with {{placeholders}}.">
            <ActionForm action={createTemplate} submit="Save Template" reset className="sm:grid-cols-2">
              <Field name="name" label="Template name" required />
              <Field name="category" label="Category" options={enumOptions(DocumentCategory, titleCase)} required />
              <Field name="description" label="Description" className="sm:col-span-2" />
              <Field name="file" label="Existing PDF template (optional)" type="file" accept="application/pdf" className="sm:col-span-2" />
              <Field name="bodyText" label="Template body text (supports {{student_name}}, {{landlord_name}}, {{property_name}}, {{monthly_rent}})" rows={5} className="sm:col-span-2" />
            </ActionForm>
          </Panel>

          <Panel title="Saved Templates" flush>
            {templates.length === 0 ? (
              <EmptyState title="No templates saved yet" />
            ) : (
              <ul>
                {templates.map((t) => (
                  <li key={t.id} className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-3 text-sm last:border-0">
                    <div>
                      <p className="font-medium text-primary">{t.name} <span className="text-xs text-muted-foreground">({titleCase(t.category)})</span></p>
                      <p className="text-xs text-muted-foreground">{t.fileName ? `PDF: ${t.fileName}` : "Text template"}{t.description ? ` · ${t.description}` : ""}</p>
                    </div>
                    <ActionButton action={toggleTemplate} fields={{ id: t.id, isActive: String(!t.isActive) }} size="sm" variant="outline">
                      {t.isActive ? "Active (Disable)" : "Disabled (Enable)"}
                    </ActionButton>
                  </li>
                ))}
              </ul>
            )}
          </Panel>
        </TabsContent>

        <TabsContent value="files">
          <DocumentsPanel
            actor={actor}
            params={list}
            basePath={`${base}/documents`}
            linkOptions={{
              students: students.map((s) => ({ value: s.id, label: s.name })),
              properties: properties.map((p) => ({ value: p.id, label: p.name })),
              landlords: landlords.map((l) => ({ value: l.id, label: l.companyName ?? l.contactName })),
            }}
          />
        </TabsContent>
      </Tabs>
    </>
  );
}
