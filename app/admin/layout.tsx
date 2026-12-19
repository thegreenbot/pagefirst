import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { AdminNav } from "@/components/admin/admin-nav";
import { AppHeader } from "@/components/app-header";
import { isSystemAdmin } from "@/lib/admin/system";
import { editorHomeHref } from "@/lib/http/request-surface";
import { getSessionSub } from "@/lib/session";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { robots: { index: false, follow: false } };

/** Shared system-admin shell (#386). Returns 404 for anyone not in PAGEFIRST_SYSTEM_ADMINS. */
export default async function AdminLayout({ children }: { children: ReactNode }) {
  const sub = await getSessionSub().catch(() => null);
  if (!isSystemAdmin(sub)) notFound();
  const homeHref = await editorHomeHref();
  return (
    <>
      <AppHeader active="admin" sessionSub={sub} />
      <div className="mx-auto max-w-5xl px-5 py-10">
        <Link href={homeHref} className="text-sm text-ink-soft underline underline-offset-2">
          Back to pages
        </Link>
        <p className="mt-4 text-xs uppercase tracking-[0.14em] text-ink-soft">System admin</p>
        <AdminNav />
        {children}
      </div>
    </>
  );
}
