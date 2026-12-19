using System.Text.Json.Serialization;
using System.Net;
using MeetBrief.Api;
using MeetBrief.Core;
using Microsoft.AspNetCore.Antiforgery;
using Microsoft.AspNetCore.Identity;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;

var migrate = args.Contains("--migrate");
var provision = args.Contains("--provision");
var builder = WebApplication.CreateBuilder(migrate || provision ? [] : args);
builder.Logging.AddFilter("Microsoft", LogLevel.Warning);
builder.Logging.AddFilter("Microsoft.EntityFrameworkCore.Database.Command", LogLevel.Critical);
builder.Logging.AddFilter("Microsoft.AspNetCore.Identity", LogLevel.Error);
builder.Services.AddDbContext<MeetDb>(o => o.UseNpgsql(Infrastructure.Database(migrate ? "postgres" : "mb_api")));
builder.Services.AddIdentity<Account, IdentityRole<Guid>>(options =>
{
    options.User.AllowedUserNameCharacters = null!;
    options.Password.RequiredLength = 10;
    options.Password.RequireUppercase = false;
    options.Password.RequireLowercase = false;
    options.Password.RequireNonAlphanumeric = false;
    options.Password.RequireDigit = true;
    options.Lockout.MaxFailedAccessAttempts = 5;
    options.Lockout.DefaultLockoutTimeSpan = TimeSpan.FromMinutes(15);
}).AddEntityFrameworkStores<MeetDb>();
builder.Services.ConfigureApplicationCookie(options =>
{
    options.Cookie.Name = "__Host-meetbrief";
    options.Cookie.HttpOnly = true;
    options.Cookie.SecurePolicy = CookieSecurePolicy.Always;
    options.Cookie.SameSite = SameSiteMode.Lax;
    options.ExpireTimeSpan = TimeSpan.FromHours(8);
    options.SlidingExpiration = false;
    options.Events.OnValidatePrincipal = Sessions.ValidateAsync;
    options.Events.OnRedirectToLogin = ctx => Reply.Error("Войдите в аккаунт.", 401).ExecuteAsync(ctx.HttpContext);
    options.Events.OnRedirectToAccessDenied = ctx => Reply.Error("Доступ запрещён.", 403).ExecuteAsync(ctx.HttpContext);
});

builder.Services.AddAntiforgery(o =>
{
    o.HeaderName = "X-CSRF";
    o.Cookie.Name = "__Host-meetbrief-csrf";
    o.Cookie.HttpOnly = true;
    o.Cookie.SecurePolicy = CookieSecurePolicy.Always;
    o.Cookie.SameSite = SameSiteMode.Strict;
});

builder.Services.AddAuthorization();
builder.Services.AddMemoryCache();
builder.Services.AddSingleton<ModelOptions>();
builder.Services.ConfigureHttpJsonOptions(o => o.SerializerOptions.UnmappedMemberHandling = JsonUnmappedMemberHandling.Disallow);
builder.Services.AddRateLimiter(Limits.Configure);
builder.WebHost.ConfigureKestrel(o => o.Limits.MaxRequestBodySize = 1048576);
var app = builder.Build();

if (provision)
{
    await ProviderAdmin.ProvisionAsync(app.Services);
    return;
}

if (migrate)
{
    await Bootstrap.RunAsync(app.Services, app.Configuration);
    return;
}

_ = app.Services.GetRequiredService<ModelOptions>();
app.Use(async (http, next) =>
{
    http.Response.Headers.CacheControl = "no-cache, no-store";
    http.Response.Headers.Pragma = "no-cache";

    try
    {
        if (http.Request.Path.StartsWithSegments("/api"))
        {
            var peer = http.Connection.RemoteIpAddress?.MapToIPv6();
            var cache = http.RequestServices.GetRequiredService<IMemoryCache>();
            var trusted = await cache.GetOrCreateAsync("nginx", async entry =>
            {
                entry.AbsoluteExpirationRelativeToNow = TimeSpan.FromSeconds(15);

                return await Dns.GetHostAddressesAsync("frontend", http.RequestAborted);
            });
            if (trusted == null || !trusted.Any(address => address.MapToIPv6().Equals(peer))
                || http.Request.Headers["X-Forwarded-Proto"] != "https")
            {
                await Reply.Error("Доступ только по HTTPS через веб-приложение.", 403).ExecuteAsync(http);
                return;
            }

            http.Request.Scheme = "https";
        }

        await next();
    }
    catch (OperationCanceledException) when (http.RequestAborted.IsCancellationRequested) { }
    catch (Exception e)
    {
        app.Logger.LogError("Ошибка запроса {Method} {Route} {Type}", http.Request.Method,
            (http.GetEndpoint() as RouteEndpoint)?.RoutePattern.RawText, e.GetType().Name);
        if (http.Response.HasStarted) { http.Abort(); return; }
        http.Response.Clear();
        var result = e switch
        {
            BadHttpRequestException bad => Reply.Error("Проверьте данные запроса.", bad.StatusCode),
            DbUpdateConcurrencyException => Reply.Error("Данные изменились. Обновите страницу.", 409),
            _ => Reply.Error("Не удалось выполнить операцию. Попробуйте ещё раз.", 500)
        };
        await result.ExecuteAsync(http);
    }
});
app.UseStatusCodePages(ctx => Reply.Error("Проверьте данные запроса.", ctx.HttpContext.Response.StatusCode)
    .ExecuteAsync(ctx.HttpContext));
app.UseAuthentication();
app.UseRateLimiter();
app.UseAuthorization();
app.Use(async (http, next) =>
{
    if (http.Items["account"] is Account { MustChangePassword: true } &&
        http.Request.Path.Value is not ("/api/session" or "/api/password" or "/api/logout"))
    {
        await Reply.Error("Сначала смените временный пароль.", 403).ExecuteAsync(http);
        return;
    }

    if (!HttpMethods.IsGet(http.Request.Method) && !HttpMethods.IsHead(http.Request.Method) &&
        !await http.RequestServices.GetRequiredService<IAntiforgery>().IsRequestValidAsync(http))
    {
        await Reply.Error("Обновите страницу и повторите действие.", 400).ExecuteAsync(http);
        return;
    }

    await next();
});

app.MapGet("/health", () => Results.Ok()).DisableRateLimiting();
var api = app.MapGroup("/api").RequireAuthorization();
api.MapSessions();
api.MapAdmin();
api.MapMeetings();
await app.RunAsync();
