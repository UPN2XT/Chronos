/**
 * Creates a staff account. There is no sign-up, so a new deployment starts here:
 *
 *   STAFF_PASSWORD=... node dist/cli/create-staff.js <administrator|coordinator|advisor> <email> <full name>
 */
import { hasEmailDomain, emailDomain } from "../infrastructure/config.js";
import { createAuth } from "../infrastructure/auth.js";
import { connectDatabase } from "../infrastructure/database.js";

const staffRoles = ["administrator", "coordinator", "advisor"];

async function createStaff() {
  const [role = "", rawEmail = "", ...nameParts] = process.argv.slice(2);
  const name = nameParts.join(" ").trim();
  const email = rawEmail.trim().toLowerCase();
  const password = process.env.STAFF_PASSWORD ?? "";
  if (!staffRoles.includes(role) || !email || !name)
    throw new Error(`Usage: create-staff <${staffRoles.join("|")}> <email> <full name>`);
  if (password.length < 12 || password.length > 128)
    throw new Error("Set STAFF_PASSWORD to 12–128 characters.");

  const connection = await connectDatabase();
  try {
    if (!hasEmailDomain(email, "staff"))
      throw new Error(`Staff emails must end in @${emailDomain("staff")}.`);
    const { internalAdapter, password: passwords } = await createAuth(connection).$context;
    if (await internalAdapter.findUserByEmail(email))
      throw new Error(`An account already exists for ${email}.`);
    const user = await internalAdapter.createUser(
      {
        email,
        name,
        emailVerified: true,
        role,
        active: true,
        advisorMembershipActive: role === "advisor",
      },
      { method: "admin" },
    );
    await internalAdapter.createAccount({
      userId: user.id,
      accountId: user.id,
      providerId: "credential",
      password: await passwords.hash(password),
    });
    console.log(`Created ${role} ${email}`);
  } finally {
    await connection.close();
  }
}

createStaff().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
