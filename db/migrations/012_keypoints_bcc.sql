-- 012: 1–2 fontos pont a levélkártyára; Márk BCC-je tervezetenként kikapcsolható (alapból be van kapcsolva)
ALTER TABLE mail_threads ADD COLUMN key_points jsonb NOT NULL DEFAULT '[]';
ALTER TABLE drafts ADD COLUMN bcc_on boolean NOT NULL DEFAULT true;
