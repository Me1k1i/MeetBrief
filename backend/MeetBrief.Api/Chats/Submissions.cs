using MeetBrief.Api.Contracts;
using MeetBrief.Core;
using Microsoft.EntityFrameworkCore;
using RabbitMQ.Client;

namespace MeetBrief.Api;

public static class Submissions
{
    public static Task<IResult> CreateAsync(NewMeeting input, HttpContext http, MeetDb db, ModelOptions options) =>
        StartAsync(http, db, options, input.RequestId, null, input.Model, input);

    public static Task<IResult> RetryAsync(Guid id, RetryRequest input, HttpContext http, MeetDb db, ModelOptions options) =>
        StartAsync(http, db, options, input.RequestId, id, null, null);

    public static Task<IResult> ReprocessAsync(Guid id, ReprocessRequest input, HttpContext http, MeetDb db, ModelOptions options) =>
        string.IsNullOrEmpty(input.Model) ? Task.FromResult(Reply.Error("Выберите модель.")) :
            StartAsync(http, db, options, input.RequestId, id, input.Model, null);

    public static Task<IResult> AskAsync(Guid id, ChatQuestion input, HttpContext http, MeetDb db, ModelOptions options) =>
        string.IsNullOrWhiteSpace(input.Text) || input.Text.Length > 4000 || input.Text.Contains('\0') || string.IsNullOrEmpty(input.Model)
            ? Task.FromResult(Reply.Error("Введите уточнение по встрече длиной до 4 000 символов."))
            : StartAsync(http, db, options, input.RequestId, id, input.Model, null, input.Text.Trim());

