using Microsoft.EntityFrameworkCore;

namespace MeetBrief.Core;

public record LimitError(string Message, int? RetryAfter = null);

public static class DemoLimits
{
    public static bool Enabled => Environment.GetEnvironmentVariable("DEMO_MODE") == "true";
    public static bool HasKey => File.Exists("/run/openai") && new FileInfo("/run/openai").Length > 0;

    static int Limit(string name, int fallback) =>
        Environment.GetEnvironmentVariable(name) is string value ? Math.Max(0, int.Parse(value)) : fallback;

    public static int Active => Enabled ? Limit("ACTIVE_LIMIT", 1) : 2;

    public static async Task<LimitError?> CheckAsync(MeetDb db, Guid owner, bool restricted, decimal cost, bool worker)
    {
        var charges = await db.Database.SqlQuery<decimal>($"SELECT charged FROM demo_calls").ToListAsync();
        var budget = Limit("TOTAL_CENTS", 100) / 100m;
        if (charges.Count >= Limit("TOTAL_CALLS", 80) || charges.Sum() + cost > budget)
            return new("Общий лимит обработки стенда исчерпан.");

        if (!restricted) return null;

        var times = worker
            ? await db.Database.SqlQuery<DateTime>($"SELECT started FROM demo_calls WHERE owner_id = {owner} ORDER BY started DESC").ToListAsync()
            : await db.Database.SqlQuery<DateTime>($"SELECT accepted FROM demo_requests WHERE owner_id = {owner} ORDER BY accepted DESC").ToListAsync();

        if (times.Count >= Limit("DEMO_TOTAL", 50)) return new("Лимит запросов за всё время демонстрации исчерпан.");

        var now = DateTime.UtcNow;
        var daily = Limit("DEMO_DAILY", 20);
        if (daily == 0) return new("Обработка отключена.");
        if (times.Count >= daily && times[daily - 1].AddDays(1) > now)
            return new("Лимит за последние 24 часа исчерпан.", Seconds(times[daily - 1].AddDays(1) - now));

        var interval = Limit("DEMO_INTERVAL", 60);
        if (times.Count > 0 && times[0].AddSeconds(interval) > now)
            return new($"Допускается один запрос за {interval} с.", Seconds(times[0].AddSeconds(interval) - now));

        return null;
    }

    static int Seconds(TimeSpan duration) => Math.Max(1, (int)Math.Ceiling(duration.TotalSeconds));
}
