// Applies new files in database/migrations/ in name order, once each, without touching existing data.
// Run with `npm run migrate` after setting up the database and after every update.
require('dotenv').config({ path: require('node:path').join(__dirname, '..', '.env'), quiet: true });
const fs = require('node:fs/promises');
const path = require('node:path');
const mysql = require('mysql2/promise');

const FOLDER = path.join(__dirname, 'migrations');

async function main() {
  const connection = await mysql.createConnection({
    host: process.env.DB_HOST,
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    database: process.env.DB_NAME,
    multipleStatements: true,
  });
  try {
    await connection.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
      name VARCHAR(255) PRIMARY KEY,
      applied_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
    )`);
    const [rows] = await connection.query('SELECT name FROM schema_migrations');
    const applied = new Set(rows.map(row => row.name));
    const files = (await fs.readdir(FOLDER)).filter(name => /^\d+_[\w-]+\.sql$/.test(name)).sort();
    const pending = files.filter(name => !applied.has(name));

    if (!pending.length) {
      console.log(`Database "${process.env.DB_NAME}" is up to date (${files.length} migration${files.length === 1 ? '' : 's'}).`);
      return;
    }
    for (const name of pending) {
      process.stdout.write(`Applying ${name} … `);
      await connection.query(await fs.readFile(path.join(FOLDER, name), 'utf8'));
      await connection.query('INSERT INTO schema_migrations (name) VALUES (?)', [name]);
      console.log('done');
    }
    console.log(`Applied ${pending.length} migration${pending.length === 1 ? '' : 's'} to "${process.env.DB_NAME}".`);
  } finally {
    await connection.end();
  }
}

main().catch(error => {
  console.error(`\nMigration failed: ${error.message}`);
  console.error('Nothing after the failed step was applied. Fix the problem and run `npm run migrate` again.');
  process.exitCode = 1;
});
