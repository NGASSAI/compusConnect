/*
  Warnings:

  - A unique constraint covering the columns `[institution_id,name_key]` on the table `subjects` will be added. If there are existing duplicate values, this will fail.
  - Added the required column `name_key` to the `subjects` table without a default value. This is not possible if the table is not empty.

*/
-- DropIndex
DROP INDEX "subjects_institution_id_name_key";

-- AlterTable
ALTER TABLE "subjects" ADD COLUMN     "name_key" TEXT NOT NULL;

-- CreateIndex
CREATE UNIQUE INDEX "subjects_institution_id_name_key_key" ON "subjects"("institution_id", "name_key");
