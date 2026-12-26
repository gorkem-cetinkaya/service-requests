using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Npgsql;

namespace ServiceRequests.Web.IntegrationTests;

/// <summary>
/// Why the page says "we can't tell" and never sends a request again by itself:
/// the row is saved, and only the answer gets lost.
/// </summary>
public class LostAnswerTests(PostgresContainer database) : IClassFixture<PostgresContainer>
{
    [Fact]
    public async Task A_request_whose_answer_gets_lost_is_saved_and_sending_it_again_saves_it_twice()
    {
        await using var app = new RealDatabaseApp(database.ConnectionString);
        var connection = new LosesTheFirstAnswer();
        using var client = app.CreateDefaultClient(connection);
        Assert.Equal(0, await database.CountRowsAsync());

        await Assert.ThrowsAsync<HttpRequestException>(() => Requests.PostAsync(client, Requests.ValidJson));
        Assert.Equal([connection.LostId!.Value], await IdsAsync());

        var again = await Requests.PostAsync(client, Requests.ValidJson);
        Assert.Equal(HttpStatusCode.Created, again.StatusCode);
        Assert.Equal([connection.LostId!.Value, await IdOfAsync(again)], await IdsAsync());
    }

    private static async Task<Guid> IdOfAsync(HttpResponseMessage response) =>
        (await response.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("requestId").GetGuid();

    /// <summary>All ids in the database, the oldest first.</summary>
    private async Task<List<Guid>> IdsAsync()
    {
        await using var connection = new NpgsqlConnection(database.ConnectionString);
        await connection.OpenAsync();
        await using var command = new NpgsqlCommand("SELECT id FROM service_requests ORDER BY created_at", connection);
        await using var reader = await command.ExecuteReaderAsync();
        var ids = new List<Guid>();
        while (await reader.ReadAsync())
        {
            ids.Add(reader.GetGuid(0));
        }

        return ids;
    }

    /// <summary>Lets the first request reach the server, and fails like a broken connection when the answer comes.</summary>
    private sealed class LosesTheFirstAnswer : DelegatingHandler
    {
        public Guid? LostId { get; private set; }

        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            var response = await base.SendAsync(request, cancellationToken);
            if (LostId is not null)
            {
                return response;
            }

            Assert.Equal(HttpStatusCode.Created, response.StatusCode);
            LostId = await IdOfAsync(response);
            throw new HttpRequestException("The connection broke before the answer arrived.");
        }
    }
}
