using System.Net;
using System.Text.RegularExpressions;

namespace ServiceRequests.Web.IntegrationTests;

/// <summary>
/// A failed insert is logged twice, by the app and by PostgreSQL. Both name the
/// cause, but neither what the visitor typed nor the database password. Has its
/// own container because it breaks the table and stops the database.
/// </summary>
public sealed class FailureLogTests : IAsyncLifetime
{
    private readonly PostgresContainer _database = new();

    public Task InitializeAsync() => _database.InitializeAsync();

    public Task DisposeAsync() => _database.DisposeAsync();

    [Fact]
    public async Task Neither_log_shows_what_was_typed_or_the_password()
    {
        // The container below is only worth reading if the real one has the same setting.
        Assert.Contains($"\"{PostgresContainer.LogSetting}\"", await File.ReadAllTextAsync(Path.Combine(AppContext.BaseDirectory, "compose.yaml")));

        await using var app = new RealDatabaseApp(_database.ConnectionString);
        using var client = app.CreateClient();

        // PostgreSQL refuses the row. Its answer repeats every value in it, and by default so does its log.
        await _database.ExecuteAsync("ALTER TABLE service_requests ADD CHECK (false)");
        Assert.Equal(HttpStatusCode.InternalServerError, (await Requests.PostAsync(client, Requests.ValidJson)).StatusCode);

        // No database at all.
        await _database.StopAsync();
        Assert.Equal(HttpStatusCode.InternalServerError, (await Requests.PostAsync(client, Requests.ValidJson)).StatusCode);

        Assert.Equal(2, Regex.Count(app.Log.Text, "Saving a service request failed"));
        foreach (var log in new[] { app.Log.Text, await _database.ReadLogAsync() })
        {
            Assert.Contains("violates check constraint", log);
            Assert.DoesNotContain(PostgresContainer.Password, log);
            Assert.DoesNotContain("Deniz Örnek", log);
            Assert.DoesNotContain("deniz.ornek@example.com", log);
            Assert.DoesNotContain("Kurgusal entegrasyon testi", log);
        }
    }
}
