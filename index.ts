/* eslint-disable @typescript-eslint/naming-convention */

import { DatabaseSync } from 'node:sqlite'

import { minutesToMillis } from '@cityssm/to-millis'
import exitHook from 'exit-hook'
import type express from 'express'

import { getIP, getXForwardedFor } from './trackingValues.js'
import type { AbuseCheckOptions } from './types.js'

const OPTIONS_DEFAULT: AbuseCheckOptions = Object.freeze({
  byIP: true,
  byXForwardedFor: false,

  abuseMessageText: 'Access temporarily restricted.',

  abusePoints: 1,
  abusePointsMax: 10,

  clearIntervalMillis: minutesToMillis(60),
  expiryMillis: minutesToMillis(5),

  abuseDatabasePath: ''
})

type TableName = 'AbusePoints_IP' | 'AbusePoints_XForwardedFor'

const tableNameIP = 'AbusePoints_IP'
const tableNameXForwardedFor = 'AbusePoints_XForwardedFor'

const tableColumnsCreate =
  /* sql */ '(trackingValue TEXT, expiryTimeMillis INT UNSIGNED, abusePoints TINYINT UNSIGNED)'

const tableColumnsInsert = '(trackingValue, expiryTimeMillis, abusePoints)'

let options: AbuseCheckOptions = OPTIONS_DEFAULT

let database: DatabaseSync | undefined

let clearAbuseIntervalFunction: NodeJS.Timeout | undefined

/**
 * Cleans up handler.
 */
export function shutdown(): void {
  try {
    if (clearAbuseIntervalFunction !== undefined) {
      clearInterval(clearAbuseIntervalFunction)
    }
  } catch {
    // ignore
  }

  try {
    if (database !== undefined) {
      database.close()
    }
  } catch {
    // ignore
  }
}

function initializeDatabase(abuseDatabasePath: string): void {
  if (database !== undefined) {
    return
  }

  database = new DatabaseSync(
    abuseDatabasePath === '' ? ':memory:' : abuseDatabasePath,
    {
      timeout: 10_000
    }
  )

  database.exec('PRAGMA journal_mode = WAL;')

  database
    .prepare(`CREATE TABLE IF NOT EXISTS ${tableNameIP} ${tableColumnsCreate}`)
    .run()

  database
    .prepare(
      `CREATE TABLE IF NOT EXISTS ${tableNameXForwardedFor} ${tableColumnsCreate}`
    )
    .run()
}

/**
 * Initializes the middleware.
 * @param optionsUser - The middleware options.
 * @returns The Express middleware.
 */
export function initialize(
  optionsUser?: Partial<AbuseCheckOptions>
): express.RequestHandler {
  options = { ...OPTIONS_DEFAULT, ...optionsUser }

  if (database === undefined) {
    initializeDatabase(options.abuseDatabasePath)

    clearAbuseIntervalFunction = setInterval(
      clearExpiredAbuse,
      options.clearIntervalMillis
    )

    exitHook(() => {
      shutdown()
    })
  }

  return abuseCheckHandler as express.RequestHandler
}

function clearExpiredAbuse(): void {
  if (database !== undefined && options.byIP) {
    database
      .prepare(/* sql */ `
        DELETE FROM ${tableNameIP}
        WHERE
          expiryTimeMillis <= ?
      `)
      .run(Date.now())
  }

  if (database !== undefined && options.byXForwardedFor) {
    database
      .prepare(/* sql */ `
        DELETE FROM ${tableNameXForwardedFor}
        WHERE
          expiryTimeMillis <= ?
      `)
      .run(Date.now())
  }
}

function getAbusePoints(
  tableName: TableName,
  trackingValue: string,
  abuseDatabasePath?: string
): number {
  if (database === undefined) {
    initializeDatabase(abuseDatabasePath ?? options.abuseDatabasePath)
  }

  // eslint-disable-next-line @typescript-eslint/no-unsafe-type-assertion
  const pointResult = database
    ?.prepare(/* sql */ `
      SELECT
        SUM(abusePoints) AS abusePointsSum
      FROM
        ${tableName}
      WHERE
        trackingValue = ?
        AND expiryTimeMillis > ?
    `)
    .get(trackingValue, Date.now()) as { abusePointsSum: number } | undefined

  return pointResult?.abusePointsSum ?? 0
}

