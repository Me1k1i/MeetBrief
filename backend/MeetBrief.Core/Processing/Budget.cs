using Microsoft.EntityFrameworkCore;

namespace MeetBrief.Core;

public static class Budget
{
    public const long LockId = 4;
    public const string DailyError = "Дневной лимит исчерпан. Повторите после 00:00 UTC.";
    public const string JobError = "Превышен бюджет обработки. Сократите встречу или выберите более экономичную модель.";

    public static async Task<string?> ReserveAsync(MeetDb db, Meeting meeting, ModelOptions options, decimal amount)
    {
        if (amount + meeting.Spent > options.JobLimit) return JobError;

        var day = DateTime.UtcNow.Date;
        var used = await db.Usage.Where(u => u.UserId == meeting.UserId && u.Day == day).SumAsync(u => u.Spent);
        var held = await db.Owned(meeting.UserId).Where(m => m.Id != meeting.Id && m.BudgetDate == day &&
            (m.Status == Stage.Pending || m.Status == Stage.Processing)).SumAsync(m => m.Reserved);
        if (used + held + amount > options.DailyLimit) return DailyError;
        meeting.Reserved = amount;
        meeting.BudgetDate = day;

        return null;
    }

    public static async Task<string?> ChargeAsync(MeetDb db, Meeting meeting, ModelOptions options, decimal cost)
    {
        var error = await ReserveAsync(db, meeting, options, Math.Max(cost, meeting.Reserved));
        if (error != null) return error;

        var usage = await db.Usage.FindAsync(meeting.UserId, meeting.BudgetDate);

        if (usage == null)
        {
            usage = new DailyUsage { Day = meeting.BudgetDate, UserId = meeting.UserId };
            db.Usage.Add(usage);
        }

        usage.Spent += cost;
        meeting.Spent += cost;
        meeting.Reserved -= cost;
        meeting.UpdatedAt = DateTime.UtcNow;

        return null;
    }
}
