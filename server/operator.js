require("dotenv").config();
const db = require("./config/db");
const bcrypt = require("bcryptjs");
async function create() {
  const [role, email] = process.argv.slice(2);
  const password = process.env.OPERATOR_PASSWORD;
  if (
    !["dispatcher", "reviewer"].includes(role) ||
    !email?.includes("@") ||
    !password ||
    password.length < 14 ||
    Buffer.byteLength(password) > 72
  )
    throw Error(
      "Supply dispatcher or reviewer, email and OPERATOR_PASSWORD (14+ characters, max 72 bytes)",
    );
  await db.query(
    "INSERT INTO operators(email,role,password_hash) VALUES(?,?,?)",
    [email, role, await bcrypt.hash(password, 12)],
  );
  console.log("Operator created");
}
create()
  .catch((e) => {
    console.error(e.message);
    process.exitCode = 1;
  })
  .finally(() => db.end());
