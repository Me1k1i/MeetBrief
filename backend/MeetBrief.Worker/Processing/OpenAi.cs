using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Encodings.Web;
using System.Text.Json;
using System.Text.Json.Serialization;
using MeetBrief.Core;
using Microsoft.AspNetCore.DataProtection;

namespace MeetBrief.Worker;

public sealed class ProcessingError(string message) : Exception(message);

public record ModelReply(Brief? Brief, string? Error, decimal? Cost, TimeSpan? RetryAfter = null, string? Answer = null);

public record FollowUp(string Status, string? Answer, Brief? Revision);

public sealed class OpenAi(IConfiguration config) : IDisposable
{
    const string Invalid = "Не удалось проверить ответ модели. Повторите обработку.";
    const string Unavailable = "Модель недоступна. Выберите другую модель или повторите позже.";
    const string Busy = "Провайдер временно недоступен. Повторите обработку позже.";
    readonly HttpClient client = new() { Timeout = TimeSpan.FromMinutes(3) };
    readonly IDataProtector protector = ProviderSecret.Create(true);

    public int Retries { get; } = Math.Clamp(config.GetValue("OPENAI_RETRIES", 1), 0, 2);

    public static readonly JsonSerializerOptions Json = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
        UnmappedMemberHandling = JsonUnmappedMemberHandling.Disallow,
        RespectRequiredConstructorParameters = true,
        AllowDuplicateProperties = false,
        Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping
    };

    static readonly JsonElement Schema = JsonSerializer.Deserialize<JsonElement>("""
        {
          "type": "object",
          "additionalProperties": false,
          "required": ["status", "title", "summary", "decisions", "agreements", "openQuestions", "tasks"],
          "properties": {
            "status": { "type": "string", "enum": ["meeting", "out_of_scope"] },
            "title": { "type": ["string","null"], "maxLength": 180 },
            "summary": { "type": ["string","null"], "maxLength": 8000 },
            "decisions": { "type": "array", "maxItems": 50, "items": { "type": "string", "maxLength": 1200 } },
            "agreements": { "type": "array", "maxItems": 50, "items": { "type": "string", "maxLength": 1200 } },
            "openQuestions": { "type": "array", "maxItems": 50, "items": { "type": "string", "maxLength": 1200 } },
            "tasks": {
              "type": "array", "maxItems": 150,
              "items": {
                "type": "object",
                "additionalProperties": false,
                "required": ["action", "assignee", "deadline"],
                "properties": {
                  "action": { "type": "string", "maxLength": 1200 },
                  "assignee": { "type": ["string","null"], "maxLength": 250 },
                  "deadline": { "type": ["string","null"], "maxLength": 250 }
                }
              }
            }
          }
        }
        """);

    static readonly JsonElement FollowUpSchema = JsonSerializer.SerializeToElement(new
    {
        type = "object",
        additionalProperties = false,
        required = new[] { "status", "answer", "revision" },
        properties = new
        {
            status = new { type = "string", @enum = new[] { "answer", "revision", "out_of_scope" } },
            answer = new { type = new[] { "string", "null" }, maxLength = 6000 },
            revision = new { anyOf = new object[] { Schema, new { type = "null" } } }
        }
    });

    public async Task<ModelReply> AnalyzeAsync(string model, string instructions, string input,
        string protectedKey, bool followUp, CancellationToken token)
    {
        using var request = new HttpRequestMessage(HttpMethod.Post, "https://api.openai.com/v1/responses");
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", DemoLimits.Enabled
            ? File.ReadAllText("/run/openai").Trim() : protector.Unprotect(protectedKey));
        request.Content = JsonContent.Create(new
        {
            model,
            instructions,
            input = new[] { new { role = "user", content = input } },
            store = false,
            max_output_tokens = AnalysisPlan.OutputTokens,
            text = new
            {
                format = new
                {
                    type = "json_schema",
                    name = followUp ? "meeting_followup" : "meeting_brief",
                    strict = true,
                    schema = followUp ? FollowUpSchema : Schema
                }
            }
        });
        decimal? cost = null;

        try
        {
            using var response = await client.SendAsync(request, token);
            if (!response.IsSuccessStatusCode)
            {
                if (response.StatusCode is HttpStatusCode.TooManyRequests or HttpStatusCode.RequestTimeout ||
                    (int)response.StatusCode >= 500)
                {
                    var retry = response.Headers.RetryAfter;
                    var delay = retry?.Delta ?? retry?.Date - DateTimeOffset.UtcNow ?? TimeSpan.FromSeconds(4);

                    return new(null, Busy, null, delay);
                }

                if (response.StatusCode == HttpStatusCode.Unauthorized)
                    return new(null, "Ключ OpenAI отклонён. Попросите администратора заменить его в настройках.", null);
                return new(null, response.StatusCode is HttpStatusCode.Forbidden or HttpStatusCode.NotFound
                    ? Unavailable : "Провайдер отклонил запрос. Проверьте доступ к модели у администратора.", null);
            }

            using var document = await JsonDocument.ParseAsync(await response.Content.ReadAsStreamAsync(token), cancellationToken: token);
            var root = document.RootElement;

            if (root.TryGetProperty("usage", out var usage) && usage.ValueKind == JsonValueKind.Object)
                cost = AnalysisPlan.Price(model, usage.GetProperty("input_tokens").GetInt32(), usage.GetProperty("output_tokens").GetInt32());
            if (root.GetProperty("status").GetString() != "completed")
                return new(null, "Модель не завершила ответ. Попробуйте сократить встречу или выбрать другую модель.", cost);
            string? json = null;

            foreach (var item in root.GetProperty("output").EnumerateArray())
            {
                if (item.GetProperty("type").GetString() != "message") continue;

                foreach (var content in item.GetProperty("content").EnumerateArray())
                {
                    if (content.GetProperty("type").GetString() == "refusal")
                        return new(null, "Модель отказалась обработать этот материал. Проверьте текст встречи.", cost);
                    if (content.GetProperty("type").GetString() != "output_text" || json != null)
                        return new(null, Invalid, cost);
                    json = content.GetProperty("text").GetString();
                }
            }

            if (followUp)
            {
                var responseText = JsonSerializer.Deserialize<FollowUp>(json ?? "", Json);

                return responseText switch
                {
                    { Status: "answer", Revision: null } when Field(responseText.Answer, 6000) =>
                        new(null, null, cost, Answer: responseText.Answer),
                    { Status: "revision", Revision.Status: "meeting" } when Valid(responseText.Revision) && Field(responseText.Answer, 6000) =>
                        new(responseText.Revision, null, cost, Answer: responseText.Answer),
                    { Status: "out_of_scope", Revision: null, Answer: null } =>
                        new(null, null, cost, Answer: "Задайте вопрос об этой встрече или попросите уточнить её итоги."),
                    _ => new(null, Invalid, cost)
                };
            }

            var brief = JsonSerializer.Deserialize<Brief>(json ?? "", Json);

            return Valid(brief) ? new(brief, null, cost) : new(null, Invalid, cost);
        }
        catch (Exception e) when (e is HttpRequestException or TaskCanceledException && !token.IsCancellationRequested)
        {
            return new(null, Busy, null, TimeSpan.FromSeconds(5));
        }
        catch (Exception e) when (e is JsonException or KeyNotFoundException or InvalidOperationException or FormatException)
        {
            return new(null, Invalid, cost);
        }
    }

    static bool Field(string? text, int limit) =>
        !string.IsNullOrWhiteSpace(text) && text.Length <= limit && !text.Contains('\0');

    static bool ValidSection(string[]? items) =>
        items is { Length: <= 50 } && items.All(item => Field(item, 1200));

    static bool Valid(Brief? brief) => brief switch
    {
        { Status: "out_of_scope", Title: null, Summary: null, Tasks: [], Decisions: [], Agreements: [], OpenQuestions: [] } => true,
        { Status: "meeting", Tasks.Length: <= 150 } => Field(brief.Title, 180) && Field(brief.Summary, 8000)
            && ValidSection(brief.Decisions) && ValidSection(brief.Agreements) && ValidSection(brief.OpenQuestions)
            && brief.Tasks.All(x => x != null && Field(x.Action, 1200) && (x.Assignee == null || Field(x.Assignee, 250))
                && (x.Deadline == null || Field(x.Deadline, 250))),
        _ => false
    };

    public void Dispose() => client.Dispose();
}
