using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.AspNetCore.Hosting;
using Microsoft.Extensions.Configuration;

namespace Flashcards.Tests;

public class PublicApiTests : IClassFixture<ApiFactory>
{
    private readonly ApiFactory _f;
    public PublicApiTests(ApiFactory f) => _f = f;

    [Fact]
    public async Task Health_reports_the_seeded_template_cards()
    {
        var json = await _f.CreateClient().GetFromJsonAsync<JsonElement>("/api/health");
        Assert.Equal("ok", json.GetProperty("status").GetString());
        Assert.True(json.GetProperty("cards").GetInt32() > 0);
    }

    [Fact]
    public async Task Questions_can_be_filtered_and_unknown_filters_return_nothing()
    {
        var c = _f.CreateClient();
        var all = await c.GetFromJsonAsync<JsonElement>("/api/questions");
        var none = await c.GetFromJsonAsync<JsonElement>("/api/questions?category=NoSuchCategory");
        Assert.True(all.GetArrayLength() > 0);
        Assert.Equal(0, none.GetArrayLength());
    }

    [Fact]
    public async Task A_fresh_data_file_starts_from_the_deck_that_ships_with_the_app()
    {
        // The test data file is empty at start, so it is copied from api/data/questions.xlsx.
        var all = await _f.CreateClient().GetFromJsonAsync<JsonElement>("/api/questions");
        Assert.True(all.GetArrayLength() >= 90);
        var kcna = await _f.CreateClient().GetFromJsonAsync<JsonElement>("/api/questions?category=KCNA%3A%20Kubernetes%20Fundamentals");
        Assert.True(kcna.GetArrayLength() > 0);
        Assert.All(kcna.EnumerateArray(), q => Assert.Equal("Verified", q.GetProperty("status").GetString()));
    }

    [Fact]
    public async Task Facets_list_categories_and_statuses()
    {
        var json = await _f.CreateClient().GetFromJsonAsync<JsonElement>("/api/facets");
        Assert.True(json.GetProperty("categories").GetArrayLength() > 0);
        Assert.Equal(3, json.GetProperty("statuses").GetArrayLength());
    }

    [Fact]
    public async Task Admin_endpoints_reject_requests_without_the_key()
    {
        var r = await _f.CreateClient().GetAsync("/api/admin/ping");
        Assert.Equal(HttpStatusCode.Unauthorized, r.StatusCode);
    }

    [Fact]
    public async Task Admin_endpoints_accept_the_right_key()
    {
        var r = await _f.AdminClient().GetAsync("/api/admin/ping");
        Assert.Equal(HttpStatusCode.OK, r.StatusCode);
    }
}

public class AdminApiTests : IClassFixture<ApiFactory>
{
    private readonly ApiFactory _f;
    public AdminApiTests(ApiFactory f) => _f = f;

