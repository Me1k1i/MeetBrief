using MeetBrief.Core;
using MeetBrief.Worker;
using Microsoft.EntityFrameworkCore;

var builder = Host.CreateApplicationBuilder(args);
builder.Logging.AddFilter("Microsoft.EntityFrameworkCore", LogLevel.Critical);
builder.Services.AddDbContext<MeetDb>(o => o.UseNpgsql(Infrastructure.Database("mb_worker")));
builder.Services.AddSingleton<ModelOptions>();
builder.Services.AddSingleton<OpenAi>();
builder.Services.AddScoped<Processor>();
builder.Services.AddHostedService<Maintenance>();
builder.Services.AddHostedService<QueueWorker>();
using var host = builder.Build();
_ = host.Services.GetRequiredService<ModelOptions>();
_ = host.Services.GetRequiredService<OpenAi>();
await host.RunAsync();
