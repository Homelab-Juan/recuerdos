import { v } from "convex/values";

export type WorkoutHeartRateData = {
  date?: string;
  Avg?: number;
  Min?: number;
  Max?: number;
  avg?: number;
  min?: number;
  max?: number;
  source?: string;
  units?: string;
};

export type WorkoutActiveEnergyData = {
  date?: string;
  qty?: number;
  source?: string;
  units?: string;
};

export const workoutHeartRateDataValidator = v.object({
  date: v.optional(v.string()),
  Avg: v.optional(v.number()),
  Min: v.optional(v.number()),
  Max: v.optional(v.number()),
  avg: v.optional(v.number()),
  min: v.optional(v.number()),
  max: v.optional(v.number()),
  source: v.optional(v.string()),
  units: v.optional(v.string()),
});

export const workoutActiveEnergyDataValidator = v.object({
  date: v.optional(v.string()),
  qty: v.optional(v.number()),
  source: v.optional(v.string()),
  units: v.optional(v.string()),
});
