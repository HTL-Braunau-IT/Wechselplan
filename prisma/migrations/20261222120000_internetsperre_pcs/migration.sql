-- Internetsperre: PCs from baramundi and per-block exemptions.

-- AlterTable
ALTER TABLE "InternetsperreSettings" ADD COLUMN "exemptGroup" TEXT,
ADD COLUMN "teacherPcSuffix" TEXT NOT NULL DEFAULT '-TE',
ADD COLUMN "baramundiAddress" TEXT,
ADD COLUMN "baramundiHost" TEXT,
ADD COLUMN "baramundiUsername" TEXT,
ADD COLUMN "baramundiPasswordEnc" TEXT,
ADD COLUMN "baramundiFingerprint" TEXT,
ADD COLUMN "pcSyncAt" TIMESTAMP(3),
ADD COLUMN "pcSyncError" TEXT;

-- AlterTable
ALTER TABLE "InternetBlock" ADD COLUMN "exemptPcIds" INTEGER[] DEFAULT ARRAY[]::INTEGER[];

-- CreateTable
CREATE TABLE "NetworkPc" (
    "id" SERIAL NOT NULL,
    "guid" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "macs" TEXT[],
    "roomId" INTEGER,
    "ip" TEXT,
    "vlanId" INTEGER,
    "ipSeenAt" TIMESTAMP(3),
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "NetworkPc_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "NetworkPc_guid_key" ON "NetworkPc"("guid");

-- CreateIndex
CREATE INDEX "NetworkPc_roomId_idx" ON "NetworkPc"("roomId");

-- CreateIndex
CREATE INDEX "NetworkPc_vlanId_idx" ON "NetworkPc"("vlanId");

-- AddForeignKey
ALTER TABLE "NetworkPc" ADD CONSTRAINT "NetworkPc_roomId_fkey" FOREIGN KEY ("roomId") REFERENCES "Room"("id") ON DELETE SET NULL ON UPDATE CASCADE;
