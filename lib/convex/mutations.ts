import { api as convexApi } from '@/convex/_generated/api';
export type { Id } from '@/convex/_generated/dataModel';
export { useMutation as useConvexMutation } from 'convex/react';
export const api: typeof convexApi & Record<string, any> = convexApi as any;
