// Compatibility for the original 005-017 SQL files only. These files contain
// simple statements, no routines, quoted semicolons or embedded SQL comments.
// TiDB resolves AFTER, indexes and foreign keys against the pre-ALTER schema.
function statements(sql) {
  const result = [];
  for (const statement of sql
    .replace(/--[^\n]*/g, "")
    .split(";")
    .map((s) => s.trim())
    .filter(Boolean)) {
    const alter = /^ALTER TABLE (\w+)\s+([\s\S]+)$/i.exec(statement);
    if (!alter) {
      result.push(
        statement.replace(
          /^CREATE TABLE (?!IF NOT EXISTS)/i,
          "CREATE TABLE IF NOT EXISTS ",
        ),
      );
      continue;
    }
    const [, table, body] = alter;
    const prefix = "ALTER TABLE " + table + " ";
    for (let clause of body.split(/,\s*(?=(?:ADD|MODIFY|DROP)\s)/i)) {
      if (table === "users" && clause.startsWith("ADD COLUMN doctor_id ")) {
        result.push(prefix + clause.replace(" UNIQUE ", " "));
        result.push(prefix + "ADD UNIQUE KEY uq_users_doctor (doctor_id)");
        continue;
      }
      if (
        table === "incidents" &&
        clause.startsWith("ADD active_public_request ")
      ) {
        // Indexed virtual columns enforce the same one-active-request rule.
        clause = clause.replace(/STORED$/, "VIRTUAL");
      }
      if (table === "incidents" && clause.startsWith("MODIFY status ")) {
        // TiDB can extend an ENUM in place but cannot reorder its values.
        // Keep the original ordinal positions and migrate old rows via 007's UPDATE.
        if (!clause.includes("'dispatched'")) continue;
        clause =
          "MODIFY status ENUM('dispatched','en_route','arrived','closed','cancelled','requested','accepted','picked_up','handed_over','unplaced') NOT NULL DEFAULT 'requested'";
      }
      result.push(prefix + clause);
    }
  }
  return result;
}

// DDL commits independently. After a failed start, only resume missing
// operations. Do not ignore duplicate data errors when building unique keys.
async function alreadyApplied(conn, sql) {
  const [, table, action] = /^ALTER TABLE (\w+)\s+([\s\S]+)$/i.exec(sql) || [];
  const column = action?.match(
    /^(ADD|DROP) (?:COLUMN )?(?!CONSTRAINT |INDEX |UNIQUE )(\w+)\b/i,
  );
  const constraint = action?.match(/^ADD CONSTRAINT (\w+) FOREIGN KEY/i);
  const index = action?.match(
    /^(?:ADD|DROP) (?:INDEX|UNIQUE KEY|CONSTRAINT) (\w+)/i,
  );
  const create = sql.match(/^CREATE INDEX (\w+) ON (\w+)/i);
  if (column || sql.startsWith("UPDATE doctors SET status = IF(is_available")) {
    const [rows] = await conn.query(
      "SELECT 1 FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name=? AND column_name=?",
      [table || "doctors", column?.[2] || "is_available"],
    );
    return column?.[1] === "ADD" ? rows.length > 0 : rows.length === 0;
  }
  if (constraint) {
    const [rows] = await conn.query(
      "SELECT 1 FROM information_schema.referential_constraints WHERE constraint_schema=DATABASE() AND table_name=? AND constraint_name=?",
      [table, constraint[1]],
    );
    return rows.length > 0;
  }
  if (index || create) {
    const [rows] = await conn.query(
      "SELECT 1 FROM information_schema.statistics WHERE table_schema=DATABASE() AND table_name=? AND index_name=?",
      [table || create[2], (index || create)[1]],
    );
    return action?.startsWith("DROP ") ? rows.length === 0 : rows.length > 0;
  }
  return false;
}

async function applyTiDB(conn, sql) {
  for (const statement of statements(sql)) {
    if (!(await alreadyApplied(conn, statement))) await conn.query(statement);
  }
}
module.exports = { applyTiDB, statements };
