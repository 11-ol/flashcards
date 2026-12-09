using System.Net;

namespace Flashcards.Tests;

public class ThrottleTests
{
    private static readonly IPAddress A = IPAddress.Parse("203.0.113.10");
    private static readonly IPAddress B = IPAddress.Parse("203.0.113.11");

    [Fact]
    public void Blocks_after_five_failures_per_address_only()
    {
        var t = new LoginThrottle();
        for (var i = 0; i < 4; i++) t.Fail(A);
        Assert.False(t.IsBlocked(A));

        t.Fail(A);
        Assert.True(t.IsBlocked(A));
        Assert.False(t.IsBlocked(B));
    }

    [Fact]
    public void Success_resets_the_counter()
    {
        var t = new LoginThrottle();
        for (var i = 0; i < 4; i++) t.Fail(A);
        t.Reset(A);
        t.Fail(A);
        Assert.False(t.IsBlocked(A));
    }
}
