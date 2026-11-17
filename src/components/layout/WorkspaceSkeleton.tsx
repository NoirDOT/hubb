"use client";

// ─────────────────────────────────────────────────────────────────────────────
// WorkspaceSkeleton — placeholder layout shown while a lazy-loaded workspace
// chunk is compiling / fetching its initial data.
//
// Renders a faithful pepy-style skeleton so the layout doesn't pop in:
//   • Header bar skeleton  (pepy-label + pepy-heading-md shapes)
//   • 4 KPI tile skeletons (animated shimmer)
//   • Chart area skeleton
//   • Table / list skeleton (5 rows)
//
// Uses the `.skeleton` CSS class already defined in globals.css — that class
// applies the linear-gradient + skeleton-shimmer keyframes.
//
// Used as the `loading:` fallback in the `dynamic()` imports in
// src/app/page.tsx so the dev server doesn't show a blank screen while each
// workspace's chunk compiles on first navigation.
// ─────────────────────────────────────────────────────────────────────────────

export function WorkspaceSkeleton() {
  return (
    <div
      className="px-6 lg:px-10 pt-8 pb-16 max-w-[1600px] mx-auto"
      role="status"
      aria-label="Loading workspace"
      aria-busy="true"
    >
      {/* ─── Header bar skeleton ─── */}
      <div className="space-y-3 mb-8">
        <div className="skeleton h-3 w-24" aria-hidden="true" />
        <div className="skeleton h-9 w-72" aria-hidden="true" />
        <div className="skeleton h-4 w-[620px] max-w-full" aria-hidden="true" />
        <div className="flex items-center gap-4 pt-2">
          <div className="skeleton h-4 w-20" aria-hidden="true" />
          <div className="skeleton h-4 w-24" aria-hidden="true" />
        </div>
      </div>

      {/* ─── KPI tile grid (4 tiles) ─── */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 mb-8">
        {Array.from({ length: 4 }).map((_, i) => (
          <div
            key={i}
            className="rounded-lg border border-[var(--rule)] bg-[var(--paper)] p-4 space-y-3"
          >
            <div className="skeleton h-3 w-16" aria-hidden="true" />
            <div className="skeleton h-7 w-28" aria-hidden="true" />
          </div>
        ))}
      </div>

      {/* ─── Chart area skeleton ─── */}
      <div className="mb-8">
        <div className="skeleton h-4 w-32 mb-3" aria-hidden="true" />
        <div
          className="skeleton rounded-lg w-full"
          style={{ height: "320px" }}
          aria-hidden="true"
        />
      </div>

      {/* ─── Table / list skeleton (5 rows) ─── */}
      <div>
        <div className="skeleton h-4 w-32 mb-3" aria-hidden="true" />
        <div className="rounded-lg border border-[var(--rule)] bg-[var(--paper)] overflow-hidden">
          {/* Header row */}
          <div className="flex items-center gap-4 px-4 py-2.5 border-b border-[var(--rule)]">
            <div className="skeleton h-3 w-20" aria-hidden="true" />
            <div className="skeleton h-3 w-24" aria-hidden="true" />
            <div className="skeleton h-3 w-16 ml-auto" aria-hidden="true" />
            <div className="skeleton h-3 w-16" aria-hidden="true" />
          </div>
          {/* Body rows */}
          {Array.from({ length: 5 }).map((_, i) => (
            <div
              key={i}
              className="flex items-center gap-4 px-4 py-3 border-b border-[var(--rule)] last:border-b-0"
            >
              <div className="skeleton h-4 w-32" aria-hidden="true" />
              <div className="skeleton h-4 w-28" aria-hidden="true" />
              <div className="skeleton h-4 w-20 ml-auto" aria-hidden="true" />
              <div className="skeleton h-4 w-24" aria-hidden="true" />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

export default WorkspaceSkeleton;
