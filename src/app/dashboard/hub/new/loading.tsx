import { Skeleton } from "@/components/ui/skeleton";

export default function NewProductLoading() {
  return (
    <div className="flex flex-col gap-6 max-w-4xl mx-auto w-full pb-16 animate-fade-in" role="status" aria-label="Loading add product">
      <div className="space-y-2 pt-1">
        <Skeleton className="h-3.5 w-28" />
        <Skeleton className="h-8 w-60" />
        <Skeleton className="h-4 w-96" />
      </div>

      <div className="rounded-3xl border border-black/[0.06] bg-warm-white p-6 md:p-8 flex flex-col gap-6 shadow-sm">
        <Skeleton className="h-5 w-44" />
        <div className="space-y-4">
          <Skeleton className="h-11 w-full rounded-xl" />
          <Skeleton className="h-11 w-full rounded-xl" />
        </div>
        <Skeleton className="h-12 w-48 rounded-full mt-2" />
      </div>
    </div>
  );
}
