using MeetBrief.Core;
using RabbitMQ.Client;

namespace MeetBrief.Worker;

public sealed class QueueWorker(IServiceScopeFactory scopes, IConfiguration config, ILogger<QueueWorker> log)
    : BackgroundService
{
    protected override Task ExecuteAsync(CancellationToken stoppingToken)
    {
        var concurrency = Math.Clamp(config.GetValue("WORKER_CONCURRENCY", 2), 1, 8);

        return Task.WhenAll(Enumerable.Range(0, concurrency).Select(_ => ConsumeAsync(stoppingToken)));
    }

    async Task ConsumeAsync(CancellationToken token)
    {
        while (!token.IsCancellationRequested)
        {
            try
            {
                await using var connection = await Infrastructure.ConnectAsync(token);
                await using var channel = await connection.OpenQueueAsync(false, token);
                log.LogInformation("Подключение к очереди установлено.");

                while (channel.IsOpen && !token.IsCancellationRequested)
                {
                    var message = await channel.BasicGetAsync(Infrastructure.QueueName, false, token);

                    if (message == null)
                    {
                        await Task.Delay(1000, token);
                        continue;
                    }

                    if (message.Body.Length == 16)
                    {
                        var attempt = new Guid(message.Body.Span);
                        await using var scope = scopes.CreateAsyncScope();
                        await scope.ServiceProvider.GetRequiredService<Processor>().RunAsync(attempt, token);
                    }

                    await channel.BasicAckAsync(message.DeliveryTag, false, token);
                }
            }
            catch (Exception ex) when (!token.IsCancellationRequested)
            {
                log.LogError("Ошибка очереди {Type}. Повтор через 5 секунд.", ex.GetType().Name);
                await Task.Delay(5000, token);
            }
        }
    }
}
