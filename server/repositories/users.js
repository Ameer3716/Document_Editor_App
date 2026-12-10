// Repository: the only place that knows how users are stored. Every statement is parameterised
// ($1, $2, ...): values travel to PostgreSQL separately from the SQL text, so input can never change a
// query's structure (that is what prevents SQL injection; test/security.test.js enforces it).
export function createUserRepository(db) {
  const one = async (sql, params) => (await db.query(sql, params)).rows[0] ?? null;

  return {
    findById: (id) => one('select id, email, name from users where id = $1', [id]),

    findByEmail: (email) => one('select id, name from users where email = $1', [email]),

    /** Everything login needs, including the lock state computed with the database clock. */
    findCredentials: (email) =>
      one(
        `select id, email, name, password_hash, failed_logins, locked_until,
                (locked_until is not null and locked_until > now()) as locked,
                coalesce(extract(epoch from (locked_until - now()))::int, 0) as lock_seconds
           from users where email = $1`,
        [email],
      ),

    findDemoByEmail: (email) => one('select id, name, email from users where email = $1 and is_demo', [email]),

    async listDemo() {
      return (await db.query('select id, name, email from users where is_demo order by name')).rows;
    },

    /** Returns the new user, or null when the email is taken (the unique index decides, so it is race-free). */
    create: ({ id, email, name, passwordHash }) =>
      one(
        `insert into users (id, email, name, password_hash) values ($1, $2, $3, $4)
         on conflict (email) do nothing returning id, name, email`,
        [id, email, name, passwordHash],
      ),

    /** Counts a wrong password; failures only add up while they keep arriving inside the window. */
    async recordFailedLogin(id, windowMinutes) {
      const row = await one(
        `update users
            set failed_logins = case when last_failed_at is null or last_failed_at < now() - make_interval(mins => $2)
                                     then 1 else failed_logins + 1 end,
                last_failed_at = now()
          where id = $1
        returning failed_logins`,
        [id, windowMinutes],
      );
      return row.failed_logins;
    },

    lock: (id, minutes) => db.query('update users set locked_until = now() + make_interval(mins => $2) where id = $1', [id, minutes]),

    clearFailures: (id) => db.query('update users set failed_logins = 0, last_failed_at = null, locked_until = null where id = $1', [id]),
  };
}
