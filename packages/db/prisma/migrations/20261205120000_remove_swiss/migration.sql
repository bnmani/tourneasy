-- Swiss system removed (D142). Events still set to Swiss become knockout. A Swiss draw cannot be
-- converted: the Draw column change below then fails and nothing is applied.
BEGIN;

UPDATE "TournamentEvent" SET "drawType" = 'KNOCKOUT' WHERE "drawType" = 'SWISS';

ALTER TYPE "DrawType" RENAME TO "DrawType_old";
CREATE TYPE "DrawType" AS ENUM ('KNOCKOUT', 'DOUBLE_KNOCKOUT', 'ROUND_ROBIN', 'GROUPS_KNOCKOUT', 'HYBRID_ROUND_ROBIN_KNOCKOUT');
ALTER TABLE "TournamentEvent" ALTER COLUMN "drawType" DROP DEFAULT;
ALTER TABLE "TournamentEvent" ALTER COLUMN "drawType" TYPE "DrawType" USING ("drawType"::text::"DrawType");
ALTER TABLE "TournamentEvent" ALTER COLUMN "drawType" SET DEFAULT 'KNOCKOUT';
ALTER TABLE "Draw" ALTER COLUMN "type" TYPE "DrawType" USING ("type"::text::"DrawType");
DROP TYPE "DrawType_old";

COMMIT;
