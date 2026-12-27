using System.Net;
using System.Text.Json;
using Npgsql;

namespace ServiceRequests.Web.IntegrationTests;

/// <summary>
/// A request is saved and only its answer gets lost. The visitor can't know that and
/// sends it again. Both carry the same key, so the table still has one row.
/// </summary>
public class LostAnswerTests(PostgresContainer database) : IClassFixture<PostgresContainer>
{
    [Fact]
    public async Task A_request_sent_again_after_its_answer_got_lost_is_not_saved_twice()
    {
        await using var app = new RealDatabaseApp(database.ConnectionString);
        var connection = new LosesTheFirstAnswer();
        using var client = app.CreateDefaultClient(connection);
        var key = Guid.NewGuid();

        await Assert.ThrowsAsync<HttpRequestException>(() => Requests.PostAsync(client, Requests.ValidJson, key));
        Assert.Equal(1, await CountRowsAsync(key));

        var again = await Requests.PostAsync(client, Requests.ValidJson, key);

        // The same status, number and time as in the answer that got lost.
        Assert.Equal(HttpStatusCode.Created, again.StatusCode);
        Assert.Equal(connection.LostAnswer, await again.Content.ReadAsStringAsync());
        Assert.Equal(1, await CountRowsAsync(key));
    }

    [Fact]
    public async Task The_same_text_sent_again_on_purpose_is_a_new_request()
    {
        await using var app = new RealDatabaseApp(database.ConnectionString);
        using var client = app.CreateClient();

        var first = await RequestIdAsync(await Requests.PostAsync(client, Requests.ValidJson, Guid.NewGuid()));
        var second = await RequestIdAsync(await Requests.PostAsync(client, Requests.ValidJson, Guid.NewGuid()));

        Assert.NotEqual(first, second);
    }

    [Fact]
    public async Task A_request_that_arrives_ten_times_at_once_is_saved_once()
    {
        await using var app = new RealDatabaseApp(database.ConnectionString);
        using var client = app.CreateClient();
        var key = Guid.NewGuid();

        var answers = await Task.WhenAll(Enumerable.Range(0, 10).Select(_ => Requests.PostAsync(client, Requests.ValidJson, key)));

        var ids = new HashSet<Guid>();
        foreach (var answer in answers)
        {
            ids.Add(await RequestIdAsync(answer));
        }

        Assert.Single(ids);
        Assert.Equal(1, await CountRowsAsync(key));
    }

    /// <summary>The first one has written its row but not finished yet when the second one arrives.</summary>
    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task The_second_one_waits_for_the_first_and_is_saved_only_if_that_one_was_not(bool firstIsSaved)
    {
        await using var app = new RealDatabaseApp(database.ConnectionString);
        using var client = app.CreateClient(); // creates the table
        var key = Guid.NewGuid();
        await using var connection = new NpgsqlConnection(database.ConnectionString);
        await connection.OpenAsync();
        await using var first = await connection.BeginTransactionAsync();
        await using var insert = new NpgsqlCommand(
            """
            INSERT INTO service_requests (idempotency_key, name, email, service, description)
            VALUES (@key, 'Deniz Örnek', 'deniz.ornek@example.com', 'api-integration', 'Kurgusal entegrasyon testi: gerçek PostgreSQL.')
            RETURNING id
            """, connection, first);
        insert.Parameters.AddWithValue("key", key);
        var firstId = (Guid)(await insert.ExecuteScalarAsync())!;

        var second = Requests.PostAsync(client, Requests.ValidJson, key);
        await SeeItWaitInTheDatabaseAsync();
        Assert.False(second.IsCompleted);
        await (firstIsSaved ? first.CommitAsync() : first.RollbackAsync());

        Assert.Equal(firstIsSaved, firstId == await RequestIdAsync(await second));
        Assert.Equal(1, await CountRowsAsync(key));
    }

    [Theory]
    [InlineData("Deniz Örnek", "Deniz Başka")]
    [InlineData("deniz.ornek@", "deniz.baska@")]
    [InlineData("deniz.ornek@", "Deniz.ornek@")]
    [InlineData("api-integration", "ai-triage")]
    [InlineData("gerçek PostgreSQL", "başka bir metin")]
    public async Task The_key_of_one_request_does_not_work_for_another(string before, string after)
    {
        await using var app = new RealDatabaseApp(database.ConnectionString);
        using var client = app.CreateClient();
        var key = Guid.NewGuid();
        var saved = await Requests.PostAsync(client, Requests.ValidJson, key);

        var other = await Requests.PostAsync(client, Requests.ValidJson.Replace(before, after), key);

        // Answering 201 here would claim that the new text was saved.
        Assert.Equal(HttpStatusCode.UnprocessableEntity, other.StatusCode);
        Assert.DoesNotContain("requestId", await other.Content.ReadAsStringAsync());
        Assert.Equal(1, await CountRowsAsync(key));

        // The saved row is still the old one, so the old text gets its old answer.
        var again = await Requests.PostAsync(client, Requests.ValidJson, key);
        Assert.Equal(await RequestIdAsync(saved), await RequestIdAsync(again));
    }

    private static async Task<Guid> RequestIdAsync(HttpResponseMessage response)
    {
        Assert.Equal(HttpStatusCode.Created, response.StatusCode);
        using var body = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
        return body.RootElement.GetProperty("requestId").GetGuid();
    }

    /// <summary>Returns as soon as PostgreSQL itself lists an insert that waits for another one.</summary>
    private async Task SeeItWaitInTheDatabaseAsync()
    {
        const string waiting = """
            SELECT EXISTS (SELECT 1 FROM pg_stat_activity
                           WHERE wait_event_type = 'Lock' AND query LIKE 'INSERT INTO service_requests%')
            """;
        var deadline = DateTime.UtcNow.AddSeconds(10);
        while (!(bool)(await database.ExecuteAsync(waiting))!)
        {
            Assert.True(DateTime.UtcNow < deadline, "The second request didn't wait for the first one.");
            await Task.Delay(20);
        }
    }

    private async Task<long> CountRowsAsync(Guid key) =>
        (long)(await database.ExecuteAsync($"SELECT count(*) FROM service_requests WHERE idempotency_key = '{key}'"))!;

    /// <summary>Lets the first request reach the server, and fails like a broken connection when the answer comes.</summary>
    private sealed class LosesTheFirstAnswer : DelegatingHandler
    {
        public string? LostAnswer { get; private set; }

        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            var response = await base.SendAsync(request, cancellationToken);
            if (LostAnswer is not null)
            {
                return response;
            }

            Assert.Equal(HttpStatusCode.Created, response.StatusCode);
            LostAnswer = await response.Content.ReadAsStringAsync(cancellationToken);
            throw new HttpRequestException("The connection broke before the answer arrived.");
        }
    }
}
