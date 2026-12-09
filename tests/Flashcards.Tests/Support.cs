using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.Configuration;

namespace Flashcards.Tests;

/// <summary>Runs the real API against a throwaway spreadsheet and a known admin key.</summary>
public sealed class ApiFactory : WebApplicationFactory<Program>
{
    public const string AdminKey = "test-admin-key-0123456789";
    public string DataFile { get; } = Path.Combine(Path.GetTempPath(), $"flashcards-test-{Guid.NewGuid():N}.xlsx");

    protected override void ConfigureWebHost(IWebHostBuilder builder)
    {
        builder.UseEnvironment("Development");
        builder.ConfigureAppConfiguration((_, cfg) => cfg.AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["DataFile"] = DataFile,
            ["Admin:Key"] = AdminKey,
        }));
    }

    public HttpClient AdminClient()
    {
        var c = CreateClient();
        c.DefaultRequestHeaders.Add("X-Admin-Key", AdminKey);
        return c;
    }

    protected override void Dispose(bool disposing)
    {
        base.Dispose(disposing);
        try
        {
            if (File.Exists(DataFile)) File.Delete(DataFile);
        }
        catch { /* best effort */ }
    }
}
