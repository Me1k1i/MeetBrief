using System.Security.Claims;
using Microsoft.EntityFrameworkCore;

namespace MeetBrief.Api;

public static class Reply
{
    public static IResult Error(string message, int status = 400) => Results.Json(new { message }, statusCode: status);

    public static IResult Missing() => Error("Запись не найдена или срок хранения истёк.", 404);

    public static Guid UserId(this ClaimsPrincipal user) => Guid.Parse(user.FindFirstValue(ClaimTypes.NameIdentifier)!);

    public static async Task<IResult> PageAsync<T>(this IQueryable<T> query, int? page)
    {
        if (page is < 1 or > 1000000) return Error("Проверьте номер страницы.");

        var items = await query.Skip(((page ?? 1) - 1) * 30).Take(31).ToListAsync();

        return Results.Ok(new { items = items.Take(30), hasMore = items.Count > 30 });
    }
}
