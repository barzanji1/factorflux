import { useLocation } from "wouter";
import { SectionLoading } from "@/components/loading/SectionLoading";

export default function RouteLoading({ title: providedTitle }: { title?: string } = {}) {
  const [path] = useLocation();
  const title = providedTitle ?? (path === "/" ? "Agent Dashboard" : path.split("/")[1]
    .split("-").map(word => word.charAt(0).toUpperCase() + word.slice(1)).join(" "));
  return (
    <main className="min-h-0 flex-1 overflow-auto p-4" aria-busy="true" data-route-loading>
      <SectionLoading label={`Opening ${title}`} />
    </main>
  );
}
