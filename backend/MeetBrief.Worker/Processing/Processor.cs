using System.Text.Json;
using MeetBrief.Core;
using Microsoft.EntityFrameworkCore;

namespace MeetBrief.Worker;

public sealed class Processor(MeetDb db, OpenAi provider, ModelOptions options, ILogger<Processor> log)
{
    public async Task RunAsync(Guid attempt, CancellationToken token)
    {
        var query = db.Meetings.Where(m => m.Attempt == attempt && m.ExpiresAt > DateTime.UtcNow);
        var claimed = await query.Where(m => m.Status == Stage.Pending)
            .ExecuteUpdateAsync(s => s.SetProperty(m => m.Status, Stage.Processing)
                .SetProperty(m => m.UpdatedAt, DateTime.UtcNow), token);
        if (claimed == 0) return;

        try
        {
            var meeting = await query.SingleOrDefaultAsync(token);

            if (meeting == null) return;

            var prompts = await db.Prompts.SingleAsync(p => p.Version == meeting.PromptVersion, token);

            if (meeting.ActiveTurnId != null)
            {
                await RespondAsync(meeting, prompts, token);
                return;
            }

            var analysis = PromptFiles.Instructions(prompts, false);
            var merge = PromptFiles.Instructions(prompts, true);
            var previous = new List<Checkpoint>();

            for (var pass = 0; ; pass++)
            {
                var instructions = pass == 0 ? analysis : merge;
                var parts = pass == 0 ? AnalysisPlan.Split(meeting.Transcript, analysis, options).ToList()
                    : AnalysisPlan.Group(previous, merge, options).ToList();
                if (pass > 0 && parts.Count >= previous.Count)
                    throw new ProcessingError("Не хватает места для объединения результатов. Обратитесь к администратору.");
                var saved = await db.Checkpoints.AsNoTracking().Where(p => p.MeetingId == meeting.Id && p.Pass == pass)
                    .OrderBy(p => p.Part).ToListAsync(token);
                for (var i = 0; i < parts.Count; i++)
                {
                    var part = parts[i];

                    if (i < saved.Count)
                    {
                        if (saved[i].Part != i || saved[i].Start != part.Start || saved[i].Length != part.Length)
                            throw new ProcessingError("Условия разбиения изменились. Запустите обработку заново.");
                        continue;
                    }

                    var result = await ProcessPartAsync(meeting, part, instructions, token);
                    var checkpoint = new Checkpoint
                    {
                        MeetingId = meeting.Id,
                        Pass = pass,
                        Part = i,
                        Start = part.Start,
                        Length = part.Length,
                        Result = JsonSerializer.Serialize(result.Brief, OpenAi.Json)
                    };
                    db.Checkpoints.Add(checkpoint);
                    saved.Add(checkpoint);
                    var progress = pass == 0 ? 80 * (i + 1) / parts.Count : 80 + 18 * (i + 1) / parts.Count;
                    meeting.Progress = Math.Max(progress, meeting.Progress);
                    meeting.UpdatedAt = DateTime.UtcNow;
                    if (!await ActiveAsync(meeting, token)) return;

                    await db.SaveChangesAsync(token);
                }

                if (saved.Count == 1)
                {
                    var brief = JsonSerializer.Deserialize<Brief>(saved[0].Result, OpenAi.Json)!;
                    var valid = brief.Status == "meeting";
                    meeting.Status = valid ? Stage.Completed : Stage.OutOfScope;
                    meeting.Result = valid ? saved[0].Result : null;
                    meeting.Title = brief.Title ?? "Нет данных о встрече";
                    meeting.Progress = 100;
                    meeting.Reserved = 0;
                    meeting.UpdatedAt = DateTime.UtcNow;
                    if (!await ActiveAsync(meeting, token)) return;

                    await using var tx = await db.Database.BeginTransactionAsync(token);
                    await db.SaveChangesAsync(token);
                    await db.Checkpoints.Where(x => x.MeetingId == meeting.Id).ExecuteDeleteAsync(token);
                    await tx.CommitAsync(token);
                    return;
                }

                previous = saved;
            }
        }
        catch (Exception e) when (!token.IsCancellationRequested)
        {
            log.LogWarning("Обработка {Attempt} остановлена {Type}", attempt, e.GetType().Name);
            var error = e is ProcessingError ? e.Message : "Не удалось завершить обработку. Повторите попытку.";
            await query.Where(m => m.Status == Stage.Processing).ExecuteUpdateAsync(s => s
                .SetProperty(m => m.Status, Stage.Failed).SetProperty(m => m.Error, error)
                .SetProperty(m => m.Reserved, 0m), token);
        }
    }

