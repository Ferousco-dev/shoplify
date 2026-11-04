"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { BookOpen, ArrowRight } from "lucide-react";
import { ICON } from "@/components/ui/iconProps";

export default function GuideRedirectPage() {
  const router = useRouter();

  useEffect(() => {
    // Automatically redirect to the merged Operator Playbook section inside Docs
    router.replace("/dashboard/docs?section=guide-pipeline");
  }, [router]);

  return (
    <div className="flex flex-col items-center justify-center py-20 text-center">
      <div className="flex size-14 items-center justify-center rounded-2xl bg-[var(--brand-lavender)] text-[var(--brand-indigo)] shadow-sm mb-4">
        <BookOpen {...ICON} size={28} />
      </div>
      <h1 className="text-xl font-bold text-[#1b4332]">Redirecting to Operator Playbook...</h1>
      <p className="mt-1 max-w-md text-[14px] text-[#6f7a73]">
        The Help &amp; Guide has been unified into the complete Operator Documentation knowledge base.
      </p>
      <Link
        href="/dashboard/docs?section=guide-pipeline"
        className="mt-5 inline-flex items-center gap-2 rounded-xl bg-[var(--brand-indigo)] px-4 py-2 text-[13.5px] font-semibold text-white shadow-sm transition hover:bg-[var(--brand-indigo)]/90"
      >
        <span>Open Operator Documentation</span>
        <ArrowRight size={14} />
      </Link>
    </div>
  );
}
