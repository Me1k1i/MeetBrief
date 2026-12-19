using System.Linq.Expressions;
using System.Security.Claims;
using System.Text.Json;
using MeetBrief.Api.Contracts;
using MeetBrief.Core;
using Microsoft.EntityFrameworkCore;

namespace MeetBrief.Api;

public static class Meetings
{
    static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);

    static readonly Expression<Func<Meeting, MeetingSummary>> Project = m => new(m.Id, m.Title, m.Model,
        m.CreatedAt, m.ExpiresAt, m.FirstArchivedAt, m.Archived, m.Status.ToString(), m.Progress, m.Error, m.Attempt, m.ActiveTurnId);

    public static readonly Func<Meeting, MeetingSummary> Describe = Project.Compile();

    public static void MapMeetings(this RouteGroupBuilder api)
    {
        api.MapPut("/uploads/{id:guid}/{index:int}", Uploads.PutAsync);

        var routes = api.MapGroup("/meetings");
        routes.MapGet("/", ListAsync);
        routes.MapGet("/{id:guid}", DetailsAsync);
        routes.MapGet("/{id:guid}/attachments/{attachmentId:guid}", Uploads.DownloadAsync);
        routes.MapGet("/{id:guid}/events", EventsAsync);
        routes.MapGet("/{id:guid}/turns", HistoryAsync);

        routes.MapPost("/", Submissions.CreateAsync).RequireRateLimiting("start");
        routes.MapPost("/{id:guid}/turns", Submissions.AskAsync).RequireRateLimiting("start");
        routes.MapPost("/{id:guid}/retry", Submissions.RetryAsync).RequireRateLimiting("start");
        routes.MapPost("/{id:guid}/reprocess", Submissions.ReprocessAsync).RequireRateLimiting("start");

        routes.MapDelete("/{id:guid}", async (Guid id, ClaimsPrincipal principal, MeetDb db) =>
            await db.Owned(principal.UserId()).Where(m => m.Id == id).ExecuteDeleteAsync() == 1
                ? Results.NoContent() : Reply.Missing());
        routes.MapPost("/{id:guid}/archive", (Guid id, ClaimsPrincipal principal, MeetDb db) =>
            ArchiveAsync(id, principal.UserId(), db, true));
        routes.MapPost("/{id:guid}/restore", (Guid id, ClaimsPrincipal principal, MeetDb db) =>
            ArchiveAsync(id, principal.UserId(), db, false));
    }

    static Task<IResult> ListAsync(ClaimsPrincipal principal, MeetDb db, bool? archived, int? page, string? q)
    {
        var query = db.Owned(principal.UserId()).Where(x => x.Archived == (archived ?? false));

        if (!string.IsNullOrWhiteSpace(q))
        {
            var search = q.Trim().ToLowerInvariant();
            query = query.Where(m => m.Title.ToLower().Contains(search));
        }

        return query.OrderByDescending(x => x.CreatedAt).ThenBy(x => x.Id).Select(Project).PageAsync(page);
    }

    static async Task<IResult> DetailsAsync(Guid id, ClaimsPrincipal principal, MeetDb db)
    {
        var m = await db.Owned(principal.UserId()).AsNoTracking().SingleOrDefaultAsync(x => x.Id == id);
        if (m == null) return Reply.Missing();

        return Results.Ok(new
        {
            m.Id,
            m.Title,
            m.Model,
            m.CreatedAt,
            m.ExpiresAt,
            m.FirstArchivedAt,
            m.Archived,
            status = m.Status.ToString(),
            m.Progress,
            m.Error,
            m.Attempt,
            m.ActiveTurnId,
            result = ReadBrief(m.Result),
            text = m.Transcript[m.TextStart..],
            attachments = Uploads.Files(m).Select(f => new { f.Id, f.Name, f.Size })
        });
    }

    static Task<IResult> HistoryAsync(Guid id, ClaimsPrincipal principal, MeetDb db, int? page)
    {
        var owned = db.Owned(principal.UserId());

        return db.Turns.Where(t => t.MeetingId == id && owned.Any(m => m.Id == t.MeetingId))
            .OrderByDescending(t => t.CreatedAt).ThenBy(t => t.Id)
            .Select(t => new
            {
                t.Id,
                t.Question,
                t.Answer,
                t.Model,
                t.CreatedAt,
                t.SummaryOnly,
                revision = ReadBrief(t.Revision)
            })
            .PageAsync(page);
    }

    static Brief? ReadBrief(string? value) =>
        value == null ? null : JsonSerializer.Deserialize<Brief>(value, Json);

    static async Task<IResult> ArchiveAsync(Guid id, Guid owner, MeetDb db, bool archive)
    {
        await using var tx = await db.Database.BeginTransactionAsync();
        var meeting = await db.Meetings.FromSqlInterpolated(
            $"""SELECT * FROM "Meetings" WHERE "Id" = {id} AND "UserId" = {owner} FOR UPDATE""").SingleOrDefaultAsync();
        var now = DateTime.UtcNow;
        if (meeting == null || meeting.ExpiresAt <= now) return Reply.Missing();
        if (archive && meeting.Status != Stage.Completed)
            return Reply.Error("В архив можно перенести только завершённый чат.", 409);
        if (archive && meeting.FirstArchivedAt == null)
        {
            meeting.FirstArchivedAt = now;
            meeting.ExpiresAt = now.AddDays(365);
        }

        meeting.Archived = archive;
        await db.SaveChangesAsync();
        await tx.CommitAsync();

        return Results.Ok(Describe(meeting));
    }

    static async Task EventsAsync(Guid id, HttpContext http, MeetDb db, CancellationToken token)
    {
        var query = db.Owned(http.User.UserId()).Where(m => m.Id == id).Select(Project);
        var response = http.Response;
        response.ContentType = "text/event-stream";
        response.Headers["X-Accel-Buffering"] = "no";
        MeetingSummary? last = null;
        var heartbeat = DateTime.UtcNow;

        while (!token.IsCancellationRequested && await Sessions.Current(db, http.User).AnyAsync(token))
        {
            var state = await query.SingleOrDefaultAsync(token);

            if (state == null)
            {
                if (!response.HasStarted) await Reply.Missing().ExecuteAsync(http);
                return;
            }

            if (state != last)
            {
                await response.WriteAsync($"data: {JsonSerializer.Serialize(state, Json)}\n\n", token);
                last = state;
            }
            else if (DateTime.UtcNow >= heartbeat)
            {
                await response.WriteAsync(": connected\n\n", token);
                heartbeat = DateTime.UtcNow.AddSeconds(15);
            }

            await response.Body.FlushAsync(token);

            if (state.Status is not ("Pending" or "Processing")) return;

            await Task.Delay(TimeSpan.FromSeconds(2), token);
        }
    }
}
