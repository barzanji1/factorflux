import { cn } from "@/lib/utils"

function Skeleton({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn("ff-skeleton animate-pulse rounded-md bg-[var(--ff-skeleton-base,#1e3a5f)]", className)}
      {...props}
    />
  )
}

export { Skeleton }
