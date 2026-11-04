import { cn } from "@/lib/cn";

export interface SkeletonProps extends React.HTMLAttributes<HTMLDivElement> {}

/**
 * Base skeleton element with a subtle pulse animation matching the warm palette.
 */
export function Skeleton({ className, ...props }: SkeletonProps) {
  return (
    <div
      className={cn("animate-pulse rounded-md bg-black/[0.06]", className)}
      aria-hidden="true"
      {...props}
    />
  );
}

/**
 * Skeleton placeholder matching the exact dimensions and structure
 * of a Product Card in the Content Hub.
 */
export function ProductCardSkeleton() {
  return (
    <div className="rounded-2xl sm:rounded-3xl overflow-hidden border border-border/40 bg-warm-white shadow-sm flex flex-col">
      <Skeleton className="w-full aspect-[4/3] rounded-none bg-black/[0.05]" />
      <div className="p-md flex flex-col gap-sm flex-1">
        <div className="space-y-2">
          <Skeleton className="h-4 w-4/5" />
          <Skeleton className="h-4 w-1/2" />
        </div>
        <div className="flex items-center justify-between pt-2">
          <Skeleton className="h-3 w-20" />
          <Skeleton className="h-3 w-12" />
        </div>
        <div className="mt-auto pt-2">
          <Skeleton className="h-5 w-20 rounded-full" />
        </div>
      </div>
    </div>
  );
}

/**
 * Responsive 3-column grid of product skeleton cards.
 */
export function ProductGridSkeleton({ count = 6 }: { count?: number }) {
  return (
    <div
      className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-md"
      role="status"
      aria-label="Loading products"
    >
      {Array.from({ length: count }).map((_, i) => (
        <ProductCardSkeleton key={i} />
      ))}
    </div>
  );
}

/**
 * Skeleton placeholder for list and table rows.
 */
export function RowSkeleton() {
  return (
    <div className="flex items-center gap-md py-sm">
      <Skeleton className="size-10 rounded-xl shrink-0" />
      <div className="space-y-1.5 flex-1 min-w-0">
        <Skeleton className="h-4 w-1/3" />
        <Skeleton className="h-3 w-1/5" />
      </div>
      <Skeleton className="h-6 w-16 rounded-full shrink-0" />
    </div>
  );
}

/**
 * Detailed Product Hub Page Skeleton (/dashboard/hub/[id])
 */
