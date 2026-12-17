// Creates the shared demo user and its accounts. Safe to run more than once.
// Run with: npm run seed --workspace=server
import { prisma } from "../src/prisma/client";
import { UserService } from "../src/services/user.service";
import { DEMO_USER_ID } from "../src/config/env";

async function main() {
  const user = await UserService.syncUser(DEMO_USER_ID, { firstName: "Demo", lastName: "User", email: "demo@smartsave.local" });
  console.log(`Demo user ready: ${user.id}, wallet balance $${user.wallet?.balance}`);
}

main()
  .catch((err) => {
    console.error(err);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
