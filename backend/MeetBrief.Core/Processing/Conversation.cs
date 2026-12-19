using System.Text.Encodings.Web;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;

namespace MeetBrief.Core;

public record Conversation(string Instructions, string Input)
{
    static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web)
    {
        Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping
    };

    public static async Task<Conversation> PrepareAsync(MeetDb db, Meeting meeting, ChatTurn turn,
        PromptSet prompts, ModelOptions options, CancellationToken token)
    {
        var history = await db.Turns.AsNoTracking().Where(t => t.MeetingId == meeting.Id && t.Answer != null)
            .OrderByDescending(t => t.CreatedAt).Take(8).Select(t => new { t.Question, t.Answer }).ToListAsync(token);
        history.Reverse();
        var rules = $"{PromptFiles.Policy}\n\n{PromptFiles.FollowUp}\n\nПравила для поля revision\n" +
            $"{prompts.AnalysisInclude}\nИсключи из обновлённого итога\n{prompts.AnalysisExclude}";
        var brief = JsonSerializer.Deserialize<Brief>(meeting.Result!, Json);
        string Serialize(string? transcript) =>
            JsonSerializer.Serialize(new { transcript, brief, history, turn.Question }, Json);

        if (!turn.SummaryOnly)
        {
            var full = Serialize(meeting.Transcript);
            if (AnalysisPlan.Fits(rules, full, options)) return new(rules, full);
            turn.SummaryOnly = true;
        }

        var input = Serialize(null);

        while (!AnalysisPlan.Fits(rules, input, options))
        {
            if (history.Count == 0) throw new InvalidOperationException("Недостаточно места для уточнения.");
            history.RemoveAt(0);
            input = Serialize(null);
        }

        return new(rules, input);
    }
}