export function ProductDetailSkeleton() {
  return (
    <div className="flex flex-col gap-lg animate-fade-in" role="status" aria-label="Loading product details">
      {/* Header breadcrumbs & actions */}
      <div className="flex items-center justify-between gap-md flex-wrap">
        <div className="flex items-center gap-3">
          <Skeleton className="h-9 w-24 rounded-full" />
          <Skeleton className="h-4 w-32" />
        </div>
        <div className="flex items-center gap-2">
          <Skeleton className="h-9 w-28 rounded-xl" />
          <Skeleton className="h-9 w-28 rounded-xl" />
        </div>
      </div>

      {/* Main product summary banner */}
      <div className="rounded-3xl border border-black/[0.06] bg-warm-white p-6 shadow-sm flex flex-col md:flex-row gap-6 items-start">
        <Skeleton className="w-full md:w-48 aspect-square rounded-2xl shrink-0 bg-black/[0.05]" />
        <div className="flex-1 min-w-0 flex flex-col gap-3 w-full">
          <div className="flex items-center gap-2">
            <Skeleton className="h-5 w-24 rounded-full" />
            <Skeleton className="h-4 w-28" />
          </div>
          <Skeleton className="h-7 w-3/4" />
          <Skeleton className="h-4 w-full" />
          <Skeleton className="h-4 w-2/3" />
          <div className="flex items-center gap-4 mt-2">
            <Skeleton className="h-8 w-24 rounded-lg" />
            <Skeleton className="h-8 w-28 rounded-lg" />
            <Skeleton className="h-8 w-32 rounded-lg" />
          </div>
        </div>
      </div>

      {/* Gallery shot grid */}
      <div className="flex flex-col gap-4">
        <div className="flex items-center justify-between">
          <Skeleton className="h-6 w-36" />
          <Skeleton className="h-4 w-20" />
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-4">
          {Array.from({ length: 8 }).map((_, i) => (
            <div key={i} className="rounded-2xl border border-black/[0.06] bg-warm-white p-3 flex flex-col gap-2.5">
              <Skeleton className="w-full aspect-square rounded-xl bg-black/[0.05]" />
              <div className="flex items-center justify-between">
                <Skeleton className="h-3.5 w-20" />
                <Skeleton className="h-4 w-12 rounded-full" />
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

/**
 * Stores Page Skeleton (/dashboard/stores)
 */
export function StoresSkeleton() {
  return (
    <div className="flex flex-col gap-lg animate-fade-in" role="status" aria-label="Loading stores">
      <div className="flex items-end justify-between gap-md flex-wrap">
        <div className="space-y-2">
          <Skeleton className="h-8 w-52" />
          <Skeleton className="h-4 w-64" />
        </div>
        <Skeleton className="h-10 w-36 rounded-full" />
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-md">
        {Array.from({ length: 2 }).map((_, i) => (
          <div key={i} className="rounded-2xl sm:rounded-3xl border border-border/40 bg-warm-white p-lg flex flex-col gap-4">
            <div className="flex items-start gap-sm">
              <Skeleton className="h-12 w-12 rounded-xl shrink-0" />
              <div className="space-y-2 flex-1">
                <Skeleton className="h-5 w-40" />
                <Skeleton className="h-3.5 w-48" />
              </div>
            </div>
            <Skeleton className="h-4 w-24" />
            <Skeleton className="h-3 w-32" />
            <div className="flex gap-sm pt-2">
              <Skeleton className="h-10 flex-1 rounded-full" />
              <Skeleton className="h-10 w-12 rounded-full" />
              <Skeleton className="h-10 w-12 rounded-full" />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

/**
 * Block Library Page Skeleton (/dashboard/library)
 */
export function BlockLibrarySkeleton() {
  return (
    <div className="flex flex-col gap-6 max-w-7xl mx-auto w-full pb-16 animate-fade-in" role="status" aria-label="Loading library">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pt-1">
        <div className="space-y-2">
          <Skeleton className="h-3.5 w-36" />
          <Skeleton className="h-8 w-60" />
          <Skeleton className="h-4 w-80" />
        </div>
        <div className="flex items-center gap-2.5">
          <Skeleton className="h-10 w-32 rounded-xl" />
          <Skeleton className="h-10 w-32 rounded-xl" />
        </div>
      </div>

      {/* 4 Folder Cards Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {Array.from({ length: 4 }).map((_, i) => (
          <div key={i} className="h-44 rounded-2xl border border-black/[0.06] bg-warm-white p-4 flex flex-col justify-between">
            <Skeleton className="size-10 rounded-xl" />
            <div className="space-y-2">
              <Skeleton className="h-4 w-24" />
              <Skeleton className="h-3 w-36" />
            </div>
            <Skeleton className="h-3 w-16" />
          </div>
        ))}
      </div>

      {/* Block Cards Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 mt-2">
        {Array.from({ length: 6 }).map((_, i) => (
          <div key={i} className="rounded-2xl border border-black/[0.07] bg-white p-4 flex flex-col gap-3">
            <Skeleton className="h-28 w-full rounded-xl bg-black/[0.05]" />
            <div className="flex items-center justify-between">
              <Skeleton className="h-4 w-32" />
              <Skeleton className="h-4 w-16 rounded-md" />
            </div>
            <Skeleton className="h-3 w-full" />
            <Skeleton className="h-3 w-4/5" />
          </div>
        ))}
      </div>
    </div>
  );
}

/**
 * Dashboard Home Page Skeleton (/dashboard)
 */
export function DashboardHomeSkeleton() {
  return (
    <div className="flex flex-col gap-6 max-w-6xl mx-auto w-full pb-12 animate-fade-in" role="status" aria-label="Loading dashboard">
      {/* Masthead */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pt-1">
        <div className="space-y-2">
          <Skeleton className="h-3 w-36" />
          <Skeleton className="h-10 w-72" />
        </div>
        <div className="flex items-center gap-2.5">
          <Skeleton className="h-10 w-32 rounded-full" />
          <Skeleton className="h-10 w-36 rounded-full" />
        </div>
      </div>

      {/* Quick launcher */}
      <div className="rounded-2xl border border-black/[0.06] bg-warm-white p-4 shadow-sm flex items-center gap-3">
        <Skeleton className="size-6 rounded-full" />
        <Skeleton className="h-10 flex-1 rounded-xl" />
        <Skeleton className="h-10 w-28 rounded-xl" />
      </div>

      {/* Stats row */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        {Array.from({ length: 3 }).map((_, i) => (
          <div key={i} className="rounded-2xl border border-black/[0.06] bg-warm-white p-5 flex flex-col gap-3">
            <div className="flex items-center justify-between">
              <Skeleton className="h-3.5 w-24" />
              <Skeleton className="size-8 rounded-lg" />
            </div>
            <Skeleton className="h-8 w-16" />
            <Skeleton className="h-3 w-32" />
          </div>
        ))}
      </div>

      {/* Attention / Recent grid */}
      <div className="rounded-2xl border border-black/[0.06] bg-warm-white p-6 flex flex-col gap-4">
        <div className="flex items-center justify-between">
          <Skeleton className="h-5 w-40" />
          <Skeleton className="h-4 w-20" />
        </div>
        <div className="divide-y divide-black/[0.04]">
          {Array.from({ length: 3 }).map((_, i) => (
            <RowSkeleton key={i} />
          ))}
        </div>
      </div>
    </div>
  );
}

/**
 * Settings Page Skeleton (/dashboard/settings)
 */
export function SettingsSkeleton() {
  return (
    <div className="flex flex-col gap-6 max-w-4xl mx-auto w-full pb-16 animate-fade-in" role="status" aria-label="Loading settings">
      <div className="space-y-2 pt-1">
        <Skeleton className="h-3.5 w-28" />
        <Skeleton className="h-8 w-60" />
        <Skeleton className="h-4 w-80" />
      </div>

      {/* Tabs */}
      <div className="flex items-center gap-2 border-b border-black/[0.06] pb-3">
        {Array.from({ length: 4 }).map((_, i) => (
          <Skeleton key={i} className="h-9 w-28 rounded-full" />
        ))}
      </div>

      {/* Form cards */}
      <div className="rounded-2xl border border-black/[0.06] bg-warm-white p-6 flex flex-col gap-5">
        <Skeleton className="h-5 w-48" />
        <Skeleton className="h-4 w-72" />
        <div className="space-y-3 pt-2">
          <Skeleton className="h-10 w-full rounded-xl" />
          <Skeleton className="h-10 w-full rounded-xl" />
        </div>
      </div>
    </div>
  );
}

/**
 * Integrations Page Skeleton (/dashboard/integrations)
 */
export function IntegrationsSkeleton() {
  return (
    <div className="flex flex-col gap-6 max-w-4xl mx-auto w-full pb-16 animate-fade-in" role="status" aria-label="Loading integrations">
      <div className="space-y-2 pt-1">
        <Skeleton className="h-3.5 w-32" />
        <Skeleton className="h-8 w-64" />
        <Skeleton className="h-4 w-96" />
      </div>

      <div className="grid grid-cols-1 gap-5">
        {Array.from({ length: 2 }).map((_, i) => (
          <div key={i} className="rounded-2xl border border-black/[0.06] bg-warm-white p-6 flex flex-col gap-4">
            <div className="flex items-center gap-3">
              <Skeleton className="size-10 rounded-xl" />
              <div className="space-y-1.5 flex-1">
                <Skeleton className="h-5 w-48" />
                <Skeleton className="h-3.5 w-64" />
              </div>
            </div>
            <Skeleton className="h-10 w-full rounded-xl" />
            <Skeleton className="h-24 w-full rounded-xl" />
          </div>
        ))}
      </div>
    </div>
  );
}

/**
 * Docs Page Skeleton (/dashboard/docs)
 */
export function DocsSkeleton() {
  return (
    <div className="flex flex-col gap-6 max-w-5xl mx-auto w-full pb-16 animate-fade-in" role="status" aria-label="Loading documentation">
      <div className="space-y-2 pt-1">
        <Skeleton className="h-3.5 w-32" />
        <Skeleton className="h-8 w-72" />
        <Skeleton className="h-10 w-full max-w-md rounded-xl" />
      </div>

      <div className="grid grid-cols-1 md:grid-cols-4 gap-6 pt-2">
        <div className="space-y-2.5">
          {Array.from({ length: 6 }).map((_, i) => (
            <Skeleton key={i} className="h-8 w-full rounded-lg" />
          ))}
        </div>
        <div className="md:col-span-3 rounded-2xl border border-black/[0.06] bg-warm-white p-6 space-y-4">
          <Skeleton className="h-6 w-1/2" />
          <Skeleton className="h-4 w-full" />
          <Skeleton className="h-4 w-5/6" />
          <Skeleton className="h-32 w-full rounded-xl" />
        </div>
      </div>
    </div>
  );
}

