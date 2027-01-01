/**
 * npm run db:setup: makes the tables in the Neon database, or brings an older one up to date, and then checks them.
 * DATABASE_URL comes from the environment or from .env.local, and is never printed. Safe to run again: no rows are lost.
 */
import fs from 'node:fs'
import { pathToFileURL } from 'node:url'
import { readDatabaseUrl, withDatabase } from '../server/store/postgres.js'
import { neonProblems, tablesIn } from './check-deploy.js'

export const setUpDatabase = async (env, { sql, lend = withDatabase } = {}) => {
  if (!readDatabaseUrl(env.DATABASE_URL)) {
    return { problems: ['DATABASE_URL is missing or not a Postgres address. Put the connection string from Neon in .env.local.'] }
  }
  // Asked first, so that a wrong password is not reported as a fault in the script.
  const before = await neonProblems(env, sql, lend)
  if (before.some((text) => text.startsWith('Neon '))) return { problems: before }
  try {
    await lend(env, (ask) => ask(sql))
  } catch (error) {
    return { problems: [`The setup script stopped (${error.code ?? 'no answer'}). Nothing was changed.`] }
  }
  return { tables: tablesIn(sql).length, problems: await neonProblems(env, sql, lend) }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const local = new URL('../.env.local', import.meta.url)
  if (!process.env.DATABASE_URL && fs.existsSync(local)) process.loadEnvFile(local)
  const sql = fs.readFileSync(new URL('../sql/001_stride_circle.sql', import.meta.url), 'utf8')
  const { tables, problems } = await setUpDatabase(process.env, { sql })
  if (problems.length) {
    console.error(problems.join('\n'))
    process.exitCode = 1
  } else {
    console.log(`The database is ready: ${tables} tables.`)
  }
}
