-- Per-job default for the Large Print option on the CME Detailed PDF export
ALTER TABLE jobs ADD COLUMN IF NOT EXISTS cme_large_print boolean NOT NULL DEFAULT false;

-- Franklin Twp
UPDATE jobs SET cme_large_print = true WHERE id = '475c00c6-1c9a-4879-a996-841c51244413';
