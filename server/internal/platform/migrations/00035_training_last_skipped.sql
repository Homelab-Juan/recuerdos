-- Training: persist the count of provider list records skipped because they
-- carry no training id. The Speediance cloud list mixes machine sessions with
-- watch/Apple-Fitness-style records (e.g. treadmill walks mirrored from Apple
-- Health) that have no trainingId/id and no detail endpoint. The owner does
-- not want that activity archived from Speediance — Apple HealthKit is the
-- source for it — so sync skips and counts those records instead of failing
-- the whole window (the old contract failure aborted every run).

-- +goose Up
ALTER TABLE training_connections ADD COLUMN last_skipped INTEGER NOT NULL DEFAULT 0;

-- +goose Down
ALTER TABLE training_connections DROP COLUMN last_skipped;