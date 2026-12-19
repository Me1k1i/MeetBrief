using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace MeetBrief.Core.Migrations
{
    public partial class ChatsAndProvider : Migration
    {
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<Guid>(
                name: "ActiveTurnId",
                table: "Meetings",
                type: "uuid",
                nullable: true);

            migrationBuilder.CreateTable(
                name: "Provider",
                columns: table => new
                {
                    Id = table.Column<int>(type: "integer", nullable: false),
                    ProtectedKey = table.Column<string>(type: "text", nullable: true),
                    Configured = table.Column<bool>(type: "boolean", nullable: false),
                    Models = table.Column<string[]>(type: "text[]", nullable: false),
                    DefaultModel = table.Column<string>(type: "text", nullable: false),
                    Version = table.Column<int>(type: "integer", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_Provider", x => x.Id);
                });

            migrationBuilder.CreateTable(
                name: "Turns",
                columns: table => new
                {
                    Id = table.Column<Guid>(type: "uuid", nullable: false),
                    MeetingId = table.Column<Guid>(type: "uuid", nullable: false),
                    CreatedAt = table.Column<DateTime>(type: "timestamp with time zone", nullable: false),
                    Question = table.Column<string>(type: "text", nullable: false),
                    Answer = table.Column<string>(type: "text", nullable: true),
                    Revision = table.Column<string>(type: "text", nullable: true),
                    SummaryOnly = table.Column<bool>(type: "boolean", nullable: false),
                    Model = table.Column<string>(type: "text", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_Turns", x => x.Id);
                    table.ForeignKey(
                        name: "FK_Turns_Meetings_MeetingId",
                        column: x => x.MeetingId,
                        principalTable: "Meetings",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateIndex(
                name: "IX_Turns_MeetingId_CreatedAt",
                table: "Turns",
                columns: new[] { "MeetingId", "CreatedAt" });

            migrationBuilder.Sql("""
                INSERT INTO "Provider" ("Id", "Configured", "Models", "DefaultModel", "Version")
                VALUES (1, false, ARRAY['gpt-6-luna', 'gpt-6.2-sol'], 'gpt-6-luna', 1);
                GRANT SELECT ("Id", "Configured", "Models", "DefaultModel", "Version"),
                    UPDATE ("Configured", "Models", "DefaultModel", "ProtectedKey", "Version") ON "Provider" TO mb_api;
                GRANT SELECT ON "Provider" TO mb_worker;
                GRANT SELECT, INSERT, DELETE ON "Turns" TO mb_api;
                GRANT SELECT, UPDATE ON "Turns" TO mb_worker;
                UPDATE "Meetings" SET "Title" = 'Новый чат' WHERE "Title" = 'Новая встреча' AND "Result" IS NULL;
                """);
        }

        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "Provider");

            migrationBuilder.DropTable(
                name: "Turns");

            migrationBuilder.DropColumn(
                name: "ActiveTurnId",
                table: "Meetings");
        }
    }
}
