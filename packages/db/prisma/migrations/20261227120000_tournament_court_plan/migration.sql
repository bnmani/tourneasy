-- Court bookings, breaks and order of play of a tournament. Null = as before.
ALTER TABLE "Tournament" ADD COLUMN "courtPlan" JSONB;
