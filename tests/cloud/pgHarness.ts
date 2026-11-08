// A real PostgreSQL (PGlite, in-process) with the CADEM cloud migrations applied, plus a tiny stand-in for Supabase's
// `auth` schema, so the cloud SQL (tables, RLS, functions) can be tested on a PC without Docker or a Supabase project.
// What it proves: the SQL parses and behaves as written under Postgres' own row security. What it cannot prove: anything
// about Supabase's hosting, its real JWT handling, email sign-in, or the network.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { PGlite } from "@electric-sql/pglite";

const MIGRATIONS_DIR = join(process.cwd(), "supabase", "migrations");

// Supabase gives `auth.uid()` the id inside the request's JWT. Here the "request" is set with setUser().
const AUTH_STANDIN = `
create schema auth;
create table auth.users (id uuid primary key);
create function auth.uid() returns uuid language sql stable as $$
  select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
$$;
create role anon nologin;
create role authenticated nologin;
grant usage on schema public, auth to anon, authenticated;
grant execute on function auth.uid() to anon, authenticated;
`;

export type Cloud = {
  db: PGlite;
  addUser(id: string): Promise<void>;
  // Run `work` as a signed-in user (role authenticated, auth.uid() = id), or as nobody (role anon) when id is null.
  as<T>(id: string | null, work: (db: PGlite) => Promise<T>): Promise<T>;
  rpc(id: string | null, name: string, args: unknown[]): Promise<unknown>;
};

export async function createCloud(): Promise<Cloud> {
  const db = new PGlite();
  await db.exec(AUTH_STANDIN);
  const files = readdirSync(MIGRATIONS_DIR).filter((name) => name.endsWith(".sql")).sort();
  for (const file of files) await db.exec(readFileSync(join(MIGRATIONS_DIR, file), "utf8"));

  async function as<T>(id: string | null, work: (db: PGlite) => Promise<T>): Promise<T> {
    // One transaction so the settings apply to exactly this piece of work, as one request would.
    return db.transaction(async (tx) => {
      await tx.exec(`set local role ${id === null ? "anon" : "authenticated"}`);
      await tx.exec(`select set_config('request.jwt.claim.sub', '${id ?? ""}', true)`);
      return work(tx as unknown as PGlite);
    });
  }

  return {
    db,
    async addUser(id) {
      await db.query("insert into auth.users (id) values ($1)", [id]);
    },
    as,
    async rpc(id, name, args) {
      return as(id, async (tx) => {
        const isJson = (arg: unknown) => typeof arg === "object" && arg !== null;
        const placeholders = args.map((arg, i) => `$${i + 1}${isJson(arg) ? "::jsonb" : ""}`).join(", ");
        const values = args.map((arg) => (isJson(arg) ? JSON.stringify(arg) : arg));
        const result = await tx.query<{ value: unknown }>(`select public.${name}(${placeholders}) as value`, values);
        return result.rows[0].value;
      });
    },
  };
}
