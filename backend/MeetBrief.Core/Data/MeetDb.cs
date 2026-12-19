using Microsoft.AspNetCore.Identity;
using Microsoft.AspNetCore.Identity.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Design;

namespace MeetBrief.Core;

public sealed class MeetDb(DbContextOptions<MeetDb> options)
    : IdentityDbContext<Account, IdentityRole<Guid>, Guid>(options)
{
    public DbSet<LoginSession> Sessions => Set<LoginSession>();
    public DbSet<PromptSet> Prompts => Set<PromptSet>();
    public DbSet<Meeting> Meetings => Set<Meeting>();
    public DbSet<Submission> Submissions => Set<Submission>();
    public DbSet<Checkpoint> Checkpoints => Set<Checkpoint>();
    public DbSet<UploadPart> Uploads => Set<UploadPart>();
    public DbSet<DailyUsage> Usage => Set<DailyUsage>();
    public DbSet<ChatTurn> Turns => Set<ChatTurn>();
    public DbSet<ProviderSettings> Provider => Set<ProviderSettings>();

    protected override void OnModelCreating(ModelBuilder builder)
    {
        base.OnModelCreating(builder);
        builder.Entity<LoginSession>().HasOne<Account>().WithMany().HasForeignKey(x => x.UserId);
        builder.Entity<PromptSet>().HasKey(x => x.Version);
        builder.Entity<PromptSet>().Property(x => x.Version).ValueGeneratedNever();
        var meetings = builder.Entity<Meeting>();
        meetings.HasOne<Account>().WithMany().HasForeignKey(x => x.UserId).OnDelete(DeleteBehavior.Restrict);
        meetings.HasOne<PromptSet>().WithMany().HasForeignKey(x => x.PromptVersion).OnDelete(DeleteBehavior.Restrict);
        meetings.HasIndex(x => new { x.UserId, x.Archived, x.CreatedAt });
        meetings.HasIndex(x => x.ExpiresAt);
        meetings.HasIndex(x => x.Attempt).IsUnique();
        meetings.Property(x => x.Status).HasConversion<string>();
        meetings.Property(x => x.Status).IsConcurrencyToken();
        meetings.Property(x => x.Attempt).IsConcurrencyToken();
        builder.Entity<Submission>().HasKey(x => new { x.UserId, x.RequestId });
        builder.Entity<Submission>().HasOne<Meeting>().WithMany().HasForeignKey(x => x.MeetingId);
        builder.Entity<Checkpoint>().HasKey(x => new { x.MeetingId, x.Pass, x.Part });
        builder.Entity<Checkpoint>().HasOne<Meeting>().WithMany().HasForeignKey(x => x.MeetingId);
        builder.Entity<UploadPart>().HasKey(x => new { x.UserId, x.FileId, x.Index });
        builder.Entity<UploadPart>().HasIndex(x => x.ExpiresAt);
        builder.Entity<UploadPart>().HasOne<Account>().WithMany().HasForeignKey(x => x.UserId);
        builder.Entity<DailyUsage>().HasKey(x => new { x.UserId, x.Day });
        builder.Entity<DailyUsage>().HasOne<Account>().WithMany().HasForeignKey(x => x.UserId);
        builder.Entity<ChatTurn>().HasOne<Meeting>().WithMany().HasForeignKey(x => x.MeetingId);
        builder.Entity<ChatTurn>().HasIndex(x => new { x.MeetingId, x.CreatedAt });
        builder.Entity<ProviderSettings>().Property(x => x.Id).ValueGeneratedNever();
    }

    public Task LockAsync(long key, CancellationToken token = default) =>
        Database.ExecuteSqlInterpolatedAsync($"SELECT pg_advisory_xact_lock({key})", token);

    public IQueryable<Meeting> Owned(Guid user) =>
        Meetings.Where(x => x.UserId == user && x.ExpiresAt > DateTime.UtcNow);
}

public sealed class DesignTimeFactory : IDesignTimeDbContextFactory<MeetDb>
{
    public MeetDb CreateDbContext(string[] args) =>
        new(new DbContextOptionsBuilder<MeetDb>().UseNpgsql("Host=localhost;Database=meetbrief").Options);
}
