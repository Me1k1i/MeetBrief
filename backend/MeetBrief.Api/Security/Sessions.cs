using System.Security.Claims;
using System.Security.Cryptography;
using MeetBrief.Core;
using Microsoft.AspNetCore.Antiforgery;
using Microsoft.AspNetCore.Authentication.Cookies;
using Microsoft.AspNetCore.Identity;
using Microsoft.EntityFrameworkCore;

namespace MeetBrief.Api;

public static class Sessions
{
    public record Credentials(string Login, string Password);
    public record Change(string CurrentPassword, string NewPassword);
    public record Retention(int Days);
    private static readonly string FallbackHash = new PasswordHasher<Account>().HashPassword(new Account(),
        Convert.ToHexString(RandomNumberGenerator.GetBytes(32)));

    public static bool ValidLogin(string? name) => name is { Length: > 0 and <= 64 } &&
        name.All(c => char.IsLetterOrDigit(c) || "._@+-".Contains(c));
    public static bool ValidPassword(string? value) => value is { Length: >= 10 and <= 128 } &&
        value.Any(char.IsLetter) && value.Any(char.IsAsciiDigit);

    public static void MapSessions(this RouteGroupBuilder api)
    {
        api.MapGet("/session", async (HttpContext http, IAntiforgery antiforgery, MeetDb db) =>
        {
            var account = http.Items["account"] as Account;
            var settings = account == null ? null : await ProviderAdmin.ReadAsync(db);
            return Results.Ok(new
            {
                csrf = antiforgery.GetAndStoreTokens(http).RequestToken,
                user = account == null ? null : new
                {
                    account.Id, login = account.UserName, role = http.User.IsInRole("Admin") ? "Admin" : "User",
                    account.RetentionDays, account.MustChangePassword
                },
                models = settings?.Models ?? [], defaultModel = settings?.DefaultModel ?? "",
                configured = settings?.Configured ?? false
            });
        }).AllowAnonymous();
        api.MapPost("/login", SignInAsync).AllowAnonymous();
        api.MapPost("/logout", async (HttpContext http, MeetDb db, SignInManager<Account> signIn) =>
        {
            var session = Guid.Parse(http.User.FindFirstValue("sid")!);
            await db.Sessions.Where(x => x.Id == session).ExecuteDeleteAsync();
            await signIn.SignOutAsync();
            return Results.NoContent();
        });
        api.MapPost("/password", ChangePasswordAsync);
        api.MapPut("/retention", async (Retention input, ClaimsPrincipal principal, MeetDb db) =>
        {
            if (input.Days is not (1 or 7 or 30 or 90)) return Reply.Error("Выберите срок хранения.");
            await db.Users.Where(x => x.Id == principal.UserId()).ExecuteUpdateAsync(s =>
                s.SetProperty(x => x.RetentionDays, input.Days));
            return Results.NoContent();
        });
    }

    public static IQueryable<LoginSession> Current(MeetDb db, ClaimsPrincipal user)
    {
        var id = user.UserId();
        var sid = Guid.Parse(user.FindFirstValue("sid")!);
        var stamp = user.FindFirstValue("AspNet.Identity.SecurityStamp");
        var role = user.IsInRole("Admin") ? "Admin" : "User";
        return db.Sessions.Where(s => s.Id == sid && s.UserId == id && s.ValidUntil > DateTime.UtcNow &&
            s.AbsoluteEnd > DateTime.UtcNow &&
            db.Users.Any(u => u.Id == id && !u.Blocked && u.SecurityStamp == stamp) &&
            db.UserRoles.Any(ur => ur.UserId == id && db.Roles.Any(r => r.Id == ur.RoleId && r.Name == role)));
    }

    public static async Task ValidateAsync(CookieValidatePrincipalContext ctx)
    {
        var db = ctx.HttpContext.RequestServices.GetRequiredService<MeetDb>();
        var user = ctx.Principal!;
        var query = Current(db, user);
        if (!await query.AnyAsync())
        {
            ctx.RejectPrincipal();
            return;
        }
        if (!ctx.Request.Path.Value!.EndsWith("/events", StringComparison.OrdinalIgnoreCase))
        {
            var until = DateTime.UtcNow.AddMinutes(30);
            await query.ExecuteUpdateAsync(s => s.SetProperty(x => x.ValidUntil, until));
        }
        ctx.HttpContext.Items["account"] = await db.Users.AsNoTracking().SingleOrDefaultAsync(x => x.Id == user.UserId());
        if (ctx.HttpContext.Items["account"] is not Account { Blocked: false }) ctx.RejectPrincipal();
    }

    static async Task<IResult> SignInAsync(Credentials credentials, HttpContext http, MeetDb db,
        UserManager<Account> users, SignInManager<Account> signIn, ILogger<Account> logger)
    {
        var name = credentials.Login?.Trim() ?? "";
        var password = credentials.Password is { Length: <= 128 } ? credentials.Password : "";
        await using var tx = await db.Database.BeginTransactionAsync();
        await db.LockAsync(StringComparer.OrdinalIgnoreCase.GetHashCode(name));
        var user = ValidLogin(name) ? await users.FindByNameAsync(name) : null;
        if (user == null || user.Blocked || await users.IsLockedOutAsync(user))
            users.PasswordHasher.VerifyHashedPassword(new Account(), FallbackHash, password);
        else if ((await signIn.CheckPasswordSignInAsync(user, password, lockoutOnFailure: true)).Succeeded)
        {
            await IssueAsync(user, db, signIn);
            await tx.CommitAsync();
            return Results.NoContent();
        }
        await tx.CommitAsync();
        logger.LogWarning("Неудачный вход с IP {Address} в аккаунт {Id}", Limits.Address(http), user?.Id);
        return Reply.Error("Не удалось войти", 401);
    }

    static async Task<IResult> ChangePasswordAsync(Change input, ClaimsPrincipal principal, MeetDb db,
        UserManager<Account> users, SignInManager<Account> signIn)
    {
        if (!ValidPassword(input.NewPassword) || input.CurrentPassword is not { Length: > 0 and <= 128 } ||
            input.CurrentPassword == input.NewPassword)
            return Reply.Error("Нужен новый пароль длиной от 10 до 128 символов с буквой и цифрой.");
        await using var tx = await db.Database.BeginTransactionAsync();
        var user = await users.FindByIdAsync(principal.UserId().ToString());
        if (user is null || user.Blocked) return Reply.Error("Сессия истекла.", 401);
        user.MustChangePassword = false;
        if (!(await users.ChangePasswordAsync(user, input.CurrentPassword, input.NewPassword)).Succeeded)
            return Reply.Error("Проверьте текущий и новый пароли.");
        await db.Sessions.Where(s => s.UserId == user.Id).ExecuteDeleteAsync();
        await IssueAsync(user, db, signIn);
        await tx.CommitAsync();
        return Results.NoContent();
    }

    static async Task IssueAsync(Account user, MeetDb db, SignInManager<Account> signIn)
    {
        var session = new LoginSession
        {
            UserId = user.Id, ValidUntil = DateTime.UtcNow.AddMinutes(30), AbsoluteEnd = DateTime.UtcNow.AddHours(8)
        };
        db.Sessions.Add(session);
        await db.SaveChangesAsync();
        await signIn.SignInWithClaimsAsync(user, false, [new Claim("sid", session.Id.ToString())]);
    }
}
