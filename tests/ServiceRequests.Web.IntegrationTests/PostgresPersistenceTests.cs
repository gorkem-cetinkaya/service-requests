using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Npgsql;

namespace ServiceRequests.Web.IntegrationTests;

/// <summary>The real Npgsql store and schema step against a real PostgreSQL.</summary>
public class PostgresPersistenceTests(PostgresContainer database) : IClassFixture<PostgresContainer>
{
    [Fact]
    public async Task Valid_post_returns_201_and_the_trimmed_row_can_be_read_over_another_connection()
    {
        await using var app = new RealDatabaseApp(database.ConnectionString);
        using var client = app.CreateClient();

        var response = await Requests.PostAsync(client, Requests.ValidJson);

        Assert.Equal(HttpStatusCode.Created, response.StatusCode);
        var body = await response.Content.ReadFromJsonAsync<JsonElement>();
        var requestId = body.GetProperty("requestId").GetGuid();

        await using var connection = new NpgsqlConnection(database.ConnectionString);
        await connection.OpenAsync();
        await using var command = new NpgsqlCommand(
            "SELECT name, email, service, description, created_at FROM service_requests WHERE id = @id", connection);
        command.Parameters.AddWithValue("id", requestId);
        await using var reader = await command.ExecuteReaderAsync();

        Assert.True(await reader.ReadAsync(), $"No row with id {requestId}.");
        Assert.Equal("Deniz Örnek", reader.GetString(0));
        Assert.Equal("deniz.ornek@example.com", reader.GetString(1));
        Assert.Equal("api-integration", reader.GetString(2));
        Assert.Equal("Kurgusal entegrasyon testi: gerçek PostgreSQL.", reader.GetString(3));
        var createdAt = reader.GetFieldValue<DateTimeOffset>(4);
        Assert.Equal(TimeSpan.Zero, createdAt.Offset);
        Assert.InRange(createdAt, DateTimeOffset.UtcNow.AddMinutes(-5), DateTimeOffset.UtcNow.AddMinutes(1));
        Assert.Equal(createdAt, body.GetProperty("createdAt").GetDateTimeOffset());
    }

    [Fact]
    public async Task Requests_older_than_30_days_are_deleted_only_if_asked_for_and_newer_ones_stay()
    {
        await using (var first = new RealDatabaseApp(database.ConnectionString))
        {
            using var client = first.CreateClient(); // creates the table
            Assert.Equal(HttpStatusCode.OK, (await client.GetAsync("/health")).StatusCode);
        }

        var old = await InsertCreatedDaysAgoAsync(31);
        var recent = await InsertCreatedDaysAgoAsync(29);

        // Without the setting an update leaves every row alone.
        await using (var unasked = new RealDatabaseApp(database.ConnectionString))
        {
            using var client = unasked.CreateClient();
            Assert.Equal(HttpStatusCode.OK, (await client.GetAsync("/health")).StatusCode);
            await Task.Delay(500);
        }
        Assert.True(await ExistsAsync(old));

        await using var second = new RealDatabaseApp(database.ConnectionString, deleteOldRequests: true);
        using var secondClient = second.CreateClient();

        // The deletion runs in the background, so wait for it.
        var deadline = DateTime.UtcNow.AddSeconds(10);
        while (await ExistsAsync(old) && DateTime.UtcNow < deadline)
        {
            await Task.Delay(50);
        }

        Assert.False(await ExistsAsync(old));
        Assert.True(await ExistsAsync(recent));
    }

    private async Task<Guid> InsertCreatedDaysAgoAsync(int days)
    {
        await using var connection = new NpgsqlConnection(database.ConnectionString);
        await connection.OpenAsync();
        await using var command = new NpgsqlCommand(
            """
            INSERT INTO service_requests (name, email, service, description, created_at)
            VALUES ('Deniz Örnek', 'deniz.ornek@example.com', 'ai-triage', 'Kurgusal eski kayıt.', now() - make_interval(days => @days))
            RETURNING id
            """, connection);
        command.Parameters.AddWithValue("days", days);
        return (Guid)(await command.ExecuteScalarAsync())!;
    }

    private async Task<bool> ExistsAsync(Guid id)
    {
        await using var connection = new NpgsqlConnection(database.ConnectionString);
        await connection.OpenAsync();
        await using var command = new NpgsqlCommand("SELECT EXISTS (SELECT 1 FROM service_requests WHERE id = @id)", connection);
        command.Parameters.AddWithValue("id", id);
        return (bool)(await command.ExecuteScalarAsync())!;
    }

    [Fact]
    public async Task Invalid_post_returns_400_and_stores_no_row()
    {
        await using var app = new RealDatabaseApp(database.ConnectionString);
        using var client = app.CreateClient();
        await client.GetAsync("/health"); // start the host so the schema exists before counting
        var before = await database.CountRowsAsync();

        var response = await Requests.PostAsync(client, Requests.InvalidJson);

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        Assert.Equal(before, await database.CountRowsAsync());
    }

    [Fact]
    public async Task A_new_app_host_on_the_same_running_database_keeps_earlier_rows()
    {
        Guid requestId;
        await using (var first = new RealDatabaseApp(database.ConnectionString))
        {
            using var client = first.CreateClient();
            var response = await Requests.PostAsync(client, Requests.ValidJson);
            Assert.Equal(HttpStatusCode.Created, response.StatusCode);
            requestId = (await response.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("requestId").GetGuid();
        }

        var rowsBefore = await database.CountRowsAsync();

        // Starting a second host runs Data/schema.sql again on the same database.
        await using (var second = new RealDatabaseApp(database.ConnectionString))
        {
            using var client = second.CreateClient();
            Assert.Equal(HttpStatusCode.OK, (await client.GetAsync("/health")).StatusCode);
        }

        Assert.Equal(rowsBefore, await database.CountRowsAsync());
        await using var connection = new NpgsqlConnection(database.ConnectionString);
        await connection.OpenAsync();
        await using var command = new NpgsqlCommand("SELECT count(*) FROM service_requests WHERE id = @id", connection);
        command.Parameters.AddWithValue("id", requestId);
        Assert.Equal(1L, await command.ExecuteScalarAsync());
    }

    [Fact]
    public async Task A_table_from_before_the_keys_gets_the_column_and_keeps_its_rows()
    {
        await using (var first = new RealDatabaseApp(database.ConnectionString))
        {
            using var client = first.CreateClient(); // creates the table
            Assert.Equal(HttpStatusCode.OK, (await client.GetAsync("/health")).StatusCode);
        }

        await database.ExecuteAsync("ALTER TABLE service_requests DROP COLUMN IF EXISTS idempotency_key");
        var old = await InsertCreatedDaysAgoAsync(1);
        var older = await InsertCreatedDaysAgoAsync(2);

        await using var second = new RealDatabaseApp(database.ConnectionString);
        using var secondClient = second.CreateClient();
        var key = Guid.NewGuid();
        var saved = await Requests.PostAsync(secondClient, Requests.ValidJson, key);
        var again = await Requests.PostAsync(secondClient, Requests.ValidJson, key);

        Assert.Equal(HttpStatusCode.Created, saved.StatusCode);
        Assert.Equal(await saved.Content.ReadAsStringAsync(), await again.Content.ReadAsStringAsync());
        Assert.True(await ExistsAsync(old));
        Assert.True(await ExistsAsync(older));
    }
}
