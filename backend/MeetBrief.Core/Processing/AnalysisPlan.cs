using System.Text;
using SharpToken;

namespace MeetBrief.Core;

public record Fragment(int Start, int Length, string Input);

public static class AnalysisPlan
{
    static readonly Lazy<GptEncoding> Encoding = new(() => GptEncoding.GetEncoding("o200k_base"));

    static readonly HashSet<string> NoSpecials = [];

    public static readonly int OutputTokens = Math.Clamp(int.Parse(Environment.GetEnvironmentVariable("OUTPUT_TOKENS") ?? "4096"), 256, 4096);
    public const int SchemaAllowance = 1024;

    static int Count(ReadOnlySpan<char> value)
    {
        var count = 0;

        while (!value.IsEmpty)
        {
            var n = Math.Min(4096, value.Length);

            if (n < value.Length && char.IsHighSurrogate(value[n - 1])) n--;
            count += Encoding.Value.CountTokens(value[..n], disallowedSpecial: NoSpecials);
            value = value[n..];
        }

        return count;
    }

    static int Capacity(string instructions, ModelOptions options) =>
        options.TokenBudget - Count(instructions) - OutputTokens - SchemaAllowance;

    public static bool Fits(string instructions, string input, ModelOptions options) =>
        Count(input) <= Capacity(instructions, options);

    public static IEnumerable<Fragment> Split(string text, string instructions, ModelOptions options)
    {
        var capacity = Capacity(instructions, options);

        if (capacity < 1024) throw new InvalidOperationException("Слишком длинная инструкция анализа.");

        var start = 0;

        while (start < text.Length)
        {
            var end = start;
            var remaining = capacity;

            while (end < text.Length)
            {
                var size = Math.Min(text.Length - end, 4096);

                if (char.IsHighSurrogate(text[end + size - 1])) size--;

                var cost = Count(text.AsSpan(end, size));

                if (cost <= remaining)
                {
                    end += size;
                    remaining -= cost;
                    continue;
                }

                var low = 0;
                var high = size;

                while (low + 1 < high)
                {
                    var mid = (low + high) / 2;

                    if (Count(text.AsSpan(end, mid)) <= remaining) low = mid;
                    else high = mid;
                }

                end += low;
                if (end > start && char.IsHighSurrogate(text[end - 1])) end--;

                var boundary = text.LastIndexOf('\n', end - 1, (end - start) / 3);

                if (boundary >= start) end = boundary + 1;
                break;
            }

            if (end <= start) throw new InvalidOperationException("Недостаточный бюджет токенов.");
            yield return new Fragment(start, end - start, text[start..end]);
            start = end;
        }
    }

    public static IEnumerable<Fragment> Group(IReadOnlyList<Checkpoint> previous, string instructions, ModelOptions options)
    {
        var capacity = Capacity(instructions, options);

        for (var index = 0; index < previous.Count;)
        {
            var first = previous[index];
            var remaining = capacity - 2;
            var input = new StringBuilder("[");

            while (index < previous.Count)
            {
                var item = previous[index];
                var cost = Count(item.Result) + 1;

                if (cost > remaining) break;
                if (input.Length > 1) input.Append(',');
                input.Append(item.Result);
                remaining -= cost;
                index++;
            }

            if (input.Length == 1) throw new InvalidOperationException("Не удалось объединить части.");

            var last = previous[index - 1];
            yield return new Fragment(first.Start, last.Start + last.Length - first.Start, input.Append(']').ToString());
        }
    }

    public static decimal Price(string model, int input, int output)
    {
        var rate = model switch
        {
            "gpt-6-luna" => 0.1m,
            "gpt-6.2-sol" => 2m,
            _ => throw new InvalidOperationException("Неизвестная модель.")
        };

        return rate * (input * (input > 272000 ? 2m : 1m) + output * (input > 272000 ? 7.5m : 5m)) / 1000000m;
    }

    public static decimal Reserve(string model, string instructions, string input) =>
        Price(model, (int)Math.Ceiling((Count(instructions) + Count(input) + SchemaAllowance) * 1.15), OutputTokens);

    public static decimal Estimate(Meeting meeting, PromptSet prompts, ModelOptions options, int completed)
    {
        var analysis = PromptFiles.Instructions(prompts, false);
        var merge = PromptFiles.Instructions(prompts, true);
        decimal amount = 0;
        var count = 0;

        foreach (var part in Split(meeting.Transcript, analysis, options))
        {
            if (++count > completed) amount += Reserve(meeting.Model, analysis, part.Input);
            if (amount > options.JobLimit) break;
        }

        var batch = Capacity(merge, options) / (OutputTokens + 2);

        if (count > 1 && batch < 2) throw new InvalidOperationException("Слишком длинная инструкция объединения.");

        while (count > 1)
        {
            var groups = (count + batch - 1) / batch;
            amount += Price(meeting.Model, (int)((groups * (Count(merge) + SchemaAllowance) +
                (long)count * (OutputTokens + 2)) * 1.15), groups * OutputTokens);
            count = groups;
        }

        return amount;
    }
}
