using System.Text.Json;
using MeetBrief.Api.Contracts;
using MeetBrief.Core;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.AspNetCore.Identity;
using Microsoft.EntityFrameworkCore;

namespace MeetBrief.Api;

public static class ProviderAdmin
{
    private record Import(ProviderChange Settings, string Login, string Password);

    static readonly Lazy<IDataProtector> Protector = new(() => ProviderSecret.Create(false));

    public static Task<ProviderOptions> ReadAsync(MeetDb db) =>
        db.Provider.Select(p => new ProviderOptions(p.Configured, p.Models, p.DefaultModel, p.Version)).SingleAsync();

    public static void MapProvider(this RouteGroupBuilder admin)
    {
        admin.MapGet("/provider", async (MeetDb db) => Results.Ok(new
        {
            serverManaged = DemoLimits.Enabled,
            supported = ModelOptions.Supported,
            current = await ReadAsync(db)
        }));
        admin.MapPut("/provider", async (ProviderChange change, MeetDb db, HttpContext http) =>
        {
            http.Items["target"] = change.Version;
            var error = await SaveAsync(change, db);

            return error ?? Results.Ok(await ReadAsync(db));
        });
    }

    static async Task<IResult?> SaveAsync(ProviderChange change, MeetDb db)
    {
        var models = change.Models;

        if (models is not { Length: > 0 } || models.Distinct().Count() != models.Length ||
            models.Any(m => !ModelOptions.Supported.Contains(m)) || !models.Contains(change.DefaultModel))
            return Reply.Error("Укажите разрешённые модели и выберите одну из них по умолчанию.");
        var current = await ReadAsync(db);
        var key = change.ApiKey?.Trim();

        if (!string.IsNullOrEmpty(key) && (key.Length is < 16 or > 1024 || key.Any(c => c is < '!' or > '~')))
            return Reply.Error("Проверьте формат ключа OpenAI.");
        if (DemoLimits.Enabled && !string.IsNullOrEmpty(key))
            return Reply.Error("На стенде ключ задаётся только на сервере.");
        if (!DemoLimits.Enabled && !current.Configured && string.IsNullOrEmpty(key)) return Reply.Error("Введите ключ OpenAI.");

        var encrypted = string.IsNullOrEmpty(key) ? null : Protector.Value.Protect(key);
        var changed = await db.Provider.Where(p => p.Id == 1 && p.Version == change.Version)
            .ExecuteUpdateAsync(setters =>
            {
                setters.SetProperty(p => p.Models, models)
                    .SetProperty(p => p.DefaultModel, change.DefaultModel)
                    .SetProperty(p => p.Version, p => p.Version + 1);
                if (DemoLimits.Enabled)
                    setters.SetProperty(p => p.Configured, change.Enabled ?? current.Configured);
                if (encrypted != null)
                    setters.SetProperty(p => p.ProtectedKey, encrypted).SetProperty(p => p.Configured, true);
            });
        return changed == 1 ? null : Reply.Error("Настройки изменились. Обновите страницу и повторите.", 409);
    }

    public static async Task ProvisionAsync(IServiceProvider services)
    {
        var input = await JsonSerializer.DeserializeAsync<Import>(Console.OpenStandardInput());

        if (input == null || !Sessions.ValidLogin(input.Login) || !Sessions.ValidPassword(input.Password))
            throw new InvalidOperationException("Проверьте параметры первичного переноса.");
        await using var scope = services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<MeetDb>();
        var users = scope.ServiceProvider.GetRequiredService<UserManager<Account>>();

        await using var tx = await db.Database.BeginTransactionAsync();

        if ((await ReadAsync(db)).Configured || await users.FindByNameAsync(input.Login) != null)
            throw new InvalidOperationException("Перенос отменён. Настройки или пользователь уже существуют.");
        if (await SaveAsync(input.Settings, db) != null) throw new InvalidOperationException("Проверьте настройки провайдера.");

        var account = new Account { UserName = input.Login, MustChangePassword = true };

        if (!(await users.CreateAsync(account, input.Password)).Succeeded || !(await users.AddToRoleAsync(account, "User")).Succeeded)
            throw new InvalidOperationException("Не удалось создать пользователя.");
        await tx.CommitAsync();
        Console.WriteLine("Настройки перенесены, пользователь создан.");
    }
}
