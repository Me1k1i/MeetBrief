using System.Threading.RateLimiting;
using Microsoft.AspNetCore.RateLimiting;

namespace MeetBrief.Api;

public static class Limits
{
    public static string Address(HttpContext http) =>
        http.Request.Headers["X-Real-IP"].FirstOrDefault() ?? http.Connection.RemoteIpAddress?.ToString() ?? "-";

    static string Key(HttpContext http) =>
        http.User.Identity?.IsAuthenticated == true ? http.User.UserId().ToString() : Address(http);

    static RateLimitPartition<string> PerMinute(string key, int limit) =>
        RateLimitPartition.GetFixedWindowLimiter(key, _ => new FixedWindowRateLimiterOptions
        {
            PermitLimit = limit,
            Window = TimeSpan.FromMinutes(1)
        });

    static RateLimitPartition<string> Parallel(string key, int limit) =>
        RateLimitPartition.GetConcurrencyLimiter(key, _ => new ConcurrencyLimiterOptions { PermitLimit = limit });

    public static void Configure(RateLimiterOptions options)
    {
        options.GlobalLimiter = PartitionedRateLimiter.CreateChained(
            PartitionedRateLimiter.Create<HttpContext, string>(_ => Parallel("all", 128)),
            PartitionedRateLimiter.Create<HttpContext, string>(http =>
            {
                if (http.Request.Path.StartsWithSegments("/api/uploads")) return Parallel(Key(http), 3);
                if (http.Request.Path.Value?.EndsWith("/events", StringComparison.OrdinalIgnoreCase) == true)
                    return Parallel("sse:" + Key(http), 3);
                return PerMinute("api:" + Key(http), 120);
            }),
            PartitionedRateLimiter.Create<HttpContext, string>(http =>
            {
                if (http.Request.Path.StartsWithSegments("/api/login") || http.Request.Path.StartsWithSegments("/api/password"))
                    return PerMinute("login:" + Address(http), 10);
                if (http.Request.Path.StartsWithSegments("/api/uploads"))
                    return PerMinute("upload:" + Key(http), 180);
                return PerMinute("ip:" + Address(http), 480);
            }));
        options.AddPolicy("start", http => PerMinute(Key(http), 5));
        options.OnRejected = async (rejection, _) =>
        {
            var seconds = rejection.Lease.TryGetMetadata(MetadataName.RetryAfter, out var time)
                ? (int)Math.Ceiling(time.TotalSeconds) : 5;
            var http = rejection.HttpContext;
            http.Response.Headers.RetryAfter = seconds.ToString();
            if (http.Request.Path.StartsWithSegments("/api/login"))
                http.RequestServices.GetRequiredService<ILoggerFactory>().CreateLogger("Access")
                    .LogWarning("Превышен лимит входов с IP {Address}", Address(http));
            await Reply.Error("Слишком много запросов.", 429).ExecuteAsync(http);
        };
    }
}