    static async Task<IResult> StartAsync(HttpContext http, MeetDb db, ModelOptions options, Guid request,
        Guid? id, string? model, NewMeeting? input, string? question = null)
    {
        if (request == Guid.Empty) return Reply.Error("Отсутствует идентификатор запроса.");

        var owner = http.User.UserId();
        var token = http.RequestAborted;
        var retry = id != null && model == null;
        Meeting meeting;

        await using (var tx = await db.Database.BeginTransactionAsync(token))
        {
            await db.LockAsync(BitConverter.ToInt64(owner.ToByteArray()), token);
            var prior = await db.Submissions.FindAsync([owner, request], token);

            if (prior != null)
            {
                var existing = await db.Owned(owner).SingleOrDefaultAsync(x => x.Id == prior.MeetingId, token);
                if (existing == null) return Reply.Missing();
                if (id.HasValue && existing.Id != id) return Reply.Error("Запрос уже зарегистрирован.", 409);

                return Results.Ok(Meetings.Describe(existing));
            }

            if (DemoLimits.Enabled && await db.Owned(owner).CountAsync(x =>
                    x.Status == Stage.Pending || x.Status == Stage.Processing, token) >= DemoLimits.Active)
            {
                http.Response.Headers.RetryAfter = "5";
                return Reply.Error("Дождитесь окончания обработки предыдущего запроса.", 429);
            }

            if (input != null)
            {
                if (input.Text == null || input.Attachments == null) return Reply.Error("Проверьте текст и вложения.");

                var retention = await db.Users.Where(x => x.Id == owner && !x.Blocked).Select(x => x.RetentionDays).SingleAsync(token);
                meeting = new Meeting { UserId = owner };
                meeting.ExpiresAt = meeting.CreatedAt.AddDays(retention);
                var reason = await Uploads.AssembleAsync(db, meeting, input.Text, input.Attachments, token);
                if (reason != null) return Reply.Error(reason);
                db.Meetings.Add(meeting);
            }
            else
            {
                var found = await db.Owned(owner).SingleOrDefaultAsync(x => x.Id == id, token);
                if (found == null) return Reply.Missing();
                meeting = found;
                if (meeting.Status is Stage.Pending or Stage.Processing || (retry && meeting.Status != Stage.Failed))
                    return Reply.Error("Запрос уже обрабатывается или завершён.", 409);
                if (meeting.Archived) return Reply.Error("Сначала верните чат в историю.", 409);
            }

            if (DemoLimits.Enabled && meeting.Transcript.Length > options.TokenBudget * 5)
                return Reply.Error("Слишком длинная расшифровка для стенда.");

            var settings = await ProviderAdmin.ReadAsync(db);
            if (!settings.Configured) return Reply.Error("Обработка пока не настроена. Обратитесь к администратору.", 503);

            ChatTurn? turn = null;
            if (!retry)
            {
                if (model == null || !settings.Models.Contains(model)) return Reply.Error("Модель недоступна. Обновите список моделей.");

                meeting.Model = model;
                meeting.PromptVersion = await db.Prompts.MaxAsync(x => x.Version, token);
                meeting.Progress = 0;
                meeting.Spent = 0;

                if (question != null)
                {
                    if (meeting.Result == null) return Reply.Error("Сначала дождитесь итогов встречи.", 409);
                    turn = new ChatTurn { Question = question, MeetingId = meeting.Id, Model = model };
                    db.Turns.Add(turn);
                    meeting.ActiveTurnId = turn.Id;
                }
                else if (id.HasValue)
                {
                    meeting.ActiveTurnId = null;
                    meeting.Result = null;
                    await db.Checkpoints.Where(x => x.MeetingId == meeting.Id).ExecuteDeleteAsync(token);
                }
            }
            else if (meeting.ActiveTurnId != null)
                turn = await db.Turns.SingleAsync(t => t.Id == meeting.ActiveTurnId && t.MeetingId == meeting.Id, token);

            if (!settings.Models.Contains(meeting.Model)) return Reply.Error("Модель недоступна. Выберите другую.");

            var prompts = await db.Prompts.SingleAsync(p => p.Version == meeting.PromptVersion, token);
            var completed = retry ? await db.Checkpoints.CountAsync(p => p.MeetingId == meeting.Id && p.Pass == 0, token) : 0;
            decimal estimate;

            try
            {
                if (DemoLimits.Enabled && turn == null && !AnalysisPlan.Fits(PromptFiles.Instructions(prompts, false), meeting.Transcript, options))
                    return Reply.Error("Сократите расшифровку до одного запроса модели.");
                if (turn == null) estimate = AnalysisPlan.Estimate(meeting, prompts, options, completed);
                else
                {
                    var chat = await Conversation.PrepareAsync(db, meeting, turn, prompts, options, token);
                    estimate = AnalysisPlan.Reserve(meeting.Model, chat.Instructions, chat.Input);
                }
            }
            catch (InvalidOperationException) { return Reply.Error("Запрос не помещается в контекст. Сократите уточнение или обратитесь к администратору."); }

            await db.LockAsync(Budget.LockId, token);
            if (DemoLimits.Enabled)
            {
                var restricted = !http.User.IsInRole("Admin");
                var limit = await DemoLimits.CheckAsync(db, owner, restricted, estimate, false);
                if (limit != null)
                {
                    if (limit.RetryAfter is int seconds) http.Response.Headers.RetryAfter = seconds.ToString();
                    return Reply.Error(limit.Message, 429);
                }

                var inserted = await db.Database.ExecuteSqlInterpolatedAsync(
                    $"INSERT INTO demo_requests(owner_id, request_id) VALUES ({owner}, {request}) ON CONFLICT DO NOTHING", token);
                if (inserted == 0) return Reply.Error("Запрос уже зарегистрирован.", 409);
            }

            var active = db.Meetings.Where(x => x.ExpiresAt > DateTime.UtcNow &&
                (x.Status == Stage.Pending || x.Status == Stage.Processing));
            if (await active.CountAsync(token) >= 64 || await active.CountAsync(x => x.UserId == owner, token) >= DemoLimits.Active)
            {
                http.Response.Headers.RetryAfter = "5";
                return Reply.Error("Очередь занята. Дождитесь окончания обработки и повторите.", 429);
            }

            var error = await Budget.ReserveAsync(db, meeting, options, estimate);
            if (error != null)
            {
                if (error == Budget.DailyError)
                    http.Response.Headers.RetryAfter = Math.Ceiling((DateTime.UtcNow.Date.AddDays(1) - DateTime.UtcNow).TotalSeconds).ToString();
                return Reply.Error(error, 429);
            }
            if (meeting.ExpiresAt <= DateTime.UtcNow) return Reply.Missing();
            if (input?.Attachments.Length > 0)
            {
                var files = input.Attachments.Select(x => x.Id).ToArray();
                await db.Uploads.Where(p => p.UserId == owner && files.Contains(p.FileId)).ExecuteDeleteAsync(token);
            }

            meeting.Attempt = Guid.NewGuid();
            meeting.Status = Stage.Pending;
            meeting.Error = null;
            meeting.UpdatedAt = DateTime.UtcNow;
            db.Submissions.Add(new Submission { UserId = owner, RequestId = request, MeetingId = meeting.Id });
            await db.SaveChangesAsync(token);
            await tx.CommitAsync(token);
        }

        try
        {
            using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(10));
            await using var connection = await Infrastructure.ConnectAsync(timeout.Token);
            await using var channel = await connection.OpenQueueAsync(true, timeout.Token);
            await channel.BasicPublishAsync("", Infrastructure.QueueName, true,
                new BasicProperties { Persistent = true }, meeting.Attempt.ToByteArray(), timeout.Token);
        }
        catch (Exception e)
        {
            http.RequestServices.GetRequiredService<ILogger<Meeting>>().LogError("Очередь недоступна {Type}", e.GetType().Name);
            await db.Owned(owner).Where(m => m.Attempt == meeting.Attempt && m.Status == Stage.Pending)
                .ExecuteUpdateAsync(s => s.SetProperty(m => m.Status, Stage.Failed)
                    .SetProperty(m => m.Error, "Не удалось поставить встречу в очередь. Повторите обработку.")
                    .SetProperty(m => m.Reserved, 0m));
            db.ChangeTracker.Clear();
            var state = await db.Owned(owner).SingleOrDefaultAsync(m => m.Id == meeting.Id);

            return state == null ? Reply.Missing() : Results.Ok(Meetings.Describe(state));
        }

        return Results.Ok(Meetings.Describe(meeting));
    }
}
