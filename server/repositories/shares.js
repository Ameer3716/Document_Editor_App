// Repository for shares (who else may open a document) and the insert-only audit trail.
export function createShareRepository(db) {
  const one = async (sql, params) => (await db.query(sql, params)).rows[0] ?? null;

  return {
    async list(docId) {
      return (
        await db.query(
          `select u.id, u.name, u.email, s.role, s.expires_at,
                  (s.expires_at is not null and s.expires_at <= now()) as expired
             from shares s join users u on u.id = s.user_id
            where s.document_id = $1
            order by u.name`,
          [docId],
        )
      ).rows;
    },

    find: (docId, userId) => one('select role, expires_at from shares where document_id = $1 and user_id = $2', [docId, userId]),

    /**
     * Insert or change a share. `expiresInDays` null = no expiry; `setsExpiry` false keeps whatever
     * expiry an existing share already has.
     */
    upsert: ({ docId, userId, role, expiresInDays, setsExpiry }) =>
      one(
        `insert into shares (document_id, user_id, role, expires_at)
         values ($1, $2, $3, case when $4::int is null then null else now() + make_interval(days => $4::int) end)
         on conflict (document_id, user_id) do update
           set role = excluded.role,
               expires_at = case when $5::boolean then excluded.expires_at else shares.expires_at end
         returning role, expires_at`,
        [docId, userId, role, expiresInDays, setsExpiry],
      ),

    remove: (docId, userId) => db.query('delete from shares where document_id = $1 and user_id = $2', [docId, userId]),

    recordEvent: ({ docId, actorId, targetId, action, role, expiresAt }) =>
      db.query(
        'insert into share_events (document_id, actor_id, target_id, action, role, expires_at) values ($1, $2, $3, $4, $5, $6)',
        [docId, actorId, targetId, action, role, expiresAt ?? null],
      ),

    /** Newest first, last 30. */
    async listEvents(docId) {
      return (
        await db.query(
          `select e.id, e.action, e.role, e.expires_at, e.created_at,
                  a.id as actor_id, a.name as actor_name, t.id as target_id, t.name as target_name
             from share_events e
             join users a on a.id = e.actor_id
             join users t on t.id = e.target_id
            where e.document_id = $1
            order by e.id desc
            limit 30`,
          [docId],
        )
      ).rows;
    },
  };
}
