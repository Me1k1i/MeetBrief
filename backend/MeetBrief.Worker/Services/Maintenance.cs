using MeetBrief.Core;
using Microsoft.EntityFrameworkCore;

namespace MeetBrief.Worker;

public sealed class Maintenance(IServiceScopeFactory scopes, ILogger<Maintenance> log) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken token)
    {
        var cleanAfter = DateTime.MinValue;

        while (!token.IsCancellationRequested)
        {
            try
            {
                await using var scope = scopes.CreateAsyncScope();
                var db = scope.ServiceProvider.GetRequiredService<MeetDb>();
                var threshold = DateTime.UtcNow.AddMinutes(-15);
                await db.Meetings.Where(m => (m.Status == Stage.Pending || m.Status == Stage.Processing)
                    && m.UpdatedAt < threshold).ExecuteUpdateAsync(s => s
                        .SetProperty(m => m.Status, Stage.Failed).SetProperty(m => m.Reserved, 0m)
                        .SetProperty(m => m.Error, "Время ожидания истекло. Повторите обработку."), token);
                if (DemoLimits.Enabled) File.WriteAllText("/tmp/healthy", "ok");

                if (DateTime.UtcNow >= cleanAfter)
                {
                    await PurgeAsync(db.Meetings.Where(m => m.ExpiresAt <= DateTime.UtcNow), token);
                    await PurgeAsync(db.Uploads.Where(p => p.ExpiresAt <= DateTime.UtcNow), token);
                    await PurgeAsync(db.Sessions.Where(s => s.ValidUntil <= DateTime.UtcNow || s.AbsoluteEnd <= DateTime.UtcNow), token);
                    var cutoff = DateTime.UtcNow.Date.AddDays(-2);
                    await PurgeAsync(db.Usage.Where(u => u.Day < cutoff), token);

                    while (await db.Database.SqlQuery<int>($"""SELECT public.purge_vault() AS "Value" """).SingleAsync(token) == 100) { }
                    cleanAfter = DateTime.UtcNow.AddHours(1);
                    log.LogInformation("Плановая очистка завершена.");
                }
            }
            catch (Exception e) when (!token.IsCancellationRequested)
            {
                log.LogError("Сбой обслуживания {Type}. Повтор через минуту.", e.GetType().Name);
            }

            await Task.Delay(TimeSpan.FromMinutes(1), token);
        }
    }

    static async Task PurgeAsync<T>(IQueryable<T> expired, CancellationToken token) where T : class
    {
        while (await expired.Take(100).ExecuteDeleteAsync(token) == 100) { }
    }
}
