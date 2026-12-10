-- AlterTable
ALTER TABLE "moderation_entries" ADD COLUMN     "recall_pending" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "moderation_flagged_text_pages" ADD COLUMN     "flagged_by_prompt" TEXT,
ADD COLUMN     "is_red_flagged" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "moderation_images" ADD COLUMN     "flagged_by_prompt" TEXT,
ADD COLUMN     "is_red_flagged" BOOLEAN NOT NULL DEFAULT false;
