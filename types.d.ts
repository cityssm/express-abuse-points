/**
 * Options when initializing the middleware.
 */
export type AbuseCheckOptions = {
    /**
     * Whether abuse points should be tracked by IP address.
     */
    byIP: boolean;
    /**
     * Whether abuse points should be tracked by the X-Forwarded-For header.
     */
    byXForwardedFor: boolean;
    /**
     * The message to appear when a user is blocked for abuse.
     */
    abuseMessageText: string;
    /**
     * The default number of points assigned to an abuse event.
     */
    abusePoints: number;
    /**
     * The default number of milliseconds an abuse record is enforced before expiring.
     */
    expiryMillis: number;
    /**
     * The total number of points a user can accumulate before being blocked.
     */
    abusePointsMax: number;
    /**
     * The frequency the memory is cleared of expired abuse records.
     */
    clearIntervalMillis: number;
    /**
     * The path to the abuse database file.
     * When specified, the abuse records will be stored in this file.
     * If not specified, the records will only be kept in memory.
     */
    abuseDatabasePath: string;
};
