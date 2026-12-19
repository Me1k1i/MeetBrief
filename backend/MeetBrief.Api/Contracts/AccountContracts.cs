namespace MeetBrief.Api.Contracts;

public record Credentials(string Login, string Password);

public record PasswordChange(string CurrentPassword, string NewPassword);

public record RetentionChange(int Days);

public record AccountConfirmation(string Login);
