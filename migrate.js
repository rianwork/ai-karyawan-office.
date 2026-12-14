import "dotenv/config";
import { readFile } from "node:fs/promises";
import { pool } from "./db.js";
try {
  const sql = await readFile(new URL("../migrations/001_initial.sql", import.meta.url), "utf8");
  await pool.query(sql);
  console.log("Migration 001_initial.sql berhasil diterapkan.");
} catch (error) {
  console.error("Migration gagal:", error.message);
  process.exitCode = 1;
} finally {
  await pool.end();
}
