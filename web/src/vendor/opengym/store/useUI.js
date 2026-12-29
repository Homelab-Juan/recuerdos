// Boundary stub — ours, not openGym's (ADR 0026 S1).
//
// print-doc.js reaches the pod's zustand UI store through a dynamic import on
// the "phone has no print service" path. The store hub (useStore, sheets.jsx,
// components/) is Zustand glue + React components; ADR 0026 D1 keeps them out
// of the vendor. This stand-in keeps the seam resolvable (vitest's happy-dom
// transform resolves every dynamic specifier at transform time) and keeps the
// no-service path a no-op. The Mantine screens of a later slice own toasts.
export const useUI = {
  getState: () => ({ toast: () => {} }),
};
