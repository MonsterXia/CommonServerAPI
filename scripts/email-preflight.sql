-- Run after 0005. For earlier databases, use the User-only query in the upgrade guide.
SELECT kind, id, email, count(*) OVER () AS total
FROM (
    SELECT 'User' AS kind, id, email FROM "User" WHERE email IS NOT NULL
    UNION ALL
    SELECT 'PostAdmin' AS kind, id, email FROM "PostAdmin"
) ORDER BY kind, id;
