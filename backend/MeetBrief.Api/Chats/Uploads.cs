using System.Security.Claims;
using System.Text;
using System.Text.Json;
using MeetBrief.Api.Contracts;
using MeetBrief.Core;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;

namespace MeetBrief.Api;

public static class Uploads
{
    static readonly UTF8Encoding Utf8 = new(false, true);

    public static async Task<IResult> PutAsync(Guid id, int index, HttpContext http, MeetDb db,
        IConfiguration config, IMemoryCache cache, CancellationToken token)
    {
        if (index < 0 || id == Guid.Empty || http.Request.ContentLength is not (> 0 and <= 1048576) ||
            http.Request.ContentType != "application/octet-stream")
            return Reply.Error("Отправляйте файл частями до 1 МБ.", 413);
        var user = http.User.UserId();
        var bytes = new byte[http.Request.ContentLength.Value];
        await http.Request.Body.ReadExactlyAsync(bytes, token);

        await using var tx = await db.Database.BeginTransactionAsync(token);
        await db.LockAsync(5, token);
        var minute = (user, DateTimeOffset.UtcNow.ToUnixTimeSeconds() / 60);
        var traffic = cache.Get<long>(minute) + bytes.Length;

        if (traffic > 96L * 1024 * 1024)
        {
            http.Response.Headers.RetryAfter = (60 - DateTimeOffset.UtcNow.ToUnixTimeSeconds() % 60).ToString();

            return Reply.Error("Превышен минутный лимит загрузки.", 429);
        }

        cache.Set(minute, traffic, TimeSpan.FromMinutes(1));
        var existing = await db.Uploads.FindAsync([user, id, index], token);

        if (existing != null)
        {
            if (!bytes.AsSpan().SequenceEqual(existing.Data)) return Reply.Error("Часть файла уже загружена с другими данными.", 409);
            existing.ExpiresAt = DateTime.UtcNow.AddHours(2);
        }
        else
        {
            long limit = config.GetValue("UPLOAD_POOL_MIB", 256) * 1048576L;
            var stored = await db.Uploads.SumAsync(x => (long)x.Data.Length, token);
            if (stored + bytes.Length > limit) return Reply.Error("Временное хранилище заполнено. Повторите позже.", 507);
            db.Uploads.Add(new UploadPart
            {
                UserId = user,
                FileId = id,
                Index = index,
                Data = bytes,
                ExpiresAt = DateTime.UtcNow.AddHours(2)
            });
        }

        await db.SaveChangesAsync(token);
        await tx.CommitAsync(token);

        return Results.NoContent();
    }

    public static async Task<string?> AssembleAsync(MeetDb db, Meeting meeting, string text, UploadedFile[] files, CancellationToken token)
    {
        if (files.Any(f => f == null || f.Id == Guid.Empty || f.Name is not { Length: > 0 and <= 255 } ||
            f.Name.IndexOfAny(['/', '\\', '\0', '\n', '\r']) >= 0 ||
            Path.GetExtension(f.Name).ToLowerInvariant() is not (".txt" or ".md") || f.Size <= 0 || f.Parts <= 0) ||
            files.DistinctBy(f => f.Id).Count() != files.Length)
            return "Проверьте вложения. Поддерживаются файлы TXT и MD в UTF-8.";
        var transcript = new StringBuilder();
        var attachments = new List<Attachment>();

        foreach (var file in files)
        {
            if (transcript.Length > 0) transcript.Append('\n');

            var start = transcript.Length;
            var query = db.Uploads.Where(p => p.UserId == meeting.UserId && p.FileId == file.Id && p.ExpiresAt > DateTime.UtcNow);
            var decoder = Utf8.GetDecoder();
            var index = 0;
            long size = 0;

            try
            {
                await foreach (var part in query.AsNoTracking().OrderBy(p => p.Index).AsAsyncEnumerable().WithCancellation(token))
                {
                    if (part.Index != index++) return "Нарушена последовательность частей. Загрузите файл ещё раз.";
                    size += part.Data.Length;
                    var chars = new char[part.Data.Length + 2];
                    var length = decoder.GetChars(part.Data, chars, index == file.Parts);
                    transcript.Append(chars, 0, length);
                }
            }
            catch (DecoderFallbackException)
            {
                return "Не удалось прочитать файл. Сохраните его в UTF-8.";
            }

            if (index != file.Parts || size != file.Size) return "Загрузка неполная или истекла. Загрузите файл ещё раз.";
            attachments.Add(new Attachment(file.Id, file.Name, size, start, transcript.Length - start));
        }

        if (transcript.Length > 0 && text.Length > 0) transcript.Append('\n');
        meeting.TextStart = transcript.Length;
        meeting.Files = JsonSerializer.Serialize(attachments);
        meeting.Transcript = transcript.Append(text).ToString();
        if (meeting.Transcript.Contains('\0')) return "В тексте есть двоичные данные. Проверьте вложения.";

        return meeting.Transcript.All(c => char.IsWhiteSpace(c) || c == '\uFEFF') ? "Введите текст встречи" : null;
    }

    public static Attachment[] Files(Meeting meeting) => JsonSerializer.Deserialize<Attachment[]>(meeting.Files)!;

    public static async Task<IResult> DownloadAsync(Guid id, Guid attachmentId, ClaimsPrincipal principal, MeetDb db)
    {
        var meeting = await db.Owned(principal.UserId()).AsNoTracking().SingleOrDefaultAsync(x => x.Id == id);
        if (meeting is null) return Reply.Missing();

        var file = Files(meeting).SingleOrDefault(x => x.Id == attachmentId);
        if (file == null) return Reply.Missing();

        return Results.File(Utf8.GetBytes(meeting.Transcript.Substring(file.Start, file.Length)), "application/octet-stream",
            file.Name, enableRangeProcessing: true);
    }
}
