import { ProductGridSkeleton, Skeleton } from "@/components/ui/skeleton";

export default function HubLoading() {
  return (
    <div className="flex flex-col gap-lg animate-fade-in" role="status" aria-label="Loading products">
      {/* Masthead */}
      <div className="flex items-end justify-between gap-md flex-wrap">
        <div className="space-y-2">
          <Skeleton className="h-8 w-48" />
          <Skeleton className="h-4 w-72" />
        </div>
        <div className="flex items-center gap-xs">
          <Skeleton className="h-10 w-44 rounded-full" />
          <Skeleton className="h-10 w-32 rounded-full" />
        </div>
      </div>

      {/* Filter chips */}
      <div className="flex gap-xs flex-wrap">
        <Skeleton className="h-9 w-20 rounded-full" />
        <Skeleton className="h-9 w-28 rounded-full" />
        <Skeleton className="h-9 w-32 rounded-full" />
        <Skeleton className="h-9 w-24 rounded-full" />
      </div>

      {/* Product cards grid */}
      <ProductGridSkeleton count={6} />
    </div>
  );
}
