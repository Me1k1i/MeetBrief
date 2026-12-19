using MeetBrief.Core;
using Microsoft.AspNetCore.Identity;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace MeetBrief.Api;

public static class Admin
{
    public record Confirmation(string Login);
    public record Publication(int BaseVersion, string AnalysisInclude, string AnalysisExclude, string MergeInclude, string MergeExclude);

    public static void MapAdmin(this RouteGroupBuilder api)
    {
        var admin = api.MapGroup("/admin").RequireAuthorization(p => p.RequireRole("Admin"));
        admin.AddEndpointFilter(async (ctx, next) =>
        {
            var http = ctx.HttpContext;
            var logger = http.RequestServices.GetRequiredService<ILoggerFactory>().CreateLogger("Administration");
            var status = 500;
            try
            {
                var response = await next(ctx);
                status = (response as IStatusCodeHttpResult)?.StatusCode ?? 200;
                return response;
            }
            finally
            {
                logger.LogInformation("Admin {Admin} {Method} {Route} {Target} HTTP {Status} {Utc}",
                    http.User.UserId(), http.Request.Method, (http.GetEndpoint() as RouteEndpoint)?.RoutePattern.RawText,
                    http.Items["target"] ?? http.Request.RouteValues["id"], status, DateTime.UtcNow);
            }
        });
        admin.MapProvider();
        admin.MapGet("/users", (MeetDb db, int? page, string? q) =>
        {
            var query = db.Users.AsNoTracking();
            if (!string.IsNullOrWhiteSpace(q))
            {
                var name = q.Trim().Normalize().ToUpperInvariant();
                query = query.Where(u => u.NormalizedUserName!.Contains(name));
            }
            return query.OrderByDescending(x => x.CreatedAt).ThenBy(x => x.Id).Select(u => new
            {
                u.Id, login = u.UserName, u.CreatedAt, u.Blocked,
                role = db.UserRoles.Any(ur => ur.UserId == u.Id &&
                    db.Roles.Any(r => r.Id == ur.RoleId && r.Name == "Admin")) ? "Admin" : "User"
            }).PageAsync(page);
        });
        admin.MapPost("/users", CreateAsync);
        admin.MapPost("/users/{id:guid}/block", (Guid id, HttpContext h, MeetDb db, UserManager<Account> users) =>
            UpdateAsync(id, h, db, users, true, null));
        admin.MapPost("/users/{id:guid}/unblock", (Guid id, HttpContext h, MeetDb db, UserManager<Account> users) =>
            UpdateAsync(id, h, db, users, false, null));
        admin.MapDelete("/users/{id:guid}", (Guid id, [FromBody] Confirmation data, HttpContext h, MeetDb db,
            UserManager<Account> users) => UpdateAsync(id, h, db, users, null, data.Login));

        admin.MapGet("/prompts", async (MeetDb db) => Results.Ok(new
        {
            policy = PromptFiles.Policy,
            defaults = new
            {
                analysisInclude = PromptFiles.Analysis, analysisExclude = PromptFiles.AnalysisExclude,
                mergeInclude = PromptFiles.Merge, mergeExclude = PromptFiles.MergeExclude
            },
            current = await db.Prompts.OrderByDescending(x => x.Version).FirstAsync()
        }));
        admin.MapGet("/prompts/history", (MeetDb db, int? page) =>
            db.Prompts.OrderByDescending(x => x.Version).PageAsync(page));
        admin.MapPost("/prompts", PublishAsync);
    }

    static async Task<IResult> CreateAsync(Sessions.Credentials input, UserManager<Account> users,
        HttpContext http, MeetDb db)
    {
        var name = input.Login?.Trim();
        if (!Sessions.ValidLogin(name)) return Reply.Error("Проверьте логин. Допустимы буквы, цифры и ._@+- до 64 символов.");
        if (!Sessions.ValidPassword(input.Password)) return Reply.Error("Нужен пароль от 10 до 128 символов с буквой и цифрой.");
        await using var tx = await db.Database.BeginTransactionAsync();
        await db.LockAsync(2);
        var account = new Account { UserName = name, MustChangePassword = true };
        if (!(await users.CreateAsync(account, input.Password)).Succeeded)
            return Reply.Error("Этот логин уже используется. Выберите другой.", 409);
        http.Items["target"] = account.Id;
        if (!(await users.AddToRoleAsync(account, "User")).Succeeded)
            return Reply.Error("Не удалось назначить роль. Попробуйте ещё раз.", 500);
        await tx.CommitAsync();
        return Results.NoContent();
    }

    static async Task<IResult> UpdateAsync(Guid id, HttpContext http, MeetDb db, UserManager<Account> users,
        bool? blocked, string? login)
    {
        await using var tx = await db.Database.BeginTransactionAsync();
        var account = await db.Users.FromSqlInterpolated(
            $"""SELECT * FROM "AspNetUsers" WHERE "Id" = {id} FOR UPDATE""").SingleOrDefaultAsync();
        if (account == null) return Reply.Missing();
        if (http.User.UserId() == id || await users.IsInRoleAsync(account, "Admin"))
            return Reply.Error("Это действие недоступно для администратора.", 403);
        if (blocked == null)
        {
            if (login != account.UserName) return Reply.Error("Введите логин удаляемого пользователя.");
            await db.Database.ExecuteSqlInterpolatedAsync($"SELECT public.remove_account({id})");
        }
        else
        {
            account.Blocked = blocked.Value;
            if (!(await users.UpdateSecurityStampAsync(account)).Succeeded)
                return Reply.Error("Не удалось изменить доступ. Попробуйте ещё раз.", 409);
            await db.Sessions.Where(x => x.UserId == id).ExecuteDeleteAsync();
        }
        await tx.CommitAsync();
        return Results.NoContent();
    }

    static async Task<IResult> PublishAsync(Publication input, HttpContext http, MeetDb db)
    {
        if (string.IsNullOrWhiteSpace(input.AnalysisInclude) || string.IsNullOrWhiteSpace(input.MergeInclude))
            return Reply.Error("Заполните основные инструкции обоих этапов.");
        var fields = new[] { input.AnalysisInclude, input.AnalysisExclude, input.MergeInclude, input.MergeExclude };
        if (fields.Any(x => x is null or { Length: > 8000 } || x.Contains('\0')))
            return Reply.Error("Проверьте поля инструкций. В каждом допустимо до 8 000 символов.");
        await using var tx = await db.Database.BeginTransactionAsync();
        await db.LockAsync(3);
        var version = await db.Prompts.MaxAsync(x => x.Version);
        http.Items["target"] = version;
        if (input.BaseVersion != version)
            return Reply.Error("Инструкции уже изменены. Загрузите текущую версию и сравните изменения.", 409);
        var prompts = new PromptSet
        {
            Version = version + 1, Author = http.User.Identity!.Name!,
            AnalysisInclude = input.AnalysisInclude, AnalysisExclude = input.AnalysisExclude,
            MergeInclude = input.MergeInclude, MergeExclude = input.MergeExclude
        };
        db.Prompts.Add(prompts);
        await db.SaveChangesAsync();
        await tx.CommitAsync();
        http.Items["target"] = prompts.Version;
        return Results.Ok(prompts);
    }
}
