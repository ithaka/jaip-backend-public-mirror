/*
  Warnings:

  - You are about to drop the column `recall_pending` on the `moderation_entries` table. All the data in the column will be lost.

*/
-- AlterTable
ALTER TABLE "moderation_entries" DROP COLUMN "recall_pending",
ADD COLUMN     "is_recall_pending" BOOLEAN NOT NULL DEFAULT false;
