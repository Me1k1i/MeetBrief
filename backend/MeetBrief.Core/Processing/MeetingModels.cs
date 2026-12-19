namespace MeetBrief.Core;

public record Attachment(Guid Id, string Name, long Size, int Start, int Length);

public record Brief(
    string Status,
    string? Title,
    string? Summary,
    ActionItem[] Tasks,
    string[]? Decisions = null,
    string[]? Agreements = null,
    string[]? OpenQuestions = null);

public record ActionItem(string Action, string? Assignee, string? Deadline);
