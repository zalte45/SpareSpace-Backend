/*
  Warnings:

  - A unique constraint covering the columns `[id,title]` on the table `Listing` will be added. If there are existing duplicate values, this will fail.
  - Added the required column `listingTitle` to the `Conversation` table without a default value. This is not possible if the table is not empty.

*/
-- DropForeignKey
ALTER TABLE "Conversation" DROP CONSTRAINT "Conversation_listingId_fkey";

-- AlterTable
ALTER TABLE "Conversation" ADD COLUMN     "listingTitle" TEXT NOT NULL;

-- CreateIndex
CREATE UNIQUE INDEX "Listing_id_title_key" ON "Listing"("id", "title");

-- AddForeignKey
ALTER TABLE "Conversation" ADD CONSTRAINT "Conversation_listingId_listingTitle_fkey" FOREIGN KEY ("listingId", "listingTitle") REFERENCES "Listing"("id", "title") ON DELETE CASCADE ON UPDATE CASCADE;
