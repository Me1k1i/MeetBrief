using Microsoft.AspNetCore.Identity;

namespace MeetBrief.Core;

public sealed class Account : IdentityUser<Guid>
{
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
    public int RetentionDays { get; set; } = 30;
    public bool Blocked { get; set; }
    public bool MustChangePassword { get; set; }
}

public sealed class LoginSession
{
    public Guid Id { get; set; }
    public Guid UserId { get; set; }
    public DateTime ValidUntil { get; set; }
    public DateTime AbsoluteEnd { get; set; }
}

public sealed class PromptSet
{
    public int Version { get; set; }
    public string Author { get; set; } = "";
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
    public string AnalysisInclude { get; set; } = "";
    public string AnalysisExclude { get; set; } = "";
    public string MergeInclude { get; set; } = "";
    public string MergeExclude { get; set; } = "";
}

public enum Stage { Pending, Processing, Completed, Failed, OutOfScope }

public sealed class Meeting
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public Guid UserId { get; set; }
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
    public DateTime ExpiresAt { get; set; }
    public DateTime? FirstArchivedAt { get; set; }
    public bool Archived { get; set; }
    public string Model { get; set; } = "";
    public string Title { get; set; } = "Новый чат";
    public Guid? ActiveTurnId { get; set; }
    public string Transcript { get; set; } = "";
    public int TextStart { get; set; }
    public string Files { get; set; } = "[]";
    public Stage Status { get; set; }
    public string? Error { get; set; }
    public string? Result { get; set; }
    public int Progress { get; set; }
    public int PromptVersion { get; set; }
    public Guid Attempt { get; set; }
    public DateTime UpdatedAt { get; set; }
    public decimal Reserved { get; set; }
    public decimal Spent { get; set; }
    public DateTime BudgetDate { get; set; }
}

public record Attachment(Guid Id, string Name, long Size, int Start, int Length);
public record Brief(string Status, string? Title, string? Summary, ActionItem[] Tasks,
    string[]? Decisions = null, string[]? Agreements = null, string[]? OpenQuestions = null);
public record ActionItem(string Action, string? Assignee, string? Deadline);

public sealed class ChatTurn
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public Guid MeetingId { get; set; }
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
    public string Question { get; set; } = "";
    public string? Answer { get; set; }
    public string? Revision { get; set; }
    public bool SummaryOnly { get; set; }
    public string Model { get; set; } = "";
}

public sealed class ProviderSettings
{
    public int Id { get; set; }
    public string? ProtectedKey { get; set; }
    public bool Configured { get; set; }
    public string[] Models { get; set; } = [];
    public string DefaultModel { get; set; } = "";
    public int Version { get; set; }
}

public sealed class Submission
{
    public Guid UserId { get; set; }
    public Guid RequestId { get; set; }
    public Guid MeetingId { get; set; }
}

public sealed class Checkpoint
{
    public Guid MeetingId { get; set; }
    public int Pass { get; set; }
    public int Part { get; set; }
    public int Start { get; set; }
    public int Length { get; set; }
    public string Result { get; set; } = "";
}

public sealed class UploadPart
{
    public Guid UserId { get; set; }
    public Guid FileId { get; set; }
    public int Index { get; set; }
    public byte[] Data { get; set; } = [];
    public DateTime ExpiresAt { get; set; }
}

public sealed class DailyUsage
{
    public Guid UserId { get; set; }
    public DateTime Day { get; set; }
    public decimal Spent { get; set; }
}
