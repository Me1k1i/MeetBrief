namespace MeetBrief.Api.Contracts;

public record UploadedFile(Guid Id, string Name, long Size, int Parts);

public record NewMeeting(Guid RequestId, string Model, string Text, UploadedFile[] Attachments);

public record RetryRequest(Guid RequestId);

public record ReprocessRequest(Guid RequestId, string Model);

public record ChatQuestion(Guid RequestId, string Model, string Text);

public record MeetingSummary(
    Guid Id,
    string Title,
    string Model,
    DateTime CreatedAt,
    DateTime ExpiresAt,
    DateTime? FirstArchivedAt,
    bool Archived,
    string Status,
    int Progress,
    string? Error,
    Guid Attempt,
    Guid? ActiveTurnId);