    Task<bool> ActiveAsync(Meeting meeting, CancellationToken token) =>
        db.Owned(meeting.UserId).AnyAsync(m => m.Id == meeting.Id && m.Attempt == meeting.Attempt &&
            m.Status == Stage.Processing, token);

    async Task RespondAsync(Meeting meeting, PromptSet prompts, CancellationToken token)
    {
        var turn = await db.Turns.SingleAsync(t => t.Id == meeting.ActiveTurnId && t.MeetingId == meeting.Id, token);
        var chat = await Conversation.PrepareAsync(db, meeting, turn, prompts, options, token);
        var reply = await ProcessPartAsync(meeting, new Fragment(0, 0, chat.Input), chat.Instructions, token);

        if (!await ActiveAsync(meeting, token)) return;
        turn.Answer = reply.Answer;
        if (reply.Brief != null)
        {
            turn.Revision = JsonSerializer.Serialize(reply.Brief, OpenAi.Json);
            meeting.Result = turn.Revision;
            meeting.Title = reply.Brief.Title!;
        }

        meeting.ActiveTurnId = null;
        meeting.Status = Stage.Completed;
        meeting.Progress = 100;
        meeting.Reserved = 0;
        meeting.UpdatedAt = DateTime.UtcNow;
        await db.SaveChangesAsync(token);
    }

    async Task<ModelReply> ProcessPartAsync(Meeting meeting, Fragment part, string instructions, CancellationToken token)
    {
        var cost = AnalysisPlan.Reserve(meeting.Model, instructions, part.Input);

        for (var attempt = 0; ; attempt++)
        {
            var settings = await db.Provider.AsNoTracking().SingleAsync(token);

            if (!ModelOptions.Supported.Contains(meeting.Model) || !settings.Models.Contains(meeting.Model))
                throw new ProcessingError("Модель недоступна. Выберите другую.");
            if (!settings.Configured || (DemoLimits.Enabled ? !DemoLimits.HasKey : settings.ProtectedKey == null))
                throw new ProcessingError("Обратитесь к администратору для настройки OpenAI.");
            await using (var tx = await db.Database.BeginTransactionAsync(token))
            {
                await db.LockAsync(Budget.LockId, token);

                if (!await ActiveAsync(meeting, token)) throw new OperationCanceledException();

                if (DemoLimits.Enabled)
                {
                    if (!AnalysisPlan.Fits(instructions, part.Input, options))
                        throw new ProcessingError("Запрос превышает лимит токенов.");
                    var admin = await db.UserRoles.AnyAsync(ur => ur.UserId == meeting.UserId &&
                        db.Roles.Any(r => r.Id == ur.RoleId && r.Name == "Admin"), token);
                    var limit = await DemoLimits.CheckAsync(db, meeting.UserId, !admin, cost, true);
                    if (limit != null) throw new ProcessingError(limit.Message);
                    await db.Database.ExecuteSqlInterpolatedAsync(
                        $"INSERT INTO demo_calls(owner_id, charged) VALUES ({meeting.UserId}, {cost})", token);
                }

                var error = await Budget.ChargeAsync(db, meeting, options, cost);

                if (error != null) throw new ProcessingError(error);

                await db.SaveChangesAsync(token);
                await tx.CommitAsync(token);

                foreach (var entry in db.ChangeTracker.Entries<DailyUsage>().ToList()) entry.State = EntityState.Detached;
            }

            var reply = await provider.AnalyzeAsync(meeting.Model, instructions, part.Input,
                settings.ProtectedKey!, meeting.ActiveTurnId != null, token);
            if (!await ActiveAsync(meeting, token)) throw new OperationCanceledException();
            if (reply.Cost is decimal actual)
            {
                await using var tx = await db.Database.BeginTransactionAsync(token);
                await db.LockAsync(Budget.LockId, token);
                var delta = actual - cost;
                await db.Usage.Where(u => u.UserId == meeting.UserId && u.Day == meeting.BudgetDate)
                    .ExecuteUpdateAsync(s => s.SetProperty(u => u.Spent, u => u.Spent + delta), token);
                meeting.Spent += delta;
                await db.SaveChangesAsync(token);
                await tx.CommitAsync(token);
            }

            if (reply.Brief != null || reply.Answer != null) return reply;
            if (attempt >= provider.Retries || reply.RetryAfter is not { } delay || delay.TotalSeconds > 60)
                throw new ProcessingError(reply.Error!);
            await Task.Delay(delay < TimeSpan.FromSeconds(1) ? TimeSpan.FromSeconds(1) : delay, token);
        }
    }
}
