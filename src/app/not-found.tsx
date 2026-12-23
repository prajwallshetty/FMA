import Link from "next/link";

export default function NotFound() {
  return (
    <main className="flex min-h-[60vh] flex-col items-center justify-center px-4 text-center">
      <h1 className="font-heading text-xl font-extrabold tracking-tight text-primary">Page not found</h1>
      <p className="mt-1 text-sm text-muted-foreground">It may have moved, or you may not have access to it.</p>
      <Link href="/" className="mt-3 text-sm text-brand-ink hover:underline">Go to your dashboard</Link>
    </main>
  );
}
