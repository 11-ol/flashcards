using Azure.Monitor.OpenTelemetry.AspNetCore;
var builder = WebApplication.CreateBuilder(args);

builder.Services.AddSingleton<QuestionStore>();
builder.Services.AddSingleton<LoginThrottle>();

// The Angular dev server proxies /api here, so CORS is only needed if the
// front end is hosted on a different origin.
var allowedOrigins = builder.Configuration.GetSection("AllowedOrigins").Get<string[]>() ?? [];
builder.Services.AddCors(o => o.AddDefaultPolicy(p =>
{
    if (allowedOrigins.Length > 0)
        p.WithOrigins(allowedOrigins).WithMethods("GET", "POST", "PUT", "DELETE").WithHeaders("Content-Type", "X-Admin-Key");
}));

// Sends requests, errors and logs to Application Insights when Azure provides the address.
if (!string.IsNullOrEmpty(builder.Configuration["APPLICATIONINSIGHTS_CONNECTION_STRING"]))
    builder.Services.AddOpenTelemetry().UseAzureMonitor();

var app = builder.Build();
app.UseSecurityHeaders();
app.UseCors();

// ---------- public ----------

app.MapGet("/api/health", (QuestionStore store) =>
    Results.Ok(new { status = "ok", cards = store.GetAll().Count }));

// GET /api/questions?category=Security&type=Technical&status=Verified&level=Mid
app.MapGet("/api/questions", (
    QuestionStore store,
    string? category,
    string? type,
    string? status,
    string? level) =>
{
    static bool Match(string actual, string? wanted) =>
        string.IsNullOrWhiteSpace(wanted) || actual.Equals(wanted, StringComparison.OrdinalIgnoreCase);

    var cards = store.GetAll()
        .Where(c => Match(c.Category, category)
                 && Match(c.Type, type)
                 && Match(c.Status, status)
                 && Match(c.Level, level))
        .ToList();
    return Results.Ok(cards);
});

// Values to populate the filter dropdowns.
app.MapGet("/api/facets", (QuestionStore store) =>
{
    var all = store.GetAll();
    static string[] Distinct(IEnumerable<string> v) =>
        v.Where(s => s.Length > 0).Distinct(StringComparer.OrdinalIgnoreCase).Order().ToArray();

    return Results.Ok(new
    {
        categories = Distinct(all.Select(c => c.Category)),
        types = Distinct(all.Select(c => c.Type)),
        levels = Distinct(all.Select(c => c.Level)),
        statuses = new[] { "Unanswered", "Answered", "Verified" },
        total = all.Count
    });
});

// ---------- admin (requires X-Admin-Key) ----------

var admin = app.MapGroup("/api/admin").AddEndpointFilter<AdminKeyFilter>();

IResult Busy(StoreBusyException ex) => Results.Json(new { error = ex.Message }, statusCode: StatusCodes.Status409Conflict);
IResult Invalid(Dictionary<string, string> errors) => Results.BadRequest(new { errors });

admin.MapGet("/ping", () => Results.Ok(new { ok = true }));

admin.MapGet("/options", () => Results.Ok(new
{
    types = Rules.Types,
    levels = Rules.Levels,
    statuses = Rules.Statuses
}));

admin.MapPost("/questions", (QuestionStore store, QuestionInput input) =>
{
    try
    {
        var created = store.Create(id => Rules.ValidateQuestion(input, id), out var errors);
        return errors.Count > 0 ? Invalid(errors) : Results.Created($"/api/questions/{created.Id}", created);
    }
    catch (StoreBusyException ex) { return Busy(ex); }
});

admin.MapPut("/questions/{id}", (QuestionStore store, string id, QuestionInput input) =>
{
    try
    {
        var (found, card) = store.Update(id, () => Rules.ValidateQuestion(input, id), out var errors);
        if (!found) return Results.NotFound(new { error = "Question not found." });
        return errors.Count > 0 ? Invalid(errors) : Results.Ok(card);
    }
    catch (StoreBusyException ex) { return Busy(ex); }
});

admin.MapDelete("/questions/{id}", (QuestionStore store, string id) =>
{
    try
    {
        return store.Delete(id) ? Results.NoContent() : Results.NotFound(new { error = "Question not found." });
    }
    catch (StoreBusyException ex) { return Busy(ex); }
});

admin.MapGet("/sets", (QuestionStore store) => Results.Ok(store.GetSets()));

admin.MapPost("/sets", (QuestionStore store, SetInput input) =>
{
    var (errors, clean) = Rules.ValidateSet(input);
    if (clean is null) return Invalid(errors);
    try
    {
        var created = store.CreateSet(clean);
        return Results.Created($"/api/admin/sets/{created.Id}", created);
    }
    catch (StoreBusyException ex) { return Busy(ex); }
});

admin.MapPut("/sets/{id}", (QuestionStore store, string id, SetInput input) =>
{
    var (errors, clean) = Rules.ValidateSet(input);
    if (clean is null) return Invalid(errors);
    try
    {
        var updated = store.UpdateSet(id, clean);
        return updated is null ? Results.NotFound(new { error = "Set not found." }) : Results.Ok(updated);
    }
    catch (StoreBusyException ex) { return Busy(ex); }
});

admin.MapDelete("/sets/{id}", (QuestionStore store, string id) =>
{
    try
    {
        return store.DeleteSet(id) ? Results.NoContent() : Results.NotFound(new { error = "Set not found." });
    }
    catch (StoreBusyException ex) { return Busy(ex); }
});

// The built web page is copied into wwwroot when the app is published. API addresses never fall back to it.
app.UseDefaultFiles();
app.UseStaticFiles();
app.MapFallbackToFile("{*path:nonfile:regex(^(?!api(/|$)).*$)}", "index.html");

app.Run();

public partial class Program { }
