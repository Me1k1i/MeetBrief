using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;

namespace MeetBrief.Core.Migrations;

[DbContext(typeof(MeetDb))]
[Migration("20261219040501_StorageAccess")]
public sealed class StorageAccess : Migration
{
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.Sql("""
            REVOKE CREATE ON SCHEMA public FROM PUBLIC;
            GRANT SELECT, INSERT, UPDATE, DELETE ON "AspNetUsers", "AspNetUserRoles", "Sessions",
                "Meetings", "Submissions", "Uploads" TO mb_api;
            GRANT SELECT ON "AspNetRoles", "AspNetUserClaims", "AspNetRoleClaims", "AspNetUserLogins",
                "AspNetUserTokens" TO mb_api;
            GRANT SELECT, INSERT ON "Prompts" TO mb_api;
            GRANT SELECT, DELETE ON "Checkpoints" TO mb_api;
            GRANT SELECT, INSERT, UPDATE ON "Usage" TO mb_api, mb_worker;
            GRANT SELECT, UPDATE, DELETE ON "Meetings" TO mb_worker;
            GRANT SELECT ON "Prompts" TO mb_worker;
            GRANT SELECT, INSERT, DELETE ON "Checkpoints" TO mb_worker;
            GRANT SELECT, DELETE ON "Usage", "Uploads", "Sessions" TO mb_worker;

            CREATE SCHEMA vault;
            REVOKE ALL ON SCHEMA vault FROM PUBLIC;
            CREATE TABLE vault.transcripts (
                meeting_id uuid PRIMARY KEY,
                user_id uuid NOT NULL,
                transcript text NOT NULL,
                created_at timestamptz NOT NULL,
                deleted_at timestamptz NOT NULL,
                expires_at timestamptz NOT NULL
            );
            CREATE INDEX ON vault.transcripts (expires_at);

            CREATE FUNCTION public.remove_account(target uuid) RETURNS void
            LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
            DECLARE removed timestamptz;
            BEGIN
                PERFORM 1 FROM public."AspNetUsers" WHERE "Id" = target FOR UPDATE;
                IF NOT FOUND OR EXISTS (
                    SELECT 1 FROM public."AspNetUserRoles" ur JOIN public."AspNetRoles" r ON r."Id" = ur."RoleId"
                    WHERE ur."UserId" = target AND r."Name" = 'Admin'
                ) THEN RAISE EXCEPTION 'Invalid account'; END IF;
                PERFORM 1 FROM public."Meetings" WHERE "UserId" = target FOR UPDATE;
                removed := clock_timestamp();
                INSERT INTO vault.transcripts
                    SELECT "Id", target, "Transcript", "CreatedAt", removed, LEAST("ExpiresAt", removed + interval '30 days')
                    FROM public."Meetings" WHERE "UserId" = target AND "ExpiresAt" > removed;
                DELETE FROM public."Meetings" WHERE "UserId" = target;
                DELETE FROM public."AspNetUsers" WHERE "Id" = target;
                RAISE LOG 'MeetBrief account removed % by %', target, session_user;
            END $$;
            REVOKE ALL ON FUNCTION public.remove_account(uuid) FROM PUBLIC;
            GRANT EXECUTE ON FUNCTION public.remove_account(uuid) TO mb_api;
            REVOKE DELETE ON "AspNetUsers" FROM mb_api;

            CREATE FUNCTION public.purge_vault() RETURNS integer
            LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
            DECLARE n integer;
            BEGIN
                DELETE FROM vault.transcripts WHERE meeting_id IN (
                    SELECT meeting_id FROM vault.transcripts WHERE expires_at <= clock_timestamp()
                    ORDER BY expires_at LIMIT 100 FOR UPDATE SKIP LOCKED
                );
                GET DIAGNOSTICS n = ROW_COUNT;
                RAISE LOG 'MeetBrief vault purge by %, removed %', session_user, n;
                RETURN n;
            END $$;
            REVOKE ALL ON FUNCTION public.purge_vault() FROM PUBLIC;
            GRANT EXECUTE ON FUNCTION public.purge_vault() TO mb_worker;

            CREATE FUNCTION vault.read_active() RETURNS SETOF vault.transcripts
            LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
            BEGIN
                RAISE LOG 'MeetBrief vault read by %', session_user;
                RETURN QUERY SELECT * FROM vault.transcripts WHERE expires_at > clock_timestamp();
            END $$;
            REVOKE ALL ON FUNCTION vault.read_active() FROM PUBLIC;
            CREATE VIEW vault.active WITH (security_barrier = true) AS SELECT * FROM vault.read_active();
            GRANT USAGE ON SCHEMA vault TO mb_reader;
            GRANT EXECUTE ON FUNCTION vault.read_active() TO mb_reader;
            GRANT SELECT ON vault.active TO mb_reader;
            """);
    }

    protected override void Down(MigrationBuilder migrationBuilder) =>
        throw new NotSupportedException("Откат с удалением закрытого хранилища запрещён.");
}
