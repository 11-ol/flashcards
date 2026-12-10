using System.Net;
using Microsoft.AspNetCore.Hosting;

namespace Flashcards.Tests;

public class WebPageTests(ApiFactory factory) : IClassFixture<ApiFactory>
{
    private HttpClient Client()
    {
        var root = Directory.CreateTempSubdirectory("webroot-").FullName;
        File.WriteAllText(Path.Combine(root, "index.html"), "<!doctype html><title>the app page</title>");
        File.WriteAllText(Path.Combine(root, "main-ABC123.js"), "console.log('the script');");
        return factory.WithWebHostBuilder(b => b.UseWebRoot(root)).CreateClient();
    }

    [Theory]
    [InlineData("/")]
    [InlineData("/admin")]
    public async Task Page_addresses_get_the_web_page(string path)
    {
        var response = await Client().GetAsync(path);

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.Contains("the app page", await response.Content.ReadAsStringAsync());
    }

    [Fact]
    public async Task Script_files_are_served_as_themselves_not_as_the_page()
    {
        var response = await Client().GetAsync("/main-ABC123.js");

        Assert.Equal("text/javascript", response.Content.Headers.ContentType?.MediaType);
        Assert.Contains("the script", await response.Content.ReadAsStringAsync());
    }

    [Fact]
    public async Task Unknown_api_addresses_are_not_found_rather_than_the_page()
    {
        var response = await Client().GetAsync("/api/no-such-thing");

        Assert.Equal(HttpStatusCode.NotFound, response.StatusCode);
    }
}