    [Fact]
    public async Task Question_lifecycle_create_update_delete()
    {
        var c = _f.AdminClient();

        var create = await c.PostAsJsonAsync("/api/admin/questions", new { question = "What is a mutex?", category = "Fundamentals" });
        Assert.Equal(HttpStatusCode.Created, create.StatusCode);
        var created = await create.Content.ReadFromJsonAsync<JsonElement>();
        var id = created.GetProperty("id").GetString()!;
        Assert.Matches(@"^q\d+$", id);

        var update = await c.PutAsJsonAsync($"/api/admin/questions/{id}", new
        {
            question = "What is a mutex?",
            category = "Fundamentals",
            status = "Verified",
            answer = "A lock that allows one thread at a time.",
            sources = new[] { "https://en.wikipedia.org/wiki/Lock_(computer_science)" },
        });
        Assert.Equal(HttpStatusCode.OK, update.StatusCode);

        var listed = await _f.CreateClient().GetFromJsonAsync<JsonElement>("/api/questions?status=Verified");
        Assert.Contains(listed.EnumerateArray(), q => q.GetProperty("id").GetString() == id);

        Assert.Equal(HttpStatusCode.NoContent, (await c.DeleteAsync($"/api/admin/questions/{id}")).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await c.DeleteAsync($"/api/admin/questions/{id}")).StatusCode);
    }

    [Fact]
    public async Task Invalid_question_returns_field_errors_and_is_not_saved()
    {
        var c = _f.AdminClient();
        var before = (await _f.CreateClient().GetFromJsonAsync<JsonElement>("/api/questions")).GetArrayLength();

        var r = await c.PostAsJsonAsync("/api/admin/questions", new { question = "Claimed but unproven?", status = "Verified" });

        Assert.Equal(HttpStatusCode.BadRequest, r.StatusCode);
        var body = await r.Content.ReadFromJsonAsync<JsonElement>();
        Assert.True(body.GetProperty("errors").TryGetProperty("answer", out _));
        var after = (await _f.CreateClient().GetFromJsonAsync<JsonElement>("/api/questions")).GetArrayLength();
        Assert.Equal(before, after);
    }

    [Fact]
    public async Task Updating_a_missing_question_is_404()
    {
        var r = await _f.AdminClient().PutAsJsonAsync("/api/admin/questions/q999999", new { question = "Ghost?" });
        Assert.Equal(HttpStatusCode.NotFound, r.StatusCode);
    }

    [Fact]
    public async Task Set_lifecycle_create_update_delete()
    {
        var c = _f.AdminClient();

        var create = await c.PostAsJsonAsync("/api/admin/sets", new { name = "Security screen", description = "30 minutes", questionIds = new[] { "q1", "q2" } });
        Assert.Equal(HttpStatusCode.Created, create.StatusCode);
        var id = (await create.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetString()!;

        var update = await c.PutAsJsonAsync($"/api/admin/sets/{id}", new { name = "Security screen v2", questionIds = new[] { "q2", "q1" } });
        Assert.Equal(HttpStatusCode.OK, update.StatusCode);
        var updated = await update.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("q2", updated.GetProperty("questionIds")[0].GetString());

        var sets = await c.GetFromJsonAsync<JsonElement>("/api/admin/sets");
        Assert.Contains(sets.EnumerateArray(), s => s.GetProperty("id").GetString() == id);

        Assert.Equal(HttpStatusCode.NoContent, (await c.DeleteAsync($"/api/admin/sets/{id}")).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await c.DeleteAsync($"/api/admin/sets/{id}")).StatusCode);
    }

    [Fact]
    public async Task Set_without_a_name_is_rejected()
    {
        var r = await _f.AdminClient().PostAsJsonAsync("/api/admin/sets", new { name = "" });
        Assert.Equal(HttpStatusCode.BadRequest, r.StatusCode);
    }
}

public class AdminLockoutTests
{
    [Fact]
    public async Task Five_wrong_keys_lock_the_client_out_even_for_the_right_key()
    {
        using var f = new ApiFactory();
        var c = f.CreateClient();
        c.DefaultRequestHeaders.Add("X-Admin-Key", "wrong-key-wrong-key-1");

        for (var i = 0; i < 5; i++)
            Assert.Equal(HttpStatusCode.Unauthorized, (await c.GetAsync("/api/admin/ping")).StatusCode);

        var good = f.AdminClient();
        Assert.Equal(HttpStatusCode.TooManyRequests, (await good.GetAsync("/api/admin/ping")).StatusCode);
    }
}

public class AdminNotConfiguredTests
{
    [Fact]
    public async Task Admin_is_disabled_when_no_key_is_configured()
    {
        using var f = new ApiFactory().WithWebHostBuilder(b =>
            b.ConfigureAppConfiguration((_, cfg) => cfg.AddInMemoryCollection(new Dictionary<string, string?> { ["Admin:Key"] = "" })));
        var r = await f.CreateClient().GetAsync("/api/admin/ping");
        Assert.Equal(HttpStatusCode.ServiceUnavailable, r.StatusCode);
    }
}
