using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;

namespace MeetBrief.Core.Migrations;

[DbContext(typeof(MeetDb))]
[Migration("20261219090000_DemoLimits")]
public sealed class DemoLimits : Migration
{
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.Sql("""
            CREATE TABLE demo_requests (
                owner_id uuid NOT NULL,
                request_id uuid NOT NULL,
                accepted timestamptz NOT NULL DEFAULT clock_timestamp(),
                PRIMARY KEY(owner_id, request_id)
            );
            CREATE TABLE demo_calls (
                owner_id uuid NOT NULL,
                charged numeric NOT NULL,
                started timestamptz NOT NULL DEFAULT clock_timestamp()
            );
            GRANT SELECT, INSERT ON demo_requests TO mb_api;
            GRANT SELECT ON demo_calls TO mb_api;
            GRANT SELECT, INSERT ON demo_calls TO mb_worker;
            GRANT SELECT ("UserId", "RoleId") ON "AspNetUserRoles" TO mb_worker;
            GRANT SELECT ("Id", "Name") ON "AspNetRoles" TO mb_worker;
            """);
    }
}
