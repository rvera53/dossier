-- Local change (fuentes-extra): body text alignment on themes.
ALTER TABLE "Theme" ADD COLUMN "bodyAlign" TEXT NOT NULL DEFAULT 'LEFT';
