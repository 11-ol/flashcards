using System.Collections.Concurrent;
using System.Net;
using System.Security.Cryptography;
using System.Text;

/// <summary>Tracks failed admin sign-ins per client address and blocks repeat offenders for a while.</summary>
public class LoginThrottle
{
    private const int MaxFailures = 5;
    private static readonly TimeSpan Window = TimeSpan.FromMinutes(15);

    private readonly ConcurrentDictionary<string, (int Count, DateTime First)> _failures = new();

    private static string Key(IPAddress? ip) => ip?.ToString() ?? "unknown";

    public bool IsBlocked(IPAddress? ip)
    {
        var k = Key(ip);
        if (!_failures.TryGetValue(k, out var f)) return false;
        if (DateTime.UtcNow - f.First > Window)
        {
            _failures.TryRemove(k, out _);
            return false;
        }
        return f.Count >= MaxFailures;
    }

    public void Fail(IPAddress? ip) =>
        _failures.AddOrUpdate(
            Key(ip),
            _ => (1, DateTime.UtcNow),
            (_, f) => DateTime.UtcNow - f.First > Window ? (1, DateTime.UtcNow) : (f.Count + 1, f.First));

    public void Reset(IPAddress? ip) => _failures.TryRemove(Key(ip), out _);
}

/// <summary>
/// Protects admin endpoints with a shared secret in the X-Admin-Key header.
/// If no key is configured, admin endpoints are disabled (fail closed).
/// </summary>
public class AdminKeyFilter(IConfiguration config, LoginThrottle throttle) : IEndpointFilter
{
    public async ValueTask<object?> InvokeAsync(EndpointFilterInvocationContext ctx, EndpointFilterDelegate next)
    {
        var configured = config["Admin:Key"];
        if (string.IsNullOrWhiteSpace(configured) || configured.Length < 16)
            return Results.Json(
                new { error = "Admin is not configured. Set Admin:Key (16+ characters) on the server." },
                statusCode: StatusCodes.Status503ServiceUnavailable);

        var ip = ctx.HttpContext.Connection.RemoteIpAddress;
        if (throttle.IsBlocked(ip))
            return Results.Json(
                new { error = "Too many failed attempts. Try again in a few minutes." },
                statusCode: StatusCodes.Status429TooManyRequests);

        var provided = ctx.HttpContext.Request.Headers["X-Admin-Key"].ToString();
        var a = SHA256.HashData(Encoding.UTF8.GetBytes(provided));
        var b = SHA256.HashData(Encoding.UTF8.GetBytes(configured));
        if (!CryptographicOperations.FixedTimeEquals(a, b))
        {
            throttle.Fail(ip);
            return Results.Json(new { error = "Invalid admin key." }, statusCode: StatusCodes.Status401Unauthorized);
        }

        throttle.Reset(ip);
        return await next(ctx);
    }
}
