using System.Text;
using DotNet.Testcontainers.Builders;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.Logging;
using Npgsql;
using Testcontainers.PostgreSql;

namespace ServiceRequests.Web.IntegrationTests;

/// <summary>
/// A throwaway PostgreSQL 17 container started by Testcontainers for these
/// tests only. It never touches the Compose database or its volume.
/// Docker must be running; without it the tests fail instead of passing.
/// </summary>
public sealed class PostgresContainer : IAsyncLifetime
{
    public const string Password = "only-for-these-tests";

    /// <summary>Keeps a refused row out of PostgreSQL's own log, as in compose.yaml.</summary>
    public const string LogSetting = "log_error_verbosity=terse";

    // Waits until the database answers from outside the container. By default the
    // check runs inside it, but Colima opens the port to the host about two
    // seconds later, and the app gives up if it can't connect when it starts.
    private readonly PostgreSqlContainer _container = new PostgreSqlBuilder("postgres:17-alpine")
        .WithPassword(Password)
        .WithCommand("-c", LogSetting)
        .WithWaitStrategy(Wait.ForUnixContainer().UntilDatabaseIsAvailable(NpgsqlFactory.Instance))
        .Build();

    public string ConnectionString => _container.GetConnectionString();

    public Task InitializeAsync() => _container.StartAsync();

    public Task StopAsync() => _container.StopAsync();

    public Task DisposeAsync() => _container.DisposeAsync().AsTask();

    /// <summary>What PostgreSQL itself has logged. Also works after it was stopped.</summary>
    public async Task<string> ReadLogAsync()
    {
        var (output, errors) = await _container.GetLogsAsync();
        return output + errors;
    }

    public async Task<long> CountRowsAsync() => (long)(await ExecuteAsync("SELECT count(*) FROM service_requests"))!;

    public async Task<object?> ExecuteAsync(string sql)
    {
        await using var connection = new NpgsqlConnection(ConnectionString);
        await connection.OpenAsync();
        await using var command = new NpgsqlCommand(sql, connection);
        return await command.ExecuteScalarAsync();
    }
}

/// <summary>The real app (real store, real schema step) pointed at the test container.</summary>
public sealed class RealDatabaseApp(string connectionString, bool deleteOldRequests = false) : WebApplicationFactory<Program>
{
    public LogCollector Log { get; } = new();

    protected override void ConfigureWebHost(IWebHostBuilder builder)
    {
        builder.UseSetting("ConnectionStrings:Postgres", connectionString);
        builder.UseSetting("Demo:DeleteOldRequests", deleteOldRequests.ToString());
        builder.ConfigureLogging(logging => logging.AddProvider(Log));
    }
}

/// <summary>Keeps what the app logs, with exceptions written out in full as the console does.</summary>
public sealed class LogCollector : ILoggerProvider, ILogger
{
    private readonly StringBuilder _text = new();

    public string Text
    {
        get
        {
            lock (_text)
            {
                return _text.ToString();
            }
        }
    }

    public ILogger CreateLogger(string categoryName) => this;

    public bool IsEnabled(LogLevel logLevel) => true;

    public IDisposable? BeginScope<TState>(TState state) where TState : notnull => null;

    public void Log<TState>(LogLevel logLevel, EventId eventId, TState state, Exception? exception, Func<TState, Exception?, string> formatter)
    {
        lock (_text)
        {
            _text.AppendLine(formatter(state, exception)).AppendLine(exception?.ToString());
        }
    }

    public void Dispose()
    {
    }
}

internal static class Requests
{
    // Fictional data; example.com is a reserved domain.
    public const string ValidJson = """
        {"name":"  Deniz Örnek  ","email":" deniz.ornek@example.com ","service":"api-integration","description":"  Kurgusal entegrasyon testi: gerçek PostgreSQL.  "}
        """;

    public const string InvalidJson = """
        {"name":"D","email":"deniz@example","service":"consulting","description":"kısa"}
        """;

    /// <summary>Without a key of its own, every call is a new request.</summary>
    public static Task<HttpResponseMessage> PostAsync(HttpClient client, string json, Guid? key = null)
    {
        var request = new HttpRequestMessage(HttpMethod.Post, "/api/requests")
        {
            Content = new StringContent(json, Encoding.UTF8, "application/json"),
        };
        request.Headers.Add("Idempotency-Key", (key ?? Guid.NewGuid()).ToString());
        return client.SendAsync(request);
    }
}
