/** Only for missing data. A refetch must leave its previous content mounted. */
export function SectionLoading({ label }: { label: string; rows?: number }) {
  return <div className="flex min-h-16 items-center px-4 py-3 text-xs" role="status" aria-busy="true" data-content-pending data-section-loading>
    {label}…
  </div>;
}
