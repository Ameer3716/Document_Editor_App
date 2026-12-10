// Repository for documents and the "what is this user's role here?" query.
//
// ACCESS is the single source of truth for a caller's role on a document: 'owner', or the role in a
// share that has not expired, or null. An expired share is simply not joined, so expired access is no
// access. What each role may DO is decided in permissions.js, not here.
const ACCESS = `
  select d.id, d.title, d.content, d.version, d.created_at, d.updated_at, d.owner_id,
         o.name as owner_name, o.email as owner_email,
         case when d.owner_id = $2 then 'owner' else s.role end as role,
         s.expires_at as access_expires_at
  from documents d
  join users o on o.id = d.owner_id
  left join shares s on s.document_id = d.id and s.user_id = $2
                    and (s.expires_at is null or s.expires_at > now())
  where d.id = $1`;

const LIST = `
  select d.id, d.title, d.updated_at, d.owner_id,
         o.name as owner_name, o.email as owner_email,
         case when d.owner_id = $1 then 'owner' else s.role end as role,
         (select count(*)::int from shares x
           where x.document_id = d.id and (x.expires_at is null or x.expires_at > now())) as share_count
    from documents d
    join users o on o.id = d.owner_id
    left join shares s on s.document_id = d.id and s.user_id = $1
                      and (s.expires_at is null or s.expires_at > now())
   where d.owner_id = $1 or s.user_id = $1
   order by d.updated_at desc`;

export function createDocumentRepository(db) {
  return {
    /** The document plus the caller's `role` (null role = no access). */
    async findWithAccess(docId, userId) {
      return (await db.query(ACCESS, [docId, userId])).rows[0] ?? null;
    },

    async listVisibleTo(userId) {
      return (await db.query(LIST, [userId])).rows;
    },

    insert: ({ id, ownerId, title, content }) =>
      db.query('insert into documents (id, owner_id, title, content) values ($1, $2, $3, $4)', [id, ownerId, title, content]),

    /**
     * Optimistic concurrency: the update only matches while the row still has the version the caller
     * read. Returns false when someone else saved first. `null` title/content mean "leave unchanged".
     */
    async updateIfVersion({ id, version, title, content }) {
      const { rows } = await db.query(
        `update documents
            set title = coalesce($3, title),
                content = coalesce($4, content),
                version = version + 1,
                updated_at = now()
          where id = $1 and version = $2
          returning id`,
        [id, version, title, content],
      );
      return Boolean(rows[0]);
    },

    remove: (id) => db.query('delete from documents where id = $1', [id]),
  };
}
