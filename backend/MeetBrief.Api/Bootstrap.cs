using System.Security.Cryptography;
using MeetBrief.Core;
using Microsoft.AspNetCore.Identity;
using Microsoft.EntityFrameworkCore;

namespace MeetBrief.Api;

public static class Bootstrap
{
    static string Secret(string directory)
    {
        var path = $"/run/{directory}/password";

        if (!File.Exists(path))
            File.WriteAllText(path, Convert.ToHexString(RandomNumberGenerator.GetBytes(36)));
        return File.ReadAllText(path).Trim();
    }

    public static async Task RunAsync(IServiceProvider services, IConfiguration config)
    {
        await using var scope = services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<MeetDb>();
        await using (var setup = await db.Database.BeginTransactionAsync())
        {
            var api = Secret("api");
            var worker = Secret("worker");
            await db.Database.ExecuteSqlInterpolatedAsync(
                $"SELECT set_config('mb.api', {api}, true), set_config('mb.worker', {worker}, true)");
            await db.Database.ExecuteSqlRawAsync("""
                DO $$
                BEGIN
                    IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'mb_api') THEN
                        EXECUTE format('CREATE ROLE mb_api LOGIN PASSWORD %L', current_setting('mb.api'));
                    END IF;
                    IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'mb_worker') THEN
                        EXECUTE format('CREATE ROLE mb_worker LOGIN PASSWORD %L', current_setting('mb.worker'));
                    END IF;
                    IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'mb_reader') THEN
                        CREATE ROLE mb_reader NOLOGIN;
                    END IF;
                END $$;
                """);
            await setup.CommitAsync();
        }

        await db.Database.MigrateAsync();

        await using var tx = await db.Database.BeginTransactionAsync();
        await db.LockAsync(1);
        var roles = scope.ServiceProvider.GetRequiredService<RoleManager<IdentityRole<Guid>>>();
        var users = scope.ServiceProvider.GetRequiredService<UserManager<Account>>();

        foreach (var role in new[] { "Admin", "User" })
            if (!await roles.RoleExistsAsync(role))
                Check(await roles.CreateAsync(new IdentityRole<Guid>(role)));
        if (!await db.UserRoles.AnyAsync(x => db.Roles.Any(r => r.Id == x.RoleId && r.Name == "Admin")))
        {
            var login = config.Required("ADMIN_LOGIN").Trim();
            var password = DemoLimits.Enabled ? File.ReadAllText("/run/init/admin").Trim() : config.Required("ADMIN_PASSWORD");

            if (!Sessions.ValidLogin(login) || !Sessions.ValidPassword(password))
                throw new InvalidOperationException("Проверьте формат ADMIN_LOGIN и ADMIN_PASSWORD по README.");
            var admin = new Account { UserName = login };
            Check(await users.CreateAsync(admin, password));
            Check(await users.AddToRoleAsync(admin, "Admin"));
        }

        if (DemoLimits.Enabled && await users.FindByNameAsync("demo") == null)
        {
            var demo = new Account { UserName = "demo" };
            Check(await users.CreateAsync(demo, File.ReadAllText("/run/init/demo").Trim()));
            Check(await users.AddToRoleAsync(demo, "User"));
            await db.Provider.Where(p => p.Version == 1).ExecuteUpdateAsync(setters => setters
                .SetProperty(p => p.Configured, true)
                .SetProperty(p => p.Models, new[] { "gpt-6-luna" }));
        }

        var current = await db.Prompts.OrderByDescending(p => p.Version).FirstOrDefaultAsync();

        if (current == null || current is { Version: 1, Author: "MeetBrief", AnalysisExclude: "", MergeExclude: "" })
        {
            db.Prompts.Add(new PromptSet
            {
                Version = (current?.Version ?? 0) + 1,
                Author = "MeetBrief",
                AnalysisInclude = current?.AnalysisInclude ?? PromptFiles.Analysis,
                MergeInclude = current?.MergeInclude ?? PromptFiles.Merge,
                AnalysisExclude = PromptFiles.AnalysisExclude,
                MergeExclude = PromptFiles.MergeExclude
            });
            await db.SaveChangesAsync();
        }

        await tx.CommitAsync();
        Console.WriteLine("Миграции и начальная настройка завершены.");
    }

    static void Check(IdentityResult result)
    {
        if (!result.Succeeded)
            throw new InvalidOperationException("Ошибка настройки Identity. Проверьте конфигурацию администратора.");
    }
}
