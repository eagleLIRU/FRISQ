-- Counts consecutive step attempts that did not finish (Worker killed by a platform limit, crash, lost lease).
-- Reset to 0 whenever a step is saved. The engine degrades gracefully when it sees attempts > 0.
ALTER TABLE scans ADD COLUMN attempts INTEGER NOT NULL DEFAULT 0;
