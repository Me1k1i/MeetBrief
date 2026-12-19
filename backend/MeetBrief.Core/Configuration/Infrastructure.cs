using Microsoft.Extensions.Configuration;
using Npgsql;
using RabbitMQ.Client;

namespace MeetBrief.Core;

public static class Infrastructure
{
    public const string QueueName = "meetbrief.analysis";

    public static string Required(this IConfiguration config, string key) =>
        !string.IsNullOrWhiteSpace(config[key]) ? config[key]! :
            throw new InvalidOperationException($"Не задана переменная {key}.");

    public static string Database(string role) => new NpgsqlConnectionStringBuilder
    {
        Host = "postgres",
        Database = "meetbrief",
        Username = role,
        GssEncryptionMode = GssEncryptionMode.Disable,
        Password = File.ReadAllText("/run/db/password").Trim()
    }.ConnectionString;

    public static async Task<IConnection> ConnectAsync(CancellationToken token)
    {
        var factory = new ConnectionFactory
        {
            HostName = "rabbitmq",
            UserName = "meetbrief",
            Password = File.ReadAllText("/run/broker/password").Trim(),
            RequestedConnectionTimeout = TimeSpan.FromSeconds(5),
            AutomaticRecoveryEnabled = false
        };

        return await factory.CreateConnectionAsync(token);
    }

    public static async Task<IChannel> OpenQueueAsync(this IConnection connection, bool publishing, CancellationToken token)
    {
        var channel = await connection.CreateChannelAsync(new CreateChannelOptions(publishing, publishing), token);
        await channel.QueueDeclareAsync(QueueName, durable: true, exclusive: false, autoDelete: false, cancellationToken: token);

        return channel;
    }
}

public sealed class ModelOptions
{
    public static readonly string[] Supported = ["gpt-6-luna", "gpt-6.2-sol"];

    public decimal DailyLimit { get; }
    public decimal JobLimit { get; }
    public int TokenBudget { get; }

    public ModelOptions(IConfiguration config)
    {
        DailyLimit = config.GetValue("DAILY_LIMIT_USD", 5m);
        JobLimit = config.GetValue("JOB_LIMIT_USD", 2m);
        TokenBudget = config.GetValue("TOKEN_BUDGET", 120000);
        if (DailyLimit <= 0 || JobLimit <= 0 || TokenBudget is < 32000 or > 240000)
            throw new InvalidOperationException("Проверьте лимиты затрат и токенов.");
    }
}

public static class PromptFiles
{
    private static string Load(string name) =>
        File.ReadAllText(Path.Combine(AppContext.BaseDirectory, "Prompts", name + ".txt")).Trim();

    public static readonly string Policy = Load("MeetingPolicy");
    public static readonly string Analysis = Load("SummarizeMeeting");
    public static readonly string Merge = Load("MergeSummaries");
    public static readonly string AnalysisExclude = Load("ExcludeFromAnalysis");
    public static readonly string MergeExclude = Load("ExcludeFromMerge");
    public static readonly string FollowUp = Load("FollowUp");

    public static string Instructions(PromptSet prompts, bool merging)
    {
        var include = merging ? prompts.MergeInclude : prompts.AnalysisInclude;
        var exclude = merging ? prompts.MergeExclude : prompts.AnalysisExclude;

        return $"{Policy}\n\nТребования этапа в пределах обязательных правил\n{include}" +
               (string.IsNullOrWhiteSpace(exclude) ? "" : $"\n\nИсключи из ответа\n{exclude}");
    }
}