function clearAbusePoints(
  tableName: TableName,
  trackingValue: string,
  abuseDatabasePath?: string
): void {
  if (database === undefined) {
    initializeDatabase(abuseDatabasePath ?? options.abuseDatabasePath)
  }

  database
    ?.prepare(/* sql */ `
      DELETE FROM ${tableName}
      WHERE
        trackingValue = ?
    `)
    .run(trackingValue)
}

/**
 * Clears all abuse records from a requestor, expired or not.
 * @param request - The Express request.
 * @param abuseDatabasePath - The path to the abuse database file. If not provided, the default from options will be used.
 */
export function clearAbuse(
  request: Partial<express.Request>,
  abuseDatabasePath?: string
): void {
  if (options.byIP) {
    const ipAddress = getIP(request)

    if (ipAddress !== '') {
      clearAbusePoints(tableNameIP, ipAddress, abuseDatabasePath)
    }
  }

  // eslint-disable-next-line unicorn/prefer-early-return
  if (options.byXForwardedFor) {
    const ipAddress = getXForwardedFor(request)

    if (ipAddress !== '') {
      clearAbusePoints(tableNameXForwardedFor, ipAddress, abuseDatabasePath)
    }
  }
}

/**
 * Checks if the current requestor is considered from an abusive source.
 * @param request - The Express request.
 * @param abuseDatabasePath - The path to the abuse database file. If not provided, the default from options will be used.
 * @returns `true` if the requestor is considered an abusive source.
 */
export function isAbuser(
  request: Partial<express.Request>,
  abuseDatabasePath?: string
): boolean {
  if (options.byIP) {
    const ipAddress = getIP(request)

    if (ipAddress !== '') {
      const abusePoints = getAbusePoints(
        tableNameIP,
        ipAddress,
        abuseDatabasePath
      )

      if (abusePoints >= options.abusePointsMax) {
        return true
      }
    }
  }

  if (options.byXForwardedFor) {
    const ipAddress = getXForwardedFor(request)

    if (ipAddress !== '') {
      const abusePoints = getAbusePoints(
        tableNameXForwardedFor,
        ipAddress,
        abuseDatabasePath
      )

      if (abusePoints >= options.abusePointsMax) {
        return true
      }
    }
  }

  return false
}

/**
 * Adds a new abuse record.
 * @param request - The Express request.
 * @param abusePoints - The number of abuse points to apply.
 * @param expiryMillis - The length of time in milliseconds until the abuse points expire.
 * @param abuseDatabasePath - The path to the abuse database file. If not provided, the default from options will be used.
 */
export function recordAbuse(
  request: Partial<express.Request>,
  abusePoints: number = options.abusePoints,
  expiryMillis: number = options.expiryMillis,
  abuseDatabasePath = options.abuseDatabasePath
): void {
  if (database === undefined) {
    initializeDatabase(abuseDatabasePath)
  }

  const expiryTimeMillis = Date.now() + expiryMillis

  if (options.byIP) {
    const ipAddress = getIP(request)

    if (ipAddress !== '') {
      database
        ?.prepare(/* sql */ `
          INSERT INTO
            ${tableNameIP} ${tableColumnsInsert}
          VALUES
            (?, ?, ?)
        `)
        .run(ipAddress, expiryTimeMillis, abusePoints)
    }
  }

  // eslint-disable-next-line unicorn/prefer-early-return
  if (options.byXForwardedFor) {
    const ipAddress = getXForwardedFor(request)

    if (ipAddress !== '') {
      database
        ?.prepare(/* sql */ `
          INSERT INTO
            ${tableNameXForwardedFor} ${tableColumnsInsert}
          VALUES
            (?, ?, ?)
        `)
        .run(ipAddress, expiryTimeMillis, abusePoints)
    }
  }
}

/**
 * Middleware handler function
 * @param request - The Express request.
 * @param response - The Express response.
 * @param next - The Express next function.
 */
function abuseCheckHandler(
  request: express.Request,
  response: express.Response,
  next: express.NextFunction
): void {
  const isRequestAbuser = isAbuser(request)

  if (isRequestAbuser) {
    response.status(403).send(options.abuseMessageText)

    response.end()
  } else {
    next()
  }
}

/**
 * Middleware setup function.
 * @param optionsUser - The middleware options.
 * @returns - The middleware handler function.
 */
export function abuseCheck(
  optionsUser?: Partial<AbuseCheckOptions>
): express.RequestHandler {
  initialize(optionsUser)
  return abuseCheckHandler as express.RequestHandler
}

const defaultExports = {
  abuseCheck,
  clearAbuse,
  initialize,
  isAbuser,
  recordAbuse,
  shutdown
}

export default defaultExports
