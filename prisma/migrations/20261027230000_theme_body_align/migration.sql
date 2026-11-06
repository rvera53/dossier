-- CreateEnum
CREATE TYPE "BodyAlign" AS ENUM ('LEFT', 'JUSTIFIED');

-- AlterTable
ALTER TABLE "Theme" ADD COLUMN     "bodyAlign" "BodyAlign" NOT NULL DEFAULT 'LEFT';
