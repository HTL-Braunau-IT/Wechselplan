-- Internetsperre: a room's VLAN on the core switch, the switch connection, and
-- the blocks with their audit log.

-- AlterTable
ALTER TABLE "Room" ADD COLUMN "vlanId" INTEGER;

-- CreateIndex
CREATE UNIQUE INDEX "Room_vlanId_key" ON "Room"("vlanId");

-- CreateTable
CREATE TABLE "InternetsperreSettings" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "switchHost" TEXT,
    "apiVersion" TEXT NOT NULL DEFAULT 'v10.09',
    "username" TEXT,
    "passwordEnc" TEXT,
    "tlsFingerprint" TEXT,
    "aclName" TEXT NOT NULL DEFAULT 'matura',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "InternetsperreSettings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "InternetBlock" (
    "id" SERIAL NOT NULL,
    "roomId" INTEGER NOT NULL,
    "vlanId" INTEGER NOT NULL,
    "status" TEXT NOT NULL,
    "startedById" INTEGER,
    "startedByName" TEXT NOT NULL,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "endsAt" TIMESTAMP(3) NOT NULL,
    "endedAt" TIMESTAMP(3),
    "endedByName" TEXT,
    "endReason" TEXT,
    "lastError" TEXT,

    CONSTRAINT "InternetBlock_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "InternetBlockEvent" (
    "id" SERIAL NOT NULL,
    "blockId" INTEGER,
    "roomName" TEXT NOT NULL,
    "vlanId" INTEGER NOT NULL,
    "action" TEXT NOT NULL,
    "actorId" INTEGER,
    "actorName" TEXT,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "detail" JSONB,

    CONSTRAINT "InternetBlockEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "InternetBlock_roomId_endedAt_idx" ON "InternetBlock"("roomId", "endedAt");

-- CreateIndex
CREATE INDEX "InternetBlock_status_endsAt_idx" ON "InternetBlock"("status", "endsAt");

-- One open (not yet ended) block per room. Prisma cannot express a partial
-- index, so it lives here only; startBlock relies on it to reject a race.
CREATE UNIQUE INDEX "InternetBlock_one_open_per_room" ON "InternetBlock"("roomId") WHERE "endedAt" IS NULL;

-- CreateIndex
CREATE INDEX "InternetBlockEvent_at_idx" ON "InternetBlockEvent"("at");

-- CreateIndex
CREATE INDEX "InternetBlockEvent_actorId_at_idx" ON "InternetBlockEvent"("actorId", "at");

-- AddForeignKey
ALTER TABLE "InternetBlock" ADD CONSTRAINT "InternetBlock_roomId_fkey" FOREIGN KEY ("roomId") REFERENCES "Room"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InternetBlockEvent" ADD CONSTRAINT "InternetBlockEvent_blockId_fkey" FOREIGN KEY ("blockId") REFERENCES "InternetBlock"("id") ON DELETE SET NULL ON UPDATE CASCADE;
