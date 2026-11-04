import { Skeleton } from "@/components/ui/skeleton";

export default function RootLoading() {
  return (
    <div className="min-h-screen flex items-center justify-center p-6 bg-[#fafaf8]">
      <div className="flex flex-col items-center gap-4 animate-fade-in">
        <div className="size-12 rounded-2xl bg-[#1b4332] text-white flex items-center justify-center font-bold text-lg shadow-sm">
          A+
        </div>
        <div className="space-y-2 text-center">
          <Skeleton className="h-4 w-32 mx-auto" />
          <Skeleton className="h-3 w-48 mx-auto" />
        </div>
      </div>
    </div>
  );
}
